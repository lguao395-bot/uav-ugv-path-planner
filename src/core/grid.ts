import type { Cell, OccupancyGrid, Pose2D } from "./types";

export const OCCUPIED = 100;
export const FREE = 0;
export const UNKNOWN = -1;

export function createGrid(
  width: number,
  height: number,
  resolution = 0.25,
  origin: Pose2D = { x: 0, y: 0, theta: 0 },
  frameId = "map",
): OccupancyGrid {
  return {
    frameId,
    width,
    height,
    resolution,
    origin,
    data: new Int8Array(width * height),
  };
}

export function cloneGrid(grid: OccupancyGrid): OccupancyGrid {
  return {
    ...grid,
    origin: { ...grid.origin },
    data: new Int8Array(grid.data),
  };
}

export function idx(grid: OccupancyGrid, cx: number, cy: number): number {
  return cy * grid.width + cx;
}

export function inBounds(grid: OccupancyGrid, cx: number, cy: number): boolean {
  return cx >= 0 && cy >= 0 && cx < grid.width && cy < grid.height;
}

export function cellValue(grid: OccupancyGrid, cx: number, cy: number): number {
  if (!inBounds(grid, cx, cy)) return OCCUPIED;
  return grid.data[idx(grid, cx, cy)];
}

export function isOccupiedCell(grid: OccupancyGrid, cx: number, cy: number): boolean {
  const v = cellValue(grid, cx, cy);
  return v < 0 || v >= 50;
}

export function setOccupied(grid: OccupancyGrid, cx: number, cy: number, occupied: boolean): void {
  if (!inBounds(grid, cx, cy)) return;
  grid.data[idx(grid, cx, cy)] = occupied ? OCCUPIED : FREE;
}

export function nearestFreeCell(grid: OccupancyGrid, x: number, y: number, maxR = 8): Cell | null {
  const start = worldToCell(grid, x, y);
  if (!isOccupiedCell(grid, start.cx, start.cy)) return start;
  for (let r = 1; r <= maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const cx = start.cx + dx;
        const cy = start.cy + dy;
        if (!isOccupiedCell(grid, cx, cy)) return { cx, cy };
      }
    }
  }
  return null;
}

export function worldToCell(grid: OccupancyGrid, x: number, y: number): Cell {
  const cx = Math.floor((x - grid.origin.x) / grid.resolution);
  const cy = Math.floor((y - grid.origin.y) / grid.resolution);
  return { cx, cy };
}

export function cellToWorld(grid: OccupancyGrid, cx: number, cy: number): { x: number; y: number } {
  return {
    x: grid.origin.x + (cx + 0.5) * grid.resolution,
    y: grid.origin.y + (cy + 0.5) * grid.resolution,
  };
}

export function worldWidth(grid: OccupancyGrid): number {
  return grid.width * grid.resolution;
}

export function worldHeight(grid: OccupancyGrid): number {
  return grid.height * grid.resolution;
}

export function fillRect(
  grid: OccupancyGrid,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  occupied = true,
): void {
  const a = worldToCell(grid, Math.min(x0, x1), Math.min(y0, y1));
  const b = worldToCell(grid, Math.max(x0, x1), Math.max(y0, y1));
  for (let cy = a.cy; cy <= b.cy; cy++) {
    for (let cx = a.cx; cx <= b.cx; cx++) {
      setOccupied(grid, cx, cy, occupied);
    }
  }
}

export function paintDisk(
  grid: OccupancyGrid,
  x: number,
  y: number,
  radius: number,
  occupied: boolean,
): void {
  const r = Math.ceil(radius / grid.resolution) + 1;
  const c = worldToCell(grid, x, y);
  const r2 = radius * radius;
  for (let cy = c.cy - r; cy <= c.cy + r; cy++) {
    for (let cx = c.cx - r; cx <= c.cx + r; cx++) {
      if (!inBounds(grid, cx, cy)) continue;
      const w = cellToWorld(grid, cx, cy);
      const dx = w.x - x;
      const dy = w.y - y;
      if (dx * dx + dy * dy <= r2) setOccupied(grid, cx, cy, occupied);
    }
  }
}

export function inflateGrid(grid: OccupancyGrid, radius: number): OccupancyGrid {
  if (radius <= 0) return cloneGrid(grid);
  const out = cloneGrid(grid);
  const rCells = Math.ceil(radius / grid.resolution);
  const occupied: Cell[] = [];
  for (let cy = 0; cy < grid.height; cy++) {
    for (let cx = 0; cx < grid.width; cx++) {
      if (isOccupiedCell(grid, cx, cy)) occupied.push({ cx, cy });
    }
  }
  const r2 = (radius + grid.resolution * 0.5) ** 2;
  for (const cell of occupied) {
    const origin = cellToWorld(grid, cell.cx, cell.cy);
    for (let dy = -rCells - 1; dy <= rCells + 1; dy++) {
      for (let dx = -rCells - 1; dx <= rCells + 1; dx++) {
        const cx = cell.cx + dx;
        const cy = cell.cy + dy;
        if (!inBounds(out, cx, cy)) continue;
        const w = cellToWorld(grid, cx, cy);
        const ddx = w.x - origin.x;
        const ddy = w.y - origin.y;
        if (ddx * ddx + ddy * ddy <= r2) {
          out.data[idx(out, cx, cy)] = OCCUPIED;
        }
      }
    }
  }
  return out;
}

export function planningGrid(grid: OccupancyGrid, robotRadius: number, inflate: boolean): OccupancyGrid {
  return inflate ? inflateGrid(grid, robotRadius) : grid;
}

export function gridFromAscii(
  rows: string[],
  resolution = 0.25,
): OccupancyGrid {
  const height = rows.length;
  const width = rows[0]?.length ?? 0;
  const grid = createGrid(width, height, resolution);
  for (let row = 0; row < height; row++) {
    const line = rows[row];
    const cy = height - 1 - row;
    for (let cx = 0; cx < width; cx++) {
      const ch = line[cx] ?? ".";
      if (ch === "#" || ch === "X") setOccupied(grid, cx, cy, true);
    }
  }
  return grid;
}

export function clearGrid(grid: OccupancyGrid): void {
  grid.data.fill(FREE);
}

export function copyOccupancy(dst: OccupancyGrid, src: OccupancyGrid): void {
  if (dst.width !== src.width || dst.height !== src.height) {
    throw new Error("grid size mismatch");
  }
  dst.data.set(src.data);
}
