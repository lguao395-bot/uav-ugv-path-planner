import { describe, expect, it } from "vitest";
import { clearanceField } from "../clearance";
import { circleCollides, pathHitsObstacle } from "../collision";
import { planDwa } from "../dwa";
import { createUnknownGrid, applyLidarToKnown, castLidar } from "../lidar";
import { isOccupiedCell, planningGrid } from "../grid";
import { mulberry32 } from "../math";
import { generateRandomMap } from "../montecarlo";
import { planRrtStar } from "../rrtstar";
import { DEFAULT_DWA, DEFAULT_PLANNER_CONFIG } from "../types";
import { openGrid } from "./helpers";

describe("safety margins", () => {
  const radius = DEFAULT_PLANNER_CONFIG.robotRadius;

  it("keeps every point of a free inflated cell at least one robot radius from obstacles", () => {
    const rnd = mulberry32(3);
    for (let seed = 0; seed < 6; seed++) {
      const grid = generateRandomMap(seed);
      const safe = planningGrid(grid, radius, true);
      for (let i = 0; i < 1500; i++) {
        const x = rnd() * 12;
        const y = rnd() * 7;
        if (isOccupiedCell(safe, Math.floor(x / 0.25), Math.floor(y / 0.25))) continue;
        expect(circleCollides(grid, x, y, radius * 0.999)).toBe(false);
      }
    }
  });

  it("matches brute-force clearance", () => {
    const grid = generateRandomMap(12);
    const field = clearanceField(grid);
    const rnd = mulberry32(9);
    for (let i = 0; i < 1500; i++) {
      const x = 0.3 + rnd() * 11.4;
      const y = 0.3 + rnd() * 6.4;
      let best = 4;
      for (let cy = -1; cy <= grid.height; cy++) {
        for (let cx = -1; cx <= grid.width; cx++) {
          if (!isOccupiedCell(grid, cx, cy)) continue;
          const dx = Math.max(Math.abs(x - (cx + 0.5) * 0.25) - 0.125, 0);
          const dy = Math.max(Math.abs(y - (cy + 0.5) * 0.25) - 0.125, 0);
          best = Math.min(best, Math.hypot(dx, dy));
        }
      }
      expect(Math.abs(field.at(x, y) - best)).toBeLessThan(0.02);
    }
  });

  it("commands zero forward speed when every DWA arc collides", () => {
    const agent = { id: "a", pose: { x: 3, y: 2, theta: 0 }, twist: { linearV: 0.8, angularW: 0 }, radius, goal: { x: 5.5, y: 2 }, priority: 0 };
    const wall = { id: "o", x: 3.52, y: 2, vx: 0, vy: 0, radius: 0.3 };
    const result = planDwa(agent, [{ x: 3, y: 2 }, { x: 5.5, y: 2 }], openGrid(), [wall], [], DEFAULT_DWA);
    expect(result.debug.blocked).toBe(true);
    expect(result.command.linearV).toBe(0);
  });

  it("does not flicker known obstacles between identical lidar scans", () => {
    const truth = generateRandomMap(5);
    const known = createUnknownGrid(truth);
    const rnd = mulberry32(1);
    for (let i = 0; i < 40; i++) {
      const pose = { x: 0.5 + rnd() * 11, y: 0.5 + rnd() * 6 };
      if (circleCollides(truth, pose.x, pose.y, 0.01)) continue;
      const scan = castLidar(truth, pose, 5, 160);
      applyLidarToKnown(known, truth, scan);
      expect(applyLidarToKnown(known, truth, scan).newlyOccupied).toBe(0);
    }
    known.data.forEach((v, i) => v >= 0 && expect(v >= 50).toBe(truth.data[i] >= 50));
  });

  it("returns terminating, collision-free RRT* paths", () => {
    for (let seed = 0; seed < 25; seed++) {
      const grid = generateRandomMap(seed);
      const plan = planRrtStar(grid, { x: 1.3, y: 3.5 }, { x: 10.7, y: 3.5 }, { ...DEFAULT_PLANNER_CONFIG, rrt: { ...DEFAULT_PLANNER_CONFIG.rrt, seed } });
      if (plan.success) expect(pathHitsObstacle(planningGrid(grid, radius, true), plan.path)).toBe(false);
    }
  });
});
