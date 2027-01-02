import { ArrowUp } from "lucide-react";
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [config, setConfig] = useState<ByokConfig>(() => loadByokConfig());
  const [draft, setDraft] = useState<ByokConfig>(() => loadByokConfig());
  const [utterance, setUtterance] = useState("");
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState<DispatchLogEntry[]>([]);
  const [saveNote, setSaveNote] = useState("");

  const modeLabel = useMemo(() => {
    return hasUsableByok(config) ? "云端模型，失败时转离线" : "离线解析";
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
    <>
      <section>
        <h2>
          AI 智能调度
          <span>{modeLabel}</span>
        </h2>
        <p className="note">用中文下达任务。AI 只做高层决策，路径和避障仍由 A*、DWA 等经典算法计算。</p>
        <div className="ai-input">
          <input
            type="text"
            value={utterance}
            onChange={(e) => setUtterance(e.target.value)}
            placeholder="输入中文指令"
            aria-label="AI 指令"
            onKeyDown={(e) => {
              if (e.key === "Enter") void runCommand(utterance);
            }}
          />
          <button type="button" className="btn primary icon" aria-label={busy ? "调度中" : "下达指令"} disabled={busy} onClick={() => void runCommand(utterance)}>
            <ArrowUp size={16} />
          </button>
        </div>
        <div className="suggestions">
          {QUICK_COMMANDS.map((cmd) => (
            <button key={cmd} type="button" disabled={busy} onClick={() => void runCommand(cmd)}>
              {cmd}
            </button>
          ))}
        </div>
      </section>
      <section className="ai-log">
        <h2>执行日志</h2>
        {logs.length === 0 && <p className="note">还没有指令。点上面的示例可以直接试。</p>}
        {logs.map((log) => (
          <article key={log.id}>
            <p className="said">{log.utterance}</p>
            {log.results.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
            <details>
              <summary>决策 JSON，{log.source === "llm" ? "云端模型" : log.source === "offline" ? "离线解析" : "离线兜底"}</summary>
              <pre>{log.plan ? JSON.stringify(log.plan, null, 2) : log.validationError}</pre>
            </details>
          </article>
        ))}
      </section>
      <section>
        <button type="button" className="btn wide" aria-expanded={settingsOpen} onClick={() => setSettingsOpen((v) => !v)}>
          {settingsOpen ? "收起模型接口" : "接入自己的模型接口（可选）"}
        </button>
        {settingsOpen && (
            <div className="byok">
              <p className="note">密钥仅保存在本地浏览器，不上传服务器。不填也可完整演示离线调度。</p>
              <label className="field">
                <span className="field-head">Base URL</span>
                <input
                  type="text"
                  value={draft.baseUrl}
                  onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                  placeholder="https://openrouter.ai/api/v1"
                />
              </label>
              <label className="field">
                <span className="field-head">API Key</span>
                <input
                  type="password"
                  value={draft.apiKey}
                  onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                  placeholder="仅保存在本机 localStorage"
                  autoComplete="off"
                />
              </label>
              <label className="field">
                <span className="field-head">Model</span>
                <input
                  type="text"
                  value={draft.model}
                  onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                  placeholder="deepseek-chat 或其它兼容模型名"
                />
              </label>
              <div className="btn-row">
                <button
                  type="button"
                  className="btn"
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
                  className="btn"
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
              {saveNote && <p className="note">{saveNote}</p>}
            </div>
        )}
      </section>
    </>
  );
}
