import { describe, expect, it } from "vitest";
import { exportMavlinkWaypoints, exportRos2Json, exportWaypointCsv } from "../export";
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

  it("exports QGroundControl MAVLink WPL 110 waypoints", () => {
    const text = exportMavlinkWaypoints(path, 35);
    const lines = text.split("\n");
    expect(lines[0]).toBe("QGC WPL 110");
    expect(lines).toHaveLength(4);
    const first = lines[1].split("\t");
    expect(first).toHaveLength(12);
    expect(first[0]).toBe("0");
    expect(first[1]).toBe("1");
    expect(first[2]).toBe("3");
    expect(first[3]).toBe("16");
    expect(first[10]).toBe("35.00");
    expect(lines[2].split("\t")[1]).toBe("0");
  });
});
