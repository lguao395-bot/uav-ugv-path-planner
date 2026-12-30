import { describe, expect, it } from "vitest";
import { createGrid, fillRect } from "../grid";
import { countCollisions, detectSpaceTimeConflicts, minInterAgentDistance, planPrioritized } from "../multiagent";
import type { AgentState } from "../types";
import { testConfig } from "./helpers";

function agent(
  id: string,
  x: number,
  y: number,
  gx: number,
  gy: number,
  priority: number,
): AgentState {
  return {
    id,
    pose: { x, y, theta: 0 },
    twist: { linearV: 0, angularW: 0 },
    radius: 0.16,
    goal: { x: gx, y: gy },
    priority,
  };
}

describe("multi-agent planning", () => {
  it("plans four crossing agents without space-time vertex conflicts", () => {
    const grid = createGrid(32, 32, 0.25);
    fillRect(grid, 0, 0, 8, 0.2);
    fillRect(grid, 0, 7.8, 8, 8);
    fillRect(grid, 0, 0, 0.2, 8);
    fillRect(grid, 7.8, 0, 8, 8);
    const agents = [
      agent("A", 1.0, 4.0, 7.0, 4.0, 0),
      agent("B", 7.0, 4.0, 1.0, 4.0, 1),
      agent("C", 4.0, 1.0, 4.0, 7.0, 2),
      agent("D", 4.0, 7.0, 4.0, 1.0, 3),
    ];
    const plan = planPrioritized(grid, agents, testConfig({ inflate: true, robotRadius: 0.12 }));
    expect(plan.success).toBe(true);
    expect(detectSpaceTimeConflicts(plan.paths)).toBe(0);
    for (const a of agents) {
      expect(plan.paths[a.id].length).toBeGreaterThan(1);
    }
  });

  it("reports inter-agent distance and collision counts", () => {
    const agents = [
      agent("A", 0, 0, 1, 0, 0),
      agent("B", 0.2, 0, 1, 1, 1),
    ];
    expect(minInterAgentDistance(agents)).toBeCloseTo(0.2);
    expect(countCollisions(agents)).toBe(1);
    agents[1].pose.x = 2;
    expect(countCollisions(agents)).toBe(0);
  });
});
