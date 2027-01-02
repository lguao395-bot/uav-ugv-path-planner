import { circleCollides, clearanceAt, pointOccupied } from "../core/collision";
import { cloneGrid, fillRect, isOccupiedCell, paintDisk, planningGrid, worldToCell, worldHeight, worldWidth } from "../core/grid";
import { applyLidarToKnown, castLidar, createUnknownGrid, optimisticGrid, pathHitsKnownObstacle, type LidarScan } from "../core/lidar";
import { clamp, dist, wrapAngle } from "../core/math";
import { lookaheadPoint } from "../core/dwa";
import { minInterAgentDistance, orcaAdjust, planPrioritized, timedPathToWaypoints } from "../core/multiagent";
import { planAndSmooth, planLocal } from "../core/planner";
import {
  altitudeLayer,
  applyWindDrift,
  compensateWind,
  drainBattery,
  shouldAutoRtl,
  zoneBlocksAltitude,
  type BatteryState,
  type NoFlyZone,
  type WindField,
} from "../core/uav";
import type {
  AgentState,
  DynamicObstacle,
  GlobalPlannerKind,
  LocalPlanDebug,
  LocalPlannerKind,
  OccupancyGrid,
  PlannerConfig,
  SearchTrace,
  VehicleMode,
  VelocityCommand,
  Waypoint,
} from "../core/types";
import { DEFAULT_PLANNER_CONFIG } from "../core/types";
import { cloneScenario, defaultAltitude, type AgentSpawn, type Scenario } from "./scenarios";

/** 局部规划频率与 DWA 速度窗口的 dt 一致，相当于 10 Hz 控制节点。 */
const CONTROL_PERIOD_S = 0.1;
const MAX_STEP_S = 0.05;
/** 时空规划中每格对应的时间。 */
const TIMED_STEP_S = 0.28;
const STUCK_WINDOW_S = 2.4;
const STUCK_DISTANCE_M = 0.15;
/** 在同一处连续重规划这么多次仍未前进，就停车交给人工，而不是无限重试。 */
const MAX_FUTILE_REPLANS = 12;

interface FogUpdateResult {
  newlyOccupied: number;
  newlyFree: number;
}

export type EditorTool = "draw" | "erase" | "start" | "goal" | "obstacle" | "select";
export type SimPhase = "idle" | "searching" | "ready" | "running" | "paused" | "arrived";

export interface SimAgent extends AgentState {
  color: string;
  altitude: number;
  path: Waypoint[];
  rawPath: Waypoint[];
  arrived: boolean;
  trail: Array<{ x: number; y: number }>;
}

export interface EngineSnapshot {
  scenarioId: string;
  scenarioName: string;
  grid: OccupancyGrid;
  start: { x: number; y: number; theta: number };
  goal: { x: number; y: number };
  agents: SimAgent[];
  obstacles: DynamicObstacle[];
  traces: SearchTrace[];
  searchCursor: number;
  phase: SimPhase;
  mode: VehicleMode;
  globalPlanner: GlobalPlannerKind;
  localPlanner: LocalPlannerKind;
  useSmoothing: boolean;
  showRawPath: boolean;
  multiAgent: boolean;
  config: PlannerConfig;
  localDebug: LocalPlanDebug | null;
  minDistance: number;
  collisions: number;
  simTime: number;
  statusText: string;
  lastCommand: VelocityCommand;
  replanCount: number;
  exploration: boolean;
  lidarRange: number;
  lidarScan: LidarScan | null;
  wind: WindField;
  battery: BatteryState;
  rtlAlert: string | null;
  rtlActive: boolean;
  noFlyZones: NoFlyZone[];
  hoverHint: string | null;
}

function spawnToAgent(s: AgentSpawn, mode: VehicleMode, radius: number, index: number): SimAgent {
  return {
    id: s.id,
    pose: { x: s.x, y: s.y, theta: s.theta },
    twist: { linearV: 0, angularW: 0 },
    radius,
    goal: { x: s.gx, y: s.gy },
    priority: s.priority,
    color: s.color,
    altitude: mode === "uav" ? altitudeLayer(index) : 0.12,
    path: [],
    rawPath: [],
    arrived: false,
    trail: [{ x: s.x, y: s.y }],
  };
}

