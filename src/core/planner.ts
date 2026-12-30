import { planApf } from "./apf";
import { planAStar } from "./astar";
import { planningGrid } from "./grid";
import { planDwa } from "./dwa";
import { planJps } from "./jps";
import { metricsFromPlan } from "./metrics";
import { planRrtStar } from "./rrtstar";
import { smoothTrajectory } from "./smoothing";
import { planThetaStar } from "./thetastar";
import type {
  AgentState,
  BenchmarkMetrics,
  DynamicObstacle,
  GlobalPlannerKind,
  LocalPlanResult,
  LocalPlannerKind,
  OccupancyGrid,
  PlanResult,
  PlannerConfig,
  Pose2D,
  Waypoint,
} from "./types";

export function planGlobal(
  kind: GlobalPlannerKind,
  grid: OccupancyGrid,
  start: Pose2D | { x: number; y: number },
  goal: { x: number; y: number },
  config: PlannerConfig,
): PlanResult {
  if (kind === "thetastar") return planThetaStar(grid, start, goal, config);
  if (kind === "jps") return planJps(grid, start, goal, config);
  if (kind === "rrtstar") return planRrtStar(grid, start, goal, config);
  return planAStar(grid, start, goal, config);
}

export function planAndSmooth(
  kind: GlobalPlannerKind,
  grid: OccupancyGrid,
  start: Pose2D | { x: number; y: number },
  goal: { x: number; y: number },
  config: PlannerConfig,
  smooth: boolean,
): { raw: PlanResult; path: Waypoint[]; metrics: BenchmarkMetrics } {
  const raw = planGlobal(kind, grid, start, goal, config);
  const safeGrid = planningGrid(grid, config.robotRadius, config.inflate);
  const path = smooth && raw.success ? smoothTrajectory(raw.path, safeGrid, { ...config.smooth, enabled: true }) : raw.path;
  const metrics = metricsFromPlan(
    `${labelOf(kind)}${smooth ? " + 平滑" : ""}`,
    grid,
    path,
    raw.trace,
    smooth,
  );
  return { raw, path, metrics };
}

export function planLocal(
  kind: LocalPlannerKind,
  agent: AgentState,
  path: Waypoint[],
  grid: OccupancyGrid,
  obstacles: DynamicObstacle[],
  others: AgentState[],
  config: PlannerConfig,
): LocalPlanResult {
  if (kind === "apf") return planApf(agent, grid, obstacles, others, config.apf);
  if (kind === "none") {
    return {
      command: { linearV: 0, angularW: 0 },
      debug: { planner: "none", arcs: [], forces: [], blocked: false, stuck: false, lookahead: null },
    };
  }
  return planDwa(agent, path, grid, obstacles, others, config.dwa);
}

export function labelOf(kind: GlobalPlannerKind): string {
  if (kind === "thetastar") return "Theta*";
  if (kind === "jps") return "JPS";
  if (kind === "rrtstar") return "RRT*";
  return "A*";
}
