import { pathMinClearance } from "./collision";
import { dist } from "./math";
import type { BenchmarkMetrics, OccupancyGrid, SearchTrace, Waypoint } from "./types";

export function pathLength(path: Waypoint[]): number {
  let L = 0;
  for (let i = 1; i < path.length; i++) {
    L += dist(path[i - 1].x, path[i - 1].y, path[i].x, path[i].y);
  }
  return L;
}

export function maxCurvature(path: Waypoint[]): number {
  if (path.length < 3) return 0;
  let maxK = 0;
  for (let i = 1; i < path.length - 1; i++) {
    const ax = path[i].x - path[i - 1].x;
    const ay = path[i].y - path[i - 1].y;
    const bx = path[i + 1].x - path[i].x;
    const by = path[i + 1].y - path[i].y;
    const a = Math.hypot(ax, ay);
    const b = Math.hypot(bx, by);
    if (a < 1e-6 || b < 1e-6) continue;
    const cross = ax * by - ay * bx;
    const dot = ax * bx + ay * by;
    const angle = Math.atan2(cross, dot);
    const ds = 0.5 * (a + b);
    maxK = Math.max(maxK, Math.abs(angle) / ds);
  }
  return maxK;
}

export function metricsFromPlan(
  algorithm: string,
  grid: OccupancyGrid,
  path: Waypoint[],
  trace: SearchTrace,
  smoothed: boolean,
  successRate = path.length > 0 ? 1 : 0,
): BenchmarkMetrics {
  const success = path.length > 0 && trace.success;
  return {
    algorithm,
    success,
    pathLength: success ? pathLength(path) : 0,
    computeTimeMs: trace.computeTimeMs,
    expandedNodes: trace.expanded,
    samples: trace.samples,
    maxCurvature: success ? maxCurvature(path) : 0,
    minClearance: success ? pathMinClearance(grid, path) : 0,
    successRate,
    smoothed,
  };
}