export class SimEngine {
  scenario: Scenario;
  grid: OccupancyGrid;
  start: { x: number; y: number; theta: number };
  goal: { x: number; y: number };
  agents: SimAgent[] = [];
  obstacles: DynamicObstacle[] = [];
  traces: SearchTrace[] = [];
  searchCursor = 0;
  phase: SimPhase = "idle";
  mode: VehicleMode = "ugv";
  globalPlanner: GlobalPlannerKind = "astar";
  localPlanner: LocalPlannerKind = "dwa";
  useSmoothing = true;
  /** 仅影响显示：在平滑轨迹之上叠加原始栅格路径，车辆始终跟踪 agent.path。 */
  showRawPath = true;
  multiAgent = false;
  config: PlannerConfig = structuredClone(DEFAULT_PLANNER_CONFIG);
  localDebug: LocalPlanDebug | null = null;
  collisions = 0;
  simTime = 0;
  statusText = "就绪：选择场景后点击「规划」";
  lastCommand: VelocityCommand = { linearV: 0, angularW: 0 };
  replanCount = 0;
  speed = 1;
  selectedObstacleId: string | null = null;
  pendingPatrol: { x: number; y: number } | null = null;
  autoRunAfterSearch = false;
  /** 物理障碍真值。禁飞区是空域约束而不是实体，不写进这里。 */
  truthGrid: OccupancyGrid;
  exploration = false;
  lidarRange = 4.5;
  lidarScan: LidarScan | null = null;
  wind: WindField = { speed: 0, directionDeg: 0 };
  battery: BatteryState = { percent: 100, threshold: 20, rtlTriggered: false };
  rtlAlert: string | null = null;
  /** 返航只改写各机 agent.goal，任务终点 this.goal 保留。 */
  rtlActive = false;
  noFlyZones: NoFlyZone[] = [];
  hoverHint: string | null = null;
  uavAltitude = 25;
  private blockedFrames = 0;
  private stuckTime = 0;
  private stuckAnchor = { x: 0, y: 0 };
  private nextControlAt = 0;
  private nextScanAt = 0;
  private futileReplans = 0;
  private lastReplanAt = { x: Infinity, y: Infinity };
  private heldCommand: VelocityCommand = { linearV: 0, angularW: 0 };
  private timedPathStart = 0;
  private contacts = new Set<string>();
  private obstacleSeq = 0;
  private zoneSeq = 0;

  constructor(scenarioId = "warehouse") {
    this.scenario = cloneScenario(scenarioId);
    this.grid = this.scenario.grid;
    this.truthGrid = cloneGrid(this.scenario.grid);
    this.start = { ...this.scenario.start };
    this.goal = { ...this.scenario.goal };
    this.loadScenario(scenarioId);
  }

  loadScenario(id: string): void {
    this.scenario = cloneScenario(id);
    this.truthGrid = cloneGrid(this.scenario.grid);
    this.grid = this.exploration ? createUnknownGrid(this.truthGrid) : this.scenario.grid;
    this.start = { ...this.scenario.start };
    this.goal = { ...this.scenario.goal };
    this.obstacles = this.scenario.obstacles.map((o) => ({ ...o }));
    this.multiAgent = this.scenario.multiAgent;
    this.localPlanner = this.scenario.recommendedLocal;
    this.noFlyZones = [];
    this.lidarScan = null;
    this.pendingPatrol = null;
    this.selectedObstacleId = null;
    this.resetMission();
    if (this.exploration) this.scanLidar();
    this.statusText = `已加载场景「${this.scenario.name}」`;
  }

  /** 载具回到起点并清空本次任务的遥测、轨迹与返航状态。 */
  private resetMission(): void {
    this.resetAgents();
    this.phase = "idle";
    this.traces = [];
    this.searchCursor = 0;
    this.localDebug = null;
    this.autoRunAfterSearch = false;
    this.resetTelemetry();
    this.resetBattery();
  }

  private resetTelemetry(): void {
    this.collisions = 0;
    this.contacts.clear();
    this.simTime = 0;
    this.replanCount = 0;
    this.nextControlAt = 0;
    this.nextScanAt = 0;
    this.futileReplans = 0;
    this.lastReplanAt = { x: Infinity, y: Infinity };
    this.timedPathStart = 0;
    this.resetStuck();
    this.holdStill();
  }

  private resetBattery(): void {
    this.battery = { percent: 100, threshold: this.battery.threshold, rtlTriggered: false };
    this.rtlAlert = null;
    this.rtlActive = false;
  }

  private resetStuck(): void {
    this.blockedFrames = 0;
    this.stuckTime = 0;
    const agent = this.agents[0];
    if (agent) this.stuckAnchor = { x: agent.pose.x, y: agent.pose.y };
  }

  /** 地图或任务被手动编辑：停车并等待重新规划。 */
  markEdited(): void {
    this.phase = "idle";
    this.autoRunAfterSearch = false;
    this.holdStill();
  }

  private clampToMap(x: number, y: number): { x: number; y: number } {
    const { origin } = this.truthGrid;
    const margin = this.truthGrid.resolution;
    return {
      x: clamp(x, origin.x + margin, origin.x + worldWidth(this.truthGrid) - margin),
      y: clamp(y, origin.y + margin, origin.y + worldHeight(this.truthGrid) - margin),
    };
  }

  setStart(x: number, y: number): void {
    this.start = { ...this.start, ...this.clampToMap(x, y) };
    this.resetMission();
  }

