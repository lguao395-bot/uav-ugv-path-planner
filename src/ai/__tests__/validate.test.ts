import { describe, expect, it } from "vitest";
import { validateActionPlan } from "../validate";

describe("JSON action validator", () => {
  it("accepts a legal high-level plan", () => {
    const result = validateActionPlan({
      summary: "切换多机并启动",
      actions: [
        { type: "switch_preset", preset: "intersection" },
        { type: "start_sim" },
      ],
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.plan.actions).toHaveLength(2);
  });

  it("parses fenced JSON text from a model", () => {
    const result = validateActionPlan('```json\n{"summary":"暂停","actions":[{"type":"pause_sim"}]}\n```');
    expect(result.ok).toBe(true);
  });

  it("rejects unknown action types", () => {
    const result = validateActionPlan({
      summary: "bad",
      actions: [{ type: "set_cmd_vel", linearV: 1 }],
    });
    expect(result.ok).toBe(false);
  });

  it("rejects low-level steering fields even on allowed actions", () => {
    const result = validateActionPlan({
      summary: "bad",
      actions: [{ type: "start_sim", linearV: 0.8, angularW: 0.2 }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("底层");
  });

  it("rejects oversized no-fly zones and empty action lists", () => {
    expect(validateActionPlan({ actions: [] }).ok).toBe(false);
    expect(
      validateActionPlan({
        actions: [{ type: "add_no_fly_zone", x: 4, y: 4, width: 20, height: 2 }],
      }).ok,
    ).toBe(false);
  });

  it("rejects illegal planner names", () => {
    const result = validateActionPlan({
      actions: [{ type: "set_planners", global: "dijkstra", local: "dwa" }],
    });
    expect(result.ok).toBe(false);
  });

  it("clamps a no-fly zone so it stays inside the map", () => {
    const result = validateActionPlan({
      actions: [{ type: "add_no_fly_zone", x: 18.8, y: 10.8, width: 2.4, height: 1.8 }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const zone = result.plan.actions[0];
    expect(zone.type).toBe("add_no_fly_zone");
    if (zone.type !== "add_no_fly_zone") return;
    expect(zone.x + zone.width).toBeLessThanOrEqual(19.6);
    expect(zone.y + zone.height).toBeLessThanOrEqual(11.6);
  });
});
