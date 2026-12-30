/**
 * ROS 2 风格数据契约（无 UI 依赖）。
 *
 * 对照真机话题：
 * - OccupancyGrid  ↔  nav_msgs/msg/OccupancyGrid   (/map)
 * - Pose2D         ↔  geometry_msgs/msg/Pose2D     (/odom 平面投影)
 * - VelocityCommand↔  geometry_msgs/msg/Twist      (/cmd_vel: linear.x, angular.z)
 * - Waypoint[]     ↔  nav_msgs/msg/Path
 */

export interface Pose2D {
  x: number;
  y: number;
  theta: number;
}

export interface OccupancyGrid {
  /** 坐标系，真机上通常为 "map" */
  frameId: string;
  width: number;
  height: number;
  /** 米 / 格，对应 OccupancyGrid.info.resolution */
  resolution: number;
  origin: Pose2D;
  /**
   * 行优先，长度 width*height。
   * 约定：gy = 0 为世界坐标 y 最小一侧。
   * 0 自由，100 占据，-1 未知（规划时视为占据）。
   */
  data: Int8Array;
}

export interface Twist2D {
  linearV: number;
  angularW: number;
}

/** 对应 geometry_msgs/Twist 的平面分量，可直接填 /cmd_vel */
export interface VelocityCommand {
  linearV: number;
  angularW: number;
}

export interface AgentState {
  id: string;
  pose: Pose2D;
  twist: Twist2D;
  radius: number;
  goal: { x: number; y: number };
  priority: number;
}

export interface DynamicObstacle {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  /** 巡逻端点；存在时仿真按往返运动更新 */
  patrolAx?: number;
  patrolAy?: number;
  patrolBx?: number;
  patrolBy?: number;
  speed?: number;
  /** +1 朝 B，-1 朝 A */
  patrolDir?: 1 | -1;
}

export interface Waypoint {
  x: number;
  y: number;
  theta?: number;
  t?: number;
}

export type HeuristicKind = "euclidean" | "manhattan" | "diagonal";
export type GlobalPlannerKind = "astar" | "thetastar" | "jps" | "rrtstar";
export type LocalPlannerKind = "dwa" | "apf" | "none";
export type VehicleMode = "ugv" | "uav";

export interface DwaConfig {
  maxV: number;
  minV: number;
  maxW: number;
  maxAccV: number;
  maxAccW: number;
  vSamples: number;
  wSamples: number;
  predictTime: number;
  dt: number;
  headingWeight: number;
  clearanceWeight: number;
  velocityWeight: number;
  pathWeight: number;
  goalTolerance: number;
}

export interface ApfConfig {
  attractiveGain: number;
  repulsiveGain: number;
  influenceRadius: number;
  maxV: number;
  maxW: number;
  headingGain: number;
}

export interface SmoothConfig {
  enabled: boolean;
  method: "bspline" | "bezier";
  samplesPerSegment: number;
  collisionStep: number;
}

export interface RrtConfig {
  maxIterations: number;
  stepSize: number;
  goalBias: number;
  goalRadius: number;
  rewireRadius: number;
  seed: number;
}

export interface PlannerConfig {
  heuristic: HeuristicKind;
  heuristicWeight: number;
  allowDiagonal: boolean;
  robotRadius: number;
  inflate: boolean;
  dwa: DwaConfig;
  apf: ApfConfig;
  smooth: SmoothConfig;
  rrt: RrtConfig;
}

export type SearchStepKind =
  | "open"
  | "closed"
  | "path"
  | "sample"
  | "tree"
  | "rewire"
  | "jump";

export interface SearchStep {
  kind: SearchStepKind;
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  g?: number;
  h?: number;
  f?: number;
}

export interface SearchTrace {
  algorithm: string;
  steps: SearchStep[];
  path: Waypoint[];
  expanded: number;
  samples: number;
  success: boolean;
  computeTimeMs: number;
}

export interface PlanResult {
  path: Waypoint[];
  trace: SearchTrace;
  success: boolean;
}

export interface TrajectoryArc {
  v: number;
  w: number;
  points: Array<{ x: number; y: number; theta: number }>;
  score: number;
  heading: number;
  clearance: number;
  velocity: number;
  pathAlign: number;
  collision: boolean;
  winner: boolean;
}

export interface ForceVector {
  x: number;
  y: number;
  fx: number;
  fy: number;
  kind: "attractive" | "repulsive" | "total";
}

export interface LocalPlanDebug {
  planner: LocalPlannerKind;
  arcs: TrajectoryArc[];
  forces: ForceVector[];
  blocked: boolean;
  stuck: boolean;
  lookahead: { x: number; y: number } | null;
}

export interface LocalPlanResult {
  command: VelocityCommand;
  debug: LocalPlanDebug;
}

export interface BenchmarkMetrics {
  algorithm: string;
  success: boolean;
  pathLength: number;
  computeTimeMs: number;
  expandedNodes: number;
  samples: number;
  maxCurvature: number;
  minClearance: number;
  successRate: number;
  smoothed: boolean;
}

export interface Cell {
  cx: number;
  cy: number;
}

export const DEFAULT_DWA: DwaConfig = {
  maxV: 1.2,
  minV: 0,
  maxW: 1.8,
  maxAccV: 1.6,
  maxAccW: 3.2,
  vSamples: 8,
  wSamples: 15,
  predictTime: 1.4,
  dt: 0.1,
  headingWeight: 0.24,
  clearanceWeight: 0.26,
  velocityWeight: 0.28,
  pathWeight: 0.22,
  goalTolerance: 0.28,
};

export const DEFAULT_APF: ApfConfig = {
  attractiveGain: 1.8,
  repulsiveGain: 2.4,
  influenceRadius: 1.8,
  maxV: 1.0,
  maxW: 1.8,
  headingGain: 2.4,
};

export const DEFAULT_SMOOTH: SmoothConfig = {
  enabled: true,
  method: "bspline",
  samplesPerSegment: 8,
  collisionStep: 0.08,
};

export const DEFAULT_RRT: RrtConfig = {
  maxIterations: 900,
  stepSize: 0.7,
  goalBias: 0.12,
  goalRadius: 0.55,
  rewireRadius: 1.4,
  seed: 42,
};

export const DEFAULT_PLANNER_CONFIG: PlannerConfig = {
  heuristic: "euclidean",
  heuristicWeight: 1,
  allowDiagonal: true,
  robotRadius: 0.22,
  inflate: true,
  dwa: DEFAULT_DWA,
  apf: DEFAULT_APF,
  smooth: DEFAULT_SMOOTH,
  rrt: DEFAULT_RRT,
};