  setGoal(x: number, y: number): void {
    this.goal = this.clampToMap(x, y);
    this.resetMission();
  }

  /** 任务途中切换算法时从当前位姿重规划，否则让下一次播放重新规划，避免继续执行旧算法的路径。 */
  setGlobalPlanner(kind: GlobalPlannerKind): void {
    this.globalPlanner = kind;
    this.replanOrInvalidate();
  }

  setUseSmoothing(on: boolean): void {
    this.useSmoothing = on;
    this.replanOrInvalidate();
  }

  private replanOrInvalidate(): void {
    if (this.phase === "running" || this.phase === "paused") {
      if (!this.planPaths(true)) this.haltWithoutPath();
      return;
    }
    this.markEdited();
  }

  resetAgents(): void {
    if (this.multiAgent && this.scenario.agents.length > 0) {
      this.agents = this.scenario.agents.map((s, index) => spawnToAgent(s, this.mode, this.config.robotRadius, index));
    } else {
      this.agents = [
        {
          id: this.mode === "uav" ? "UAV-1" : "UGV-1",
          pose: { ...this.start },
          twist: { linearV: 0, angularW: 0 },
          radius: this.config.robotRadius,
          goal: { ...this.goal },
          priority: 0,
          color: "#2563eb",
          altitude: this.mode === "uav" ? this.uavAltitude : defaultAltitude(this.mode, 0),
          path: [],
          rawPath: [],
          arrived: false,
          trail: [{ x: this.start.x, y: this.start.y }],
        },
      ];
    }
  }

  setMode(mode: VehicleMode): void {
    this.mode = mode;
    this.resetMission();
    if (this.exploration) this.scanLidar();
    this.statusText = mode === "uav" ? "无人机模式：三维航迹视角可查看高度层" : "无人车模式：地面差速运动学";
  }

  setMultiAgent(on: boolean): void {
    this.multiAgent = on;
    if (on && this.scenario.agents.length === 0) {
      this.scenario = cloneScenario("intersection");
      this.truthGrid = cloneGrid(this.scenario.grid);
      this.grid = this.exploration ? createUnknownGrid(this.truthGrid) : cloneGrid(this.truthGrid);
      this.start = { ...this.scenario.start };
      this.goal = { ...this.scenario.goal };
      this.obstacles = [];
      this.noFlyZones = [];
    }
    this.resetMission();
    this.lidarScan = null;
    if (this.exploration) this.scanLidar();
    this.statusText = on ? "多机协同已开启：优先级时空规划 + 局部让行" : "已切换为单机任务";
  }

  resetMap(): void {
    this.loadScenario(this.scenario.id);
  }

  clearObstacles(): void {
    this.truthGrid.data.fill(0);
    this.obstacles = [];
    this.noFlyZones = [];
    this.grid = this.exploration ? createUnknownGrid(this.truthGrid) : cloneGrid(this.truthGrid);
    this.resetMission();
    if (this.exploration) this.scanLidar();
    this.statusText = "已清空静态与动态障碍";
  }

  private zoneBlocks(zone: NoFlyZone, agent: SimAgent | undefined): boolean {
    if (this.mode !== "uav") return true;
    return zoneBlocksAltitude(zone, agent?.altitude ?? this.uavAltitude);
  }

  private withZones(grid: OccupancyGrid, agent: SimAgent | undefined): OccupancyGrid {
    for (const zone of this.noFlyZones) {
      if (this.zoneBlocks(zone, agent)) fillRect(grid, zone.x, zone.y, zone.x + zone.width, zone.y + zone.height, true);
    }
    return grid;
  }

  /** 某一架载具可用的规划地图：禁飞区只对飞行高度不超过升限的那一架生效。 */
  mapForPlanning(agent: SimAgent | undefined = this.agents[0]): OccupancyGrid {
    return this.withZones(this.exploration ? optimisticGrid(this.grid) : cloneGrid(this.grid), agent);
  }

  collisionMap(agent: SimAgent | undefined = this.agents[0]): OccupancyGrid {
    return this.withZones(cloneGrid(this.truthGrid), agent);
  }

  /** 导出给 /map 使用的地图：探索模式只含已探明区域，未知格保持 -1。 */
  mapForExport(agent: SimAgent | undefined = this.agents[0]): OccupancyGrid {
    return this.withZones(cloneGrid(this.grid), agent);
  }

  paint(x: number, y: number, occupy: boolean, radius = 0.28): void {
    paintDisk(this.truthGrid, x, y, radius, occupy);
    if (!this.exploration) paintDisk(this.grid, x, y, radius, occupy);
    this.markEdited();
  }

