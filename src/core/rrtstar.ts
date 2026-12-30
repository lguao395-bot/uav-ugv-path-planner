import { segmentFree, circleCollides } from "./collision";
import { planningGrid, worldHeight, worldWidth } from "./grid";
import { dist, mulberry32, nowMs } from "./math";
import type {
  OccupancyGrid,
  PlanResult,
  PlannerConfig,
  Pose2D,
  SearchStep,
  SearchTrace,
  Waypoint,
} from "./types";

interface TreeNode {
  x: number;
  y: number;
  parent: number;
  cost: number;
}

function steer(
  from: TreeNode,
  tx: number,
  ty: number,
  step: number,
): { x: number; y: number } {
  const d = dist(from.x, from.y, tx, ty);
  if (d <= step) return { x: tx, y: ty };
  const s = step / d;
  return { x: from.x + (tx - from.x) * s, y: from.y + (ty - from.y) * s };
}

function nearestIndex(nodes: TreeNode[], x: number, y: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < nodes.length; i++) {
    const d = dist(nodes[i].x, nodes[i].y, x, y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

function nearIndices(nodes: TreeNode[], x: number, y: number, radius: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < nodes.length; i++) {
    if (dist(nodes[i].x, nodes[i].y, x, y) <= radius) out.push(i);
  }
  return out;
}

function freePoint(grid: OccupancyGrid, x: number, y: number, radius: number): boolean {
  if (x < grid.origin.x || y < grid.origin.y) return false;
  if (x > grid.origin.x + worldWidth(grid) || y > grid.origin.y + worldHeight(grid)) return false;
  return !circleCollides(grid, x, y, radius * 0.35);
}

export function planRrtStar(
  grid: OccupancyGrid,
  start: Pose2D | { x: number; y: number },
  goal: { x: number; y: number },
  config: PlannerConfig,
): PlanResult {
  const t0 = nowMs();
  const work = planningGrid(grid, config.robotRadius, config.inflate);
  const steps: SearchStep[] = [];
  const rng = mulberry32(config.rrt.seed);
  const nodes: TreeNode[] = [{ x: start.x, y: start.y, parent: -1, cost: 0 }];
  steps.push({ kind: "tree", x: start.x, y: start.y });

  const w = worldWidth(work);
  const h = worldHeight(work);
  let goalIndex = -1;
  let samples = 0;

  if (!freePoint(work, start.x, start.y, config.robotRadius) || !freePoint(work, goal.x, goal.y, config.robotRadius)) {
    return {
      path: [],
      success: false,
      trace: {
        algorithm: "RRT*",
        steps,
        path: [],
        expanded: 0,
        samples: 0,
        success: false,
        computeTimeMs: nowMs() - t0,
      },
    };
  }

  for (let iter = 0; iter < config.rrt.maxIterations; iter++) {
    const sampleGoal = rng() < config.rrt.goalBias;
    const sx = sampleGoal ? goal.x : work.origin.x + rng() * w;
    const sy = sampleGoal ? goal.y : work.origin.y + rng() * h;
    samples += 1;
    steps.push({ kind: "sample", x: sx, y: sy });

    const ni = nearestIndex(nodes, sx, sy);
    const steered = steer(nodes[ni], sx, sy, config.rrt.stepSize);
    if (!freePoint(work, steered.x, steered.y, config.robotRadius)) continue;
    if (!segmentFree(work, nodes[ni].x, nodes[ni].y, steered.x, steered.y)) continue;

    const near = nearIndices(nodes, steered.x, steered.y, config.rrt.rewireRadius);
    let bestParent = ni;
    let bestCost = nodes[ni].cost + dist(nodes[ni].x, nodes[ni].y, steered.x, steered.y);
    for (const j of near) {
      const c = nodes[j].cost + dist(nodes[j].x, nodes[j].y, steered.x, steered.y);
      if (c + 1e-9 < bestCost && segmentFree(work, nodes[j].x, nodes[j].y, steered.x, steered.y)) {
        bestCost = c;
        bestParent = j;
      }
    }

    const newIndex = nodes.length;
    nodes.push({ x: steered.x, y: steered.y, parent: bestParent, cost: bestCost });
    steps.push({
      kind: "tree",
      x: nodes[bestParent].x,
      y: nodes[bestParent].y,
      x2: steered.x,
      y2: steered.y,
    });

    for (const j of near) {
      if (j === bestParent) continue;
      const c = bestCost + dist(steered.x, steered.y, nodes[j].x, nodes[j].y);
      if (c + 1e-9 < nodes[j].cost && segmentFree(work, steered.x, steered.y, nodes[j].x, nodes[j].y)) {
        nodes[j].parent = newIndex;
        nodes[j].cost = c;
        steps.push({
          kind: "rewire",
          x: steered.x,
          y: steered.y,
          x2: nodes[j].x,
          y2: nodes[j].y,
        });
      }
    }

    if (dist(steered.x, steered.y, goal.x, goal.y) <= config.rrt.goalRadius) {
      if (segmentFree(work, steered.x, steered.y, goal.x, goal.y)) {
        const gCost = bestCost + dist(steered.x, steered.y, goal.x, goal.y);
        if (goalIndex < 0) {
          goalIndex = nodes.length;
          nodes.push({ x: goal.x, y: goal.y, parent: newIndex, cost: gCost });
          steps.push({ kind: "tree", x: steered.x, y: steered.y, x2: goal.x, y2: goal.y });
        } else if (gCost < nodes[goalIndex].cost) {
          nodes[goalIndex].parent = newIndex;
          nodes[goalIndex].cost = gCost;
          steps.push({ kind: "rewire", x: steered.x, y: steered.y, x2: goal.x, y2: goal.y });
        }
      }
    }
  }

  if (goalIndex < 0) {
    // 最后尝试把最近节点连到目标
    const ni = nearestIndex(nodes, goal.x, goal.y);
    if (
      dist(nodes[ni].x, nodes[ni].y, goal.x, goal.y) <= config.rrt.stepSize * 1.8 &&
      segmentFree(work, nodes[ni].x, nodes[ni].y, goal.x, goal.y)
    ) {
      goalIndex = nodes.length;
      nodes.push({
        x: goal.x,
        y: goal.y,
        parent: ni,
        cost: nodes[ni].cost + dist(nodes[ni].x, nodes[ni].y, goal.x, goal.y),
      });
    }
  }

  if (goalIndex < 0) {
    return {
      path: [],
      success: false,
      trace: {
        algorithm: "RRT*",
        steps,
        path: [],
        expanded: nodes.length,
        samples,
        success: false,
        computeTimeMs: nowMs() - t0,
      },
    };
  }

  const path: Waypoint[] = [];
  for (let i = goalIndex; i >= 0; i = nodes[i].parent) {
    path.push({ x: nodes[i].x, y: nodes[i].y });
    steps.push({ kind: "path", x: nodes[i].x, y: nodes[i].y });
    if (nodes[i].parent < 0) break;
  }
  path.reverse();

  const trace: SearchTrace = {
    algorithm: "RRT*",
    steps,
    path,
    expanded: nodes.length,
    samples,
    success: true,
    computeTimeMs: nowMs() - t0,
  };
  return { path, trace, success: true };
}
