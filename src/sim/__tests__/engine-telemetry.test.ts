import { describe, expect, it } from "vitest";
import { SimEngine } from "../engine";

describe("engine telemetry", () => {
  it("clears /cmd_vel while a new search is animating", () => {
    const engine = new SimEngine("warehouse");
    engine.plan(false);
    engine.play();
    engine.tick(0.2);
    expect(engine.lastCommand.linearV).toBeGreaterThan(0);

    engine.plan(true);
    expect(engine.phase).toBe("searching");
    expect(engine.simTime).toBe(0);
    expect(engine.lastCommand).toEqual({ linearV: 0, angularW: 0 });
  });

  it("clears /cmd_vel when playback is paused", () => {
    const engine = new SimEngine("warehouse");
    engine.plan(false);
    engine.play();
    engine.tick(0.2);
    engine.pause();
    expect(engine.phase).toBe("paused");
    expect(engine.lastCommand).toEqual({ linearV: 0, angularW: 0 });
  });
});