  addNoFlyZone(x: number, y: number, width: number, height: number, ceilingM = 30): void {
    this.zoneSeq += 1;
    this.noFlyZones.push({ id: `nfz-${this.zoneSeq}`, x, y, width, height, ceilingM });
    const note = `已划定禁飞区 (${x.toFixed(1)}, ${y.toFixed(1)})，升限 ${ceilingM.toFixed(0)} m`;
    if (this.phase === "running" || this.phase === "paused") {
      if (this.planPaths(true)) {
        this.replanCount += 1;
        this.statusText = `${note}，已从当前位姿重规划`;
      } else {
        this.haltWithoutPath();
        this.statusText = `${note}，绕行无可行路径，已原地停止`;
      }
      return;
    }
    this.markEdited();
    this.statusText = note;
  }

  setExploration(on: boolean): void {
    this.exploration = on;
    this.grid = on ? createUnknownGrid(this.truthGrid) : cloneGrid(this.truthGrid);
    this.lidarScan = null;
    this.resetMission();
    if (on) this.scanLidar();
    this.statusText = on ? "未知环境探索已开启：虚拟激光雷达正在建立局部地图" : "已关闭探索模式，显示完整地图";
  }

  setLidarRange(range: number): void {
    this.lidarRange = range;
    if (this.exploration) this.scanLidar();
  }

  setUavAltitude(altitude: number): void {
    this.uavAltitude = altitude;
    if (this.multiAgent || this.mode !== "uav" || !this.agents[0]) return;
    this.agents[0].altitude = altitude;
    if (this.noFlyZones.length > 0) this.replanOrInvalidate();
  }

  /** 探索模式下每架载具都参与建图；界面只画长机的射线。 */
  scanLidar(): FogUpdateResult {
    const total: FogUpdateResult = { newlyOccupied: 0, newlyFree: 0 };
    const scanners = this.exploration ? this.agents : this.agents.slice(0, 1);
    scanners.forEach((agent, index) => {
      const scan = castLidar(this.truthGrid, agent.pose, this.lidarRange, 160);
      if (index === 0) this.lidarScan = scan;
      if (!this.exploration) return;
      const fog = applyLidarToKnown(this.grid, this.truthGrid, scan);
      total.newlyOccupied += fog.newlyOccupied;
      total.newlyFree += fog.newlyFree;
    });
    return total;
  }

  triggerRtl(): void {
    this.holdStill();
    for (const agent of this.agents) {
      const home = this.multiAgent ? this.scenario.agents.find((s) => s.id === agent.id) : this.start;
      if (!home) continue;
      agent.goal = { x: home.x, y: home.y };
      agent.arrived = false;
    }
    this.rtlActive = true;
    this.autoRunAfterSearch = false;
    if (!this.planPaths(true)) {
      this.haltWithoutPath();
      this.statusText = "返航规划失败：当前位置到出发点没有可行路径，已原地停止，请人工接管";
      return;
    }
    this.phase = "running";
    this.statusText = "安全返航中：目标已改为出发点，任务终点与遥测保留";
  }

  addPatrolObstacle(ax: number, ay: number, bx: number, by: number): void {
    const speed = 0.6;
    const dx = bx - ax;
    const dy = by - ay;
    const L = Math.max(Math.hypot(dx, dy), 1e-3);
    const obs: DynamicObstacle = {
      id: `dyn-${(this.obstacleSeq += 1)}`,
      x: ax,
      y: ay,
      vx: (dx / L) * speed,
      vy: (dy / L) * speed,
      radius: 0.3,
      patrolAx: ax,
      patrolAy: ay,
      patrolBx: bx,
      patrolBy: by,
      speed,
      patrolDir: 1,
    };
    this.obstacles.push(obs);
    this.selectedObstacleId = obs.id;
  }

  /**
   * 从各机当前位姿规划到 agent.goal，不触碰遥测。返回是否至少有一架载具得到路径。
   * 任务途中（midMission）RRT* 采样失败时改用 A*，避免因随机性把载具丢在半路。
   */
  private planPaths(midMission = false): boolean {
    this.traces = [];
    this.timedPathStart = this.simTime;
    this.nextControlAt = this.simTime;
    this.resetStuck();
    if (this.exploration) this.scanLidar();

    if (this.multiAgent) {
      const plan = planPrioritized(this.mapForPlanning(), this.agents, this.config, (a) => this.mapForPlanning(a as SimAgent));
      const failed: string[] = [];
      for (const agent of this.agents) {
        const raw = timedPathToWaypoints(plan.paths[agent.id] ?? [], TIMED_STEP_S);
        agent.rawPath = raw;
        agent.path = raw;
        if (raw.length === 0) failed.push(agent.id);
        const trace = plan.traces[agent.id];
        if (trace) this.traces.push(trace);
      }
      if (midMission) this.searchCursor = this.totalSearchSteps();
      this.statusText =
        failed.length === 0
          ? `多机规划完成，时空冲突 ${plan.conflicts}，耗时 ${plan.computeTimeMs.toFixed(1)} ms`
          : `多机规划未完全成功：${failed.join("、")} 无可行路径，将原地等待`;
      return failed.length < this.agents.length;
    }

    const agent = this.agents[0];
    const map = this.mapForPlanning(agent);
    const result = this.planSingle(map, agent, midMission);
    agent.rawPath = result.raw.path;
    agent.path = result.path;
    this.traces = [result.raw.trace];
    if (midMission) this.searchCursor = this.totalSearchSteps();
    const { trace, success } = result.raw;
    this.statusText = success
      ? `${trace.algorithm} 规划成功，扩展 ${trace.expanded}，${trace.computeTimeMs.toFixed(1)} ms`
      : `${trace.algorithm} 未找到可行路径${this.failureReason(map, agent)}`;
    return success;
  }

