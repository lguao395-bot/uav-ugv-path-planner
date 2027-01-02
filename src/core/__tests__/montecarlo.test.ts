import { describe, expect, it } from "vitest";
import { generateRandomMap, meanStd, runMonteCarlo, runMonteCarloAsync, type MonteCarloReport } from "../montecarlo";
import { DEFAULT_PLANNER_CONFIG } from "../types";

describe("monte carlo batch runner", () => {
  it("computes mean and population standard deviation", () => {
    const stats = meanStd([2, 4, 4, 4, 5, 5, 7, 9]);
    expect(stats.mean).toBeCloseTo(5, 6);
    expect(stats.std).toBeCloseTo(2, 6);
  });

  it("builds seedable random maps with a free start and goal corridor", () => {
    const a = generateRandomMap(2026);
    const b = generateRandomMap(2026);
    const c = generateRandomMap(2027);
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
    expect(Array.from(a.data)).not.toEqual(Array.from(c.data));
    expect(a.width).toBe(48);
    expect(a.height).toBe(28);
  });

  it("runs 20 random maps across A*, Theta*, JPS and RRT*", () => {
    const report = runMonteCarlo(2026, 20);
    expect(report.maps).toBe(20);
    expect(report.samples).toHaveLength(80);
    expect(report.rows.map((row) => row.algorithm)).toEqual(["A*", "Theta*", "JPS", "RRT*"]);
    for (const row of report.rows) {
      expect(row.trials).toBe(20);
      expect(row.successRate).toBeGreaterThanOrEqual(0);
      expect(row.successRate).toBeLessThanOrEqual(1);
      expect(row.computeTimeMs.mean).toBeGreaterThanOrEqual(0);
      expect(row.computeTimeMs.std).toBeGreaterThanOrEqual(0);
      expect(row.expandedNodes.mean).toBeGreaterThanOrEqual(0);
    }
    const again = runMonteCarlo(2026, 20);
    expect(again.rows.map((row) => row.successRate)).toEqual(report.rows.map((row) => row.successRate));
    const lengths = report.samples.filter((s) => s.algorithm === "A*" && s.success).map((s) => s.pathLength);
    expect(new Set(lengths.map((v) => v.toFixed(2))).size).toBeGreaterThan(1);
    expect(report.rows.find((row) => row.algorithm === "A*")?.successRate).toBeGreaterThan(0.7);
  }, 60000);

  it("honours the configured RRT* iteration budget instead of capping it", () => {
    const withBudget = (maxIterations: number) => ({ ...DEFAULT_PLANNER_CONFIG, rrt: { ...DEFAULT_PLANNER_CONFIG.rrt, maxIterations } });
    const nodes = (n: number) => runMonteCarlo(7, 4, withBudget(n)).rows.find((r) => r.algorithm === "RRT*")!.expandedNodes.mean;
    expect(nodes(1500)).toBeGreaterThan(nodes(420) * 1.5);
  });

  it("gives identical results through the async runner", async () => {
    const strip = (r: MonteCarloReport) => r.samples.map((s) => ({ ...s, computeTimeMs: 0 }));
    const progress: number[] = [];
    const report = await runMonteCarloAsync(11, 3, DEFAULT_PLANNER_CONFIG, (done) => progress.push(done));
    expect(progress).toEqual([1, 2, 3]);
    expect(strip(report)).toEqual(strip(runMonteCarlo(11, 3)));
  });
});
