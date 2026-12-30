import { describe, expect, it } from "vitest";
import { FREE, OCCUPIED, UNKNOWN, worldToCell } from "../grid";
import {
  applyLidarToKnown,
  castLidar,
  createUnknownGrid,
  knownCellLabel,
  optimisticGrid,
  pathHitsKnownObstacle,
} from "../lidar";
import { planAndSmooth } from "../planner";
import { testConfig, wallGrid } from "./helpers";

describe("virtual lidar and fog of war", () => {
  it("casts 360 degree rays that stop at occupied cells", () => {
    const truth = wallGrid();
    const scan = castLidar(truth, { x: 1.2, y: 1.2 }, 3.5, 72);
    expect(scan.rays).toHaveLength(72);
    expect(scan.rays.some((ray) => ray.hit)).toBe(true);
    expect(scan.rays.every((ray) => ray.range <= 3.5 + 1e-6)).toBe(true);
  });

  it("reveals unknown cells as free or occupied after a scan", () => {
    const truth = wallGrid();
    const known = createUnknownGrid(truth);
    expect(known.data.every((v) => v === UNKNOWN)).toBe(true);
    const scan = castLidar(truth, { x: 1.4, y: 1.4 }, 4.0, 120);
    const update = applyLidarToKnown(known, truth, scan);
    expect(update.newlyFree).toBeGreaterThan(0);
    expect(knownCellLabel(UNKNOWN)).toBe("未知");
    expect([...known.data].some((v) => v === FREE)).toBe(true);
    expect([...known.data].some((v) => v === OCCUPIED)).toBe(true);
  });

  it("plans through unknown space, then detects a newly revealed blocking wall", () => {
    const truth = wallGrid();
    const known = createUnknownGrid(truth);
    const start = { x: 0.6, y: 1.4, theta: 0 };
    const goal = { x: 5.4, y: 1.4 };
    const optimistic = optimisticGrid(known);
    const first = planAndSmooth("astar", optimistic, start, goal, testConfig(), false);
    expect(first.raw.success).toBe(true);
    expect(pathHitsKnownObstacle(known, first.path)).toBe(false);

    const scan = castLidar(truth, start, 5.5, 180);
    applyLidarToKnown(known, truth, scan);
    expect(pathHitsKnownObstacle(known, first.path)).toBe(true);

    const replanned = planAndSmooth("astar", optimisticGrid(known), start, goal, testConfig(), false);
    expect(replanned.raw.success).toBe(true);
    const wall = worldToCell(known, 2.6, 1.4);
    expect(known.data[wall.cy * known.width + wall.cx]).toBe(OCCUPIED);
  });
});
