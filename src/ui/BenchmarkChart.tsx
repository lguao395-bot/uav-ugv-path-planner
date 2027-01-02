import type { BenchmarkRow } from "../core/benchmark";
import type { MonteCarloRow } from "../core/montecarlo";

interface Bar {
  name: string;
  length: number;
  time: number;
}

function Bars({ rows, lengthLabel, timeLabel }: { rows: Bar[]; lengthLabel: string; timeLabel: string }) {
  if (rows.length === 0) return null;
  const maxLen = Math.max(...rows.map((r) => r.length), 0.1);
  const maxTime = Math.max(...rows.map((r) => r.time), 0.1);
  return (
    <div className="chart">
      <div className="chart-legend">
        <span className="len">{lengthLabel}</span>
        <span className="time">{timeLabel}</span>
      </div>
      {rows.map((row) => (
        <div className="chart-row" key={row.name}>
          <span className="chart-name">{row.name}</span>
          <div className="bar len"><i style={{ width: `${(row.length / maxLen) * 100}%` }} /></div>
          <span className="num">{row.length > 0 ? `${row.length.toFixed(1)} m` : "-"}</span>
          <div className="bar time"><i style={{ width: `${(row.time / maxTime) * 100}%` }} /></div>
          <span className="num">{row.time.toFixed(1)} ms</span>
        </div>
      ))}
    </div>
  );
}

export function BenchmarkChart({ rows }: { rows: BenchmarkRow[] }) {
  return <Bars rows={rows.map((r) => ({ name: r.algorithm, length: r.success ? r.pathLength : 0, time: r.computeTimeMs }))} lengthLabel="路径长度" timeLabel="计算时间" />;
}

export function MonteCarloChart({ rows }: { rows: MonteCarloRow[] }) {
  return <Bars rows={rows.map((r) => ({ name: r.algorithm, length: r.pathLength.mean, time: r.computeTimeMs.mean }))} lengthLabel="路径长度均值" timeLabel="规划耗时均值" />;
}
