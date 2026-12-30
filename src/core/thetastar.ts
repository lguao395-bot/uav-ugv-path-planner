import { cellLineOfSight } from "./collision";
import { cellToWorld, isOccupiedCell, nearestFreeCell, planningGrid, worldToCell } from "./grid";
import { heuristicCost } from "./heuristic";
import { BinaryHeap, dist, nowMs } from "./math";
import { gridNeighbors } from "./neighbors";
import type {
  OccupancyGrid,
  PlanResult,
  PlannerConfig,
  Pose2D,
  SearchStep,
  Waypoint,
} from "./types";

interface NodeRec {
  cx: number;
  cy: number;
  g: number;
  h: number;
  f: number;
  parent: number;
}

function key(cx: number, cy: number): number {
  return (cy << 16) | (cx & 0xffff);
}

function cellDist(a: NodeRec, b: { cx: number; cy: number }): number {
  return dist(a.cx, a.cy, b.cx, b.cy);
}

export function planThetaStar(
  grid: OccupancyGrid,
  start: Pose2D | { x: number; y: number },
  goal: { x: number; y: number },
  config: PlannerConfig,
): PlanResult {
  const t0 = nowMs();
  const work = planningGrid(grid, config.robotRadius, config.inflate);
  const s = nearestFreeCell(work, start.x, start.y) ?? worldToCell(work, start.x, start.y);
  const g = worldToCell(work, goal.x, goal.y);
  const steps: SearchStep[] = [];

  const fail = (expanded: number): PlanResult => ({
    path: [],
    success: false,
    trace: {
      algorithm: "Theta*",
      steps,
      path: [],
      expanded,
      samples: 0,
      success: false,
      computeTimeMs: nowMs() - t0,
    },
  });

  if (isOccupiedCell(work, s.cx, s.cy) || isOccupiedCell(work, g.cx, g.cy)) return fail(0);

  const nodes: NodeRec[] = [];
  const open = new BinaryHeap<number>((i) => nodes[i].f);
  const bestG = new Map<number, number>();
  const closed = new Set<number>();

  const h0 = heuristicCost(config.heuristic, s.cx, s.cy, g.cx, g.cy);
  nodes.push({ cx: s.cx, cy: s.cy, g: 0, h: h0, f: config.heuristicWeight * h0, parent: -1 });
  open.push(0);
  bestG.set(key(s.cx, s.cy), 0);
  steps.push({ kind: "open", x: s.cx, y: s.cy, g: 0, h: h0, f: nodes[0].f });

  let expanded = 0;
  let goalIndex = -1;

  while (open.size > 0) {
    const i = open.pop()!;
    const cur = nodes[i];
    const ck = key(cur.cx, cur.cy);
    if (closed.has(ck)) continue;
    closed.add(ck);
    expanded += 1;
    steps.push({ kind: "closed", x: cur.cx, y: cur.cy, g: cur.g, h: cur.h, f: cur.f });
    if (cur.cx === g.cx && cur.cy === g.cy) {
      goalIndex = i;
      break;
    }

    for (const nb of gridNeighbors(work, cur.cx, cur.cy, true)) {
      const nk = key(nb.cx, nb.cy);
      if (closed.has(nk)) continue;

      let parentIdx = i;
      let ng = cur.g + nb.cost;
      if (cur.parent >= 0) {
        const p = nodes[cur.parent];
        if (cellLineOfSight(work, p.cx, p.cy, nb.cx, nb.cy)) {
          const viaParent = p.g + cellDist(p, nb);
          if (viaParent < ng) {
            parentIdx = cur.parent;
            ng = viaParent;
          }
        }
      }

      const prev = bestG.get(nk);
      if (prev !== undefined && ng >= prev - 1e-9) continue;
      const h = heuristicCost(config.heuristic, nb.cx, nb.cy, g.cx, g.cy);
      const f = ng + config.heuristicWeight * h;
      const ni = nodes.length;
      nodes.push({ cx: nb.cx, cy: nb.cy, g: ng, h, f, parent: parentIdx });
      bestG.set(nk, ng);
      open.push(ni);
      steps.push({ kind: "open", x: nb.cx, y: nb.cy, g: ng, h, f });
    }
  }

  if (goalIndex < 0) return fail(expanded);

  const cells: Array<{ cx: number; cy: number }> = [];
  for (let i = goalIndex; i >= 0; i = nodes[i].parent) {
    cells.push({ cx: nodes[i].cx, cy: nodes[i].cy });
    if (nodes[i].parent < 0) break;
  }
  cells.reverse();
  const path: Waypoint[] = cells.map((c) => {
    const w = cellToWorld(grid, c.cx, c.cy);
    return { x: w.x, y: w.y };
  });
  if (path.length > 0) {
    path[0] = { x: start.x, y: start.y };
    path[path.length - 1] = { x: goal.x, y: goal.y };
  }
  for (const c of cells) steps.push({ kind: "path", x: c.cx, y: c.cy });

  return {
    path,
    success: true,
    trace: {
      algorithm: "Theta*",
      steps,
      path,
      expanded,
      samples: 0,
      success: true,
      computeTimeMs: nowMs() - t0,
    },
  };
}
