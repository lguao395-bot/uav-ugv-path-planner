import { describe, expect, it } from "vitest";
import { SimEngine } from "../../sim/engine";
import { executeActionPlan } from "../execute";
import { parseOfflineCommand } from "../offlineParser";
import { validateActionPlan } from "../validate";

describe("high-level executor", () => {
  it("executes the multi-agent demo command without issuing raw velocities from the dispatcher", () => {
    const engine = new SimEngine("warehouse");
    const plan = parseOfflineCommand("切换到多机配送模式并启动");
    const checked = validateActionPlan(plan);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    const results = executeActionPlan(checked.plan, { engine });
    expect(engine.scenario.id).toBe("intersection");
    expect(engine.agents.length).toBeGreaterThanOrEqual(4);
    expect(results.join(" ")).toContain("底层");
    expect(engine.lastCommand).toEqual({ linearV: 0, angularW: 0 });
  });

  it("replans after a central no-fly zone and can return home", () => {
    const engine = new SimEngine("warehouse");
    const zonePlan = parseOfflineCommand("在地图中央划定临时禁行区并重新规划");
    const zoneChecked = validateActionPlan(zonePlan);
    expect(zoneChecked.ok).toBe(true);
    if (!zoneChecked.ok) return;
    executeActionPlan(zoneChecked.plan, { engine });
    expect(engine.agents[0]?.path.length).toBeGreaterThan(1);

    engine.agents[0].pose.x = 4;
    engine.agents[0].pose.y = 1.2;
    const rtl = parseOfflineCommand("全员暂停 / 触发离线安全返航");
    const rtlChecked = validateActionPlan(rtl);
    expect(rtlChecked.ok).toBe(true);
    if (!rtlChecked.ok) return;
    executeActionPlan(rtlChecked.plan, { engine });
    expect(engine.agents[0]?.goal.x).toBeCloseTo(engine.start.x, 5);
    expect(engine.agents[0]?.goal.y).toBeCloseTo(engine.start.y, 5);
    expect(engine.phase).toBe("running");
  });

  it("adds a no-fly zone on the current map", () => {
    const engine = new SimEngine("warehouse");
    const before = engine.mapForPlanning().data.reduce((n, v) => n + (v >= 50 ? 1 : 0), 0);
    executeActionPlan(
      {
        summary: "zone",
        actions: [{ type: "add_no_fly_zone", x: 8.8, y: 5.2, width: 2.4, height: 1.8, ceilingM: 18 }],
      },
      { engine },
    );
    const after = engine.mapForPlanning().data.reduce((n, v) => n + (v >= 50 ? 1 : 0), 0);
    expect(after).toBeGreaterThan(before);
    expect(engine.noFlyZones[0].ceilingM).toBe(18);
  });

  it("carries the no-fly ceiling from Chinese text through validation", () => {
    const checked = validateActionPlan(parseOfflineCommand("在地图中央划定禁飞区，升限 20 米"));
    expect(checked.ok && checked.plan.actions[0]).toMatchObject({ type: "add_no_fly_zone", ceilingM: 20 });
    const bad = validateActionPlan({ actions: [{ type: "add_no_fly_zone", x: 5, y: 5, width: 1, height: 1, ceilingM: -3 }] });
    expect(bad.ok).toBe(false);
  });

  it("understands planner names and generic comparisons offline", () => {
    expect(parseOfflineCommand("切换到动态障碍场景，用 JPS 规划并启动")?.actions[1]).toMatchObject({ global: "jps", local: "dwa" });
    expect(parseOfflineCommand("用 Theta* 规划")?.actions).toEqual([{ type: "set_planners", global: "thetastar" }, { type: "start_sim" }]);
    expect(parseOfflineCommand("对比所有算法")?.actions).toEqual([{ type: "run_benchmark" }]);
    expect(parseOfflineCommand("开启 U 型陷阱对比 APF 和 DWA")?.actions[0]).toMatchObject({ preset: "utrap" });
    expect(parseOfflineCommand("对比 A* 和 RRT* 哪种路线更短")?.actions).toEqual([{ type: "run_benchmark" }]);
  });
});
