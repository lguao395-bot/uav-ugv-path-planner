import { isOccupiedCell } from "./grid";
import type { OccupancyGrid } from "./types";

export interface Neighbor {
  cx: number;
  cy: number;
  cost: number;
  dx: number;
  dy: number;
}

const CARDINAL: Array<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const DIAGONAL: Array<[number, number]> = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

export function gridNeighbors(
  grid: OccupancyGrid,
  cx: number,
  cy: number,
  allowDiagonal: boolean,
): Neighbor[] {
  const out: Neighbor[] = [];
  for (const [dx, dy] of CARDINAL) {
    const nx = cx + dx;
    const ny = cy + dy;
    if (!isOccupiedCell(grid, nx, ny)) {
      out.push({ cx: nx, cy: ny, cost: 1, dx, dy });
    }
  }
  if (!allowDiagonal) return out;
  for (const [dx, dy] of DIAGONAL) {
    const nx = cx + dx;
    const ny = cy + dy;
    if (isOccupiedCell(grid, nx, ny)) continue;
    if (isOccupiedCell(grid, cx + dx, cy) || isOccupiedCell(grid, cx, cy + dy)) continue;
    out.push({ cx: nx, cy: ny, cost: Math.SQRT2, dx, dy });
  }
  return out;
}

export function octile(dx: number, dy: number): number {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  return Math.max(ax, ay) + (Math.SQRT2 - 1) * Math.min(ax, ay);
}
