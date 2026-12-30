import { describe, expect, it } from "vitest";
import { parseOfflineCommand, QUICK_COMMANDS } from "../offlineParser";
import { validateActionPlan } from "../validate";

describe("offline Chinese command parser", () => {
  it("maps every interview quick command to a validated allowlist plan", () => {
    for (const command of QUICK_COMMANDS) {
      const plan = parseOfflineCommand(command);
      expect(plan).not.toBeNull();
      const checked = validateActionPlan(plan);
      expect(checked.ok).toBe(true);
    }
  });

  it("switches to multi-agent delivery and starts", () => {
    const plan = parseOfflineCommand("切换到多机配送模式并启动");
    expect(plan?.actions.map((a) => a.type)).toEqual(["switch_preset", "start_sim"]);
    expect(plan?.actions[0]).toMatchObject({ type: "switch_preset", preset: "intersection" });
  });

  it("adds a central no-fly zone and replans", () => {
    const plan = parseOfflineCommand("在地图中央划定临时禁行区并重新规划");
    expect(plan?.actions[0]?.type).toBe("add_no_fly_zone");
    expect(plan?.actions.some((a) => a.type === "start_sim")).toBe(true);
  });

  it("runs a benchmark when comparing A* and RRT*", () => {
    const plan = parseOfflineCommand("对比 A* 和 RRT* 哪种路线更短");
    expect(plan?.actions).toEqual([{ type: "run_benchmark" }]);
  });

  it("loads the U-trap and selects APF for the comparison demo", () => {
    const plan = parseOfflineCommand("开启 U 型陷阱对比 APF 和 DWA");
    expect(plan?.actions[0]).toMatchObject({ type: "switch_preset", preset: "utrap" });
    expect(plan?.actions.some((a) => a.type === "set_planners")).toBe(true);
  });

  it("handles pause and offline RTL", () => {
    expect(parseOfflineCommand("全员暂停")?.actions).toEqual([{ type: "pause_sim" }]);
    expect(parseOfflineCommand("触发离线安全返航")?.actions).toEqual([{ type: "trigger_rtl" }]);
    expect(parseOfflineCommand("全员暂停 / 触发离线安全返航")?.actions).toEqual([
      { type: "pause_sim" },
      { type: "trigger_rtl" },
    ]);
  });

  it("returns null for unrelated chatter", () => {
    expect(parseOfflineCommand("今天天气怎么样")).toBeNull();
  });
});
