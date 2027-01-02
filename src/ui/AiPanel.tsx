import { useMemo, useState } from "react";
import { decideHighLevelPlan } from "../ai/dispatch";
import { executeActionPlan } from "../ai/execute";
import { QUICK_COMMANDS } from "../ai/offlineParser";
import { clearByokConfig, hasUsableByok, isAllowedBaseUrl, loadByokConfig, saveByokConfig } from "../ai/storage";
import type { ByokConfig, DispatchLogEntry } from "../ai/types";
import type { BenchmarkRow } from "../core/benchmark";
import type { SimEngine } from "../sim/engine";

interface AiPanelProps {
  engine: SimEngine;
  onBenchmark: (rows: BenchmarkRow[]) => void;
  onChanged: () => void;
}

export function AiPanel({ engine, onBenchmark, onChanged }: AiPanelProps) {
  const [open, setOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [config, setConfig] = useState<ByokConfig>(() => loadByokConfig());
  const [draft, setDraft] = useState<ByokConfig>(() => loadByokConfig());
  const [utterance, setUtterance] = useState("");
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState<DispatchLogEntry[]>([]);
  const [saveNote, setSaveNote] = useState("");

  const modeLabel = useMemo(() => {
    return hasUsableByok(config) ? "云端模型（失败则离线兜底）" : "离线兜底演示模式";
  }, [config]);

  const runCommand = async (text: string) => {
    const command = text.trim();
    if (!command || busy) return;
    setBusy(true);
    try {
      const decision = await decideHighLevelPlan(command, config);
      const results = decision.plan
        ? executeActionPlan(decision.plan, { engine, onBenchmark })
        : [decision.error ?? "未执行"];
      setLogs((prev) => [
        {
          id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
          utterance: command,
          source: decision.source,
          plan: decision.plan,
          validationError: decision.error,
          results: [decision.note, ...results],
        },
        ...prev,
      ].slice(0, 8));
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="ai-panel">
      <button type="button" className="ai-toggle" onClick={() => setOpen((v) => !v)}>
        AI 智能调度（高层大脑） {open ? "▾" : "▸"}
      </button>
      {open && (
        <>
          <p className="hint">
            高层只输出白名单 JSON，底层仍由 A* / DWA 等经典规划器执行。断网或接口失败时自动离线兜底。当前模式：{modeLabel}
          </p>
          <div className="chip-row">
            {QUICK_COMMANDS.map((cmd) => (
              <button key={cmd} type="button" className="chip" disabled={busy} onClick={() => void runCommand(cmd)}>
                {cmd}
              </button>
            ))}
          </div>
          <div className="ai-input-row">
            <input
              value={utterance}
              onChange={(e) => setUtterance(e.target.value)}
              placeholder="输入中文指令，例如：切换到多机配送模式并启动"
              onKeyDown={(e) => {
                if (e.key === "Enter") void runCommand(utterance);
              }}
            />
            <button type="button" className="primary" disabled={busy} onClick={() => void runCommand(utterance)}>
              {busy ? "调度中" : "下达指令"}
            </button>
          </div>
          <button type="button" onClick={() => setSettingsOpen((v) => !v)}>
            {settingsOpen ? "收起 API 配置" : "可选 API 配置（BYOK）"}
          </button>
          {settingsOpen && (
            <div className="byok-box">
              <p className="hint">密钥仅保存在本地浏览器，不上传服务器。不填也可完整演示离线调度。</p>
              <label>
                Base URL
                <input
                  value={draft.baseUrl}
                  onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                  placeholder="https://openrouter.ai/api/v1"
                />
              </label>
              <label>
                API Key
                <input
                  type="password"
                  value={draft.apiKey}
                  onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                  placeholder="仅保存在本机 localStorage"
                  autoComplete="off"
                />
              </label>
              <label>
                Model
                <input
                  value={draft.model}
                  onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                  placeholder="deepseek-chat 或其它兼容模型名"
                />
              </label>
              <div className="row-btns">
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    if (draft.baseUrl.trim() && !isAllowedBaseUrl(draft.baseUrl.trim())) {
                      setSaveNote("Base URL 必须是 https，或本机 localhost / 127.0.0.1。");
                      return;
                    }
                    saveByokConfig(draft);
                    setConfig(loadByokConfig());
                    setSaveNote(hasUsableByok(draft) ? "已保存到本地浏览器。" : "已保存。未填完整时继续使用离线兜底。");
                  }}
                >
                  保存到本地
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearByokConfig();
                    const empty = { baseUrl: "", apiKey: "", model: "" };
                    setDraft(empty);
                    setConfig(empty);
                    setSaveNote("已清除本地密钥，当前为离线兜底演示模式。");
                  }}
                >
                  清除密钥
                </button>
              </div>
              {saveNote && <p className="hint">{saveNote}</p>}
            </div>
          )}
          <div className="ai-log">
            <strong>执行日志：自然语言指令 → 高层决策 JSON → 底层规划器执行结果</strong>
            {logs.length === 0 && <p className="hint">尚未下达指令。无 API Key 时将使用离线中文解析器。</p>}
            {logs.map((log) => (
              <article key={log.id}>
                <div>指令：{log.utterance}</div>
                <div>来源：{log.source === "llm" ? "云端模型" : log.source === "offline" ? "离线解析" : "离线兜底"}</div>
                <pre>{log.plan ? JSON.stringify(log.plan, null, 2) : log.validationError}</pre>
                {log.results.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
