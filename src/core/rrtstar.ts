import { pointOccupied, segmentFree } from "./collision";
import { cellToWorld, nearestFreeCell, planningGrid, worldHeight, worldWidth } from "./grid";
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

function freePoint(grid: OccupancyGrid, x: number, y: number): boolean {
  if (x < grid.origin.x || y < grid.origin.y) return false;
  if (x > grid.origin.x + worldWidth(grid) || y > grid.origin.y + worldHeight(grid)) return false;
  return !pointOccupied(grid, x, y);
}

/** 改接父节点并把代价变化传给整棵子树；否则后续选父节点会用到过期的代价。 */
function reparent(nodes: TreeNode[], children: number[][], index: number, parent: number, cost: number): void {
  const siblings = children[nodes[index].parent];
  siblings.splice(siblings.indexOf(index), 1);
  children[parent].push(index);
  nodes[index].parent = parent;
  const delta = cost - nodes[index].cost;
  const stack = [index];
  while (stack.length > 0) {
    const i = stack.pop()!;
    nodes[i].cost += delta;
    stack.push(...children[i]);
  }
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
  // 与栅格规划器一致：载具贴近障碍、落在膨胀区内时，从最近的自由格出发脱离。
  const startFree = freePoint(work, start.x, start.y);
  const escape = startFree ? null : nearestFreeCell(work, start.x, start.y);
  const root = escape ? cellToWorld(work, escape.cx, escape.cy) : { x: start.x, y: start.y };
  const nodes: TreeNode[] = [{ x: root.x, y: root.y, parent: -1, cost: 0 }];
  steps.push({ kind: "tree", x: start.x, y: start.y });

  const w = worldWidth(work);
  const h = worldHeight(work);
  const children: number[][] = [[]];
  // 终点单独记录，不进入树，避免被当作普通节点继续生长。
  const goalNodes: number[] = [];
  let goalParent = -1;
  let goalCost = Infinity;
  let samples = 0;

  if (!freePoint(work, root.x, root.y) || !freePoint(work, goal.x, goal.y)) {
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
    if (!freePoint(work, steered.x, steered.y)) continue;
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
    children.push([]);
    children[bestParent].push(newIndex);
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
        reparent(nodes, children, j, newIndex, c);
        steps.push({
          kind: "rewire",
          x: steered.x,
          y: steered.y,
          x2: nodes[j].x,
          y2: nodes[j].y,
        });
      }
    }

    if (
      dist(steered.x, steered.y, goal.x, goal.y) <= config.rrt.goalRadius &&
      segmentFree(work, steered.x, steered.y, goal.x, goal.y)
    ) {
      goalNodes.push(newIndex);
      if (goalNodes.length === 1) steps.push({ kind: "tree", x: steered.x, y: steered.y, x2: goal.x, y2: goal.y });
    }
  }

  if (goalNodes.length === 0) {
    // 最后尝试把最近节点连到目标
    const ni = nearestIndex(nodes, goal.x, goal.y);
    if (
      dist(nodes[ni].x, nodes[ni].y, goal.x, goal.y) <= config.rrt.stepSize * 1.8 &&
      segmentFree(work, nodes[ni].x, nodes[ni].y, goal.x, goal.y)
    ) {
      goalNodes.push(ni);
    }
  }
  for (const i of goalNodes) {
    const c = nodes[i].cost + dist(nodes[i].x, nodes[i].y, goal.x, goal.y);
    if (c < goalCost) {
      goalCost = c;
      goalParent = i;
    }
  }

  if (goalParent < 0) {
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

  const path: Waypoint[] = [{ x: goal.x, y: goal.y }];
  for (let i = goalParent; i >= 0; i = nodes[i].parent) {
    path.push({ x: nodes[i].x, y: nodes[i].y });
    steps.push({ kind: "path", x: nodes[i].x, y: nodes[i].y });
    if (nodes[i].parent < 0) break;
  }
  path.reverse();
  if (escape) path.unshift({ x: start.x, y: start.y });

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
