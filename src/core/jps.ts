import { cellToWorld, isOccupiedCell, nearestFreeCell, planningGrid, worldToCell } from "./grid";
import { heuristicCost } from "./heuristic";
import { BinaryHeap, nowMs } from "./math";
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

function walkable(grid: OccupancyGrid, cx: number, cy: number): boolean {
  return !isOccupiedCell(grid, cx, cy);
}

function jump(
  grid: OccupancyGrid,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
  gx: number,
  gy: number,
  steps: SearchStep[],
): { cx: number; cy: number } | null {
  const nx = cx + dx;
  const ny = cy + dy;
  if (!walkable(grid, nx, ny)) return null;
  steps.push({ kind: "jump", x: nx, y: ny });
  if (nx === gx && ny === gy) return { cx: nx, cy: ny };

  if (dx !== 0 && dy !== 0) {
    if (
      (!walkable(grid, nx - dx, ny) && walkable(grid, nx - dx, ny + dy)) ||
      (!walkable(grid, nx, ny - dy) && walkable(grid, nx + dx, ny - dy))
    ) {
      return { cx: nx, cy: ny };
    }
    if (jump(grid, nx, ny, dx, 0, gx, gy, steps) || jump(grid, nx, ny, 0, dy, gx, gy, steps)) {
      return { cx: nx, cy: ny };
    }
  } else if (dx !== 0) {
    if (
      (!walkable(grid, nx, ny + 1) && walkable(grid, nx + dx, ny + 1)) ||
      (!walkable(grid, nx, ny - 1) && walkable(grid, nx + dx, ny - 1))
    ) {
      return { cx: nx, cy: ny };
    }
  } else if (
    (!walkable(grid, nx + 1, ny) && walkable(grid, nx + 1, ny + dy)) ||
    (!walkable(grid, nx - 1, ny) && walkable(grid, nx - 1, ny + dy))
  ) {
    return { cx: nx, cy: ny };
  }

  return jump(grid, nx, ny, dx, dy, gx, gy, steps);
}

function pruneDirections(
  grid: OccupancyGrid,
  cx: number,
  cy: number,
  parent: { cx: number; cy: number } | null,
): Array<[number, number]> {
  if (!parent) {
    return [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ];
  }
  const dx = Math.sign(cx - parent.cx);
  const dy = Math.sign(cy - parent.cy);
  const dirs: Array<[number, number]> = [];

  if (dx !== 0 && dy !== 0) {
    if (walkable(grid, cx, cy + dy)) dirs.push([0, dy]);
    if (walkable(grid, cx + dx, cy)) dirs.push([dx, 0]);
    if (walkable(grid, cx, cy + dy) || walkable(grid, cx + dx, cy)) dirs.push([dx, dy]);
    if (!walkable(grid, cx - dx, cy) && walkable(grid, cx, cy + dy)) dirs.push([-dx, dy]);
    if (!walkable(grid, cx, cy - dy) && walkable(grid, cx + dx, cy)) dirs.push([dx, -dy]);
  } else if (dx !== 0) {
    if (walkable(grid, cx + dx, cy)) dirs.push([dx, 0]);
    if (!walkable(grid, cx, cy + 1) && walkable(grid, cx + dx, cy + 1)) dirs.push([dx, 1]);
    if (!walkable(grid, cx, cy - 1) && walkable(grid, cx + dx, cy - 1)) dirs.push([dx, -1]);
  } else {
    if (walkable(grid, cx, cy + dy)) dirs.push([0, dy]);
    if (!walkable(grid, cx + 1, cy) && walkable(grid, cx + 1, cy + dy)) dirs.push([1, dy]);
    if (!walkable(grid, cx - 1, cy) && walkable(grid, cx - 1, cy + dy)) dirs.push([-1, dy]);
  }
  return dirs;
}

function interpolateCells(
  a: { cx: number; cy: number },
  b: { cx: number; cy: number },
): Array<{ cx: number; cy: number }> {
  const dx = b.cx - a.cx;
  const dy = b.cy - a.cy;
  const n = Math.max(Math.abs(dx), Math.abs(dy));
  const out: Array<{ cx: number; cy: number }> = [];
  if (n === 0) return [{ cx: a.cx, cy: a.cy }];
  for (let i = 0; i <= n; i++) {
    out.push({
      cx: a.cx + Math.round((dx * i) / n),
      cy: a.cy + Math.round((dy * i) / n),
    });
  }
  return out;
}

export function planJps(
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
      algorithm: "JPS",
      steps,
      path: [],
      expanded,
      samples: 0,
      success: false,
      computeTimeMs: nowMs() - t0,
    },
  });

  if (!walkable(work, s.cx, s.cy) || !walkable(work, g.cx, g.cy)) return fail(0);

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

    const parent = cur.parent >= 0 ? nodes[cur.parent] : null;
    const dirs = pruneDirections(work, cur.cx, cur.cy, parent);
    for (const [dx, dy] of dirs) {
      const jp = jump(work, cur.cx, cur.cy, dx, dy, g.cx, g.cy, steps);
      if (!jp) continue;
      const nk = key(jp.cx, jp.cy);
      if (closed.has(nk)) continue;
      const stepCost = Math.hypot(jp.cx - cur.cx, jp.cy - cur.cy);
      const ng = cur.g + stepCost;
      const prev = bestG.get(nk);
      if (prev !== undefined && ng >= prev - 1e-9) continue;
      const h = heuristicCost(config.heuristic, jp.cx, jp.cy, g.cx, g.cy);
      const f = ng + config.heuristicWeight * h;
      const ni = nodes.length;
      nodes.push({ cx: jp.cx, cy: jp.cy, g: ng, h, f, parent: i });
      bestG.set(nk, ng);
      open.push(ni);
      steps.push({ kind: "open", x: jp.cx, y: jp.cy, g: ng, h, f });
    }
  }

  if (goalIndex < 0) return fail(expanded);

  const jumps: Array<{ cx: number; cy: number }> = [];
  for (let i = goalIndex; i >= 0; i = nodes[i].parent) {
    jumps.push({ cx: nodes[i].cx, cy: nodes[i].cy });
    if (nodes[i].parent < 0) break;
  }
  jumps.reverse();

  const cells: Array<{ cx: number; cy: number }> = [];
  for (let i = 0; i < jumps.length; i++) {
    const seg = i === 0 ? [jumps[0]] : interpolateCells(jumps[i - 1], jumps[i]).slice(1);
    for (const c of seg) cells.push(c);
  }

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
      algorithm: "JPS",
      steps,
      path,
      expanded,
      samples: 0,
      success: true,
      computeTimeMs: nowMs() - t0,
    },
  };
}
