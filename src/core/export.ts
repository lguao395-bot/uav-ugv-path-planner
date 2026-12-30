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
): string {
  const stamp = { sec: 0, nanosec: 0 };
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

/** QGroundControl WPL 110：seq current frame command p1 p2 p3 p4 x y z autocontinue */
export function exportMavlinkWaypoints(path: Waypoint[], altitudeM: number): string {
  const lines = ["QGC WPL 110"];
  const poses = toExportPoses(path, altitudeM);
  poses.forEach((p, i) => {
    const current = i === 0 ? 1 : 0;
    const frame = 3;
    const command = 16;
    lines.push(
      `${i}\t${current}\t${frame}\t${command}\t0\t0\t0\t0\t${p.x.toFixed(6)}\t${p.y.toFixed(6)}\t${p.z.toFixed(2)}\t1`,
    );
  });
  return lines.join("\n");
}