  private planSingle(map: OccupancyGrid, agent: SimAgent, allowFallback: boolean) {
    const run = (kind: GlobalPlannerKind) => planAndSmooth(kind, map, agent.pose, agent.goal, this.config, this.useSmoothing);
    const result = run(this.globalPlanner);
    if (result.raw.success || !allowFallback || this.globalPlanner !== "rrtstar") return result;
    return run("astar");
  }

  private failureReason(map: OccupancyGrid, agent: SimAgent): string {
    const safe = planningGrid(map, this.config.robotRadius, this.config.inflate);
    const g = worldToCell(safe, agent.goal.x, agent.goal.y);
    return isOccupiedCell(safe, g.cx, g.cy)
      ? "：终点位于障碍物、禁飞区或其安全膨胀范围内"
      : this.globalPlanner === "rrtstar"
        ? "：迭代次数内未采样到通路，可增大迭代次数或换用 A*"
        : "：通道被完全封闭";
  }

  private haltWithoutPath(): void {
    this.phase = "paused";
    this.holdStill();
  }

  plan(animate = true, resetPose = true): void {
    if (resetPose) {
      this.resetAgents();
      this.resetBattery();
    }
    this.resetTelemetry();
    this.localDebug = null;
    this.planPaths();
    this.searchCursor = 0;
    this.phase = animate ? "searching" : "ready";
  }

  private canStart(): boolean {
    if (this.mode === "uav" && this.battery.percent <= 0) {
      this.statusText = "电量耗尽，已就地降落。请重新规划以重置任务。";
      return false;
    }
    const embedded = this.agents.find((a) => pointOccupied(this.truthGrid, a.pose.x, a.pose.y));
    if (embedded) {
      this.statusText = `${embedded.id} 位于障碍物内部，无法启动。请移动起点或擦除障碍`;
      return false;
    }
    // APF 不依赖全局路径；其余控制器没有路径时禁止盲目冲向目标。
    if ((this.localPlanner === "apf" && !this.multiAgent) || this.agents.some((a) => a.path.length > 0)) return true;
    if (!this.statusText.includes("未找到可行路径")) this.statusText = "没有可行路径，未启动";
    return false;
  }

  play(): void {
    if (this.phase === "idle" || this.phase === "arrived") {
      this.plan(true);
      this.autoRunAfterSearch = true;
      return;
    }
    if (this.phase === "searching") {
      this.autoRunAfterSearch = true;
      return;
    }
    if (this.canStart()) this.phase = "running";
  }

  pause(): void {
    if (this.phase === "running" || this.phase === "searching") {
      this.phase = "paused";
      this.holdStill();
    }
  }

  private holdStill(): void {
    this.lastCommand = { linearV: 0, angularW: 0 };
    for (const agent of this.agents) {
      agent.twist = { linearV: 0, angularW: 0 };
    }
  }

  stepSearch(): void {
    if (this.traces.length === 0) this.plan(true);
    this.phase = "paused";
    const total = this.totalSearchSteps();
    this.searchCursor = Math.min(total, this.searchCursor + 8);
    if (this.searchCursor >= total) {
      this.phase = "ready";
      this.statusText = "搜索动画结束，可开始执行轨迹";
    }
  }

  totalSearchSteps(): number {
    return this.traces.reduce((n, t) => n + t.steps.length, 0);
  }

  tick(dtRaw: number): void {
    const dt = dtRaw * this.speed;
    if (this.phase === "searching") {
      const total = this.totalSearchSteps();
      this.searchCursor = Math.min(total, this.searchCursor + Math.max(4, Math.round(28 * this.speed)));
      if (this.searchCursor >= total) {
        const run = this.autoRunAfterSearch;
        this.autoRunAfterSearch = false;
        this.phase = "ready";
        if (run && this.canStart()) {
          this.phase = "running";
          this.statusText = "搜索完成，开始跟踪轨迹";
        } else if (!run && this.agents.some((a) => a.path.length > 0)) {
          this.statusText = "搜索完成，点击播放开始跟踪轨迹";
        }
      }
      return;
    }
    const steps = Math.max(1, Math.ceil(dt / MAX_STEP_S - 1e-9));
    for (let i = 0; i < steps && this.phase === "running"; i++) this.step(dt / steps);
  }

