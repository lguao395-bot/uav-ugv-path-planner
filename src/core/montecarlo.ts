import { createGrid, fillRect, inflateGrid, isOccupiedCell, setOccupied, worldToCell } from "./grid";
import { mulberry32 } from "./math";
import { maxCurvature, pathLength } from "./metrics";
import { planAndSmooth } from "./planner";
import type { GlobalPlannerKind, OccupancyGrid, PlannerConfig } from "./types";
import { DEFAULT_PLANNER_CONFIG } from "./types";

export interface MonteCarloSample {
  seed: number;
  algorithm: string;
  success: boolean;
  computeTimeMs: number;
  pathLength: number;
  expandedNodes: number;
  smoothness: number;
}

export interface StatSummary {
  mean: number;
  std: number;
}

export interface MonteCarloRow {
  algorithm: string;
  trials: number;
  successRate: number;
  computeTimeMs: StatSummary;
  pathLength: StatSummary;
  expandedNodes: StatSummary;
  smoothness: StatSummary;
}

export interface MonteCarloReport {
  seed: number;
  maps: number;
  rrtMaxIterations: number;
  samples: MonteCarloSample[];
  rows: MonteCarloRow[];
}

export function meanStd(values: number[]): StatSummary {
  if (values.length === 0) return { mean: 0, std: 0 };
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  return { mean, std: Math.sqrt(variance) };
}

export function generateRandomMap(seed: number, width = 48, height = 28, resolution = 0.25): OccupancyGrid {
  const rand = mulberry32(seed);
  const grid = createGrid(width, height, resolution);
  const ww = width * resolution;
  const wh = height * resolution;
  fillRect(grid, 0, 0, ww, resolution);
  fillRect(grid, 0, wh - resolution, ww, wh);
  fillRect(grid, 0, 0, resolution, wh);
  fillRect(grid, ww - resolution, 0, ww, wh);

  const blocks = 8 + Math.floor(rand() * 7);
  for (let i = 0; i < blocks; i++) {
    const x0 = 1.2 + rand() * (ww - 3.4);
    const y0 = 1.0 + rand() * (wh - 2.6);
    const w = 0.6 + rand() * 1.8;
    const h = 0.6 + rand() * 1.6;
    fillRect(grid, x0, y0, Math.min(ww - 0.6, x0 + w), Math.min(wh - 0.6, y0 + h));
  }

  const clearDisk = (x: number, y: number, radius = 2) => {
    const c = worldToCell(grid, x, y);
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) setOccupied(grid, c.cx + dx, c.cy + dy, false);
    }
  };
  const start = { x: 1.3, y: wh * 0.5 };
  const goal = { x: ww - 1.3, y: wh * 0.5 };
  clearDisk(start.x, start.y);
  clearDisk(goal.x, goal.y);

  if (!mapConnected(grid, start, goal)) {
    let y = start.y;
    for (let x = start.x; x <= goal.x; x += grid.resolution) {
      if (rand() < 0.18) y += (rand() < 0.5 ? -1 : 1) * (0.5 + rand() * 0.8);
      y = Math.min(wh - 1.1, Math.max(1.1, y));
      clearDisk(x, y, 2);
    }
    clearDisk(goal.x, goal.y);
  }
  return grid;
}

function mapConnected(grid: OccupancyGrid, start: { x: number; y: number }, goal: { x: number; y: number }): boolean {
  const inflated = inflateGrid(grid, DEFAULT_PLANNER_CONFIG.robotRadius);
  const s = worldToCell(inflated, start.x, start.y);
  const g = worldToCell(inflated, goal.x, goal.y);
  const key = (cx: number, cy: number) => cy * inflated.width + cx;
  const seen = new Set<number>([key(s.cx, s.cy)]);
  const queue = [s];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.cx === g.cx && cur.cy === g.cy) return true;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const cx = cur.cx + dx;
      const cy = cur.cy + dy;
      if (cx < 0 || cy < 0 || cx >= inflated.width || cy >= inflated.height) continue;
      if (isOccupiedCell(inflated, cx, cy) || seen.has(key(cx, cy))) continue;
      seen.add(key(cx, cy));
      queue.push({ cx, cy });
    }
  }
  return false;
}

const ALGORITHMS: GlobalPlannerKind[] = ["astar", "thetastar", "jps", "rrtstar"];

function runOnMap(mapSeed: number, config: PlannerConfig): MonteCarloSample[] {
  const grid = generateRandomMap(mapSeed);
  const start = { x: 1.3, y: grid.height * grid.resolution * 0.5, theta: 0 };
  const goal = { x: grid.width * grid.resolution - 1.3, y: grid.height * grid.resolution * 0.5 };
  return ALGORITHMS.map((kind) => {
    const cfg = { ...config, inflate: true, rrt: { ...config.rrt, seed: mapSeed } };
    const result = planAndSmooth(kind, grid, start, goal, cfg, true);
    const path = result.path;
    return {
      seed: mapSeed,
      algorithm: result.raw.trace.algorithm,
      success: result.raw.success && path.length > 1,
      computeTimeMs: result.raw.trace.computeTimeMs,
      pathLength: path.length > 1 ? pathLength(path) : 0,
      expandedNodes: result.raw.trace.expanded || result.raw.trace.samples,
      smoothness: path.length > 2 ? maxCurvature(path) : 0,
    };
  });
}

export function runMonteCarlo(
  seed = 2026,
  maps = 20,
  config: PlannerConfig = DEFAULT_PLANNER_CONFIG,
): MonteCarloReport {
  const samples: MonteCarloSample[] = [];
  for (let i = 0; i < maps; i++) samples.push(...runOnMap(seed + i * 97, config));
  return summarize(seed, maps, config, samples);
}

/** 每张地图之间让出主线程，界面可以刷新进度；结果与 runMonteCarlo 一致。 */
export async function runMonteCarloAsync(
  seed: number,
  maps: number,
  config: PlannerConfig,
  onProgress: (done: number, total: number) => void,
): Promise<MonteCarloReport> {
  const frozen = structuredClone(config);
  const samples: MonteCarloSample[] = [];
  for (let i = 0; i < maps; i++) {
    samples.push(...runOnMap(seed + i * 97, frozen));
    onProgress(i + 1, maps);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return summarize(seed, maps, frozen, samples);
}

function summarize(seed: number, maps: number, config: PlannerConfig, samples: MonteCarloSample[]): MonteCarloReport {
  const labels: Record<GlobalPlannerKind, string> = {
    astar: "A*",
    thetastar: "Theta*",
    jps: "JPS",
    rrtstar: "RRT*",
  };
  const rows: MonteCarloRow[] = ALGORITHMS.map((kind) => {
    const group = samples.filter((s) => s.algorithm === labels[kind]);
    const ok = group.filter((s) => s.success);
    return {
      algorithm: labels[kind],
      trials: group.length,
      successRate: group.length ? ok.length / group.length : 0,
      computeTimeMs: meanStd(group.map((s) => s.computeTimeMs)),
      pathLength: meanStd(ok.map((s) => s.pathLength)),
      expandedNodes: meanStd(group.map((s) => s.expandedNodes)),
      smoothness: meanStd(ok.map((s) => s.smoothness)),
    };
  });

  return { seed, maps, rrtMaxIterations: config.rrt.maxIterations, samples, rows };
}
