import type { BenchmarkRow } from "../core/benchmark";
import type { MonteCarloRow } from "../core/montecarlo";

interface Props {
  rows: BenchmarkRow[];
}

interface MonteProps {
  rows: MonteCarloRow[];
}

export function BenchmarkChart({ rows }: Props) {
  if (rows.length === 0) return null;
  const maxLen = Math.max(...rows.map((r) => r.pathLength), 0.1);
  const maxTime = Math.max(...rows.map((r) => r.computeTimeMs), 0.1);
  return (
    <div className="chart">
      {rows.map((row) => (
        <div className="chart-row" key={row.algorithm}>
          <span className="chart-label">{row.algorithm}</span>
          <div className="chart-bars">
            <div className="bar len" style={{ width: `${(row.pathLength / maxLen) * 100}%` }} title={`长度 ${row.pathLength.toFixed(2)} m`} />
            <div className="bar time" style={{ width: `${(row.computeTimeMs / maxTime) * 100}%` }} title={`耗时 ${row.computeTimeMs.toFixed(1)} ms`} />
          </div>
        </div>
      ))}
      <div className="chart-legend">
        <span className="len">路径长度</span>
        <span className="time">计算时间</span>
      </div>
    </div>
  );
}

export function MonteCarloChart({ rows }: MonteProps) {
  if (rows.length === 0) return null;
  const maxLen = Math.max(...rows.map((r) => r.pathLength.mean), 0.1);
  const maxTime = Math.max(...rows.map((r) => r.computeTimeMs.mean), 0.1);
  return (
    <div className="chart">
      {rows.map((row) => (
        <div className="chart-row" key={row.algorithm}>
          <span className="chart-label">{row.algorithm}</span>
          <div className="chart-bars">
            <div className="bar len" style={{ width: `${(row.pathLength.mean / maxLen) * 100}%` }} title={`长度均值 ${row.pathLength.mean.toFixed(2)} m`} />
            <div className="bar time" style={{ width: `${(row.computeTimeMs.mean / maxTime) * 100}%` }} title={`耗时均值 ${row.computeTimeMs.mean.toFixed(1)} ms`} />
          </div>
        </div>
      ))}
      <div className="chart-legend">
        <span className="len">路径长度均值</span>
        <span className="time">规划耗时均值</span>
      </div>
    </div>
  );
}
