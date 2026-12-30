import { nearestObstacleVector } from "./collision";
import { clamp, dist, wrapAngle } from "./math";
import type {
  AgentState,
  ApfConfig,
  DynamicObstacle,
  ForceVector,
  LocalPlanResult,
  OccupancyGrid,
} from "./types";

export function computeApfForces(
  agent: AgentState,
  grid: OccupancyGrid,
  obstacles: DynamicObstacle[],
  others: AgentState[],
  cfg: ApfConfig,
): { fx: number; fy: number; vectors: ForceVector[] } {
  const gx = agent.goal.x - agent.pose.x;
  const gy = agent.goal.y - agent.pose.y;
  const gDist = Math.max(Math.hypot(gx, gy), 1e-4);
  let ax = cfg.attractiveGain * (gx / gDist) * Math.min(gDist, 2.5);
  let ay = cfg.attractiveGain * (gy / gDist) * Math.min(gDist, 2.5);
  const vectors: ForceVector[] = [
    { x: agent.pose.x, y: agent.pose.y, fx: ax, fy: ay, kind: "attractive" },
  ];

  const applyRepulse = (ox: number, oy: number, extraR: number) => {
    const dx = agent.pose.x - ox;
    const dy = agent.pose.y - oy;
    const d = Math.max(Math.hypot(dx, dy) - extraR, 1e-3);
    if (d >= cfg.influenceRadius) return;
    const mag = cfg.repulsiveGain * (1 / d - 1 / cfg.influenceRadius) * (1 / (d * d));
    const fx = mag * (dx / Math.max(Math.hypot(dx, dy), 1e-4));
    const fy = mag * (dy / Math.max(Math.hypot(dx, dy), 1e-4));
    ax += fx;
    ay += fy;
    vectors.push({ x: agent.pose.x, y: agent.pose.y, fx, fy, kind: "repulsive" });
  };

  const nearest = nearestObstacleVector(grid, agent.pose.x, agent.pose.y, cfg.influenceRadius + agent.radius);
  if (nearest) applyRepulse(nearest.x, nearest.y, agent.radius);

  for (const o of obstacles) applyRepulse(o.x, o.y, o.radius + agent.radius);
  for (const other of others) {
    if (other.id === agent.id) continue;
    applyRepulse(other.pose.x, other.pose.y, other.radius + agent.radius);
  }

  vectors.push({ x: agent.pose.x, y: agent.pose.y, fx: ax, fy: ay, kind: "total" });
  return { fx: ax, fy: ay, vectors };
}

export function planApf(
  agent: AgentState,
  grid: OccupancyGrid,
  obstacles: DynamicObstacle[],
  others: AgentState[],
  cfg: ApfConfig,
): LocalPlanResult {
  const dGoal = dist(agent.pose.x, agent.pose.y, agent.goal.x, agent.goal.y);
  if (dGoal < 0.28) {
    return {
      command: { linearV: 0, angularW: 0 },
      debug: { planner: "apf", arcs: [], forces: [], blocked: false, stuck: false, lookahead: agent.goal },
    };
  }

  const { fx, fy, vectors } = computeApfForces(agent, grid, obstacles, others, cfg);
  const mag = Math.hypot(fx, fy);
  const desired = Math.atan2(fy, fx);
  const err = wrapAngle(desired - agent.pose.theta);
  const angularW = clamp(cfg.headingGain * err, -cfg.maxW, cfg.maxW);
  const align = Math.max(0, Math.cos(err));
  const linearV = clamp(cfg.maxV * align * clamp(mag / 2.2, 0.08, 1), 0, cfg.maxV);
  const stuck = mag < 0.12 && dGoal > 0.5;

  return {
    command: { linearV, angularW },
    debug: {
      planner: "apf",
      arcs: [],
      forces: vectors,
      blocked: stuck,
      stuck,
      lookahead: agent.goal,
    },
  };
}
