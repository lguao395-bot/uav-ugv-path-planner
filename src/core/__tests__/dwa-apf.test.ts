import { describe, expect, it } from "vitest";
import { computeApfForces, planApf } from "../apf";
import { planDwa, scoreTrajectory } from "../dwa";
import { DEFAULT_APF, DEFAULT_DWA, type AgentState, type TrajectoryArc } from "../types";
import { cellCenter, openGrid, uTrapGrid } from "./helpers";

function agentAt(x: number, y: number, theta: number, goal: { x: number; y: number }): AgentState {
  return {
    id: "ugv-1",
    pose: { x, y, theta },
    twist: { linearV: 0.2, angularW: 0 },
    radius: 0.18,
    goal,
    priority: 0,
  };
}

describe("DWA", () => {
  it("scores a collision-free fast heading-aligned arc higher", () => {
    const good: TrajectoryArc = {
      v: 1,
      w: 0,
      points: [],
      score: 0,
      heading: 0.95,
      clearance: 0.9,
      velocity: 0.9,
      pathAlign: 0.8,
      collision: false,
      winner: false,
    };
    const bad: TrajectoryArc = { ...good, heading: 0.2, clearance: 0.1, velocity: 0.1, collision: false };
    const hit: TrajectoryArc = { ...good, collision: true };
    expect(scoreTrajectory(good, DEFAULT_DWA)).toBeGreaterThan(scoreTrajectory(bad, DEFAULT_DWA));
    expect(scoreTrajectory(hit, DEFAULT_DWA)).toBeLessThan(0);
  });

  it("selects a forward command toward a clear lookahead and marks a winner arc", () => {
    const grid = openGrid();
    const start = cellCenter(grid, 3, 8);
    const goal = cellCenter(grid, 20, 8);
    const agent = agentAt(start.x, start.y, 0, goal);
    const path = [start, goal];
    const result = planDwa(agent, path, grid, [], [], DEFAULT_DWA);
    expect(result.debug.arcs.length).toBeGreaterThan(10);
    expect(result.debug.arcs.some((a) => a.winner)).toBe(true);
    expect(result.command.linearV).toBeGreaterThan(0);
    expect(result.debug.blocked).toBe(false);
  });

  it("avoids a dynamic obstacle sitting on the path", () => {
    const grid = openGrid();
    const start = cellCenter(grid, 4, 8);
    const goal = cellCenter(grid, 20, 8);
    const agent = agentAt(start.x, start.y, 0, goal);
    const obstacle = { id: "m1", x: start.x + 0.7, y: start.y, vx: 0, vy: 0, radius: 0.28 };
    const result = planDwa(agent, [start, goal], grid, [obstacle], [], DEFAULT_DWA);
    const winner = result.debug.arcs.find((a) => a.winner);
    expect(winner).toBeTruthy();
    expect(winner?.collision).toBe(false);
  });
});

describe("APF", () => {
  it("attractive force points toward the goal on an empty map", () => {
    const grid = openGrid();
    const start = cellCenter(grid, 3, 8);
    const goal = cellCenter(grid, 18, 8);
    const agent = agentAt(start.x, start.y, 0, goal);
    const { fx, fy, vectors } = computeApfForces(agent, grid, [], [], DEFAULT_APF);
    expect(fx).toBeGreaterThan(0);
    expect(Math.abs(fy)).toBeLessThan(0.4);
    expect(vectors.some((v) => v.kind === "attractive")).toBe(true);
  });

  it("repulsive force pushes away from a nearby obstacle", () => {
    const grid = openGrid();
    const start = cellCenter(grid, 8, 8);
    const agent = agentAt(start.x, start.y, 0, { x: start.x + 3, y: start.y });
    const obstacle = { id: "o", x: start.x + 0.45, y: start.y, vx: 0, vy: 0, radius: 0.2 };
    const { vectors } = computeApfForces(agent, grid, [obstacle], [], DEFAULT_APF);
    const rep = vectors.find((v) => v.kind === "repulsive");
    expect(rep).toBeTruthy();
    expect(rep!.fx).toBeLessThan(0);
  });

  it("can report a local-minimum style stall near a U-trap", () => {
    const grid = uTrapGrid();
    const inside = cellCenter(grid, 12, 6);
    const goal = cellCenter(grid, 20, 6);
    const agent = agentAt(inside.x, inside.y, 0, goal);
    const result = planApf(agent, grid, [], [], { ...DEFAULT_APF, influenceRadius: 1.8, repulsiveGain: 2.6 });
    expect(result.debug.forces.length).toBeGreaterThan(0);
    expect(result.command.linearV).toBeGreaterThanOrEqual(0);
  });
});
