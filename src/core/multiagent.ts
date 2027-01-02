import { cellToWorld, isOccupiedCell, planningGrid, worldToCell } from "./grid";
import { BinaryHeap, dist, nowMs } from "./math";
import type {
  AgentState,
  OccupancyGrid,
  PlannerConfig,
  SearchStep,
  SearchTrace,
  VelocityCommand,
  Waypoint,
} from "./types";

export interface TimedWaypoint extends Waypoint {
  t: number;
  cx: number;
  cy: number;
}

export interface MultiAgentPlan {
  paths: Record<string, TimedWaypoint[]>;
  traces: Record<string, SearchTrace>;
  success: boolean;
  conflicts: number;
  computeTimeMs: number;
}

interface StNode {
  cx: number;
  cy: number;
  t: number;
  g: number;
  f: number;
  parent: number;
}

const MOVES: Array<[number, number, number]> = [
  [0, 0, 1],
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
];

function stKey(cx: number, cy: number, t: number): string {
  return `${cx},${cy},${t}`;
}

function reserved(
  table: Map<string, string>,
  cx: number,
  cy: number,
  t: number,
  self: string,
): boolean {
  const owner = table.get(stKey(cx, cy, t));
  return owner !== undefined && owner !== self;
}

function reservePath(table: Map<string, string>, path: TimedWaypoint[], id: string, holdUntil: number): void {
  for (const p of path) {
    table.set(stKey(p.cx, p.cy, p.t), id);
    table.set(stKey(p.cx + 1, p.cy, p.t), id);
    table.set(stKey(p.cx - 1, p.cy, p.t), id);
    table.set(stKey(p.cx, p.cy + 1, p.t), id);
    table.set(stKey(p.cx, p.cy - 1, p.t), id);
  }
  if (path.length === 0) return;
  const last = path[path.length - 1];
  for (let t = last.t; t <= holdUntil; t++) {
    table.set(stKey(last.cx, last.cy, t), id);
  }
}

function spaceTimeAStar(
  grid: OccupancyGrid,
  start: { cx: number; cy: number },
  goal: { cx: number; cy: number },
  table: Map<string, string>,
  id: string,
  maxT: number,
): { path: TimedWaypoint[]; expanded: number; steps: SearchStep[] } {
  const steps: SearchStep[] = [];
  const nodes: StNode[] = [];
  const open = new BinaryHeap<number>((i) => nodes[i].f);
  const best = new Map<string, number>();
  const h0 = Math.abs(goal.cx - start.cx) + Math.abs(goal.cy - start.cy);
  nodes.push({ cx: start.cx, cy: start.cy, t: 0, g: 0, f: h0, parent: -1 });
  open.push(0);
  best.set(stKey(start.cx, start.cy, 0), 0);
  let expanded = 0;
  let goalIdx = -1;

  while (open.size > 0) {
    const i = open.pop()!;
    const cur = nodes[i];
    expanded += 1;
    steps.push({ kind: "closed", x: cur.cx, y: cur.cy });
    if (cur.cx === goal.cx && cur.cy === goal.cy) {
      goalIdx = i;
      break;
    }
    if (cur.t >= maxT) continue;
    for (const [dx, dy, cost] of MOVES) {
      const nx = cur.cx + dx;
      const ny = cur.cy + dy;
      const nt = cur.t + 1;
      if (isOccupiedCell(grid, nx, ny)) continue;
      if (reserved(table, nx, ny, nt, id)) continue;
      if (dx !== 0 || dy !== 0) {
        if (reserved(table, cur.cx, cur.cy, nt, id) && reserved(table, nx, ny, cur.t, id)) continue;
      }
      const k = stKey(nx, ny, nt);
      const ng = cur.g + cost;
      const prev = best.get(k);
      if (prev !== undefined && ng >= prev) continue;
      const h = Math.abs(goal.cx - nx) + Math.abs(goal.cy - ny);
      const ni = nodes.length;
      nodes.push({ cx: nx, cy: ny, t: nt, g: ng, f: ng + h, parent: i });
      best.set(k, ng);
      open.push(ni);
      steps.push({ kind: "open", x: nx, y: ny });
    }
  }

  if (goalIdx < 0) return { path: [], expanded, steps };
  const cells: StNode[] = [];
  for (let i = goalIdx; i >= 0; i = nodes[i].parent) {
    cells.push(nodes[i]);
    if (nodes[i].parent < 0) break;
  }
  cells.reverse();
  const path: TimedWaypoint[] = cells.map((c) => {
    const w = cellToWorld(grid, c.cx, c.cy);
    return { x: w.x, y: w.y, t: c.t, cx: c.cx, cy: c.cy };
  });
  for (const c of cells) steps.push({ kind: "path", x: c.cx, y: c.cy });
  return { path, expanded, steps };
}

