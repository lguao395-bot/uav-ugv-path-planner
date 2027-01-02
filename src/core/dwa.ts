import { clearanceField, type ClearanceField } from "./clearance";
import { circleCollides } from "./collision";
import { clamp, dist, wrapAngle } from "./math";
import type {
  AgentState,
  DwaConfig,
  DynamicObstacle,
  LocalPlanResult,
  OccupancyGrid,
  TrajectoryArc,
  VelocityCommand,
  Waypoint,
} from "./types";

const CREEP_V = 0.22;
const LOOKAHEAD_M = 1.1;

function simulateArc(
  pose: { x: number; y: number; theta: number },
  v: number,
  w: number,
  cfg: DwaConfig,
): Array<{ x: number; y: number; theta: number }> {
  const pts: Array<{ x: number; y: number; theta: number }> = [];
  let x = pose.x;
  let y = pose.y;
  let th = pose.theta;
  const steps = Math.max(1, Math.round(cfg.predictTime / cfg.dt));
  for (let i = 0; i < steps; i++) {
    x += v * Math.cos(th) * cfg.dt;
    y += v * Math.sin(th) * cfg.dt;
    th = wrapAngle(th + w * cfg.dt);
    pts.push({ x, y, theta: th });
  }
  return pts;
}

/** 点到折线的最近投影，返回所在线段、线段内比例与距离。稀疏折线（Theta*、JPS、RRT*）不能只看顶点。 */
function projectOnPath(x: number, y: number, path: Waypoint[]): { seg: number; t: number; d: number } {
  let best = { seg: 0, t: 0, d: path.length > 0 ? dist(x, y, path[0].x, path[0].y) : 0 };
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / Math.max(dx * dx + dy * dy, 1e-9), 0, 1);
    const d = dist(x, y, a.x + dx * t, a.y + dy * t);
    if (d < best.d) best = { seg: i, t, d };
  }
  return best;
}

