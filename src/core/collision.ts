import { cellToWorld, isOccupiedCell, worldToCell } from "./grid";
import { dist } from "./math";
import type { OccupancyGrid, Waypoint } from "./types";

export function pointOccupied(grid: OccupancyGrid, x: number, y: number): boolean {
  const c = worldToCell(grid, x, y);
  return isOccupiedCell(grid, c.cx, c.cy);
}

export function circleCollides(
  grid: OccupancyGrid,
  x: number,
  y: number,
  radius: number,
): boolean {
  if (pointOccupied(grid, x, y)) return true;
  const res = grid.resolution;
  const min = worldToCell(grid, x - radius, y - radius);
  const max = worldToCell(grid, x + radius, y + radius);
  const r2 = radius * radius;
  for (let cy = min.cy; cy <= max.cy; cy++) {
    for (let cx = min.cx; cx <= max.cx; cx++) {
      if (!isOccupiedCell(grid, cx, cy)) continue;
      const w = cellToWorld(grid, cx, cy);
      const dx = Math.max(Math.abs(x - w.x) - res * 0.5, 0);
      const dy = Math.max(Math.abs(y - w.y) - res * 0.5, 0);
      if (dx * dx + dy * dy <= r2) return true;
    }
  }
  return false;
}

export function segmentFree(
  grid: OccupancyGrid,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  step = grid.resolution * 0.45,
): boolean {
  const d = dist(x0, y0, x1, y1);
  const n = Math.max(1, Math.ceil(d / Math.max(step, 1e-4)));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    if (pointOccupied(grid, x, y)) return false;
  }
  return true;
}

export function lineOfSight(
  grid: OccupancyGrid,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): boolean {
  return segmentFree(grid, x0, y0, x1, y1, grid.resolution * 0.35);
}

export function cellLineOfSight(
  grid: OccupancyGrid,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): boolean {
  const a = cellToWorld(grid, ax, ay);
  const b = cellToWorld(grid, bx, by);
  return lineOfSight(grid, a.x, a.y, b.x, b.y);
}

export function clearanceAt(grid: OccupancyGrid, x: number, y: number, maxR = 4): number {
  if (pointOccupied(grid, x, y)) return 0;
  const res = grid.resolution;
  const maxCells = Math.ceil(maxR / res);
  const c = worldToCell(grid, x, y);
  let best = maxR;
  for (let cy = c.cy - maxCells; cy <= c.cy + maxCells; cy++) {
    for (let cx = c.cx - maxCells; cx <= c.cx + maxCells; cx++) {
      if (!isOccupiedCell(grid, cx, cy)) continue;
      const w = cellToWorld(grid, cx, cy);
      const d = dist(x, y, w.x, w.y) - res * 0.5;
      if (d < best) best = d;
    }
  }
  return Math.max(0, best);
}

export function pathMinClearance(grid: OccupancyGrid, path: Waypoint[]): number {
  if (path.length === 0) return 0;
  let m = Infinity;
  for (const p of path) {
    m = Math.min(m, clearanceAt(grid, p.x, p.y));
  }
  return Number.isFinite(m) ? m : 0;
}

export function pathHitsObstacle(
  grid: OccupancyGrid,
  path: Waypoint[],
  step?: number,
): boolean {
  if (path.length === 0) return true;
  for (let i = 0; i < path.length; i++) {
    if (pointOccupied(grid, path[i].x, path[i].y)) return true;
    if (i > 0 && !segmentFree(grid, path[i - 1].x, path[i - 1].y, path[i].x, path[i].y, step)) {
      return true;
    }
  }
  return false;
}

export function nearestObstacleVector(
  grid: OccupancyGrid,
  x: number,
  y: number,
  influence: number,
): { x: number; y: number; dist: number } | null {
  const res = grid.resolution;
  const maxCells = Math.ceil(influence / res) + 1;
  const c = worldToCell(grid, x, y);
  let best = influence;
  let bx = 0;
  let by = 0;
  let found = false;
  for (let cy = c.cy - maxCells; cy <= c.cy + maxCells; cy++) {
    for (let cx = c.cx - maxCells; cx <= c.cx + maxCells; cx++) {
      if (!isOccupiedCell(grid, cx, cy)) continue;
      const w = cellToWorld(grid, cx, cy);
      const d = dist(x, y, w.x, w.y);
      if (d < best) {
        best = d;
        bx = w.x;
        by = w.y;
        found = true;
      }
    }
  }
  if (!found) return null;
  return { x: bx, y: by, dist: Math.max(best, 1e-4) };
}
