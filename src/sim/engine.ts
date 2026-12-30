import { circleCollides, clearanceAt } from "../core/collision";
import { cloneGrid, fillRect, paintDisk } from "../core/grid";
import { applyLidarToKnown, castLidar, createUnknownGrid, optimisticGrid, pathHitsKnownObstacle, type LidarScan } from "../core/lidar";
import { clamp, dist, wrapAngle } from "../core/math";
import { lookaheadPoint } from "../core/dwa";
import { countCollisions, minInterAgentDistance, orcaAdjust, planPrioritized, timedPathToWaypoints } from "../core/multiagent";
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
  showRawPath = false;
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
  truthGrid: OccupancyGrid;
  baseTruth: OccupancyGrid;
  exploration = false;
  lidarRange = 4.5;
  lidarScan: LidarScan | null = null;
  wind: WindField = { speed: 0, directionDeg: 0 };
  battery: BatteryState = { percent: 100, threshold: 20, rtlTriggered: false };
  rtlAlert: string | null = null;
  noFlyZones: NoFlyZone[] = [];
  hoverHint: string | null = null;
  uavAltitude = 25;
  private blockedFrames = 0;
  private stuckTime = 0;
  private lastProgress = 0;

  constructor(scenarioId = "warehouse") {
    this.scenario = cloneScenario(scenarioId);
    this.grid = this.scenario.grid;
    this.baseTruth = cloneGrid(this.scenario.grid);
    this.truthGrid = cloneGrid(this.scenario.grid);
    this.start = { ...this.scenario.start };
    this.goal = { ...this.scenario.goal };
    this.loadScenario(scenarioId);
  }

  loadScenario(id: string): void {
    this.scenario = cloneScenario(id);
    this.baseTruth = cloneGrid(this.scenario.grid);
    this.truthGrid = cloneGrid(this.scenario.grid);
    this.grid = this.exploration ? createUnknownGrid(this.truthGrid) : this.scenario.grid;
    this.start = { ...this.scenario.start };
    this.goal = { ...this.scenario.goal };
    this.obstacles = this.scenario.obstacles.map((o) => ({ ...o }));
    this.multiAgent = this.scenario.multiAgent;
    this.localPlanner = this.scenario.recommendedLocal;
    this.noFlyZones = [];
    this.battery = { percent: 100, threshold: this.battery.threshold, rtlTriggered: false };
    this.rtlAlert = null;
    this.lidarScan = null;
    this.resetAgents();
    this.phase = "idle";
    this.traces = [];
    this.searchCursor = 0;
    this.collisions = 0;
    this.simTime = 0;
    this.replanCount = 0;
    this.localDebug = null;
    this.holdStill();
    if (this.exploration) this.scanLidar();
    this.statusText = `已加载场景「${this.scenario.name}」`;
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
    this.resetAgents();
    this.rebuildNoFlyOccupancy();
    this.phase = "idle";
    this.statusText = mode === "uav" ? "无人机模式：三维航迹视角可查看高度层" : "无人车模式：地面差速运动学";
  }

  setMultiAgent(on: boolean): void {
    this.multiAgent = on;
    if (on && this.scenario.agents.length === 0) {
      this.scenario = cloneScenario("intersection");
      this.baseTruth = cloneGrid(this.scenario.grid);
      this.truthGrid = cloneGrid(this.scenario.grid);
      this.grid = this.exploration ? createUnknownGrid(this.truthGrid) : cloneGrid(this.truthGrid);
      this.start = { ...this.scenario.start };
      this.goal = { ...this.scenario.goal };
      this.obstacles = [];
    }
    this.resetAgents();
    this.phase = "idle";
  }

  resetMap(): void {
    this.loadScenario(this.scenario.id);
  }

  clearObstacles(): void {
    this.baseTruth.data.fill(0);
    this.obstacles = [];
    this.noFlyZones = [];
    this.rebuildNoFlyOccupancy();
    if (this.exploration) this.grid = createUnknownGrid(this.truthGrid);
    this.phase = "idle";
    this.statusText = "已清空静态与动态障碍";
  }

  private zoneActive(zone: NoFlyZone): boolean {
    if (this.mode !== "uav") return true;
    const altitudes = this.agents.length > 0 ? this.agents.map((a) => a.altitude) : [this.uavAltitude];
    return altitudes.some((alt) => zoneBlocksAltitude(zone, alt));
  }

  private rebuildNoFlyOccupancy(): void {
    this.truthGrid = cloneGrid(this.baseTruth);
    for (const zone of this.noFlyZones) {
      if (!this.zoneActive(zone)) continue;
      fillRect(this.truthGrid, zone.x, zone.y, zone.x + zone.width, zone.y + zone.height, true);
    }
    if (!this.exploration) this.grid = cloneGrid(this.truthGrid);
  }

  mapForPlanning(): OccupancyGrid {
    const base = this.exploration ? optimisticGrid(this.grid) : cloneGrid(this.grid);
    for (const zone of this.noFlyZones) {
      if (this.zoneActive(zone)) fillRect(base, zone.x, zone.y, zone.x + zone.width, zone.y + zone.height, true);
    }
    return base;
  }

  collisionMap(): OccupancyGrid {
    return this.truthGrid;
  }

  paint(x: number, y: number, occupy: boolean, radius = 0.28): void {
    paintDisk(this.baseTruth, x, y, radius, occupy);
    this.rebuildNoFlyOccupancy();
    if (!this.exploration) paintDisk(this.grid, x, y, radius, occupy);
  }

  addNoFlyZone(x: number, y: number, width: number, height: number, ceilingM = 30): void {
    const zone: NoFlyZone = {
      id: `nfz-${this.noFlyZones.length + 1}`,
      x,
      y,
      width,
      height,
      ceilingM,
    };
    this.noFlyZones.push(zone);
    this.rebuildNoFlyOccupancy();
    this.phase = "idle";
    this.statusText = `已划定禁飞区 (${x.toFixed(1)}, ${y.toFixed(1)})，升限 ${ceilingM.toFixed(0)} m`;
  }

  setExploration(on: boolean): void {
    this.exploration = on;
    this.rebuildNoFlyOccupancy();
    this.grid = on ? createUnknownGrid(this.truthGrid) : cloneGrid(this.truthGrid);
    this.lidarScan = null;
    if (on) this.scanLidar();
    this.phase = "idle";
    this.statusText = on ? "未知环境探索已开启：虚拟激光雷达正在建立局部地图" : "已关闭探索模式，显示完整地图";
  }

  setLidarRange(range: number): void {
    this.lidarRange = range;
    this.scanLidar();
  }

  setUavAltitude(altitude: number): void {
    this.uavAltitude = altitude;
    if (!this.multiAgent && this.agents[0] && this.mode === "uav") this.agents[0].altitude = altitude;
    this.rebuildNoFlyOccupancy();
  }

  scanLidar(): FogUpdateResult {
    const agent = this.agents[0];
    if (!agent) return { newlyOccupied: 0, newlyFree: 0 };
    this.lidarScan = castLidar(this.truthGrid, agent.pose, this.lidarRange, 160);
    if (!this.exploration) return { newlyOccupied: 0, newlyFree: 0 };
    return applyLidarToKnown(this.grid, this.truthGrid, this.lidarScan);
  }

  triggerRtl(): void {
    this.pause();
    if (this.multiAgent && this.scenario.agents.length > 0) {
      for (const agent of this.agents) {
        const home = this.scenario.agents.find((s) => s.id === agent.id);
        if (!home) continue;
        agent.goal = { x: home.x, y: home.y };
        agent.arrived = false;
      }
    } else if (this.agents[0]) {
      this.agents[0].goal = { x: this.start.x, y: this.start.y };
      this.goal = { x: this.start.x, y: this.start.y };
      this.agents[0].arrived = false;
    }
    this.statusText = "离线安全返航：目标已改回出发点，准备重新规划";
    this.plan(false, false);
    this.phase = "running";
  }

  addPatrolObstacle(ax: number, ay: number, bx: number, by: number): void {
    const speed = 0.6;
    const dx = bx - ax;
    const dy = by - ay;
    const L = Math.max(Math.hypot(dx, dy), 1e-3);
    const obs: DynamicObstacle = {
      id: `dyn-${Date.now()}`,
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

  plan(animate = true, resetPose = true): void {
    if (resetPose) {
      this.resetAgents();
      this.battery = { percent: 100, threshold: this.battery.threshold, rtlTriggered: false };
      this.rtlAlert = null;
    }
    this.collisions = 0;
    this.simTime = 0;
    this.replanCount = 0;
    this.blockedFrames = 0;
    this.stuckTime = 0;
    this.holdStill();
    this.traces = [];

    if (this.exploration) this.scanLidar();
    const planningMap = this.mapForPlanning();

    if (this.multiAgent) {
      const plan = planPrioritized(planningMap, this.agents, this.config);
      for (const agent of this.agents) {
        const timed = plan.paths[agent.id] ?? [];
        const raw = timedPathToWaypoints(timed, 0.28);
        agent.rawPath = raw;
        agent.path = raw;
        const trace = plan.traces[agent.id];
        if (trace) this.traces.push(trace);
      }
      this.statusText = plan.success
        ? `多机规划完成，时空冲突 ${plan.conflicts}，耗时 ${plan.computeTimeMs.toFixed(1)} ms`
        : "多机规划未完全成功，将依赖局部避让";
    } else {
      const agent = this.agents[0];
      const result = planAndSmooth(
        this.globalPlanner,
        planningMap,
        agent.pose,
        agent.goal,
        this.config,
        this.useSmoothing,
      );
      agent.rawPath = result.raw.path;
      agent.path = result.path;
      this.traces = [result.raw.trace];
      this.statusText = result.raw.success
        ? `${result.raw.trace.algorithm} 规划成功，扩展 ${result.raw.trace.expanded}，${result.raw.trace.computeTimeMs.toFixed(1)} ms`
        : `${result.raw.trace.algorithm} 未找到可行路径`;
    }

    this.searchCursor = 0;
    this.phase = animate ? "searching" : "ready";
    if (!animate) this.phase = "ready";
  }

  play(): void {
    if (this.phase === "idle") {
      this.plan(true);
      this.autoRunAfterSearch = true;
      return;
    }
    if (this.phase === "searching") {
      this.autoRunAfterSearch = true;
      return;
    }
    if (this.agents.every((a) => a.path.length === 0) && this.localPlanner !== "apf") this.plan(false);
    this.phase = "running";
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
        this.phase = this.autoRunAfterSearch ? "running" : "ready";
        this.autoRunAfterSearch = false;
        this.statusText = this.phase === "running" ? "搜索完成，开始跟踪轨迹" : "搜索完成，点击播放开始跟踪轨迹";
      }
      return;
    }
    if (this.phase !== "running") return;

    this.simTime += dt;
    this.updateObstacles(dt);

    const others = this.agents;
    let allArrived = true;
    for (const agent of this.agents) {
      if (agent.arrived) continue;
      allArrived = false;
      const path = this.showRawPath ? agent.rawPath : agent.path;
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
        const local = planLocal(this.localPlanner, agent, path, this.mapForPlanning(), this.obstacles, others, this.config);
        if (agent === this.agents[0]) this.localDebug = local.debug;
        cmd = local.command;
        if (this.mode === "uav") cmd = compensateWind(cmd, agent.pose.theta, this.wind);
        if (this.localPlanner === "dwa" && (local.debug.blocked || cmd.linearV < 0.03)) {
          cmd = this.followPath(agent, path);
        }
        if (local.debug.blocked || local.debug.stuck) this.blockedFrames += 1;
        else this.blockedFrames = Math.max(0, this.blockedFrames - 1);
      }
      const before = { x: agent.pose.x, y: agent.pose.y };
      this.integrate(agent, cmd, dt);
      if (this.mode === "uav" && this.wind.speed > 0) {
        const drifted = applyWindDrift(agent.pose, cmd, this.wind, dt);
        if (!circleCollides(this.collisionMap(), drifted.pose.x, drifted.pose.y, agent.radius * 0.92)) {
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

    const hits = countCollisions(this.agents);
    if (hits > 0) this.collisions += hits;

    if (!this.multiAgent && this.localPlanner === "dwa") {
      const agent = this.agents[0];
      const progress = dist(agent.pose.x, agent.pose.y, agent.goal.x, agent.goal.y);
      if (Math.abs(progress - this.lastProgress) < 0.01) this.stuckTime += dt;
      else this.stuckTime = 0;
      this.lastProgress = progress;
      if ((this.blockedFrames > 24 || this.stuckTime > 2.4) && !agent.arrived) {
        this.replanFromCurrent();
      }
    }

    if (this.localPlanner === "apf" && !this.multiAgent) {
      const agent = this.agents[0];
      if (agent.twist.linearV < 0.05) this.stuckTime += dt;
      else this.stuckTime = 0;
      if (this.stuckTime > 2.2 && !agent.arrived) {
        this.statusText = "APF 陷入局部极小：合力接近 0，机器人停滞。可切换 A* + DWA 对比。";
      }
    }

    if (this.exploration) {
      const fog = this.scanLidar();
      const agent = this.agents[0];
      if (agent && fog.newlyOccupied > 0 && pathHitsKnownObstacle(this.grid, agent.path) && !agent.arrived) {
        this.replanFromCurrent();
        this.statusText = `激光雷达发现新障碍，已重规划（第 ${this.replanCount} 次）`;
      }
    }

    if (this.mode === "uav" && shouldAutoRtl(this.battery)) {
      this.battery.rtlTriggered = true;
      this.rtlAlert = `电量 ${this.battery.percent.toFixed(0)}% 低于 ${this.battery.threshold.toFixed(0)}%，已自动返航`;
      this.triggerRtl();
      this.statusText = this.rtlAlert;
    }

    if (allArrived || this.agents.every((a) => a.arrived)) {
      this.phase = "arrived";
      this.statusText = `全部到达目标，碰撞计数 ${this.collisions}，重规划 ${this.replanCount} 次`;
    }
  }

  replanFromCurrent(): void {
    const agent = this.agents[0];
    const result = planAndSmooth(this.globalPlanner, this.mapForPlanning(), agent.pose, agent.goal, this.config, this.useSmoothing);
    if (result.raw.success) {
      agent.rawPath = result.raw.path;
      agent.path = result.path;
      this.traces = [result.raw.trace];
      this.replanCount += 1;
      this.blockedFrames = 0;
      this.stuckTime = 0;
      this.statusText = `局部受阻，已从当前位姿重规划（第 ${this.replanCount} 次）`;
    }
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
    if (path.length === 0) return this.followPath(agent, path);
    const idx = Math.min(path.length - 1, Math.max(0, Math.floor(this.simTime / 0.28)));
    const nearEnd = idx >= path.length - 3;
    const target = nearEnd ? agent.goal : path[Math.min(path.length - 1, idx + 1)];
    const err = wrapAngle(Math.atan2(target.y - agent.pose.y, target.x - agent.pose.x) - agent.pose.theta);
    const d = dist(agent.pose.x, agent.pose.y, target.x, target.y);
    return {
      linearV: d < 0.08 ? 0.05 : Math.abs(err) > 0.8 ? 0.1 : 0.7,
      angularW: clamp(err * 2.4, -1.8, 1.8),
    };
  }

  private followPath(agent: SimAgent, path: Waypoint[]): VelocityCommand {
    const look = lookaheadPoint(agent.pose, path, 0.7) ?? agent.goal;
    const err = wrapAngle(Math.atan2(look.y - agent.pose.y, look.x - agent.pose.x) - agent.pose.theta);
    const dGoal = dist(agent.pose.x, agent.pose.y, agent.goal.x, agent.goal.y);
    const cruise = dGoal < 0.8 ? 0.45 : 0.85;
    return {
      linearV: Math.abs(err) > 0.7 ? 0.12 : cruise * Math.max(0.25, Math.cos(err)),
      angularW: clamp(err * 2.2, -1.8, 1.8),
    };
  }

  private integrate(agent: SimAgent, cmd: VelocityCommand, dt: number): void {
    const v = clamp(cmd.linearV, 0, this.config.dwa.maxV + 0.2);
    const w = clamp(cmd.angularW, -this.config.dwa.maxW - 0.4, this.config.dwa.maxW + 0.4);
    const nx = agent.pose.x + v * Math.cos(agent.pose.theta) * dt;
    const ny = agent.pose.y + v * Math.sin(agent.pose.theta) * dt;
    const nth = wrapAngle(agent.pose.theta + w * dt);
    const hitStatic = circleCollides(this.collisionMap(), nx, ny, agent.radius * 0.92);
    const hitDyn = this.obstacles.some((o) => dist(nx, ny, o.x, o.y) < agent.radius + o.radius + 0.04);
    const hitAgent = this.agents.some(
      (other) => other.id !== agent.id && dist(nx, ny, other.pose.x, other.pose.y) < agent.radius + other.radius + 0.06,
    );
    const currentlyHit = circleCollides(this.collisionMap(), agent.pose.x, agent.pose.y, agent.radius * 0.92);
    let moved = false;
    if ((!hitStatic || currentlyHit) && !hitDyn && !hitAgent) {
      if (!hitStatic || clearanceAt(this.collisionMap(), nx, ny) >= clearanceAt(this.collisionMap(), agent.pose.x, agent.pose.y) - 1e-4) {
        agent.pose.x = nx;
        agent.pose.y = ny;
        moved = true;
      }
    }
    if (!moved && v > 0.02) {
      const baseClear = clearanceAt(this.collisionMap(), agent.pose.x, agent.pose.y);
      let bestClear = baseClear;
      let bx = agent.pose.x;
      let by = agent.pose.y;
      for (const delta of [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.8, -1.8, Math.PI]) {
        const th = agent.pose.theta + delta;
        const tx = agent.pose.x + 0.08 * Math.cos(th);
        const ty = agent.pose.y + 0.08 * Math.sin(th);
        if (circleCollides(this.collisionMap(), tx, ty, agent.radius * 0.92)) continue;
        if (this.obstacles.some((o) => dist(tx, ty, o.x, o.y) < agent.radius + o.radius + 0.04)) continue;
        if (this.agents.some((other) => other.id !== agent.id && dist(tx, ty, other.pose.x, other.pose.y) < agent.radius + other.radius + 0.06)) continue;
        const c = clearanceAt(this.collisionMap(), tx, ty);
        if (c > bestClear + 0.005) {
          bestClear = c;
          bx = tx;
          by = ty;
        }
      }
      if (bestClear > baseClear + 0.005) {
        agent.pose.x = bx;
        agent.pose.y = by;
      }
    }
    agent.pose.theta = nth;
  }
}

export function cloneEngineGrid(engine: SimEngine): OccupancyGrid {
  return cloneGrid(engine.grid);
}