  private singleAgentCommand(agent: SimAgent): VelocityCommand {
    if (this.simTime + 1e-9 < this.nextControlAt) return this.heldCommand;
    this.nextControlAt = this.simTime + CONTROL_PERIOD_S;
    if (agent.path.length === 0 && this.localPlanner !== "apf") {
      this.heldCommand = { linearV: 0, angularW: 0 };
      return this.heldCommand;
    }
    const local = planLocal(this.localPlanner, agent, agent.path, this.mapForPlanning(agent), this.obstacles, this.agents, this.config);
    this.localDebug = local.debug;
    if (local.debug.blocked || local.debug.stuck) this.blockedFrames += 1;
    else this.blockedFrames = Math.max(0, this.blockedFrames - 1);
    this.heldCommand =
      this.mode === "uav" && !local.debug.blocked ? compensateWind(local.command, agent.pose.theta, this.wind) : local.command;
    return this.heldCommand;
  }

  private step(dt: number): void {
    this.simTime += dt;
    this.updateObstacles(dt);

    const others = this.agents;
    let allArrived = true;
    for (const agent of this.agents) {
      if (agent.arrived) continue;
      allArrived = false;
      const path = agent.path;
      let cmd: VelocityCommand;
      if (this.multiAgent) {
        cmd = this.followTimedPath(agent, path);
        cmd = orcaAdjust(
          agent,
          others.filter((other) => !other.arrived),
          cmd,
          dt,
        );
        if (agent === this.agents[0]) {
          this.localDebug = {
            planner: "dwa",
            arcs: [],
            forces: [],
            blocked: false,
            stuck: false,
            lookahead: lookaheadPoint(agent.pose, path, 0.8),
          };
        }
      } else {
        cmd = this.singleAgentCommand(agent);
      }
      const before = { x: agent.pose.x, y: agent.pose.y };
      cmd = this.integrate(agent, cmd, dt);
      if (this.mode === "uav" && this.wind.speed > 0) {
        const drifted = applyWindDrift(agent.pose, cmd, this.wind, dt);
        if (!circleCollides(this.collisionMap(agent), drifted.pose.x, drifted.pose.y, agent.radius)) {
          agent.pose.x = drifted.pose.x;
          agent.pose.y = drifted.pose.y;
        }
      }
      if (this.mode === "uav" && agent === this.agents[0]) {
        const traveled = dist(before.x, before.y, agent.pose.x, agent.pose.y);
        this.battery = drainBattery(this.battery, traveled, cmd.linearV, this.wind.speed, dt);
      }
      agent.twist = { linearV: cmd.linearV, angularW: cmd.angularW };
      if (agent === this.agents[0]) this.lastCommand = cmd;
      agent.trail.push({ x: agent.pose.x, y: agent.pose.y });
      if (agent.trail.length > 800) agent.trail.shift();

      const dGoal = dist(agent.pose.x, agent.pose.y, agent.goal.x, agent.goal.y);
      if (dGoal < 0.4) {
        agent.arrived = true;
        agent.twist = { linearV: 0, angularW: 0 };
      }

    }

    this.countContacts();

    if (!this.multiAgent) {
      const agent = this.agents[0];
      if (dist(agent.pose.x, agent.pose.y, this.stuckAnchor.x, this.stuckAnchor.y) > STUCK_DISTANCE_M) {
        this.stuckAnchor = { x: agent.pose.x, y: agent.pose.y };
        this.stuckTime = 0;
      } else {
        this.stuckTime += dt;
      }
      if (!agent.arrived && this.localPlanner === "dwa" && (this.blockedFrames > 8 || this.stuckTime > STUCK_WINDOW_S)) {
        this.replanFromCurrent();
      }
      if (!agent.arrived && this.localPlanner === "apf" && this.stuckTime > STUCK_WINDOW_S) {
        this.statusText = "APF 陷入局部极小：合力接近 0，机器人停滞。可切换 A* + DWA 对比。";
      }
    }

    if (this.exploration && this.simTime + 1e-9 >= this.nextScanAt) {
      this.nextScanAt = this.simTime + CONTROL_PERIOD_S;
      const fog = this.scanLidar();
      const obstructed = this.agents.some((a) => !a.arrived && pathHitsKnownObstacle(this.grid, a.path));
      if (fog.newlyOccupied > 0 && obstructed) {
        if (this.planPaths(true)) {
          this.replanCount += 1;
          this.statusText = `激光雷达发现新障碍，已重规划（第 ${this.replanCount} 次）`;
        } else {
          this.haltWithoutPath();
          this.statusText = "激光雷达发现通道封闭，没有可行路径，已原地停止";
          return;
        }
      }
    }

    if (this.mode === "uav" && shouldAutoRtl(this.battery)) {
      this.battery.rtlTriggered = true;
      const reason = `电量 ${this.battery.percent.toFixed(0)}% 低于 ${this.battery.threshold.toFixed(0)}%`;
      if (this.rtlActive) {
        this.rtlAlert = `${reason}，返航进行中`;
      } else {
        this.triggerRtl();
        if (this.phase === "running") {
          this.rtlAlert = `${reason}，已自动返航`;
          this.statusText = this.rtlAlert;
        } else {
          this.rtlAlert = `${reason}，但返航无可行路径，请人工接管`;
        }
      }
      return;
    }
    if (this.mode === "uav" && this.battery.percent <= 0) {
      this.haltWithoutPath();
      this.rtlAlert = "电量耗尽，已就地降落";
      this.statusText = this.rtlAlert;
      return;
    }

    if (allArrived || this.agents.every((a) => a.arrived)) {
      this.phase = "arrived";
      this.holdStill();
      this.statusText = `${this.rtlActive ? "已全部返回出发点" : "全部到达目标"}，碰撞计数 ${this.collisions}，重规划 ${this.replanCount} 次`;
      return;
    }
    const waiting = this.agents.filter((a) => !a.arrived);
    if (this.multiAgent && waiting.every((a) => a.path.length === 0)) {
      this.haltWithoutPath();
      this.statusText = `${waiting.map((a) => a.id).join("、")} 没有可行路径，已原地停止`;
    }
  }

