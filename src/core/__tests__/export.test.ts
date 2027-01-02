import { describe, expect, it } from "vitest";
import { exportMavlinkWaypoints, exportRos2Json, exportWaypointCsv, isValidGeoOrigin, localToGeo, simplifyPath } from "../export";
import { openGrid } from "./helpers";

const path = [
  { x: 1, y: 2, theta: 0 },
  { x: 2, y: 2.5, theta: 0.4 },
  { x: 3, y: 3, theta: 0.5 },
];

describe("mission exporters", () => {
  it("exports ROS 2 OccupancyGrid and nav_msgs/Path JSON", () => {
    const grid = openGrid();
    const json = JSON.parse(exportRos2Json(grid, path, 25)) as {
      map: { info: { width: number; height: number; resolution: number }; data: number[] };
      path: { header: { frame_id: string }; poses: Array<{ pose: { position: { z: number } } }> };
    };
    expect(json.map.info.width).toBe(grid.width);
    expect(json.map.info.height).toBe(grid.height);
    expect(json.map.data).toHaveLength(grid.width * grid.height);
    expect(json.path.header.frame_id).toBe("map");
    expect(json.path.poses).toHaveLength(3);
    expect(json.path.poses[0].pose.position.z).toBe(25);
  });

  it("exports CSV waypoints with seq,x,y,z,yaw,speed", () => {
    const csv = exportWaypointCsv(path, 15, 0.7);
    const lines = csv.split("\n");
    expect(lines[0]).toBe("seq,x,y,z,yaw,speed");
    expect(lines).toHaveLength(4);
    expect(lines[1].startsWith("0,1.000,2.000,15.00,")).toBe(true);
    expect(lines[1].endsWith(",0.70")).toBe(true);
  });

  it("stamps ROS 2 messages with the given time", () => {
    const json = JSON.parse(exportRos2Json(openGrid(), path, 0, "map", 1_767_000_000_250));
    expect(json.map.header.stamp).toEqual({ sec: 1_767_000_000, nanosec: 250_000_000 });
    expect(json.path.poses[0].header.stamp.sec).toBe(1_767_000_000);
  });

  const origin = { latDeg: 31.0, lonDeg: 121.4, xAxisBearingDeg: 90 };

  it("converts local metres to WGS84 and honours the map bearing", () => {
    const east = localToGeo(origin, 100, 0);
    expect(east.latDeg).toBeCloseTo(31.0, 9);
    expect((east.lonDeg - 121.4) * 111_320 * Math.cos((31 * Math.PI) / 180)).toBeCloseTo(100, 0);
    const north = localToGeo(origin, 0, 100);
    expect(north.lonDeg).toBeCloseTo(121.4, 9);
    expect((north.latDeg - 31) * 110_860).toBeCloseTo(100, 0);
    expect(localToGeo({ ...origin, xAxisBearingDeg: 0 }, 100, 0).latDeg).toBeGreaterThan(31);
  });

  it("writes a complete UAV mission in real coordinates", () => {
    const rows = exportMavlinkWaypoints([{ x: 1, y: 2 }, { x: 2, y: 2 }, { x: 2, y: 5 }], 35, origin).split("\n");
    expect(rows[0]).toBe("QGC WPL 110");
    const items = rows.slice(1).map((r) => r.split("\t").map(Number));
    expect(items.every((r) => r.length === 12)).toBe(true);
    expect(items.map((r) => r[0])).toEqual(items.map((_, i) => i));
    expect(items.map((r) => r[3])).toEqual([16, 22, 178, 16, 16, 20]);
    expect(items.map((r) => r[1])).toEqual([1, 0, 0, 0, 0, 0]);
    for (const r of items.filter((row) => row[3] === 16 || row[3] === 22)) {
      expect(r[8]).toBeCloseTo(31, 2);
      expect(r[9]).toBeCloseTo(121.4, 2);
    }
    expect(items[3][10]).toBe(35);
    expect(items[3][7]).toBe(90);
    expect(items[4][7]).toBe(0);
  });

  it("omits takeoff for ground vehicles and refuses an unset origin", () => {
    const commands = exportMavlinkWaypoints(path, 0, origin).split("\n").slice(1).map((r) => Number(r.split("\t")[3]));
    expect(commands).not.toContain(22);
    expect(() => exportMavlinkWaypoints(path, 15, { latDeg: 0, lonDeg: 0, xAxisBearingDeg: 90 })).toThrow();
    expect(isValidGeoOrigin({ latDeg: NaN, lonDeg: 1, xAxisBearingDeg: 0 })).toBe(false);
  });

  it("thins dense trajectories within tolerance", () => {
    const dense = Array.from({ length: 200 }, (_, i) => ({ x: i * 0.05, y: i < 100 ? 0 : (i - 99) * 0.05 }));
    const thin = simplifyPath(dense, 0.05);
    expect(thin.length).toBeLessThan(6);
    expect(thin[0]).toEqual(dense[0]);
    expect(thin.at(-1)).toEqual(dense.at(-1));
  });
});
