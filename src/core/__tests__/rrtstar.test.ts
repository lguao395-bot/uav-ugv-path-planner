import { describe, expect, it } from "vitest";
import { pathHitsObstacle } from "../collision";
import { planRrtStar } from "../rrtstar";
import { cellCenter, openGrid, testConfig, wallGrid } from "./helpers";

describe("RRT*", () => {
  it("connects start and goal on an open map and records tree growth", () => {
    const grid = openGrid(28, 18, 0.25);
    const start = cellCenter(grid, 2, 2);
    const goal = cellCenter(grid, 24, 14);
    const result = planRrtStar(grid, start, goal, testConfig());
    expect(result.success).toBe(true);
    expect(result.path[0].x).toBeCloseTo(start.x, 5);
    expect(result.path[result.path.length - 1].x).toBeCloseTo(goal.x, 5);
    expect(pathHitsObstacle(grid, result.path)).toBe(false);
    expect(result.trace.steps.some((s) => s.kind === "sample")).toBe(true);
    expect(result.trace.steps.some((s) => s.kind === "tree")).toBe(true);
    expect(result.trace.samples).toBeGreaterThan(10);
  });

  it("does not cross a wall", () => {
    const grid = wallGrid();
    const start = cellCenter(grid, 2, 6);
    const goal = cellCenter(grid, 21, 6);
    const result = planRrtStar(
      grid,
      start,
      goal,
      testConfig({ rrt: { maxIterations: 1200, stepSize: 0.4, goalBias: 0.18, goalRadius: 0.4, rewireRadius: 1.1, seed: 11 } }),
    );
    expect(result.success).toBe(true);
    expect(pathHitsObstacle(grid, result.path)).toBe(false);
  });
});