export function lookaheadPoint(
  pose: { x: number; y: number },
  path: Waypoint[],
  lookahead: number,
): { x: number; y: number } | null {
  if (path.length === 0) return null;
  const near = projectOnPath(pose.x, pose.y, path);
  let remain = lookahead;
  for (let i = near.seg; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const length = dist(a.x, a.y, b.x, b.y);
    const from = i === near.seg ? near.t * length : 0;
    if (length > 1e-9 && length - from >= remain) {
      const t = (from + remain) / length;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    remain -= length - from;
  }
  const g = path[path.length - 1];
  return { x: g.x, y: g.y };
}

/**
 * 沿路径取最远的、机体能直线驶达的前视点。窄弯处固定前视距离会把目标放到墙后，
 * 使控制器一直朝墙转向而停滞。
 */
function reachableLookahead(pose: { x: number; y: number }, path: Waypoint[], clearance: ClearanceField, radius: number) {
  let look = lookaheadPoint(pose, path, LOOKAHEAD_M);
  const here = clearance.at(pose.x, pose.y);
  // 已贴近障碍时要求离开过程中间隙逐渐增大，擦着墙平移不算可达。
  const need = (travel: number) => Math.min(radius + 0.03, here + travel * 0.25);
  for (let reach = LOOKAHEAD_M; look && reach > -0.1; reach -= 0.15) {
    look = lookaheadPoint(pose, path, Math.max(reach, 0))!;
    const d = dist(pose.x, pose.y, look.x, look.y);
    const n = Math.max(1, Math.ceil(d / 0.06));
    let free = true;
    for (let i = 1; i <= n && free; i++) {
      free = clearance.at(pose.x + ((look.x - pose.x) * i) / n, pose.y + ((look.y - pose.y) * i) / n) >= need((d * i) / n);
    }
    if (free) return look;
  }
  return look;
}

function dynamicClearance(
  x: number,
  y: number,
  radius: number,
  obstacles: DynamicObstacle[],
  others: AgentState[],
  selfId: string,
  t: number,
): number {
  let m = Infinity;
  for (const o of obstacles) {
    m = Math.min(m, dist(x, y, o.x + o.vx * t, o.y + o.vy * t) - o.radius - radius);
  }
  for (const a of others) {
    if (a.id === selfId) continue;
    m = Math.min(m, dist(x, y, a.pose.x, a.pose.y) - a.radius - radius);
  }
  return m;
}

export function scoreTrajectory(arc: TrajectoryArc, weights: DwaConfig): number {
  if (arc.collision) return -1e9;
  return (
    weights.headingWeight * arc.heading +
    weights.clearanceWeight * arc.clearance +
    weights.velocityWeight * arc.velocity +
    weights.pathWeight * arc.pathAlign
  );
}

export function planDwa(
  agent: AgentState,
  path: Waypoint[],
  grid: OccupancyGrid,
  obstacles: DynamicObstacle[],
  others: AgentState[],
  cfg: DwaConfig,
): LocalPlanResult {
  const goal = agent.goal;
  const clearanceOf = clearanceField(grid);
  const look = reachableLookahead(agent.pose, path, clearanceOf, agent.radius) ?? goal;
  const distGoal = dist(agent.pose.x, agent.pose.y, goal.x, goal.y);
  if (distGoal <= cfg.goalTolerance) {
    return {
      command: { linearV: 0, angularW: 0 },
      debug: {
        planner: "dwa",
        arcs: [],
        forces: [],
        blocked: false,
        stuck: false,
        lookahead: look,
      },
    };
  }

  const currentlyColliding = circleCollides(grid, agent.pose.x, agent.pose.y, agent.radius);
  const vNow = agent.twist.linearV;
  const wNow = agent.twist.angularW;
  const vMin = clamp(vNow - cfg.maxAccV * cfg.dt, cfg.minV, cfg.maxV);
  const face = wrapAngle(Math.atan2(look.y - agent.pose.y, look.x - agent.pose.x) - agent.pose.theta);
  // 朝向偏差大时先减速转向，否则会以高速大角速度绕着前视点打转。
  const alignedV = cfg.maxV * Math.max(0.15, Math.cos(face));
  const vMax = Math.max(vMin, Math.min(clamp(vNow + cfg.maxAccV * cfg.dt, cfg.minV, cfg.maxV), alignedV));
  const wMin = clamp(wNow - cfg.maxAccW * cfg.dt, -cfg.maxW, cfg.maxW);
  const wMax = clamp(wNow + cfg.maxAccW * cfg.dt, -cfg.maxW, cfg.maxW);

  const arcs: TrajectoryArc[] = [];
  let best: TrajectoryArc | null = null;

  const vCount = Math.max(2, cfg.vSamples);
  const wCount = Math.max(3, cfg.wSamples);
  for (let iv = 0; iv < vCount; iv++) {
    const v = vMin + ((vMax - vMin) * iv) / (vCount - 1);
    for (let iw = 0; iw < wCount; iw++) {
      const w = wMin + ((wMax - wMin) * iw) / (wCount - 1);
      const points = simulateArc(agent.pose, v, w, cfg);
      let collision = false;
      let minClear = Infinity;
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const staticC = clearanceOf.at(p.x, p.y) - agent.radius;
        if (staticC < 0 && circleCollides(grid, p.x, p.y, agent.radius)) {
          if (!(currentlyColliding && i < 3)) {
            collision = true;
            minClear = 0;
            break;
          }
        }
        const dynC = dynamicClearance(p.x, p.y, agent.radius, obstacles, others, agent.id, (i + 1) * cfg.dt);
        minClear = Math.min(minClear, staticC, dynC);
        if (dynC < 0.02) {
          collision = true;
          break;
        }
      }
      const end = points[points.length - 1] ?? agent.pose;
      const headingErr = Math.abs(wrapAngle(Math.atan2(look.y - end.y, look.x - end.x) - end.theta));
      const heading = 1 - headingErr / Math.PI;
      const clearance = clamp(minClear / 1.5, 0, 1);
      const velocity = cfg.maxV <= 1e-6 ? 0 : clamp(v / cfg.maxV, 0, 1);
      const before = dist(agent.pose.x, agent.pose.y, look.x, look.y);
      const after = dist(end.x, end.y, look.x, look.y);
      const progress = clamp((before - after) / Math.max(before, 0.2), -0.2, 1);
      const pathAlign = 0.55 * (1 / (1 + projectOnPath(end.x, end.y, path).d)) + 0.45 * Math.max(0, progress);
      const arc: TrajectoryArc = {
        v,
        w,
        points,
        score: 0,
        heading,
        clearance,
        velocity,
        pathAlign,
        collision,
        winner: false,
      };
      arc.score = scoreTrajectory(arc, cfg);
      if (!collision && v < 0.04) arc.score -= 0.18;
      arcs.push(arc);
      if (!collision && (!best || arc.score > best.score)) best = arc;
    }
  }

  if (best) best.winner = true;
  const blocked = !best;
  let command: VelocityCommand = best
    ? { linearV: best.v, angularW: best.w }
    : { linearV: 0, angularW: clamp(face * 1.6, -cfg.maxW, cfg.maxW) };
  if (best && best.v < 0.04 && distGoal > cfg.goalTolerance) {
    // 蠕行脱困也必须通过碰撞检查，否则只允许原地转向。
    const creepSafe =
      Math.abs(face) < 0.4 &&
      simulateArc(agent.pose, CREEP_V, 0, { ...cfg, predictTime: 0.5 }).every(
        (p, i) =>
          !circleCollides(grid, p.x, p.y, agent.radius) &&
          dynamicClearance(p.x, p.y, agent.radius, obstacles, others, agent.id, (i + 1) * cfg.dt) >= 0.02,
      );
    command = { linearV: creepSafe ? CREEP_V : 0, angularW: clamp(face * 1.8, -cfg.maxW, cfg.maxW) };
  }

  return {
    command,
    debug: {
      planner: "dwa",
      arcs,
      forces: [],
      blocked,
      stuck: blocked,
      lookahead: look,
    },
  };
}
