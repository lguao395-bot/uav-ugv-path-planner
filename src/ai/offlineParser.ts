import type { ActionPlan, GlobalPlannerName } from "./types";

const PLANNER_KEYWORDS: Array<[string, GlobalPlannerName]> = [
  ["theta", "thetastar"],
  ["jps", "jps"],
  ["跳点", "jps"],
  ["rrt", "rrtstar"],
  ["a*", "astar"],
  ["astar", "astar"],
  ["a星", "astar"],
];

function normalize(text: string): string {
  return text.replace(/\s+/g, "").toLowerCase();
}

export const QUICK_COMMANDS = [
  "切换到多机配送模式并启动",
  "在地图中央划定临时禁行区并重新规划",
  "对比 A* 和 RRT* 哪种路线更短",
  "开启 U 型陷阱对比 APF 和 DWA",
  "全员暂停 / 触发离线安全返航",
] as const;

export function parseOfflineCommand(utterance: string): ActionPlan | null {
  const text = normalize(utterance);
  if (!text) return null;
  const planner = PLANNER_KEYWORDS.find(([word]) => text.includes(word))?.[1];
  const compares = text.includes("对比") || text.includes("比较");

  if (text.includes("多机") && (text.includes("配送") || text.includes("交叉") || text.includes("启动") || text.includes("模式"))) {
    return {
      summary: "切换到多机交叉路口配送，并启动底层时空规划与局部避让。",
      actions: [{ type: "switch_preset", preset: "intersection" }, { type: "start_sim" }],
    };
  }

  if (text.includes("禁行") || text.includes("禁飞") || (text.includes("中央") && text.includes("规划"))) {
    const ceiling = text.match(/(?:升限|限高|高度)(?:为|是|到|:|：)?(\d+(?:\.\d+)?)/);
    return {
      summary: "在地图中央划定临时禁行区，并由底层规划器重新规划。",
      actions: [
        {
          type: "add_no_fly_zone",
          x: 8.8,
          y: 5.2,
          width: 2.4,
          height: 1.8,
          ...(ceiling ? { ceilingM: Number(ceiling[1]) } : {}),
        },
        { type: "start_sim" },
      ],
    };
  }

  const comparesLocal = text.includes("apf") || text.includes("dwa") || text.includes("陷阱");
  if ((compares && !comparesLocal) || (planner === "rrtstar" && /a\*|astar|a星/.test(text))) {
    return {
      summary: "调用底层基准测试，比较 A* 与 RRT* 等算法的路径长度。",
      actions: [{ type: "run_benchmark" }],
    };
  }

  if (text.includes("u型") || text.includes("u形") || text.includes("陷阱") || (text.includes("apf") && text.includes("dwa"))) {
    return {
      summary: "加载 U 型陷阱，先用 APF 展示局部极小；面试时可再切到 A* + DWA 对比逃逸。",
      actions: [
        { type: "switch_preset", preset: "utrap" },
        { type: "set_planners", global: "astar", local: "apf" },
        { type: "start_sim" },
      ],
    };
  }

  const wantsRtl = text.includes("返航") || text.includes("rtl") || text.includes("回家");
  const wantsPause = text.includes("暂停") || text.includes("全员停") || text.includes("停止");
  if (wantsRtl && wantsPause) {
    return {
      summary: "全员暂停后触发离线安全返航：目标改回出发点，由底层规划器重新规划。",
      actions: [{ type: "pause_sim" }, { type: "trigger_rtl" }],
    };
  }

  if (wantsRtl) {
    return {
      summary: "触发离线安全返航：暂停当前任务，将目标改回起飞/出发点并重新规划。",
      actions: [{ type: "trigger_rtl" }],
    };
  }

  if (wantsPause) {
    return {
      summary: "全员暂停，底层控制器输出零速度。",
      actions: [{ type: "pause_sim" }],
    };
  }

  if (text.includes("动态") && (text.includes("障碍") || text.includes("穿梭"))) {
    return {
      summary: "切换到动态穿梭障碍场景并启动 DWA 局部避障。",
      actions: [
        { type: "switch_preset", preset: "dynamic" },
        { type: "set_planners", ...(planner ? { global: planner } : {}), local: "dwa" },
        { type: "start_sim" },
      ],
    };
  }

  if (text.includes("启动") || text.includes("开始") || text.includes("播放")) {
    return {
      summary: "启动当前场景的底层规划与执行。",
      actions: [...(planner ? [{ type: "set_planners" as const, global: planner }] : []), { type: "start_sim" }],
    };
  }

  if (planner) {
    return {
      summary: "切换全局规划算法，并由底层规划器重新规划执行。",
      actions: [{ type: "set_planners", global: planner }, { type: "start_sim" }],
    };
  }

  return null;
}
