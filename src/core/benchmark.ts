import { planAndSmooth } from "./planner";
import type {
  BenchmarkMetrics,
  GlobalPlannerKind,
  OccupancyGrid,
  PlannerConfig,
  Pose2D,
} from "./types";

export interface BenchmarkRow extends BenchmarkMetrics {
  rawPath: Array<{ x: number; y: number }>;
}

export function runBenchmark(
  grid: OccupancyGrid,
  start: Pose2D | { x: number; y: number },
  goal: { x: number; y: number },
  config: PlannerConfig,
): BenchmarkRow[] {
  const kinds: GlobalPlannerKind[] = ["astar", "thetastar", "jps", "rrtstar"];
  const rows: BenchmarkRow[] = [];
  for (const kind of kinds) {
    for (const smoothed of [false, true]) {
      const trials = kind === "rrtstar" ? 4 : 1;
      let successCount = 0;
      let last = planAndSmooth(kind, grid, start, goal, config, smoothed);
      for (let i = 0; i < trials; i++) {
        const cfg =
          kind === "rrtstar"
            ? { ...config, rrt: { ...config.rrt, seed: config.rrt.seed + i * 17 } }
            : config;
        const result = planAndSmooth(kind, grid, start, goal, cfg, smoothed);
        if (result.raw.success) successCount += 1;
        if (i === 0) last = result;
      }
      rows.push({
        ...last.metrics,
        successRate: successCount / trials,
        rawPath: last.path,
      });
    }
  }
  return rows;
}
