export const ALLOWED_ACTION_TYPES = [
  "switch_preset",
  "set_planners",
  "add_no_fly_zone",
  "add_moving_obstacle",
  "set_start_goal",
  "run_benchmark",
  "start_sim",
  "pause_sim",
  "trigger_rtl",
] as const;

export type AllowedActionType = (typeof ALLOWED_ACTION_TYPES)[number];

export type PresetId = "warehouse" | "utrap" | "dynamic" | "intersection";
export type GlobalPlannerName = "astar" | "thetastar" | "jps" | "rrtstar";
export type LocalPlannerName = "dwa" | "apf";

export interface SwitchPresetAction {
  type: "switch_preset";
  preset: PresetId;
}

export interface SetPlannersAction {
  type: "set_planners";
  global?: GlobalPlannerName;
  local?: LocalPlannerName;
}

export interface AddNoFlyZoneAction {
  type: "add_no_fly_zone";
  x: number;
  y: number;
  width: number;
  height: number;
  /** 升限（米），缺省时由引擎使用默认值 */
  ceilingM?: number;
}

export interface AddMovingObstacleAction {
  type: "add_moving_obstacle";
  ax: number;
  ay: number;
  bx: number;
  by: number;
  speed?: number;
  radius?: number;
}

export interface SetStartGoalAction {
  type: "set_start_goal";
  startX?: number;
  startY?: number;
  goalX?: number;
  goalY?: number;
}

export interface RunBenchmarkAction {
  type: "run_benchmark";
}

export interface StartSimAction {
  type: "start_sim";
}

export interface PauseSimAction {
  type: "pause_sim";
}

export interface TriggerRtlAction {
  type: "trigger_rtl";
}

export type HighLevelAction =
  | SwitchPresetAction
  | SetPlannersAction
  | AddNoFlyZoneAction
  | AddMovingObstacleAction
  | SetStartGoalAction
  | RunBenchmarkAction
  | StartSimAction
  | PauseSimAction
  | TriggerRtlAction;

export interface ActionPlan {
  summary: string;
  actions: HighLevelAction[];
}

export interface ValidationOk {
  ok: true;
  plan: ActionPlan;
}

export interface ValidationErr {
  ok: false;
  error: string;
}

export type ValidationResult = ValidationOk | ValidationErr;

export interface DispatchLogEntry {
  id: string;
  utterance: string;
  source: "offline" | "llm" | "offline-fallback";
  plan: ActionPlan | null;
  validationError?: string;
  results: string[];
}

export interface ByokConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export const BYOK_STORAGE_KEY = "path-planner-byok-v1";

export const MAP_WIDTH_M = 20;
export const MAP_HEIGHT_M = 12;
