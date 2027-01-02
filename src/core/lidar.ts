import { cellToWorld, cloneGrid, FREE, idx, inBounds, OCCUPIED, UNKNOWN, worldToCell } from "./grid";
import type { OccupancyGrid, Pose2D } from "./types";

export interface LidarHit {
  x: number;
  y: number;
  range: number;
  hit: boolean;
}

export interface LidarScan {
  origin: { x: number; y: number };
  range: number;
  rays: LidarHit[];
}

export interface FogUpdate {
  newlyOccupied: number;
  newlyFree: number;
}

export function createUnknownGrid(template: OccupancyGrid): OccupancyGrid {
  const grid = cloneGrid(template);
  grid.data.fill(UNKNOWN);
  return grid;
}

/** 规划时把未知格当作可通行，已确认障碍仍视为占据。 */
export function optimisticGrid(known: OccupancyGrid): OccupancyGrid {
  const grid = cloneGrid(known);
  for (let i = 0; i < grid.data.length; i++) {
    if (grid.data[i] === UNKNOWN) grid.data[i] = FREE;
  }
  return grid;
}

export function castLidar(
  truth: OccupancyGrid,
  pose: Pick<Pose2D, "x" | "y">,
  range: number,
  rayCount = 180,
): LidarScan {
  const rays: LidarHit[] = [];
  const step = Math.max(truth.resolution * 0.45, 0.05);
  const maxRange = Math.max(range, truth.resolution);
  for (let i = 0; i < rayCount; i++) {
    const angle = (i / rayCount) * Math.PI * 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let hit = false;
    let traveled = maxRange;
    let hx = pose.x + dx * maxRange;
    let hy = pose.y + dy * maxRange;
    for (let d = step; d <= maxRange; d += step) {
      const x = pose.x + dx * d;
      const y = pose.y + dy * d;
      const cell = worldToCell(truth, x, y);
      if (!inBounds(truth, cell.cx, cell.cy) || truth.data[idx(truth, cell.cx, cell.cy)] >= 50) {
        hit = true;
        traveled = d;
        hx = x;
        hy = y;
        break;
      }
    }
    rays.push({ x: hx, y: hy, range: traveled, hit });
  }
  return { origin: { x: pose.x, y: pose.y }, range: maxRange, rays };
}

export function applyLidarToKnown(known: OccupancyGrid, truth: OccupancyGrid, scan: LidarScan): FogUpdate {
  let newlyOccupied = 0;
  let newlyFree = 0;
  const mark = (x: number, y: number, occupied: boolean) => {
    const cell = worldToCell(known, x, y);
    if (!inBounds(known, cell.cx, cell.cy)) return;
    const i = idx(known, cell.cx, cell.cy);
    // 射线擦过障碍格边缘时不能把它清成空闲，否则地图会逐帧闪烁并触发无休止的重规划。
    if (!occupied && truth.data[i] >= 50) return;
    const next = occupied ? OCCUPIED : FREE;
    if (known.data[i] === next) return;
    if (known.data[i] === UNKNOWN) {
      if (occupied) newlyOccupied += 1;
      else newlyFree += 1;
    } else if (occupied && known.data[i] < 50) {
      newlyOccupied += 1;
    }
    known.data[i] = next;
  };

  const step = Math.max(known.resolution * 0.45, 0.05);
  for (const ray of scan.rays) {
    const dx = ray.x - scan.origin.x;
    const dy = ray.y - scan.origin.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const limit = ray.hit ? Math.max(0, ray.range - step) : ray.range;
    for (let d = 0; d <= limit; d += step) {
      mark(scan.origin.x + ux * d, scan.origin.y + uy * d, false);
    }
    if (ray.hit) {
      const truthCell = worldToCell(truth, ray.x, ray.y);
      const occupied = inBounds(truth, truthCell.cx, truthCell.cy) && truth.data[idx(truth, truthCell.cx, truthCell.cy)] >= 50;
      if (occupied) mark(ray.x, ray.y, true);
    }
  }

  const origin = worldToCell(known, scan.origin.x, scan.origin.y);
  if (inBounds(known, origin.cx, origin.cy) && known.data[idx(known, origin.cx, origin.cy)] === UNKNOWN) {
    known.data[idx(known, origin.cx, origin.cy)] = FREE;
    newlyFree += 1;
  }
  return { newlyOccupied, newlyFree };
}

export function pathHitsKnownObstacle(
  known: OccupancyGrid,
  path: Array<{ x: number; y: number }>,
): boolean {
  const hits = (x: number, y: number) => {
    const cell = worldToCell(known, x, y);
    if (!inBounds(known, cell.cx, cell.cy)) return true;
    return known.data[idx(known, cell.cx, cell.cy)] >= 50;
  };
  for (let i = 0; i < path.length; i++) {
    if (hits(path[i].x, path[i].y)) return true;
    if (i === 0) continue;
    const a = path[i - 1];
    const b = path[i];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(dist / Math.max(known.resolution * 0.5, 0.05)));
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      if (hits(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) return true;
    }
  }
  return false;
}

export function knownCellLabel(value: number): "未知" | "已知空闲" | "已知障碍" {
  if (value < 0) return "未知";
  if (value >= 50) return "已知障碍";
  return "已知空闲";
}

export function cellWorldCenter(grid: OccupancyGrid, cx: number, cy: number): { x: number; y: number } {
  return cellToWorld(grid, cx, cy);
}
