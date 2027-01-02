import { isAllowedBaseUrl } from "./storage";
import type { ByokConfig } from "./types";
import { validateActionPlan } from "./validate";
import type { ActionPlan } from "./types";

const SYSTEM_PROMPT = `你是无人机/无人车仿真平台的高层调度员。你只能输出一个 JSON 对象，不要输出其它文字。
JSON 格式：
{"summary":"中文一句话","actions":[...]}
actions 中每条必须是以下类型之一：
- {"type":"switch_preset","preset":"warehouse"|"utrap"|"dynamic"|"intersection"}
- {"type":"set_planners","global":"astar"|"thetastar"|"jps"|"rrtstar","local":"dwa"|"apf"}
- {"type":"add_no_fly_zone","x":number,"y":number,"width":number,"height":number,"ceilingM":number}（ceilingM 为升限米数，可省略）
- {"type":"add_moving_obstacle","ax":number,"ay":number,"bx":number,"by":number,"speed":number,"radius":number}
- {"type":"set_start_goal","startX":number,"startY":number,"goalX":number,"goalY":number}
- {"type":"run_benchmark"}
- {"type":"start_sim"}
- {"type":"pause_sim"}
- {"type":"trigger_rtl"}
禁止输出速度、角速度、cmd_vel 或任何底层控制量。地图大约 20m x 12m。一次最多 8 条动作。`;

export interface LlmDispatchResult {
  ok: boolean;
  plan?: ActionPlan;
  error?: string;
}

function completionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  if (trimmed.endsWith("/v1")) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

export async function requestLlmPlan(utterance: string, config: ByokConfig): Promise<LlmDispatchResult> {
  if (!isAllowedBaseUrl(config.baseUrl)) {
    return { ok: false, error: "Base URL 必须是 https，或本机 localhost/127.0.0.1" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(completionsUrl(config.baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: utterance },
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, error: `模型接口返回 HTTP ${response.status}` };
    }
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) return { ok: false, error: "模型没有返回内容" };
    const validated = validateActionPlan(content);
    if (!validated.ok) return { ok: false, error: validated.error };
    return { ok: true, plan: validated.plan };
  } catch (error) {
    const message = error instanceof Error ? error.message : "网络错误";
    return { ok: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}
