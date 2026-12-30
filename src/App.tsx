import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { runBenchmark, type BenchmarkRow } from "./core/benchmark";
import { exportMavlinkWaypoints, exportRos2Json, exportWaypointCsv } from "./core/export";
import { runMonteCarlo, type MonteCarloReport } from "./core/montecarlo";
import type { GlobalPlannerKind, HeuristicKind, LocalPlannerKind } from "./core/types";
import { UAV_ALTITUDE_LAYERS } from "./core/uav";
import { renderCanvas2D, screenToWorld, type CanvasTheme, type ViewTransform } from "./render/canvas2d";
import { View3D } from "./render/view3d";
import { SimEngine, type EditorTool } from "./sim/engine";
import { SCENARIOS } from "./sim/scenarios";
import { AiPanel } from "./ui/AiPanel";
import { BenchmarkChart, MonteCarloChart } from "./ui/BenchmarkChart";
import { Guide } from "./ui/Guide";
import "./index.css";

function download(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function formatMeanStd(mean: number, std: number, digits = 2): string {
  return `${mean.toFixed(digits)} ± ${std.toFixed(digits)}`;
}

export default function App() {
  const engineRef = useRef(new SimEngine("warehouse"));
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const canvas3dRef = useRef<HTMLCanvasElement>(null);
  const view3dRef = useRef<View3D | null>(null);
  const transformRef = useRef<ViewTransform | null>(null);
  const draggingRef = useRef<"start" | "goal" | "paint" | null>(null);

  const [uiTick, setUiTick] = useState(0);
  const [view3d, setView3d] = useState(false);
  const [view3dError, setView3dError] = useState<string | null>(null);
  const [tool, setTool] = useState<EditorTool>("draw");
  const [guideOpen, setGuideOpen] = useState(false);
  const [bench, setBench] = useState<BenchmarkRow[]>([]);
  const [monte, setMonte] = useState<MonteCarloReport | null>(null);
  const [monteBusy, setMonteBusy] = useState(false);
  const [brush, setBrush] = useState(0.32);
  const [theme, setTheme] = useState<CanvasTheme>("light");
  const [leftTab, setLeftTab] = useState<"scene" | "plan" | "edit" | "uav">("scene");
  const [rightTab, setRightTab] = useState<"ai" | "telem" | "bench">("telem");
  const [nfzCeiling, setNfzCeiling] = useState(30);
  const themeRef = useRef<CanvasTheme>("light");
  themeRef.current = theme;

  const engine = engineRef.current;
  const snap = engine.snapshot();

  const refresh = useCallback(() => setUiTick((n) => n + 1), []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio, 2);
      canvas.width = Math.floor(parent.clientWidth * dpr);
      canvas.height = Math.floor(parent.clientHeight * dpr);
      canvas.style.width = `${parent.clientWidth}px`;
      canvas.style.height = `${parent.clientHeight}px`;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas.parentElement!);
    return () => ro.disconnect();
  }, [view3d]);

  useEffect(() => {
    if (!view3d) {
      view3dRef.current?.dispose();
      view3dRef.current = null;
      setView3dError(null);
      return;
    }
    const canvas = canvas3dRef.current;
    if (!canvas) return;
    let view: View3D;
    try {
      view = new View3D(canvas);
    } catch (error) {
      const message = error instanceof Error ? error.message : "无法创建三维视图";
      setView3dError(message);
      return;
    }
    setView3dError(null);
    view3dRef.current = view;
    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      view.resize(parent.clientWidth, parent.clientHeight);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas.parentElement!);
    return () => {
      ro.disconnect();
      view.dispose();
      view3dRef.current = null;
    };
  }, [view3d]);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let uiAcc = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      engine.tick(dt);
      const current = engine.snapshot();
      if (!view3d && canvasRef.current) {
        transformRef.current = renderCanvas2D(canvasRef.current, current, themeRef.current);
      } else if (view3d && view3dRef.current) {
        try {
          view3dRef.current.render(current);
        } catch {
          view3dRef.current.dispose();
          view3dRef.current = null;
        }
      }
      uiAcc += dt;
      if (uiAcc > 0.12) {
        uiAcc = 0;
        setUiTick((n) => n + 1);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [engine, view3d]);

  const pointerWorld = (ev: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const t = transformRef.current;
    if (!canvas || !t) return null;
    const rect = canvas.getBoundingClientRect();
    const sx = ((ev.clientX - rect.left) / rect.width) * canvas.width;
    const sy = ((ev.clientY - rect.top) / rect.height) * canvas.height;
    return screenToWorld(t, engine.snapshot(), sx, sy);
  };

  const onPointerDown = (ev: ReactPointerEvent<HTMLCanvasElement>) => {
    const p = pointerWorld(ev);
    if (!p) return;
    canvasRef.current?.setPointerCapture(ev.pointerId);
    if (tool === "start") {
      draggingRef.current = "start";
      engine.start = { ...engine.start, x: p.x, y: p.y };
      engine.resetAgents();
    } else if (tool === "goal") {
      draggingRef.current = "goal";
      engine.goal = { x: p.x, y: p.y };
      engine.resetAgents();
    } else if (tool === "draw" || tool === "erase") {
      draggingRef.current = "paint";
      engine.paint(p.x, p.y, tool === "draw", brush);
    } else if (tool === "obstacle") {
      if (!engine.pendingPatrol) engine.pendingPatrol = { x: p.x, y: p.y };
      else {
        engine.addPatrolObstacle(engine.pendingPatrol.x, engine.pendingPatrol.y, p.x, p.y);
        engine.pendingPatrol = null;
      }
    } else if (tool === "select") {
      const hit = engine.obstacles.find((o) => Math.hypot(o.x - p.x, o.y - p.y) <= o.radius + 0.2);
      engine.selectedObstacleId = hit?.id ?? null;
    }
    engine.phase = "idle";
    refresh();
  };

  const onPointerMove = (ev: ReactPointerEvent<HTMLCanvasElement>) => {
    const p = pointerWorld(ev);
    if (!p) return;
    const zone = engine.noFlyZones.find((z) => p.x >= z.x && p.x <= z.x + z.width && p.y >= z.y && p.y <= z.y + z.height);
    engine.hoverHint = zone ? `禁飞区升限 ${zone.ceilingM.toFixed(0)} m，当前高度 ${engine.agents[0]?.altitude.toFixed(0) ?? "-"} m` : null;
    if (!draggingRef.current) return;
    if (draggingRef.current === "paint") engine.paint(p.x, p.y, tool === "draw", brush);
    if (draggingRef.current === "start") {
      engine.start = { ...engine.start, x: p.x, y: p.y };
      engine.resetAgents();
    }
    if (draggingRef.current === "goal") {
      engine.goal = { x: p.x, y: p.y };
      engine.resetAgents();
    }
  };

  const onPointerUp = () => {
    draggingRef.current = null;
  };

  const selectedObs = engine.obstacles.find((o) => o.id === engine.selectedObstacleId) ?? null;

  const runBench = () => {
    const rows = runBenchmark(engine.grid, engine.start, engine.goal, engine.config);
    setBench(rows);
    engine.statusText = "基准测试完成：已比较 A* / Theta* / JPS / RRT* 及平滑版本";
    refresh();
  };

  const exportJson = () => {
    const payload = {
      scenario: engine.scenario.id,
      metrics: bench,
      monteCarlo: monte,
      command: engine.lastCommand,
      collisions: engine.collisions,
    };
    download("benchmark.json", new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
  };

  const exportPng = () => {
    const canvas = view3d ? canvas3dRef.current : canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (blob) download("planner-snapshot.png", blob);
    });
  };

  const currentPath = () => engine.agents[0]?.path ?? [];
  const exportAltitude = () => (engine.mode === "uav" ? engine.agents[0]?.altitude ?? 25 : 0);

  const exportRos2 = () => {
    const json = exportRos2Json(engine.truthGrid, currentPath(), exportAltitude());
    download("ros2_map_path.json", new Blob([json], { type: "application/json" }));
  };

  const exportCsv = () => {
    download("waypoints.csv", new Blob([exportWaypointCsv(currentPath(), exportAltitude())], { type: "text/csv" }));
  };

  const exportMavlink = () => {
    download("mission.waypoints", new Blob([exportMavlinkWaypoints(currentPath(), exportAltitude())], { type: "text/plain" }));
  };

  const runMonte = () => {
    setMonteBusy(true);
    engine.statusText = "正在进行 20 次随机图批量压测…";
    refresh();
    window.setTimeout(() => {
      const report = runMonteCarlo(2026, 20, engine.config);
      setMonte(report);
      engine.statusText = "蒙特卡洛压测完成：已统计 20 张随机地图";
      setMonteBusy(false);
      refresh();
    }, 30);
  };

  const exportMonteJson = () => {
    if (!monte) return;
    download("monte-carlo.json", new Blob([JSON.stringify(monte, null, 2)], { type: "application/json" }));
  };

  const exportMontePng = () => {
    if (!monte) return;
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 420;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#0f172a";
    ctx.font = "20px sans-serif";
    ctx.fillText("20 次随机图批量压测", 28, 36);
    const maxTime = Math.max(...monte.rows.map((r) => r.computeTimeMs.mean), 0.1);
    monte.rows.forEach((row, i) => {
      const y = 80 + i * 80;
      ctx.fillStyle = "#475569";
      ctx.font = "16px sans-serif";
      ctx.fillText(row.algorithm, 28, y);
      ctx.fillStyle = "#2563eb";
      ctx.fillRect(140, y - 18, (row.pathLength.mean / Math.max(...monte.rows.map((r) => r.pathLength.mean), 0.1)) * 520, 14);
      ctx.fillStyle = "#d97706";
      ctx.fillRect(140, y + 4, (row.computeTimeMs.mean / maxTime) * 520, 14);
      ctx.fillStyle = "#0f172a";
      ctx.font = "13px ui-monospace, monospace";
      ctx.fillText(`L ${formatMeanStd(row.pathLength.mean, row.pathLength.std)}   T ${formatMeanStd(row.computeTimeMs.mean, row.computeTimeMs.std, 1)} ms`, 680, y);
    });
    canvas.toBlob((blob) => {
      if (blob) download("monte-carlo.png", blob);
    });
  };

  const agent = snap.agents[0];
  const fpsHint = useMemo(() => uiTick, [uiTick]);
  void fpsHint;

  return (
    <div className="app">
      <header className="topbar">
        <div>
          <h1>无人机 / 无人车路径规划与动态避障仿真平台</h1>
          <p>ROS 2 风格解耦规划内核 · 浅色航电实验室 · {snap.statusText}</p>
        </div>
        <div className="top-actions">
          <button type="button" className={snap.mode === "ugv" ? "active" : ""} onClick={() => { engine.setMode("ugv"); refresh(); }}>
            无人车 UGV
          </button>
          <button type="button" className={snap.mode === "uav" ? "active" : ""} onClick={() => { engine.setMode("uav"); refresh(); }}>
            无人机 UAV
          </button>
          <button type="button" className={!view3d ? "active" : ""} onClick={() => setView3d(false)}>
            二维态势
          </button>
          <button type="button" className={view3d ? "active" : ""} onClick={() => setView3d(true)}>
            3D 无人机航迹视角
          </button>
          <button type="button" onClick={() => setGuideOpen(true)}>
            原理与真机衔接
          </button>
          <button type="button" onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}>
            {theme === "light" ? "深色" : "浅色"}
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside className="panel left">
          <div className="tab-row">
            {(
              [
                ["scene", "场景"],
                ["plan", "规划"],
                ["edit", "编辑"],
                ["uav", "约束"],
              ] as Array<["scene" | "plan" | "edit" | "uav", string]>
            ).map(([id, label]) => (
              <button key={id} type="button" className={leftTab === id ? "active" : ""} onClick={() => setLeftTab(id)}>
                {label}
              </button>
            ))}
          </div>

          {leftTab === "scene" && (
            <div className="group">
              <h2>场景预设</h2>
              <div className="preset-list">
                {SCENARIOS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={snap.scenarioId === s.id ? "preset active" : "preset"}
                    onClick={() => {
                      engine.loadScenario(s.id);
                      setBench([]);
                      refresh();
                    }}
                  >
                    <strong>{s.name}</strong>
                    <span>{s.blurb}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {leftTab === "plan" && (
            <div className="group">
              <h2>规划器</h2>
              <label>
                全局算法
                <select
                  value={engine.globalPlanner}
                  onChange={(e) => {
                    engine.globalPlanner = e.target.value as GlobalPlannerKind;
                    refresh();
                  }}
                >
                  <option value="astar">A*</option>
                  <option value="thetastar">Theta* 任意角</option>
                  <option value="jps">JPS 跳点搜索</option>
                  <option value="rrtstar">RRT*</option>
                </select>
              </label>
              <label>
                局部算法
                <select
                  value={engine.localPlanner}
                  onChange={(e) => {
                    engine.localPlanner = e.target.value as LocalPlannerKind;
                    refresh();
                  }}
                >
                  <option value="dwa">DWA 动态窗口</option>
                  <option value="apf">APF 人工势场</option>
                </select>
              </label>
              <label>
                启发函数
                <select
                  value={engine.config.heuristic}
                  onChange={(e) => {
                    engine.config.heuristic = e.target.value as HeuristicKind;
                    refresh();
                  }}
                >
                  <option value="euclidean">欧氏</option>
                  <option value="manhattan">曼哈顿</option>
                  <option value="diagonal">对角 Octile</option>
                </select>
              </label>
              <label>
                启发权重 {engine.config.heuristicWeight.toFixed(2)}
                <input
                  type="range"
                  min={1}
                  max={2.5}
                  step={0.05}
                  value={engine.config.heuristicWeight}
                  onChange={(e) => {
                    engine.config.heuristicWeight = Number(e.target.value);
                    refresh();
                  }}
                />
              </label>
              <label>
                RRT* 迭代 {engine.config.rrt.maxIterations}
                <input
                  type="range"
                  min={200}
                  max={2000}
                  step={50}
                  value={engine.config.rrt.maxIterations}
                  onChange={(e) => {
                    engine.config.rrt.maxIterations = Number(e.target.value);
                    refresh();
                  }}
                />
              </label>
              <label>
                RRT* 步长 {engine.config.rrt.stepSize.toFixed(2)} m
                <input
                  type="range"
                  min={0.3}
                  max={1.4}
                  step={0.05}
                  value={engine.config.rrt.stepSize}
                  onChange={(e) => {
                    engine.config.rrt.stepSize = Number(e.target.value);
                    refresh();
                  }}
                />
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={engine.useSmoothing}
                  onChange={(e) => {
                    engine.useSmoothing = e.target.checked;
                    refresh();
                  }}
                />
                启用 B 样条 / Bezier 平滑
              </label>
              <label>
                平滑方法
                <select
                  value={engine.config.smooth.method}
                  onChange={(e) => {
                    engine.config.smooth.method = e.target.value as "bspline" | "bezier";
                    refresh();
                  }}
                >
                  <option value="bspline">B-Spline</option>
                  <option value="bezier">三次 Bezier</option>
                </select>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={engine.showRawPath}
                  onChange={(e) => {
                    engine.showRawPath = e.target.checked;
                    refresh();
                  }}
                />
                显示原始栅格路径
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={engine.multiAgent}
                  onChange={(e) => {
                    engine.setMultiAgent(e.target.checked);
                    refresh();
                  }}
                />
                多机协同（4–6 机）
              </label>
            </div>
          )}

          {leftTab === "edit" && (
            <div className="group">
              <h2>地图编辑</h2>
              <div className="tool-grid">
                {(
                  [
                    ["draw", "绘制障碍"],
                    ["erase", "擦除"],
                    ["start", "拖动起点"],
                    ["goal", "拖动终点"],
                    ["obstacle", "动态障碍"],
                    ["select", "选择障碍"],
                  ] as Array<[EditorTool, string]>
                ).map(([id, label]) => (
                  <button key={id} type="button" className={tool === id ? "active" : ""} onClick={() => setTool(id)}>
                    {label}
                  </button>
                ))}
              </div>
              <label>
                笔刷半径 {brush.toFixed(2)} m
                <input type="range" min={0.15} max={0.8} step={0.05} value={brush} onChange={(e) => setBrush(Number(e.target.value))} />
              </label>
              {tool === "obstacle" && <p className="hint">先点巡逻起点，再点终点，即可添加往返障碍。</p>}
              {selectedObs && (
                <div className="obs-edit">
                  <label>
                    速度 {(selectedObs.speed ?? 0.6).toFixed(2)}
                    <input
                      type="range"
                      min={0.1}
                      max={1.6}
                      step={0.05}
                      value={selectedObs.speed ?? 0.6}
                      onChange={(e) => {
                        selectedObs.speed = Number(e.target.value);
                        refresh();
                      }}
                    />
                  </label>
                  <label>
                    半径 {selectedObs.radius.toFixed(2)}
                    <input
                      type="range"
                      min={0.15}
                      max={0.7}
                      step={0.05}
                      value={selectedObs.radius}
                      onChange={(e) => {
                        selectedObs.radius = Number(e.target.value);
                        refresh();
                      }}
                    />
                  </label>
                </div>
              )}
              <div className="row-btns">
                <button
                  type="button"
                  onClick={() => {
                    engine.clearObstacles();
                    refresh();
                  }}
                >
                  清空地图
                </button>
                <button
                  type="button"
                  onClick={() => {
                    engine.resetMap();
                    refresh();
                  }}
                >
                  重置场景
                </button>
              </div>
            </div>
          )}

          {leftTab === "uav" && (
            <div className="group">
              <h2>探索与无人机约束</h2>
              <label className="check">
                <input
                  type="checkbox"
                  checked={engine.exploration}
                  onChange={(e) => {
                    engine.setExploration(e.target.checked);
                    refresh();
                  }}
                />
                未知环境探索（虚拟激光雷达）
              </label>
              <label>
                激光雷达量程 {engine.lidarRange.toFixed(1)} m
                <input
                  type="range"
                  min={2}
                  max={8}
                  step={0.5}
                  value={engine.lidarRange}
                  onChange={(e) => {
                    engine.setLidarRange(Number(e.target.value));
                    refresh();
                  }}
                />
              </label>
              <label>
                单机高度层
                <select
                  value={engine.uavAltitude}
                  onChange={(e) => {
                    engine.setUavAltitude(Number(e.target.value));
                    refresh();
                  }}
                >
                  {UAV_ALTITUDE_LAYERS.map((alt) => (
                    <option key={alt} value={alt}>
                      {alt} m
                    </option>
                  ))}
                </select>
              </label>
              <label>
                侧风速度 {engine.wind.speed.toFixed(1)} m/s
                <input
                  type="range"
                  min={0}
                  max={4}
                  step={0.1}
                  value={engine.wind.speed}
                  onChange={(e) => {
                    engine.wind.speed = Number(e.target.value);
                    refresh();
                  }}
                />
              </label>
              <label>
                侧风方向 {engine.wind.directionDeg.toFixed(0)}°
                <input
                  type="range"
                  min={0}
                  max={359}
                  step={1}
                  value={engine.wind.directionDeg}
                  onChange={(e) => {
                    engine.wind.directionDeg = Number(e.target.value);
                    refresh();
                  }}
                />
              </label>
              <label>
                低电量返航阈值 {engine.battery.threshold.toFixed(0)}%
                <input
                  type="range"
                  min={10}
                  max={40}
                  step={1}
                  value={engine.battery.threshold}
                  onChange={(e) => {
                    engine.battery.threshold = Number(e.target.value);
                    refresh();
                  }}
                />
              </label>
              <label>
                禁飞区升限 {nfzCeiling.toFixed(0)} m
                <input type="range" min={10} max={40} step={5} value={nfzCeiling} onChange={(e) => setNfzCeiling(Number(e.target.value))} />
              </label>
              <button
                type="button"
                onClick={() => {
                  engine.addNoFlyZone(8.2, 4.6, 2.4, 2.2, nfzCeiling);
                  refresh();
                }}
              >
                添加禁飞区
              </button>
              <p className="hint">多机无人机自动分配 15 / 25 / 35 m 高度层。悬停禁飞区可查看升限。</p>
            </div>
          )}
        </aside>

        <main className="stage">
          {!view3d && (
            <p className="map-legend">
              雾: 未知 · 岩灰: 障碍 · 翠绿: 平滑轨迹 · 靛蓝虚线: 原始路径 · 琥珀: 动态障碍 · 玫红斜线: 禁飞区 · 青蓝: 激光雷达
            </p>
          )}
          <div className="stage-view">
            {!view3d ? (
              <canvas
                key="map-2d"
                ref={canvasRef}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
              />
            ) : (
              <canvas key="map-3d" ref={canvas3dRef} />
            )}
            {view3d && view3dError && <p className="view-error">三维视图不可用：{view3dError}</p>}
          </div>
        </main>

        <aside className="panel right">
          <div className="tab-row">
            {(
              [
                ["telem", "遥测"],
                ["bench", "压测"],
                ["ai", "AI"],
              ] as Array<["ai" | "telem" | "bench", string]>
            ).map(([id, label]) => (
              <button key={id} type="button" className={rightTab === id ? "active" : ""} onClick={() => setRightTab(id)}>
                {label}
              </button>
            ))}
          </div>

          {rightTab === "ai" && <AiPanel engine={engine} onBenchmark={setBench} onChanged={refresh} />}

          {rightTab === "telem" && (
            <>
              {snap.rtlAlert && <p className="rtl-banner">{snap.rtlAlert}</p>}
              <h2>遥测</h2>
              <dl className="telemetry">
                <div>
                  <dt>载具</dt>
                  <dd>{agent?.id ?? "-"}</dd>
                </div>
                <div>
                  <dt>位姿 x y θ</dt>
                  <dd>
                    {agent ? `${agent.pose.x.toFixed(2)}, ${agent.pose.y.toFixed(2)}, ${agent.pose.theta.toFixed(2)}` : "-"}
                  </dd>
                </div>
                <div>
                  <dt>高度层</dt>
                  <dd>{snap.mode === "uav" ? snap.agents.map((a) => `${a.id} ${a.altitude.toFixed(0)} m`).join(" · ") : "地面"}</dd>
                </div>
                <div>
                  <dt>/cmd_vel</dt>
                  <dd>
                    v={snap.lastCommand.linearV.toFixed(2)} m/s，ω={snap.lastCommand.angularW.toFixed(2)} rad/s
                  </dd>
                </div>
                <div>
                  <dt>电量</dt>
                  <dd>
                    {snap.mode === "uav" ? `${snap.battery.percent.toFixed(1)}%` : "地面载具不统计"}
                    {snap.mode === "uav" && (
                      <div className="battery-bar">
                        <span style={{ width: `${Math.max(0, snap.battery.percent)}%` }} />
                      </div>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>侧风</dt>
                  <dd>
                    {snap.wind.speed.toFixed(1)} m/s @ {snap.wind.directionDeg.toFixed(0)}°
                  </dd>
                </div>
                <div>
                  <dt>仿真时间</dt>
                  <dd>{snap.simTime.toFixed(1)} s</dd>
                </div>
                <div>
                  <dt>重规划</dt>
                  <dd>{snap.replanCount}</dd>
                </div>
                <div>
                  <dt>机间最小距离</dt>
                  <dd>{snap.agents.length > 1 ? `${snap.minDistance.toFixed(2)} m` : "单机"}</dd>
                </div>
                <div>
                  <dt>碰撞计数</dt>
                  <dd className={snap.collisions === 0 ? "ok" : "bad"}>{snap.collisions}</dd>
                </div>
                <div>
                  <dt>阶段</dt>
                  <dd>{snap.phase}</dd>
                </div>
              </dl>
            </>
          )}

          {rightTab === "bench" && (
            <>
              <h2>算法基准</h2>
              <div className="row-btns">
                <button type="button" className="primary" onClick={runBench}>
                  一键算法基准
                </button>
                <button type="button" className="primary" disabled={monteBusy} onClick={runMonte}>
                  {monteBusy ? "压测进行中…" : "20 次随机图批量压测"}
                </button>
              </div>
              {bench.length > 0 && (
                <>
                  <BenchmarkChart rows={bench} />
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>算法</th>
                          <th>长度</th>
                          <th>耗时</th>
                          <th>扩展/采样</th>
                          <th>曲率</th>
                          <th>间隙</th>
                          <th>成功率</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bench.map((row) => (
                          <tr key={row.algorithm}>
                            <td>{row.algorithm}</td>
                            <td>{row.success ? row.pathLength.toFixed(2) : "-"}</td>
                            <td>{row.computeTimeMs.toFixed(1)}</td>
                            <td>
                              {row.expandedNodes}/{row.samples}
                            </td>
                            <td>{row.maxCurvature.toFixed(2)}</td>
                            <td>{row.minClearance.toFixed(2)}</td>
                            <td>{(row.successRate * 100).toFixed(0)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              {monte && (
                <>
                  <h2>蒙特卡洛统计（均值 ± 标准差）</h2>
                  <MonteCarloChart rows={monte.rows} />
                  <div className="stat-list">
                    {monte.rows.map((row) => (
                      <article className="stat-card" key={row.algorithm}>
                        <strong>
                          <span>{row.algorithm}</span>
                          <span>成功率 {(row.successRate * 100).toFixed(0)}%</span>
                        </strong>
                        <p>耗时 {formatMeanStd(row.computeTimeMs.mean, row.computeTimeMs.std, 1)} ms</p>
                        <p>路径长度 {formatMeanStd(row.pathLength.mean, row.pathLength.std)} m</p>
                        <p>扩展节点 {formatMeanStd(row.expandedNodes.mean, row.expandedNodes.std, 1)}</p>
                        <p>平滑度 {formatMeanStd(row.smoothness.mean, row.smoothness.std)}</p>
                      </article>
                    ))}
                  </div>
                  <div className="row-btns">
                    <button type="button" onClick={exportMonteJson}>
                      导出压测 JSON
                    </button>
                    <button type="button" onClick={exportMontePng}>
                      导出压测 PNG
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </aside>
      </div>

      <footer className="playback">
        <button
          type="button"
          className="primary"
          onClick={() => {
            engine.plan(true);
            refresh();
          }}
        >
          规划
        </button>
        <button
          type="button"
          onClick={() => {
            engine.play();
            refresh();
          }}
        >
          播放
        </button>
        <button
          type="button"
          onClick={() => {
            engine.pause();
            refresh();
          }}
        >
          暂停
        </button>
        <button
          type="button"
          onClick={() => {
            engine.stepSearch();
            refresh();
          }}
        >
          单步
        </button>
        <label>
          速度 {engine.speed.toFixed(2)}x
          <input
            type="range"
            min={0.25}
            max={4}
            step={0.25}
            value={engine.speed}
            onChange={(e) => {
              engine.speed = Number(e.target.value);
              refresh();
            }}
          />
        </label>
        <button type="button" onClick={exportJson}>
          导出 JSON
        </button>
        <button type="button" onClick={exportPng}>
          导出 PNG
        </button>
        <button type="button" onClick={exportRos2}>
          ROS 2 JSON
        </button>
        <button type="button" onClick={exportCsv}>
          CSV 航点表
        </button>
        <button type="button" onClick={exportMavlink}>
          MAVLink .waypoints
        </button>
        <span className="search-progress">
          搜索进度 {snap.searchCursor}/{engine.totalSearchSteps() || 0}
        </span>
      </footer>

      <Guide open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
}