  /** 每次接触只计一次，持续重叠不重复累加。 */
  private countContacts(): void {
    const now = new Set<string>();
    const moving = this.agents.filter((a) => !a.arrived);
    for (const a of moving) {
      for (const b of this.agents) {
        if (a.id === b.id) continue;
        if (dist(a.pose.x, a.pose.y, b.pose.x, b.pose.y) < a.radius + b.radius) now.add([a.id, b.id].sort().join("|"));
      }
      for (const o of this.obstacles) {
        if (dist(a.pose.x, a.pose.y, o.x, o.y) < a.radius + o.radius) now.add(`${a.id}|${o.id}`);
      }
    }
    for (const key of now) if (!this.contacts.has(key)) this.collisions += 1;
    this.contacts = now;
  }

  /** 受阻时先把附近动态障碍的当前位置并入地图尝试绕行，绕不开再按静态地图规划并等待其离开。 */
  replanFromCurrent(): void {
    const agent = this.agents[0];
    const moved = dist(agent.pose.x, agent.pose.y, this.lastReplanAt.x, this.lastReplanAt.y) > 0.5;
    this.futileReplans = moved ? 0 : this.futileReplans + 1;
    if (moved) this.lastReplanAt = { x: agent.pose.x, y: agent.pose.y };
    if (this.futileReplans >= MAX_FUTILE_REPLANS) {
      this.futileReplans = 0;
      this.haltWithoutPath();
      this.statusText = `连续 ${MAX_FUTILE_REPLANS} 次重规划仍无法前进，已停车，请人工接管或调整地图`;
      return;
    }
    const map = this.mapForPlanning(agent);
    const nearby = this.obstacles.filter((o) => dist(o.x, o.y, agent.pose.x, agent.pose.y) < 3);
    const attempts = [map];
    if (nearby.length > 0) {
      const withDynamic = cloneGrid(map);
      for (const o of nearby) paintDisk(withDynamic, o.x, o.y, o.radius + this.config.robotRadius * 0.5, true);
      attempts.unshift(withDynamic);
    }
    this.resetStuck();
    for (const attempt of attempts) {
      const result = this.planSingle(attempt, agent, true);
      if (!result.raw.success) continue;
      agent.rawPath = result.raw.path;
      agent.path = result.path;
      this.traces = [result.raw.trace];
      this.searchCursor = result.raw.trace.steps.length;
      this.replanCount += 1;
      this.statusText = `局部受阻，已从当前位姿重规划（第 ${this.replanCount} 次）`;
      return;
    }
    this.statusText = "局部受阻且没有可行绕行路径，已停车等待";
  }

