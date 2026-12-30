import { parseOfflineCommand } from "./offlineParser";
import { requestLlmPlan } from "./llmClient";
import { hasUsableByok } from "./storage";
import type { ActionPlan, ByokConfig } from "./types";
import { validateActionPlan } from "./validate";

export interface DispatchDecision {
  source: "offline" | "llm" | "offline-fallback";
  plan: ActionPlan | null;
  error?: string;
  note: string;
}

function browserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export async function decideHighLevelPlan(utterance: string, config: ByokConfig): Promise<DispatchDecision> {
  const offline = parseOfflineCommand(utterance);
  const disconnected = browserOffline();

  if (!hasUsableByok(config) || disconnected) {
    if (!offline) {
      return {
        source: "offline",
        plan: null,
        error: disconnected
          ? "浏览器当前离线，且离线兜底未能理解该指令。可点击快捷指令。"
          : "离线兜底未能理解该指令。可点击快捷指令，或配置本地 API 后再试。",
        note: disconnected ? "浏览器离线，使用离线确定性调度。" : "未配置 API Key，使用离线确定性调度。",
      };
    }
    const checked = validateActionPlan(offline);
    if (!checked.ok) {
      return { source: "offline", plan: null, error: checked.error, note: "离线计划未通过校验" };
    }
    return {
      source: "offline",
      plan: checked.plan,
      note: disconnected ? "浏览器离线，已启用离线兜底调度。" : "离线兜底调度已生成高层 JSON。",
    };
  }

  const llm = await requestLlmPlan(utterance, config);
  if (llm.ok && llm.plan) {
    return { source: "llm", plan: llm.plan, note: "云端模型返回的 JSON 已通过白名单校验。" };
  }

  if (offline) {
    const checked = validateActionPlan(offline);
    if (checked.ok) {
      return {
        source: "offline-fallback",
        plan: checked.plan,
        note: `云端不可用（${llm.error ?? "未知错误"}），已切换离线兜底。`,
      };
    }
  }

  return {
    source: "offline-fallback",
    plan: null,
    error: llm.error ?? "调度失败",
    note: "云端与离线兜底都未能生成合法计划。",
  };
}
