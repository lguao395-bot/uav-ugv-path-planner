import { describe, expect, it } from "vitest";
import { circleCollides } from "../../core/collision";
import type { GlobalPlannerKind } from "../../core/types";
import { SimEngine } from "../engine";

function run(engine: SimEngine, limit = 90, dt = 1 / 60): number {
  let worstStep = 0;
  while (engine.phase === "running" && engine.simTime < limit) {
    const before = engine.agents.map((a) => ({ ...a.pose }));
    const t = engine.simTime;
    engine.tick(dt);
    engine.agents.forEach((a, i) => {
      worstStep = Math.max(worstStep, Math.hypot(a.pose.x - before[i].x, a.pose.y - before[i].y) / Math.max(engine.simTime - t, 1e-6));
      expect(circleCollides(engine.truthGrid, a.pose.x, a.pose.y, a.radius * 0.98)).toBe(false);
    });
  }
  return worstStep;
}

describe("closed-loop arrival without fallback controllers", () => {
  const cases: Array<[string, GlobalPlannerKind]> = [
    ...["warehouse", "utrap", "dynamic"].flatMap((s) => (["astar", "thetastar", "jps", "rrtstar"] as const).map((g): [string, GlobalPlannerKind] => [s, g])),
    ["intersection", "astar"],
  ];
  it.each(cases)("%s with %s arrives collision-free within speed limits", (scenario, planner) => {
    const engine = new SimEngine(scenario);
    engine.setGlobalPlanner(planner);
    engine.plan(false);
    engine.play();
    const speed = run(engine);
    expect(engine.phase).toBe("arrived");
    expect(engine.collisions).toBe(0);
    expect(speed).toBeLessThanOrEqual(engine.config.dwa.maxV + 1e-6);
  });

  it("explores unknown maps and still arrives", () => {
    for (const scenario of ["warehouse", "utrap"]) {
      const engine = new SimEngine(scenario);
      engine.setExploration(true);
      engine.plan(false);
      engine.play();
      run(engine, 120);
      expect(engine.phase).toBe("arrived");
      expect(engine.replanCount).toBeGreaterThan(0);
    }
  }, 30000);
});

describe("engine honesty and state", () => {
  it("does not change the tracked path when raw overlay is toggled", () => {
    const pose = (show: boolean) => {
      const engine = new SimEngine("warehouse");
      engine.showRawPath = show;
      engine.plan(false);
      engine.play();
      for (let i = 0; i < 300; i++) engine.tick(1 / 60);
      return engine.agents[0].pose;
    };
    expect(pose(true)).toEqual(pose(false));
  });

  it("refuses to run without a path instead of driving at the goal", () => {
    const engine = new SimEngine("warehouse");
    engine.setGoal(3.2, 3.2);
    engine.plan(false);
    engine.play();
    for (let i = 0; i < 60; i++) engine.tick(1 / 60);
    expect(engine.phase).not.toBe("running");
    expect(engine.agents[0].pose.x).toBe(engine.start.x);
    expect(engine.statusText).toContain("终点位于障碍物");
  });

  it("stops when walled in and reports no speed", () => {
    const engine = new SimEngine("utrap");
    engine.plan(false);
    engine.play();
    for (let i = 0; i < 120; i++) engine.tick(1 / 60);
    const { x, y } = engine.agents[0].pose;
    for (let a = 0; a < 64; a++) engine.paint(x + Math.cos((a / 32) * Math.PI) * 0.8, y + Math.sin((a / 32) * Math.PI) * 0.8, true, 0.3);
    engine.phase = "running";
    run(engine, 60);
    expect(engine.phase).toBe("paused");
    expect(engine.lastCommand).toEqual({ linearV: 0, angularW: 0 });
    expect(Math.hypot(engine.agents[0].pose.x - x, engine.agents[0].pose.y - y)).toBeLessThan(0.8);
  });

  it("applies no-fly ceilings per aircraft", () => {
    const engine = new SimEngine("intersection");
    engine.setMode("uav");
    engine.addNoFlyZone(9, 5.4, 2, 1.2, 20);
    const occupied = (i: number) => engine.mapForPlanning(engine.agents[i]).data.reduce((n, v) => n + (v >= 50 ? 1 : 0), 0);
    expect(engine.agents.map((a) => a.altitude)).toEqual([15, 25, 35, 15, 25, 35]);
    expect(occupied(0)).toBeGreaterThan(occupied(1));
    expect(occupied(1)).toBe(occupied(2));
  });

  it("keeps telemetry and the mission goal through RTL", () => {
    const engine = new SimEngine("warehouse");
    const goal = { ...engine.goal };
    engine.plan(false);
    engine.play();
    for (let i = 0; i < 600; i++) engine.tick(1 / 60);
    const elapsed = engine.simTime;
    engine.triggerRtl();
    expect(engine.simTime).toBe(elapsed);
    expect(engine.goal).toEqual(goal);
    run(engine);
    expect(engine.phase).toBe("arrived");
    expect(Math.hypot(engine.agents[0].pose.x - engine.start.x, engine.agents[0].pose.y - engine.start.y)).toBeLessThan(0.45);
    engine.plan(false);
    expect(engine.agents[0].goal).toEqual(goal);
  });

  it("does not claim RTL when home is unreachable", () => {
    const engine = new SimEngine("warehouse");
    engine.plan(false);
    engine.play();
    for (let i = 0; i < 600; i++) engine.tick(1 / 60);
    for (let y = 0; y < 12; y += 0.2) engine.paint(3, y, true, 0.3);
    engine.agents[0].pose = { x: 5.2, y: 3, theta: 0 };
    engine.triggerRtl();
    expect(engine.phase).toBe("paused");
    expect(engine.statusText).toContain("返航规划失败");
  });

  it("lands instead of flying on an empty battery", () => {
    const engine = new SimEngine("warehouse");
    engine.setMode("uav");
    engine.plan(false);
    engine.play();
    engine.battery = { percent: 0.001, threshold: 20, rtlTriggered: true };
    for (let i = 0; i < 20; i++) engine.tick(1 / 60);
    expect(engine.phase).toBe("paused");
    engine.play();
    expect(engine.phase).toBe("paused");
  });

  it("replans when planner settings change mid-mission", () => {
    const engine = new SimEngine("warehouse");
    engine.plan(false);
    engine.play();
    for (let i = 0; i < 200; i++) engine.tick(1 / 60);
    const before = engine.agents[0].path;
    engine.setGlobalPlanner("thetastar");
    expect(engine.phase).toBe("running");
    expect(engine.agents[0].path).not.toBe(before);
    expect(engine.traces[0].algorithm).toBe("Theta*");
  });

  it("exports unexplored cells as unknown", () => {
    const engine = new SimEngine("warehouse");
    engine.setExploration(true);
    expect(engine.mapForExport().data.includes(-1)).toBe(true);
  });
});
