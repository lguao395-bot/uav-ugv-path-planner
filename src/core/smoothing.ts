import { pathHitsObstacle, segmentFree } from "./collision";
import { dist } from "./math";
import type { OccupancyGrid, SmoothConfig, Waypoint } from "./types";

function almostSame(a: Waypoint, b: Waypoint): boolean {
  return dist(a.x, a.y, b.x, b.y) < 1e-6;
}

export function shortcutPath(path: Waypoint[], grid: OccupancyGrid): Waypoint[] {
  if (path.length <= 2) return path.map((p) => ({ ...p }));
  const out: Waypoint[] = [{ ...path[0] }];
  let i = 0;
  while (i < path.length - 1) {
    let best = i + 1;
    for (let j = path.length - 1; j > i + 1; j--) {
      if (segmentFree(grid, path[i].x, path[i].y, path[j].x, path[j].y)) {
        best = j;
        break;
      }
    }
    out.push({ ...path[best] });
    i = best;
  }
  return out;
}

function chaikin(path: Waypoint[], iterations: number): Waypoint[] {
  let cur = path.map((p) => ({ ...p }));
  for (let k = 0; k < iterations; k++) {
    if (cur.length < 3) break;
    const next: Waypoint[] = [{ ...cur[0] }];
    for (let i = 0; i < cur.length - 1; i++) {
      const p = cur[i];
      const q = cur[i + 1];
      next.push({ x: 0.75 * p.x + 0.25 * q.x, y: 0.75 * p.y + 0.25 * q.y });
      next.push({ x: 0.25 * p.x + 0.75 * q.x, y: 0.25 * p.y + 0.75 * q.y });
    }
    next.push({ ...cur[cur.length - 1] });
    cur = next;
  }
  return cur;
}

function catmullRom(p0: Waypoint, p1: Waypoint, p2: Waypoint, p3: Waypoint, t: number): Waypoint {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

function cubicBezier(p0: Waypoint, p1: Waypoint, p2: Waypoint, p3: Waypoint, t: number): Waypoint {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

export function sampleCubicBezier(path: Waypoint[], samplesPerSegment: number): Waypoint[] {
  if (path.length < 2) return path.map((p) => ({ ...p }));
  if (path.length === 2) return densify(path, 0.12);
  const pts = path.map((p) => ({ ...p }));
  const out: Waypoint[] = [{ ...pts[0] }];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    for (let s = 1; s <= samplesPerSegment; s++) {
      out.push(cubicBezier(p1, c1, c2, p2, s / samplesPerSegment));
    }
  }
  out[0] = { ...path[0] };
  out[out.length - 1] = { ...path[path.length - 1] };
  return out;
}

export function sampleBSpline(path: Waypoint[], samplesPerSegment: number): Waypoint[] {
  if (path.length < 2) return path.map((p) => ({ ...p }));
  if (path.length === 2) return densify(path, 0.12);
  const pts = path.map((p) => ({ ...p }));
  const out: Waypoint[] = [{ ...pts[0] }];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let s = 1; s <= samplesPerSegment; s++) {
      out.push(catmullRom(p0, p1, p2, p3, s / samplesPerSegment));
    }
  }
  out[0] = { ...path[0] };
  out[out.length - 1] = { ...path[path.length - 1] };
  return out;
}

function densify(path: Waypoint[], step: number): Waypoint[] {
  if (path.length === 0) return [];
  const out: Waypoint[] = [{ ...path[0] }];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const d = dist(a.x, a.y, b.x, b.y);
    const n = Math.max(1, Math.ceil(d / step));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

export function assignHeadings(path: Waypoint[]): Waypoint[] {
  return path.map((p, i) => {
    const q = path[Math.min(path.length - 1, i + 1)];
    const r = i === path.length - 1 ? path[Math.max(0, i - 1)] : p;
    const theta = i === path.length - 1 ? Math.atan2(p.y - r.y, p.x - r.x) : Math.atan2(q.y - p.y, q.x - p.x);
    return { ...p, theta };
  });
}

export function smoothTrajectory(
  rawPath: Waypoint[],
  grid: OccupancyGrid,
  config: SmoothConfig,
): Waypoint[] {
  if (rawPath.length === 0) return [];
  const cleaned: Waypoint[] = [];
  for (const p of rawPath) {
    if (cleaned.length === 0 || !almostSame(cleaned[cleaned.length - 1], p)) cleaned.push({ ...p });
  }
  if (!config.enabled || cleaned.length < 3) {
    return assignHeadings(densify(cleaned, Math.max(config.collisionStep, 0.08)));
  }

  const shortcut = shortcutPath(cleaned, grid);
  const sampled =
    config.method === "bezier"
      ? sampleCubicBezier(shortcut, config.samplesPerSegment)
      : sampleBSpline(shortcut, config.samplesPerSegment);

  if (!pathHitsObstacle(grid, sampled, config.collisionStep)) {
    return assignHeadings(sampled);
  }

  const mild = chaikin(shortcut, 2);
  if (!pathHitsObstacle(grid, mild, config.collisionStep)) {
    return assignHeadings(densify(mild, Math.max(config.collisionStep, 0.08)));
  }

  return assignHeadings(densify(shortcut, Math.max(config.collisionStep, 0.08)));
}
