import { runBenchmark, type BenchmarkRow } from "../core/benchmark";
import type { SimEngine } from "../sim/engine";
import type { ActionPlan, HighLevelAction } from "./types";

export interface ExecuteContext {
  engine: SimEngine;
  onBenchmark?: (rows: BenchmarkRow[]) => void;
}

function describe(action: HighLevelAction): string {
  return JSON.stringify(action);
}

export function executeActionPlan(plan: ActionPlan, ctx: ExecuteContext): string[] {
  const results: string[] = [];
  const { engine } = ctx;

  for (const action of plan.actions) {
    if (action.type === "switch_preset") {
      engine.loadScenario(action.preset);
      results.push(`已切换场景 ${action.preset}。${engine.statusText}`);
      continue;
    }
    if (action.type === "set_planners") {
      if (action.global) engine.setGlobalPlanner(action.global);
      if (action.local) engine.localPlanner = action.local;
      results.push(`规划器已更新：全局 ${engine.globalPlanner}，局部 ${engine.localPlanner}`);
      continue;
    }
    if (action.type === "add_no_fly_zone") {
      engine.addNoFlyZone(action.x, action.y, action.width, action.height, action.ceilingM);
      results.push(engine.statusText);
      continue;
    }
    if (action.type === "add_moving_obstacle") {
      engine.addPatrolObstacle(action.ax, action.ay, action.bx, action.by);
      const obs = engine.obstacles[engine.obstacles.length - 1];
      if (obs) {
        if (action.speed !== undefined) obs.speed = action.speed;
        if (action.radius !== undefined) obs.radius = action.radius;
      }
      results.push(`已添加动态障碍，当前 ${engine.obstacles.length} 个`);
      continue;
    }
    if (action.type === "set_start_goal") {
      if (engine.multiAgent) {
        results.push("多机任务的起终点由场景预设决定，未修改。请先切换到单机场景");
        continue;
      }
      engine.setStart(action.startX ?? engine.start.x, action.startY ?? engine.start.y);
      engine.setGoal(action.goalX ?? engine.goal.x, action.goalY ?? engine.goal.y);
      results.push(`起点/终点已更新：S(${engine.start.x.toFixed(1)},${engine.start.y.toFixed(1)}) G(${engine.goal.x.toFixed(1)},${engine.goal.y.toFixed(1)})`);
      continue;
    }
    if (action.type === "run_benchmark") {
      const rows = runBenchmark(engine.mapForPlanning(), engine.start, engine.goal, engine.config);
      ctx.onBenchmark?.(rows);
      const ranked = rows
        .filter((r) => r.success)
        .slice()
        .sort((a, b) => a.pathLength - b.pathLength);
      const best = ranked[0];
      const astar = rows.find((r) => r.algorithm.startsWith("A*") && !r.smoothed);
      const rrt = rows.find((r) => r.algorithm.startsWith("RRT*") && !r.smoothed);
      const compare =
        astar && rrt
          ? `A* 长度 ${astar.pathLength.toFixed(2)} m，RRT* 长度 ${rrt.pathLength.toFixed(2)} m。`
          : "";
      results.push(`基准完成。${compare}${best ? `当前最短：${best.algorithm} ${best.pathLength.toFixed(2)} m` : "无成功路径"}`);
      continue;
    }
    if (action.type === "start_sim") {
      if (engine.phase === "idle" || engine.agents.every((agent) => agent.path.length === 0)) {
        engine.plan(true);
      }
      engine.play();
      results.push(`底层已接管执行：${engine.statusText}`);
      continue;
    }
    if (action.type === "pause_sim") {
      engine.pause();
      results.push("仿真已暂停，底层速度指令保持为零。");
      continue;
    }
    if (action.type === "trigger_rtl") {
      engine.triggerRtl();
      results.push(engine.statusText);
      continue;
    }
    results.push(`未执行：${describe(action)}`);
  }

  return results;
}
