import { describe, expect, it } from "vitest";
import { planAStar } from "../astar";
import { pathHitsObstacle } from "../collision";
import { planJps } from "../jps";
import { pathLength } from "../metrics";
import { planThetaStar } from "../thetastar";
import { cellCenter, openGrid, testConfig, uTrapGrid, wallGrid } from "./helpers";

describe("Theta* and JPS", () => {
  it("Theta* finds an any-angle path no longer than A* on an open map", () => {
    const grid = openGrid();
    const start = cellCenter(grid, 1, 1);
    const goal = cellCenter(grid, 20, 11);
    const cfg = testConfig();
    const astar = planAStar(grid, start, goal, cfg);
    const theta = planThetaStar(grid, start, goal, cfg);
    expect(theta.success).toBe(true);
    expect(pathHitsObstacle(grid, theta.path)).toBe(false);
    expect(pathLength(theta.path)).toBeLessThanOrEqual(pathLength(astar.path) + 1e-6);
  });

  it("Theta* respects obstacles around a wall", () => {
    const grid = wallGrid();
    const start = cellCenter(grid, 2, 5);
    const goal = cellCenter(grid, 21, 5);
    const theta = planThetaStar(grid, start, goal, testConfig());
    expect(theta.success).toBe(true);
    expect(pathHitsObstacle(grid, theta.path)).toBe(false);
  });

  it("JPS finds a collision-free path with comparable length to A*", () => {
    const grid = wallGrid();
    const start = cellCenter(grid, 2, 6);
    const goal = cellCenter(grid, 21, 6);
    const cfg = testConfig();
    const astar = planAStar(grid, start, goal, cfg);
    const jps = planJps(grid, start, goal, cfg);
    expect(jps.success).toBe(true);
    expect(pathHitsObstacle(grid, jps.path)).toBe(false);
    expect(pathLength(jps.path)).toBeLessThan(pathLength(astar.path) * 1.2);
    expect(jps.trace.expanded).toBeGreaterThan(0);
  });

  it("JPS escapes the U-trap", () => {
    const grid = uTrapGrid();
    const start = cellCenter(grid, 3, 6);
    const goal = cellCenter(grid, 20, 6);
    const jps = planJps(grid, start, goal, testConfig());
    expect(jps.success).toBe(true);
    expect(pathHitsObstacle(grid, jps.path)).toBe(false);
  });
});