  snapshot(): EngineSnapshot {
    return {
      scenarioId: this.scenario.id,
      scenarioName: this.scenario.name,
      grid: this.grid,
      start: this.start,
      goal: this.goal,
      agents: this.agents,
      obstacles: this.obstacles,
      traces: this.traces,
      searchCursor: this.searchCursor,
      phase: this.phase,
      mode: this.mode,
      globalPlanner: this.globalPlanner,
      localPlanner: this.localPlanner,
      useSmoothing: this.useSmoothing,
      showRawPath: this.showRawPath,
      multiAgent: this.multiAgent,
      config: this.config,
      localDebug: this.localDebug,
      minDistance: this.agents.length > 1 ? minInterAgentDistance(this.agents) : 0,
      collisions: this.collisions,
      simTime: this.simTime,
      statusText: this.statusText,
      lastCommand: this.lastCommand,
      replanCount: this.replanCount,
      exploration: this.exploration,
      lidarRange: this.lidarRange,
      lidarScan: this.lidarScan,
      wind: this.wind,
      battery: this.battery,
      rtlAlert: this.rtlAlert,
      rtlActive: this.rtlActive,
      noFlyZones: this.noFlyZones,
      hoverHint: this.hoverHint,
    };
  }

  private updateObstacles(dt: number): void {
    for (const o of this.obstacles) {
      if (
        o.patrolAx === undefined ||
        o.patrolAy === undefined ||
        o.patrolBx === undefined ||
        o.patrolBy === undefined
      ) {
        o.x += o.vx * dt;
        o.y += o.vy * dt;
        continue;
      }
      const dir = o.patrolDir ?? 1;
      const tx = dir > 0 ? o.patrolBx : o.patrolAx;
      const ty = dir > 0 ? o.patrolBy : o.patrolAy;
      const dx = tx - o.x;
      const dy = ty - o.y;
      const L = Math.hypot(dx, dy);
      const speed = o.speed ?? 0.6;
      if (L < 0.08) {
        o.patrolDir = dir > 0 ? -1 : 1;
      } else {
        o.vx = (dx / L) * speed;
        o.vy = (dy / L) * speed;
        o.x += o.vx * dt;
        o.y += o.vy * dt;
      }
    }
  }

  private followTimedPath(agent: SimAgent, path: Waypoint[]): VelocityCommand {
    if (path.length === 0) return { linearV: 0, angularW: 0 };
    const elapsed = this.simTime - this.timedPathStart;
    const idx = Math.min(path.length - 1, Math.max(0, Math.floor(elapsed / TIMED_STEP_S)));
    const nearEnd = idx >= path.length - 3;
    const target = nearEnd ? agent.goal : path[Math.min(path.length - 1, idx + 1)];
    const err = wrapAngle(Math.atan2(target.y - agent.pose.y, target.x - agent.pose.x) - agent.pose.theta);
    const d = dist(agent.pose.x, agent.pose.y, target.x, target.y);
    return {
      linearV: d < 0.08 ? 0.05 : Math.abs(err) > 0.8 ? 0.1 : 0.7,
      angularW: clamp(err * 2.4, -1.8, 1.8),
    };
  }

  /** 按加速度上限执行指令，返回实际执行的速度；被障碍挡住时线速度为 0。 */
  private integrate(agent: SimAgent, cmd: VelocityCommand, dt: number): VelocityCommand {
    const { maxV, maxW, maxAccV, maxAccW } = this.config.dwa;
    const v = clamp(clamp(cmd.linearV, 0, maxV + 0.2), agent.twist.linearV - maxAccV * dt, agent.twist.linearV + maxAccV * dt);
    const w = clamp(clamp(cmd.angularW, -maxW, maxW), agent.twist.angularW - maxAccW * dt, agent.twist.angularW + maxAccW * dt);
    const nx = agent.pose.x + v * Math.cos(agent.pose.theta) * dt;
    const ny = agent.pose.y + v * Math.sin(agent.pose.theta) * dt;
    agent.pose.theta = wrapAngle(agent.pose.theta + w * dt);

    const map = this.collisionMap(agent);
    const reach = agent.radius;
    const gap = (x: number, y: number, o: { x: number; y: number }) => dist(x, y, o.x, o.y);
    const bodies = [
      ...this.obstacles.map((o) => ({ x: o.x, y: o.y, r: agent.radius + o.radius })),
      ...this.agents.filter((a) => a.id !== agent.id).map((a) => ({ x: a.pose.x, y: a.pose.y, r: agent.radius + a.radius })),
    ];
    // 已经贴近时允许远离，只禁止继续靠近，否则会被永久卡住。
    const hitBody = bodies.some((b) => gap(nx, ny, b) < b.r + 0.04 && gap(nx, ny, b) < gap(agent.pose.x, agent.pose.y, b));
    const hitStatic = circleCollides(map, nx, ny, reach);
    const escaping =
      hitStatic &&
      circleCollides(map, agent.pose.x, agent.pose.y, reach) &&
      clearanceAt(map, nx, ny) >= clearanceAt(map, agent.pose.x, agent.pose.y) - 1e-4;
    if (hitBody || (hitStatic && !escaping)) return { linearV: 0, angularW: w };
    agent.pose.x = nx;
    agent.pose.y = ny;
    return { linearV: v, angularW: w };
  }
}

export function cloneEngineGrid(engine: SimEngine): OccupancyGrid {
  return cloneGrid(engine.grid);
}