export function detectSpaceTimeConflicts(paths: Record<string, TimedWaypoint[]>): number {
  const ids = Object.keys(paths);
  let conflicts = 0;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = paths[ids[i]];
      const b = paths[ids[j]];
      const T = Math.max(a.length, b.length);
      for (let t = 0; t < T; t++) {
        const pa = a[Math.min(t, a.length - 1)];
        const pb = b[Math.min(t, b.length - 1)];
        if (!pa || !pb) continue;
        if (pa.cx === pb.cx && pa.cy === pb.cy) conflicts += 1;
        if (t > 0) {
          const pa0 = a[Math.min(t - 1, a.length - 1)];
          const pb0 = b[Math.min(t - 1, b.length - 1)];
          if (pa0 && pb0 && pa0.cx === pb.cx && pa0.cy === pb.cy && pb0.cx === pa.cx && pb0.cy === pa.cy) {
            conflicts += 1;
          }
        }
      }
    }
  }
  return conflicts;
}

export function planPrioritized(
  grid: OccupancyGrid,
  agents: AgentState[],
  config: PlannerConfig,
  /** 各机可用空域不同时（如禁飞区升限）提供该机专属地图，尺寸须与 grid 相同。 */
  gridFor: (agent: AgentState) => OccupancyGrid = () => grid,
): MultiAgentPlan {
  const t0 = nowMs();
  const ordered = [...agents].sort((a, b) => a.priority - b.priority);
  const table = new Map<string, string>();
  const paths: Record<string, TimedWaypoint[]> = {};
  const traces: Record<string, SearchTrace> = {};
  const maxT = Math.max(80, (grid.width + grid.height) * 4);
  let success = true;

  for (const agent of ordered) {
    const work = planningGrid(gridFor(agent), config.robotRadius, config.inflate);
    const s = worldToCell(work, agent.pose.x, agent.pose.y);
    const g = worldToCell(work, agent.goal.x, agent.goal.y);
    const planned = spaceTimeAStar(work, s, g, table, agent.id, maxT);
    traces[agent.id] = {
      algorithm: "SpaceTime-A*",
      steps: planned.steps,
      path: planned.path,
      expanded: planned.expanded,
      samples: 0,
      success: planned.path.length > 0,
      computeTimeMs: 0,
    };
    if (planned.path.length === 0) {
      success = false;
      paths[agent.id] = [];
      continue;
    }
    paths[agent.id] = planned.path;
    reservePath(table, planned.path, agent.id, maxT);
  }

  const conflicts = detectSpaceTimeConflicts(paths);
  return {
    paths,
    traces,
    success: success && conflicts === 0,
    conflicts,
    computeTimeMs: nowMs() - t0,
  };
}

/** 简化互惠速度障碍：接近时减速并侧向让行，作为局部安全层 */
export function orcaAdjust(
  self: AgentState,
  others: AgentState[],
  command: VelocityCommand,
  dt: number,
): VelocityCommand {
  let v = command.linearV;
  let w = command.angularW;
  for (const other of others) {
    if (other.id === self.id) continue;
    const dx = other.pose.x - self.pose.x;
    const dy = other.pose.y - self.pose.y;
    const d = Math.hypot(dx, dy);
    const safe = self.radius + other.radius + 0.38;
    if (d < 1e-4) {
      v = 0;
      continue;
    }
    const iHaveRightOfWay = self.priority < other.priority;
    if (d < safe + 0.55) {
      if (iHaveRightOfWay) {
        v = Math.max(v, 0.35);
      } else {
        v = 0;
        const side = Math.sign(Math.cos(self.pose.theta) * dy - Math.sin(self.pose.theta) * dx) || 1;
        w += side * 1.1;
      }
    }
  }
  void dt;
  return { linearV: Math.max(0, v), angularW: w };
}

export function minInterAgentDistance(agents: AgentState[]): number {
  let m = Infinity;
  for (let i = 0; i < agents.length; i++) {
    for (let j = i + 1; j < agents.length; j++) {
      m = Math.min(m, dist(agents[i].pose.x, agents[i].pose.y, agents[j].pose.x, agents[j].pose.y));
    }
  }
  return Number.isFinite(m) ? m : 0;
}

export function countCollisions(agents: AgentState[]): number {
  let n = 0;
  for (let i = 0; i < agents.length; i++) {
    for (let j = i + 1; j < agents.length; j++) {
      const d = dist(agents[i].pose.x, agents[i].pose.y, agents[j].pose.x, agents[j].pose.y);
      if (d < agents[i].radius + agents[j].radius) n += 1;
    }
  }
  return n;
}

export function timedPathToWaypoints(path: TimedWaypoint[], dt: number): Waypoint[] {
  return path.map((p) => ({ x: p.x, y: p.y, t: p.t * dt }));
}
