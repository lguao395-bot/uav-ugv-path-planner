import {
  ALLOWED_ACTION_TYPES,
  MAP_HEIGHT_M,
  MAP_WIDTH_M,
  type ActionPlan,
  type AllowedActionType,
  type GlobalPlannerName,
  type HighLevelAction,
  type LocalPlannerName,
  type PresetId,
  type ValidationResult,
} from "./types";

const PRESETS: PresetId[] = ["warehouse", "utrap", "dynamic", "intersection"];
const GLOBALS: GlobalPlannerName[] = ["astar", "thetastar", "jps", "rrtstar"];
const LOCALS: LocalPlannerName[] = ["dwa", "apf"];
const MAX_ACTIONS = 8;

const FORBIDDEN_KEYS = [
  "linearV",
  "angularW",
  "cmd_vel",
  "cmdVel",
  "twist",
  "velocity",
  "steering",
  "dwaSample",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function clampMapX(v: number): number {
  return Math.min(MAP_WIDTH_M - 0.4, Math.max(0.4, v));
}

function clampMapY(v: number): number {
  return Math.min(MAP_HEIGHT_M - 0.4, Math.max(0.4, v));
}

function hasForbiddenControl(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasForbiddenControl);
  if (!isRecord(value)) return false;
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.includes(key)) return true;
    if (hasForbiddenControl(value[key])) return true;
  }
  return false;
}

function parseAction(raw: unknown, index: number): HighLevelAction | string {
  if (!isRecord(raw)) return `第 ${index + 1} 条动作不是对象`;
  const type = raw.type;
  if (typeof type !== "string" || !ALLOWED_ACTION_TYPES.includes(type as AllowedActionType)) {
    return `第 ${index + 1} 条动作类型不在允许列表中`;
  }

  if (type === "switch_preset") {
    if (typeof raw.preset !== "string" || !PRESETS.includes(raw.preset as PresetId)) {
      return "switch_preset 需要合法 preset";
    }
    return { type, preset: raw.preset as PresetId };
  }

  if (type === "set_planners") {
    const action: HighLevelAction = { type: "set_planners" };
    if (raw.global !== undefined) {
      if (typeof raw.global !== "string" || !GLOBALS.includes(raw.global as GlobalPlannerName)) {
        return "set_planners.global 非法";
      }
      action.global = raw.global as GlobalPlannerName;
    }
    if (raw.local !== undefined) {
      if (typeof raw.local !== "string" || !LOCALS.includes(raw.local as LocalPlannerName)) {
        return "set_planners.local 非法";
      }
      action.local = raw.local as LocalPlannerName;
    }
    if (!action.global && !action.local) return "set_planners 至少指定 global 或 local";
    return action;
  }

  if (type === "add_no_fly_zone") {
    const x = asFiniteNumber(raw.x);
    const y = asFiniteNumber(raw.y);
    const width = asFiniteNumber(raw.width);
    const height = asFiniteNumber(raw.height);
    if (x === null || y === null || width === null || height === null) {
      return "add_no_fly_zone 需要数值 x/y/width/height";
    }
    if (width <= 0.2 || height <= 0.2 || width > 8 || height > 6) {
      return "禁行区尺寸超出安全范围";
    }
    const nx = Math.min(clampMapX(x), MAP_WIDTH_M - 0.8);
    const ny = Math.min(clampMapY(y), MAP_HEIGHT_M - 0.8);
    const action: HighLevelAction = {
      type,
      x: nx,
      y: ny,
      width: Math.min(width, MAP_WIDTH_M - 0.4 - nx),
      height: Math.min(height, MAP_HEIGHT_M - 0.4 - ny),
    };
    if (raw.ceilingM !== undefined) {
      const ceilingM = asFiniteNumber(raw.ceilingM);
      if (ceilingM === null || ceilingM < 1 || ceilingM > 120) return "禁飞区升限须在 1–120 m 之间";
      action.ceilingM = ceilingM;
    }
    return action;
  }

  if (type === "add_moving_obstacle") {
    const ax = asFiniteNumber(raw.ax);
    const ay = asFiniteNumber(raw.ay);
    const bx = asFiniteNumber(raw.bx);
    const by = asFiniteNumber(raw.by);
    if (ax === null || ay === null || bx === null || by === null) {
      return "add_moving_obstacle 需要巡逻端点";
    }
    const action: HighLevelAction = {
      type,
      ax: clampMapX(ax),
      ay: clampMapY(ay),
      bx: clampMapX(bx),
      by: clampMapY(by),
    };
    if (raw.speed !== undefined) {
      const speed = asFiniteNumber(raw.speed);
      if (speed === null || speed < 0.1 || speed > 1.8) return "动态障碍速度超出范围";
      action.speed = speed;
    }
    if (raw.radius !== undefined) {
      const radius = asFiniteNumber(raw.radius);
      if (radius === null || radius < 0.12 || radius > 0.8) return "动态障碍半径超出范围";
      action.radius = radius;
    }
    return action;
  }

  if (type === "set_start_goal") {
    const action: HighLevelAction = { type: "set_start_goal" };
    const fields: Array<["startX" | "startY" | "goalX" | "goalY", boolean]> = [
      ["startX", true],
      ["startY", false],
      ["goalX", true],
      ["goalY", false],
    ];
    let any = false;
    for (const [key, isX] of fields) {
      if (raw[key] === undefined) continue;
      const n = asFiniteNumber(raw[key]);
      if (n === null) return `set_start_goal.${key} 必须是数字`;
      action[key] = isX ? clampMapX(n) : clampMapY(n);
      any = true;
    }
    if (!any) return "set_start_goal 至少给出一个坐标";
    return action;
  }

  return { type } as HighLevelAction;
}

export function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error("未找到 JSON 对象");
  }
  return JSON.parse(candidate.slice(start, end + 1)) as unknown;
}

export function validateActionPlan(input: unknown): ValidationResult {
  let value = input;
  if (typeof input === "string") {
    try {
      value = extractJsonObject(input);
    } catch {
      return { ok: false, error: "无法解析高层决策 JSON" };
    }
  }

  if (!isRecord(value)) return { ok: false, error: "决策结果必须是 JSON 对象" };
  if (hasForbiddenControl(value)) {
    return { ok: false, error: "高层决策不得包含底层速度或转向控制量" };
  }
  if (!Array.isArray(value.actions)) return { ok: false, error: "缺少 actions 数组" };
  if (value.actions.length === 0) return { ok: false, error: "actions 不能为空" };
  if (value.actions.length > MAX_ACTIONS) return { ok: false, error: `一次最多执行 ${MAX_ACTIONS} 条高层动作` };

  const actions: HighLevelAction[] = [];
  for (let i = 0; i < value.actions.length; i++) {
    const parsed = parseAction(value.actions[i], i);
    if (typeof parsed === "string") return { ok: false, error: parsed };
    actions.push(parsed);
  }

  const summary = typeof value.summary === "string" && value.summary.trim() ? value.summary.trim() : "已生成高层动作计划";
  const plan: ActionPlan = { summary, actions };
  return { ok: true, plan };
}
