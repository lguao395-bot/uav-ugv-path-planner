import { describe, expect, it } from "vitest";
import { planAStar } from "../astar";
import { pathHitsObstacle } from "../collision";
import { pathLength } from "../metrics";
import { cellCenter, openGrid, testConfig, wallGrid } from "./helpers";

describe("A*", () => {
  it("finds a near-straight path on an empty grid", () => {
    const grid = openGrid();
    const start = cellCenter(grid, 1, 1);
    const goal = cellCenter(grid, 20, 12);
    const result = planAStar(grid, start, goal, testConfig({ heuristic: "euclidean" }));
    expect(result.success).toBe(true);
    expect(result.path.length).toBeGreaterThan(2);
    expect(pathHitsObstacle(grid, result.path)).toBe(false);
    const euclid = Math.hypot(goal.x - start.x, goal.y - start.y);
    expect(pathLength(result.path)).toBeLessThan(euclid * 1.25);
    expect(result.trace.steps.some((s) => s.kind === "closed")).toBe(true);
    expect(result.trace.expanded).toBeGreaterThan(0);
  });

  it("goes around a wall instead of through it", () => {
    const grid = wallGrid();
    const start = cellCenter(grid, 2, 6);
    const goal = cellCenter(grid, 21, 6);
    const result = planAStar(grid, start, goal, testConfig());
    expect(result.success).toBe(true);
    expect(pathHitsObstacle(grid, result.path)).toBe(false);
    expect(pathLength(result.path)).toBeGreaterThan(Math.hypot(goal.x - start.x, goal.y - start.y));
  });

  it("supports manhattan, diagonal and weighted heuristics", () => {
    const grid = openGrid();
    const start = cellCenter(grid, 2, 2);
    const goal = cellCenter(grid, 18, 10);
    for (const heuristic of ["euclidean", "manhattan", "diagonal"] as const) {
      const result = planAStar(grid, start, goal, testConfig({ heuristic, heuristicWeight: 1.4 }));
      expect(result.success).toBe(true);
    }
  });

  it("fails when the goal is occupied", () => {
    const grid = wallGrid();
    const start = cellCenter(grid, 1, 1);
    const goal = cellCenter(grid, 11, 6);
    const result = planAStar(grid, start, goal, testConfig());
    expect(result.success).toBe(false);
  });
});
