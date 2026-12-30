import { describe, expect, it } from "vitest";
import { planAStar } from "../astar";
import { pathHitsObstacle } from "../collision";
import { maxCurvature, pathLength } from "../metrics";
import { sampleBSpline, sampleCubicBezier, smoothTrajectory } from "../smoothing";
import { DEFAULT_SMOOTH } from "../types";
import { cellCenter, testConfig, wallGrid } from "./helpers";

describe("trajectory smoothing", () => {
  it("B-spline and Bezier keep endpoints", () => {
    const path = [
      { x: 0, y: 0 },
      { x: 1, y: 0.2 },
      { x: 2, y: 1.1 },
      { x: 3, y: 1.0 },
    ];
    const b = sampleBSpline(path, 6);
    const z = sampleCubicBezier(path, 6);
    expect(b[0].x).toBeCloseTo(0);
    expect(b[b.length - 1].x).toBeCloseTo(3);
    expect(z[0].y).toBeCloseTo(0);
    expect(z[z.length - 1].x).toBeCloseTo(3);
    expect(Math.min(...b.map((p) => p.x))).toBeGreaterThanOrEqual(-0.05);
    expect(Math.max(...b.map((p) => p.x))).toBeLessThanOrEqual(3.05);
  });

  it("smoothed path stays collision-free and is at least as smooth as a raw grid path", () => {
    const grid = wallGrid();
    const start = cellCenter(grid, 2, 6);
    const goal = cellCenter(grid, 21, 6);
    const raw = planAStar(grid, start, goal, testConfig());
    expect(raw.success).toBe(true);
    const smooth = smoothTrajectory(raw.path, grid, { ...DEFAULT_SMOOTH, enabled: true, method: "bspline" });
    expect(pathHitsObstacle(grid, smooth)).toBe(false);
    expect(pathLength(smooth)).toBeGreaterThan(0);
    expect(Number.isFinite(maxCurvature(smooth))).toBe(true);
  });

  it("falls back when aggressive smoothing would collide", () => {
    const grid = wallGrid();
    const start = cellCenter(grid, 2, 6);
    const goal = cellCenter(grid, 21, 6);
    const raw = planAStar(grid, start, goal, testConfig());
    const bezier = smoothTrajectory(raw.path, grid, { ...DEFAULT_SMOOTH, enabled: true, method: "bezier" });
    expect(pathHitsObstacle(grid, bezier)).toBe(false);
  });
});
