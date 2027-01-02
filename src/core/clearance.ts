import type { OccupancyGrid } from "./types";

/**
 * 最近障碍索引场，返回点到障碍格边缘的距离。DWA 每个控制周期要查询上千次间隙，逐次扫描邻域会让单周期耗时达到几十毫秒，
 * 因此先对整张图做一次两遍扫描的距离变换，查询变为 O(1)。地图边界外视为占据。
 */
export interface ClearanceField {
  at(x: number, y: number): number;
}

interface CacheEntry {
  grid: Pick<OccupancyGrid, "width" | "height" | "resolution">;
  ox: number;
  oy: number;
  data: Int8Array;
  field: ClearanceField;
}

const MAX_CLEARANCE_M = 4;
const CACHE_SIZE = 8;
const cache: CacheEntry[] = [];

function sameData(a: Int8Array, b: Int8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function build(grid: OccupancyGrid, maxR: number): ClearanceField {
  const w = grid.width + 2;
  const h = grid.height + 2;
  const nx = new Int32Array(w * h).fill(-1);
  const ny = new Int32Array(w * h).fill(-1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const border = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      const v = border ? 100 : grid.data[(y - 1) * grid.width + (x - 1)];
      if (v < 0 || v >= 50) {
        nx[y * w + x] = x;
        ny[y * w + x] = y;
      }
    }
  }
  const relax = (x: number, y: number, dx: number, dy: number) => {
    const qx = x + dx;
    const qy = y + dy;
    if (qx < 0 || qy < 0 || qx >= w || qy >= h) return;
    const q = qy * w + qx;
    if (nx[q] < 0) return;
    const i = y * w + x;
    const d = (nx[q] - x) ** 2 + (ny[q] - y) ** 2;
    if (nx[i] < 0 || d < (nx[i] - x) ** 2 + (ny[i] - y) ** 2) {
      nx[i] = nx[q];
      ny[i] = ny[q];
    }
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      relax(x, y, -1, 0);
      relax(x, y, 0, -1);
      relax(x, y, -1, -1);
      relax(x, y, 1, -1);
    }
    for (let x = w - 1; x >= 0; x--) relax(x, y, 1, 0);
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      relax(x, y, 1, 0);
      relax(x, y, 0, 1);
      relax(x, y, 1, 1);
      relax(x, y, -1, 1);
    }
    for (let x = 0; x < w; x++) relax(x, y, -1, 0);
  }

  const { resolution } = grid;
  const ox = grid.origin.x;
  const oy = grid.origin.y;
  return {
    at(x, y) {
      const px = (x - ox) / resolution + 1;
      const py = (y - oy) / resolution + 1;
      const cx = Math.floor(px);
      const cy = Math.floor(py);
      if (cx < 0 || cy < 0 || cx >= w || cy >= h) return 0;
      if (nx[cy * w + cx] === cx && ny[cy * w + cx] === cy) return 0;
      // 按格中心求得的最近格未必是离该点最近的格，合并邻格的候选可避免高估间隙。
      let best = Infinity;
      for (let qy = Math.max(cy - 1, 0); qy <= Math.min(cy + 1, h - 1); qy++) {
        for (let qx = Math.max(cx - 1, 0); qx <= Math.min(cx + 1, w - 1); qx++) {
          const i = qy * w + qx;
          const gx = Math.max(Math.abs(px - nx[i] - 0.5) - 0.5, 0);
          const gy = Math.max(Math.abs(py - ny[i] - 0.5) - 0.5, 0);
          best = Math.min(best, gx * gx + gy * gy);
        }
      }
      const d = Math.sqrt(best) * resolution;
      return Math.max(0, Math.min(maxR, d));
    },
  };
}

/** 按内容命中缓存；地图被原地修改后会自动重建，调用方不必通知。 */
export function clearanceField(grid: OccupancyGrid): ClearanceField {
  for (const entry of cache) {
    if (
      entry.grid.width === grid.width &&
      entry.grid.height === grid.height &&
      entry.grid.resolution === grid.resolution &&
      entry.ox === grid.origin.x &&
      entry.oy === grid.origin.y &&
      sameData(entry.data, grid.data)
    ) {
      return entry.field;
    }
  }
  const field = build(grid, MAX_CLEARANCE_M);
  cache.unshift({
    grid: { width: grid.width, height: grid.height, resolution: grid.resolution },
    ox: grid.origin.x,
    oy: grid.origin.y,
    data: new Int8Array(grid.data),
    field,
  });
  cache.length = Math.min(cache.length, CACHE_SIZE);
  return field;
}
