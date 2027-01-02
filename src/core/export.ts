import type { OccupancyGrid, Waypoint } from "./types";

export interface ExportPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
}

function yawAlong(path: Waypoint[], index: number): number {
  const a = path[Math.max(0, index - 1)];
  const b = path[Math.min(path.length - 1, index + 1)];
  return Math.atan2(b.y - a.y, b.x - a.x);
}

export function toExportPoses(path: Waypoint[], altitudeM: number, speed = 0.8): ExportPose[] {
  return path.map((p, i) => ({
    x: p.x,
    y: p.y,
    z: altitudeM,
    yaw: p.theta ?? yawAlong(path, i),
    speed,
  }));
}

export function exportRos2Json(
  grid: OccupancyGrid,
  path: Waypoint[],
  altitudeM: number,
  frameId = "map",
  nowMs = Date.now(),
): string {
  const stamp = { sec: Math.floor(nowMs / 1000), nanosec: Math.round(nowMs % 1000) * 1_000_000 };
  const payload = {
    map: {
      header: { stamp, frame_id: grid.frameId || frameId },
      info: {
        map_load_time: stamp,
        resolution: grid.resolution,
        width: grid.width,
        height: grid.height,
        origin: {
          position: { x: grid.origin.x, y: grid.origin.y, z: 0 },
          orientation: { x: 0, y: 0, z: 0, w: 1 },
        },
      },
      data: Array.from(grid.data),
    },
    path: {
      header: { stamp, frame_id: frameId },
      poses: toExportPoses(path, altitudeM).map((p) => ({
        header: { stamp, frame_id: frameId },
        pose: {
          position: { x: p.x, y: p.y, z: p.z },
          orientation: {
            x: 0,
            y: 0,
            z: Math.sin(p.yaw / 2),
            w: Math.cos(p.yaw / 2),
          },
        },
      })),
    },
  };
  return JSON.stringify(payload, null, 2);
}

export function exportWaypointCsv(path: Waypoint[], altitudeM: number, speed = 0.8): string {
  const rows = ["seq,x,y,z,yaw,speed"];
  toExportPoses(path, altitudeM, speed).forEach((p, i) => {
    rows.push(`${i},${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(2)},${p.yaw.toFixed(4)},${p.speed.toFixed(2)}`);
  });
  return rows.join("\n");
}

/** 地图原点 (0, 0) 在真实世界中的位置与朝向。 */
export interface GeoOrigin {
  latDeg: number;
  lonDeg: number;
  /** 地图 +x 轴的罗盘方位角：0 为正北，90 为正东。 */
  xAxisBearingDeg: number;
}

export function isValidGeoOrigin(o: GeoOrigin): boolean {
  return (
    Number.isFinite(o.latDeg) &&
    Number.isFinite(o.lonDeg) &&
    Number.isFinite(o.xAxisBearingDeg) &&
    Math.abs(o.latDeg) <= 85 &&
    Math.abs(o.lonDeg) <= 180 &&
    // (0, 0) 位于大西洋，几乎必然是未填写。
    !(o.latDeg === 0 && o.lonDeg === 0)
  );
}

/** 本地平面米制坐标转 WGS84，使用椭球主曲率半径，百米范围内误差在毫米级。 */
export function localToGeo(origin: GeoOrigin, x: number, y: number): { latDeg: number; lonDeg: number } {
  const a = 6378137;
  const e2 = 6.69437999014e-3;
  const lat = (origin.latDeg * Math.PI) / 180;
  const b = (origin.xAxisBearingDeg * Math.PI) / 180;
  const north = x * Math.cos(b) + y * Math.sin(b);
  const east = x * Math.sin(b) - y * Math.cos(b);
  const w = Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  const meridian = (a * (1 - e2)) / w ** 3;
  const normal = a / w;
  return {
    latDeg: origin.latDeg + ((north / meridian) * 180) / Math.PI,
    lonDeg: origin.lonDeg + ((east / (normal * Math.cos(lat))) * 180) / Math.PI,
  };
}

/** Douglas-Peucker 抽稀。平滑轨迹点间距约 0.1 m，远小于飞控航点接受半径，不能原样上传。 */
export function simplifyPath(path: Waypoint[], toleranceM = 0.05): Waypoint[] {
  if (path.length <= 2) return path.map((p) => ({ ...p }));
  const keep = new Uint8Array(path.length);
  keep[0] = 1;
  keep[path.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, path.length - 1]];
  while (stack.length > 0) {
    const [i, j] = stack.pop()!;
    const a = path[i];
    const dx = path[j].x - a.x;
    const dy = path[j].y - a.y;
    const len2 = Math.max(dx * dx + dy * dy, 1e-12);
    let worst = toleranceM;
    let split = -1;
    for (let k = i + 1; k < j; k++) {
      const t = Math.min(1, Math.max(0, ((path[k].x - a.x) * dx + (path[k].y - a.y) * dy) / len2));
      const d = Math.hypot(path[k].x - a.x - dx * t, path[k].y - a.y - dy * t);
      if (d > worst) {
        worst = d;
        split = k;
      }
    }
    if (split > 0) {
      keep[split] = 1;
      stack.push([i, split], [split, j]);
    }
  }
  return path.filter((_, i) => keep[i]).map((p) => ({ ...p }));
}

/**
 * QGroundControl WPL 110。列：seq current frame command p1 p2 p3 p4 lat lon alt autocontinue。
 * 第 0 项是 Home；随后依次为起飞（仅无人机）、限速、航点、返航。
 */
export function exportMavlinkWaypoints(path: Waypoint[], altitudeM: number, origin: GeoOrigin, speed = 0.8): string {
  if (!isValidGeoOrigin(origin)) throw new Error("地理原点无效：请填写真实的纬度、经度与 x 轴方位角");
  const lines = ["QGC WPL 110"];
  const add = (frame: number, command: number, params: number[], lat: number, lon: number, alt: number) => {
    const seq = lines.length - 1;
    lines.push(
      [seq, seq === 0 ? 1 : 0, frame, command, ...params.map((p) => p.toFixed(2)), lat.toFixed(8), lon.toFixed(8), alt.toFixed(2), 1].join("\t"),
    );
  };
  const points = simplifyPath(path);
  if (points.length === 0) return lines.join("\n");
  const heading = (yaw: number) => (((origin.xAxisBearingDeg - (yaw * 180) / Math.PI) % 360) + 360) % 360;
  const yawTo = (i: number) => {
    const a = points[Math.max(0, i - 1)];
    const b = points[i === 0 ? Math.min(1, points.length - 1) : i];
    return heading(Math.atan2(b.y - a.y, b.x - a.x));
  };
  const home = localToGeo(origin, points[0].x, points[0].y);
  add(0, 16, [0, 0, 0, 0], home.latDeg, home.lonDeg, 0);
  if (altitudeM > 0) add(3, 22, [0, 0, 0, yawTo(0)], home.latDeg, home.lonDeg, altitudeM);
  add(2, 178, [1, speed, -1, 0], 0, 0, 0);
  points.forEach((p, i) => {
    if (i === 0) return;
    const geo = localToGeo(origin, p.x, p.y);
    add(3, 16, [0, 0, 0, yawTo(i)], geo.latDeg, geo.lonDeg, altitudeM);
  });
  add(2, 20, [0, 0, 0, 0], 0, 0, 0);
  return lines.join("\n");
}
