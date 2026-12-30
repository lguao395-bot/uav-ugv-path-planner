import { circleCollides, clearanceAt } from "./collision";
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

function distToPath(x: number, y: number, path: Waypoint[]): number {
  if (path.length === 0) return 0;
  let best = Infinity;
  for (const p of path) best = Math.min(best, dist(x, y, p.x, p.y));
  return best;
}

export function lookaheadPoint(
  pose: { x: number; y: number },
  path: Waypoint[],
  lookahead: number,
): { x: number; y: number } | null {
  if (path.length === 0) return null;
  let nearest = 0;
  let best = Infinity;
  for (let i = 0; i < path.length; i++) {
    const d = dist(pose.x, pose.y, path[i].x, path[i].y);
    if (d < best) {
      best = d;
      nearest = i;
    }
  }
  let acc = 0;
  for (let i = nearest; i < path.length - 1; i++) {
    acc += dist(path[i].x, path[i].y, path[i + 1].x, path[i + 1].y);
    if (acc >= lookahead) return { x: path[i + 1].x, y: path[i + 1].y };
  }
  const g = path[path.length - 1];
  return { x: g.x, y: g.y };
}

function dynamicClearance(
  x: number,
  y: number,
  radius: number,
  obstacles: DynamicObstacle[],
  others: AgentState[],
  selfId: string,
): number {
  let m = Infinity;
  for (const o of obstacles) {
    m = Math.min(m, dist(x, y, o.x, o.y) - o.radius - radius);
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
  const look = lookaheadPoint(agent.pose, path, 1.1) ?? goal;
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

  const currentlyColliding = circleCollides(grid, agent.pose.x, agent.pose.y, agent.radius * 0.92);
  const vNow = agent.twist.linearV;
  const wNow = agent.twist.angularW;
  const vMin = clamp(vNow - cfg.maxAccV * cfg.dt, cfg.minV, cfg.maxV);
  const vMax = clamp(vNow + cfg.maxAccV * cfg.dt, cfg.minV, cfg.maxV);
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
        if (circleCollides(grid, p.x, p.y, agent.radius * 0.92)) {
          if (!(currentlyColliding && i < 3)) {
            collision = true;
            minClear = 0;
            break;
          }
        }
        const staticC = clearanceAt(grid, p.x, p.y) - agent.radius;
        const dynC = dynamicClearance(p.x, p.y, agent.radius, obstacles, others, agent.id);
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
      const pathAlign = 0.55 * (1 / (1 + distToPath(end.x, end.y, path))) + 0.45 * Math.max(0, progress);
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
  const face = wrapAngle(Math.atan2(look.y - agent.pose.y, look.x - agent.pose.x) - agent.pose.theta);
  let command: VelocityCommand = best
    ? { linearV: best.v, angularW: best.w }
    : { linearV: 0, angularW: clamp(face * 1.6, -cfg.maxW, cfg.maxW) };
  if (best && best.v < 0.04 && dist(agent.pose.x, agent.pose.y, agent.goal.x, agent.goal.y) > cfg.goalTolerance) {
    command = {
      linearV: Math.abs(face) < 0.4 ? 0.22 : 0,
      angularW: clamp(face * 1.8, -cfg.maxW, cfg.maxW),
    };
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
