import { describe, expect, it } from "vitest";
import { UNKNOWN } from "../../core/grid";
import { pathHitsKnownObstacle } from "../../core/lidar";
import { SimEngine } from "../engine";

describe("engine v2 exploration and rtl", () => {
  it("starts exploration with unknown fog and reveals cells by lidar", () => {
    const engine = new SimEngine("warehouse");
    engine.setExploration(true);
    expect(engine.exploration).toBe(true);
    expect([...engine.grid.data].some((v) => v === UNKNOWN)).toBe(true);
    expect(engine.lidarScan?.rays.length).toBeGreaterThan(20);
    expect([...engine.grid.data].some((v) => v >= 0)).toBe(true);
  });

  it("replans when newly discovered obstacles block the current path", () => {
    const engine = new SimEngine("warehouse");
    engine.setExploration(true);
    engine.plan(false);
    expect(engine.agents[0].path.length).toBeGreaterThan(1);
    const mid = engine.agents[0].path[Math.floor(engine.agents[0].path.length / 2)];
    engine.paint(mid.x, mid.y, true, 0.7);
    engine.agents[0].pose.x = mid.x;
    engine.agents[0].pose.y = mid.y;
    engine.lidarRange = 3;
    engine.scanLidar();
    expect([...engine.grid.data].some((v) => v >= 50)).toBe(true);
    expect(pathHitsKnownObstacle(engine.grid, engine.agents[0].path)).toBe(true);
    const before = engine.replanCount;
    engine.replanFromCurrent();
    expect(engine.replanCount).toBeGreaterThan(before);
  });

  it("auto-triggers RTL when UAV battery drops through the threshold", () => {
    const engine = new SimEngine("warehouse");
    engine.setMode("uav");
    engine.plan(false);
    engine.play();
    engine.battery.percent = 19.5;
    engine.battery.threshold = 20;
    engine.tick(0.05);
    expect(engine.battery.rtlTriggered).toBe(true);
    expect(engine.rtlAlert).toMatch(/自动返航/);
    expect(engine.agents[0].goal.x).toBeCloseTo(engine.start.x, 5);
  });
});
