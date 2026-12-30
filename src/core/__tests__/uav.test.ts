import { describe, expect, it } from "vitest";
import {
  altitudeLayer,
  applyWindDrift,
  compensateWind,
  drainBattery,
  shouldAutoRtl,
  UAV_ALTITUDE_LAYERS,
  zoneBlocksAltitude,
} from "../uav";

describe("uav constraints", () => {
  it("assigns repeating 15/25/35 m altitude layers", () => {
    expect(UAV_ALTITUDE_LAYERS).toEqual([15, 25, 35]);
    expect(altitudeLayer(0)).toBe(15);
    expect(altitudeLayer(1)).toBe(25);
    expect(altitudeLayer(2)).toBe(35);
    expect(altitudeLayer(3)).toBe(15);
  });

  it("applies residual wind drift after controller compensation", () => {
    const pose = { x: 2, y: 2, theta: 0 };
    const drifted = applyWindDrift(pose, { linearV: 0.8, angularW: 0 }, { speed: 2, directionDeg: 0 }, 0.5, 0.72);
    expect(drifted.pose.x).toBeGreaterThan(pose.x);
    expect(drifted.residual.x).toBeCloseTo(2 * 0.28, 5);
    const compensated = compensateWind({ linearV: 0.8, angularW: 0.1 }, 0, { speed: 2, directionDeg: 0 });
    expect(compensated.linearV).toBeLessThan(0.8);
  });

  it("drains battery faster with speed and wind, then triggers RTL at the threshold", () => {
    const start = { percent: 21, threshold: 20, rtlTriggered: false };
    const calm = drainBattery(start, 0.2, 0.4, 0, 0.2);
    const windy = drainBattery(start, 0.2, 0.4, 3, 0.2);
    expect(windy.percent).toBeLessThan(calm.percent);
    expect(shouldAutoRtl(calm)).toBe(false);
    const low = drainBattery({ percent: 20.05, threshold: 20, rtlTriggered: false }, 1.2, 0.9, 2, 0.4);
    expect(low.percent).toBeLessThanOrEqual(20);
    expect(shouldAutoRtl(low)).toBe(true);
    expect(shouldAutoRtl({ ...low, rtlTriggered: true })).toBe(false);
  });

  it("blocks no-fly zones only at or below the altitude ceiling", () => {
    const zone = { id: "nfz-1", x: 1, y: 1, width: 2, height: 2, ceilingM: 30 };
    expect(zoneBlocksAltitude(zone, 25)).toBe(true);
    expect(zoneBlocksAltitude(zone, 35)).toBe(false);
  });
});
