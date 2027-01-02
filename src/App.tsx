import {
  BookOpen,
  Box,
  ChartNoAxesColumn,
  Eraser,
  Flag,
  Gauge,
  Map as MapIcon,
  MapPin,
  Moon,
  MousePointer2,
  Move,
  PenLine,
  Pause,
  Play,
  Route,
  ShieldAlert,
  Sparkles,
  StepForward,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { runBenchmark, type BenchmarkRow } from "./core/benchmark";
import { exportMavlinkWaypoints, exportRos2Json, exportWaypointCsv } from "./core/export";
import { runMonteCarloAsync, type MonteCarloReport } from "./core/montecarlo";
import type { GlobalPlannerKind, HeuristicKind, LocalPlannerKind } from "./core/types";
import { UAV_ALTITUDE_LAYERS } from "./core/uav";
import { legendItems, renderCanvas2D, screenToWorld, type CanvasTheme, type ViewTransform } from "./render/canvas2d";
import { View3D } from "./render/view3d";
import { SimEngine, type EditorTool, type SimPhase } from "./sim/engine";
import { SCENARIOS } from "./sim/scenarios";
import { AiPanel } from "./ui/AiPanel";
import { Row, Segmented, Select, Slider, Switch } from "./ui/controls";
import { ExportMenu } from "./ui/ExportMenu";
import { ScenarioThumb } from "./ui/ScenarioThumb";
import { BenchmarkChart, MonteCarloChart } from "./ui/BenchmarkChart";
import { Guide } from "./ui/Guide";
import { loadOriginDraft, parseOrigin, saveOriginDraft, type GeoOriginDraft } from "./ui/storage";
import "./index.css";

function download(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Safari / iPad 在 click 之后才读取 blob，立即回收会得到空文件。
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const PHASE_LABEL: Record<SimPhase, string> = {
  idle: "待规划",
  searching: "搜索中",
  ready: "就绪",
  running: "执行中",
  paused: "已暂停",
  arrived: "已到达",
};

type LeftTab = "scene" | "plan" | "edit" | "uav";
type RightTab = "ai" | "telem" | "bench";

const LEFT_TABS: Array<[LeftTab, string, LucideIcon]> = [
  ["scene", "场景", MapIcon],
  ["plan", "规划", Route],
  ["edit", "编辑", PenLine],
  ["uav", "约束", ShieldAlert],
];
const RIGHT_TABS: Array<[RightTab, string, LucideIcon]> = [
  ["telem", "遥测", Gauge],
  ["bench", "压测", ChartNoAxesColumn],
  ["ai", "AI", Sparkles],
];
const TOOLS: Array<[EditorTool, string, LucideIcon]> = [
  ["select", "选择障碍", MousePointer2],
  ["draw", "绘制障碍", PenLine],
  ["erase", "擦除", Eraser],
  ["obstacle", "动态障碍", Move],
  ["start", "拖动起点", MapPin],
  ["goal", "拖动终点", Flag],
];
const SPEEDS = ["0.25", "0.5", "1", "2", "4"];

const MAX_DPR = 3;
const displayDpr = () => Math.min(Math.max(window.devicePixelRatio || 1, 1), MAX_DPR);

function loadTheme(): CanvasTheme {
  try {
    return localStorage.getItem("path-planner-theme") === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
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

  const [, setUiTick] = useState(0);
  const [view3d, setView3d] = useState(false);
  const [view3dError, setView3dError] = useState<string | null>(null);
  const [tool, setTool] = useState<EditorTool>("select");
  const [guideOpen, setGuideOpen] = useState(false);
  const [bench, setBench] = useState<BenchmarkRow[]>([]);
  const [monte, setMonte] = useState<MonteCarloReport | null>(null);
  const [monteProgress, setMonteProgress] = useState<number | null>(null);
  const [monteSeed, setMonteSeed] = useState("2026");
  const [brush, setBrush] = useState(0.32);
  const [theme, setTheme] = useState<CanvasTheme>(loadTheme);
  const [leftTab, setLeftTab] = useState<LeftTab>("scene");
  const [rightTab, setRightTab] = useState<RightTab>("telem");
  const [nfzCeiling, setNfzCeiling] = useState(30);
  const [vehicleId, setVehicleId] = useState("");
  const [origin, setOrigin] = useState<GeoOriginDraft>(loadOriginDraft);
  const themeRef = useRef<CanvasTheme>(theme);
  themeRef.current = theme;

  const engine = engineRef.current;
  const snap = engine.snapshot();

  const refresh = useCallback(() => setUiTick((n) => n + 1), []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("path-planner-theme", theme);
    } catch {
      // 无法持久化时只影响下次打开的默认主题。
    }
  }, [theme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = displayDpr();
      canvas.width = Math.floor(parent.clientWidth * dpr);
      canvas.height = Math.floor(parent.clientHeight * dpr);
      canvas.style.width = `${parent.clientWidth}px`;
      canvas.style.height = `${parent.clientHeight}px`;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas.parentElement!);
    // 浏览器缩放或拖到另一块屏幕时 DPR 会变，元素尺寸却可能不变。
    window.addEventListener("resize", resize);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", resize);
    };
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
        transformRef.current = renderCanvas2D(canvasRef.current, current, themeRef.current, canvasRef.current.width / Math.max(canvasRef.current.clientWidth, 1));
      } else if (view3d && view3dRef.current) {
        try {
          view3dRef.current.render(current, themeRef.current);
        } catch (error) {
          view3dRef.current.dispose();
          view3dRef.current = null;
          setView3dError(error instanceof Error ? error.message : "渲染失败");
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
    const sx = ((ev.clientX - rect.left) / rect.width) * t.width;
    const sy = ((ev.clientY - rect.top) / rect.height) * t.height;
    return screenToWorld(t, engine.snapshot(), sx, sy);
  };

  const onPointerDown = (ev: ReactPointerEvent<HTMLCanvasElement>) => {
    const p = pointerWorld(ev);
    if (!p) return;
    canvasRef.current?.setPointerCapture(ev.pointerId);
    if (tool === "start" || tool === "goal") {
      if (engine.multiAgent) {
        engine.statusText = "多机任务的起终点由场景预设决定，请先在「规划」中关闭多机协同";
      } else {
        draggingRef.current = tool;
        if (tool === "start") engine.setStart(p.x, p.y);
        else engine.setGoal(p.x, p.y);
      }
    } else if (tool === "draw" || tool === "erase") {
      draggingRef.current = "paint";
      engine.paint(p.x, p.y, tool === "draw", brush);
    } else if (tool === "obstacle") {
      if (!engine.pendingPatrol) {
        engine.pendingPatrol = { x: p.x, y: p.y };
        engine.statusText = "已记录巡逻起点，请再点一次设置终点";
      } else {
        engine.addPatrolObstacle(engine.pendingPatrol.x, engine.pendingPatrol.y, p.x, p.y);
        engine.pendingPatrol = null;
        engine.statusText = "已添加动态障碍";
      }
    } else {
      const hit = engine.obstacles.find((o) => Math.hypot(o.x - p.x, o.y - p.y) <= o.radius + 0.2);
      engine.selectedObstacleId = hit?.id ?? null;
    }
    refresh();
  };

  const onPointerMove = (ev: ReactPointerEvent<HTMLCanvasElement>) => {
    const p = pointerWorld(ev);
    if (!p) return;
    const zone = engine.noFlyZones.find((z) => p.x >= z.x && p.x <= z.x + z.width && p.y >= z.y && p.y <= z.y + z.height);
    engine.hoverHint = zone ? `禁飞区升限 ${zone.ceilingM.toFixed(0)} m，${engine.agents[0]?.id ?? "载具"} 高度 ${engine.mode === "uav" ? `${engine.agents[0]?.altitude.toFixed(0) ?? "-"} m` : "地面"}` : null;
    if (!draggingRef.current) return;
    if (draggingRef.current === "paint") engine.paint(p.x, p.y, tool === "draw", brush);
    if (draggingRef.current === "start") engine.setStart(p.x, p.y);
    if (draggingRef.current === "goal") engine.setGoal(p.x, p.y);
  };

  const onPointerUp = () => {
    draggingRef.current = null;
  };

  const onPointerLeave = () => {
    engine.hoverHint = null;
  };

  const selectedObs = engine.obstacles.find((o) => o.id === engine.selectedObstacleId) ?? null;

  const runBench = () => {
    const rows = runBenchmark(engine.mapForPlanning(), engine.start, engine.goal, engine.config);
    setBench(rows);
    engine.statusText = rows.every((r) => !r.success) ? "基准测试完成：当前起终点没有可行路径" : "基准测试完成：已比较 A* / Theta* / JPS / RRT* 及平滑版本";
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

  const agent = snap.agents.find((a) => a.id === vehicleId) ?? snap.agents[0];
  const hasPath = (agent?.path.length ?? 0) > 1;
  const geoOrigin = parseOrigin(origin);
  const exportAltitude = engine.mode === "uav" ? (agent?.altitude ?? 25) : 0;
  const fileTag = agent?.id.toLowerCase() ?? "agent";

  const updateOrigin = (patch: Partial<GeoOriginDraft>) => {
    const next = { ...origin, ...patch };
    setOrigin(next);
    saveOriginDraft(next);
  };

  /** 途中重规划后路径从半路开始，直接当完整任务上机会在错误的位置起飞，必须说清楚。 */
  const reportExport = (name: string) => {
    if (!agent) return;
    const home = engine.multiAgent ? engine.scenario.agents.find((a) => a.id === agent.id) : engine.start;
    const first = agent.path[0];
    const notes = [
      home && Math.hypot(first.x - home.x, first.y - home.y) > 0.5
        ? `这是从 (${first.x.toFixed(1)}, ${first.y.toFixed(1)}) 出发的途中航段，需要完整任务请先点「规划路径」再导出`
        : "",
      engine.exploration ? "地图尚未完全探明，路径可能穿过未知区域" : "",
      engine.multiAgent ? "航点不含多机时序，不能直接多机同时执行" : "",
    ].filter(Boolean);
    engine.statusText = `已导出 ${name}${notes.length > 0 ? `。注意：${notes.join("；")}` : ""}`;
    refresh();
  };

  const exportRos2 = () => {
    if (!agent) return;
    const json = exportRos2Json(engine.mapForExport(agent), agent.path, exportAltitude);
    download(`ros2_map_path_${fileTag}.json`, new Blob([json], { type: "application/json" }));
    reportExport("ROS 2 JSON");
  };

  const exportCsv = () => {
    if (!agent) return;
    download(`waypoints_${fileTag}.csv`, new Blob([exportWaypointCsv(agent.path, exportAltitude)], { type: "text/csv" }));
    reportExport("CSV 航点表");
  };

  const exportMavlink = () => {
    if (!agent) return;
    if (!geoOrigin) {
      setLeftTab("uav");
      engine.statusText = "导出 MAVLink 前请在「约束」页填写地图原点的真实经纬度";
      refresh();
      return;
    }
    const text = exportMavlinkWaypoints(agent.path, exportAltitude, geoOrigin);
    download(`mission_${fileTag}.waypoints`, new Blob([text], { type: "text/plain" }));
    reportExport("MAVLink 任务");
  };

  const seedValue = /^\d{1,9}$/.test(monteSeed.trim()) ? Number(monteSeed.trim()) : null;

  const runMonte = async () => {
    if (seedValue === null || monteProgress !== null) return;
    engine.pause();
    setMonteProgress(0);
    engine.statusText = `正在进行 20 次随机图批量压测（种子 ${seedValue}）…`;
    try {
      setMonte(await runMonteCarloAsync(seedValue, 20, engine.config, setMonteProgress));
      engine.statusText = `蒙特卡洛压测完成：种子 ${seedValue}，20 张随机地图`;
    } finally {
      setMonteProgress(null);
    }
  };

  const exportMonteJson = () => {
    if (!monte) return;
    download(`monte-carlo-${monte.seed}.json`, new Blob([JSON.stringify(monte, null, 2)], { type: "application/json" }));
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
    ctx.fillStyle = "#17191c";
    ctx.font = "20px sans-serif";
    ctx.fillText(`20 次随机图批量压测（种子 ${monte.seed}，RRT* 迭代 ${monte.rrtMaxIterations}）`, 28, 36);
    const maxTime = Math.max(...monte.rows.map((r) => r.computeTimeMs.mean), 0.1);
    monte.rows.forEach((row, i) => {
      const y = 80 + i * 80;
      ctx.fillStyle = "#5d636b";
      ctx.font = "16px sans-serif";
      ctx.fillText(row.algorithm, 28, y);
      ctx.fillStyle = "#0a8f6a";
      ctx.fillRect(140, y - 18, (row.pathLength.mean / Math.max(...monte.rows.map((r) => r.pathLength.mean), 0.1)) * 520, 14);
      ctx.fillStyle = "#e8701a";
      ctx.fillRect(140, y + 4, (row.computeTimeMs.mean / maxTime) * 520, 14);
      ctx.fillStyle = "#17191c";
      ctx.font = "13px ui-monospace, monospace";
      ctx.fillText(`L ${formatMeanStd(row.pathLength.mean, row.pathLength.std)}   T ${formatMeanStd(row.computeTimeMs.mean, row.computeTimeMs.std, 1)} ms`, 680, y);
    });
    canvas.toBlob((blob) => {
      if (blob) download(`monte-carlo-${monte.seed}.png`, blob);
    });
  };


  const active = snap.phase === "running" || snap.phase === "searching";
  const totalSteps = engine.totalSearchSteps();
  const change = (apply: () => void) => {
    apply();
    refresh();
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 18.5C5 11 12 15 12 9.5S19 8 19 5.5" />
            <circle cx="5" cy="18.5" r="2.5" />
            <circle cx="19" cy="5.5" r="2.5" />
          </svg>
          <h1>无人机 / 无人车路径规划与动态避障仿真平台</h1>
        </div>
        <div className="top-actions">
          <Segmented
            label="载具类型"
            value={snap.mode}
            options={[["ugv", "无人车"], ["uav", "无人机"]]}
            onChange={(mode) => change(() => engine.setMode(mode))}
          />
          <Segmented
            label="视图"
            value={view3d ? "3d" : "2d"}
            options={[["2d", <><MapIcon size={14} />二维</>], ["3d", <><Box size={14} />三维</>]]}
            onChange={(v) => setView3d(v === "3d")}
          />
          <button type="button" className="btn ghost" onClick={() => setGuideOpen(true)}>
            <BookOpen size={15} />
            原理与真机衔接
          </button>
          <button type="button" className="btn ghost icon" aria-label={theme === "light" ? "切换到深色" : "切换到浅色"} onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}>
            {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
          </button>
          <ExportMenu
            items={[
              { name: "MAVLink .waypoints", detail: "QGroundControl 任务，含起飞与返航", disabled: !hasPath, run: exportMavlink },
              { name: "ROS 2 JSON", detail: "OccupancyGrid 与 Path 消息结构", disabled: !hasPath, run: exportRos2 },
              { name: "CSV 航点表", detail: "序号、坐标、航向、速度", disabled: !hasPath, run: exportCsv },
              { name: "画面 PNG", detail: "当前二维或三维视图", run: exportPng },
              { name: "测试数据 JSON", detail: "算法基准与批量压测结果", run: exportJson },
            ]}
          />
        </div>
      </header>

      <div className="workspace">
        <aside className="left">
          <nav className="rail">
            {LEFT_TABS.map(([id, label, Icon]) => (
              <button key={id} type="button" aria-pressed={leftTab === id} onClick={() => setLeftTab(id)}>
                <Icon size={19} strokeWidth={1.7} />
                {label}
              </button>
            ))}
          </nav>
          <div className="panel">
            {leftTab === "scene" && (
              <section>
                <h2>场景</h2>
                <div className="scenes">
                  {SCENARIOS.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className="scene"
                      aria-pressed={snap.scenarioId === s.id}
                      onClick={() => {
                        engine.loadScenario(s.id);
                        setBench([]);
                        refresh();
                      }}
                    >
                      <ScenarioThumb scenario={s} theme={theme} />
                      {s.name}
                    </button>
                  ))}
                </div>
                <p className="note">{engine.scenario.blurb}</p>
                <Switch label="多机协同" hint="6 机同时穿越路口" checked={engine.multiAgent} onChange={(on) => change(() => engine.setMultiAgent(on))} />
              </section>
            )}

            {leftTab === "plan" && (
              <>
                <section>
                  <h2>算法</h2>
                  <Select<GlobalPlannerKind>
                    label="全局规划"
                    value={engine.globalPlanner}
                    options={[["astar", "A*"], ["thetastar", "Theta* 任意角"], ["jps", "JPS 跳点搜索"], ["rrtstar", "RRT* 随机采样"]]}
                    onChange={(v) => change(() => engine.setGlobalPlanner(v))}
                  />
                  <Select<LocalPlannerKind>
                    label="局部避障"
                    value={engine.localPlanner}
                    options={[["dwa", "DWA 动态窗口"], ["apf", "APF 人工势场"]]}
                    onChange={(v) => change(() => { engine.localPlanner = v; })}
                  />
                </section>
                <section>
                  <h2>轨迹</h2>
                  <Switch label="轨迹平滑" checked={engine.useSmoothing} onChange={(on) => change(() => engine.setUseSmoothing(on))} />
                  {engine.useSmoothing && (
                    <Select<"bspline" | "bezier">
                      label="平滑方法"
                      value={engine.config.smooth.method}
                      options={[["bspline", "B-Spline"], ["bezier", "三次 Bezier"]]}
                      onChange={(v) =>
                        change(() => {
                          engine.config.smooth.method = v;
                          engine.setUseSmoothing(engine.useSmoothing);
                        })
                      }
                    />
                  )}
                  <Switch label="显示原始路径" hint="只影响显示，不影响执行" checked={engine.showRawPath} onChange={(on) => change(() => { engine.showRawPath = on; })} />
                </section>
                <section>
                  <h2>搜索参数</h2>
                  <Select<HeuristicKind>
                    label="启发函数"
                    value={engine.config.heuristic}
                    options={[["euclidean", "欧氏距离"], ["manhattan", "曼哈顿距离"], ["diagonal", "对角 Octile"]]}
                    onChange={(v) => change(() => { engine.config.heuristic = v; })}
                  />
                  <Slider label="启发权重" display={engine.config.heuristicWeight.toFixed(2)} min={1} max={2.5} step={0.05} value={engine.config.heuristicWeight} onChange={(v) => change(() => { engine.config.heuristicWeight = v; })} />
                  <Slider label="RRT* 迭代次数" display={`${engine.config.rrt.maxIterations}`} min={200} max={2000} step={50} value={engine.config.rrt.maxIterations} onChange={(v) => change(() => { engine.config.rrt.maxIterations = v; })} />
                  <Slider label="RRT* 步长" display={`${engine.config.rrt.stepSize.toFixed(2)} m`} min={0.3} max={1.4} step={0.05} value={engine.config.rrt.stepSize} onChange={(v) => change(() => { engine.config.rrt.stepSize = v; })} />
                </section>
              </>
            )}

            {leftTab === "edit" && (
              <>
                <section>
                  <h2>工具</h2>
                  <div className="tools">
                    {TOOLS.map(([id, label, Icon]) => (
                      <button key={id} type="button" aria-pressed={tool === id} onClick={() => setTool(id)}>
                        <Icon size={16} strokeWidth={1.7} />
                        {label}
                      </button>
                    ))}
                  </div>
                  {(tool === "draw" || tool === "erase") && <Slider label="笔刷半径" display={`${brush.toFixed(2)} m`} min={0.15} max={0.8} step={0.05} value={brush} onChange={setBrush} />}
                  {tool === "obstacle" && <p className="note">先点巡逻起点，再点终点，即可添加往返障碍。</p>}
                  {tool === "select" && !selectedObs && <p className="note">点击地图上的动态障碍，可调整它的速度和大小。</p>}
                </section>
                {selectedObs && (
                  <section>
                    <h2>选中的障碍</h2>
                    <Slider label="速度" display={`${(selectedObs.speed ?? 0.6).toFixed(2)} m/s`} min={0.1} max={1.6} step={0.05} value={selectedObs.speed ?? 0.6} onChange={(v) => change(() => { selectedObs.speed = v; })} />
                    <Slider label="半径" display={`${selectedObs.radius.toFixed(2)} m`} min={0.15} max={0.7} step={0.05} value={selectedObs.radius} onChange={(v) => change(() => { selectedObs.radius = v; })} />
                  </section>
                )}
                <section className="btn-row">
                  <button type="button" className="btn" onClick={() => change(() => engine.resetMap())}>重置场景</button>
                  <button type="button" className="btn" onClick={() => change(() => engine.clearObstacles())}>清空地图</button>
                </section>
              </>
            )}

            {leftTab === "uav" && (
              <>
                <section>
                  <h2>感知</h2>
                  <Switch label="未知环境探索" hint="用虚拟激光雷达边走边建图" checked={engine.exploration} onChange={(on) => change(() => engine.setExploration(on))} />
                  <Slider label="激光雷达量程" display={`${engine.lidarRange.toFixed(1)} m`} min={2} max={8} step={0.5} value={engine.lidarRange} onChange={(v) => change(() => engine.setLidarRange(v))} />
                </section>
                <section>
                  <h2>无人机</h2>
                  {snap.mode === "ugv" && <p className="note">以下设置在切换到「无人机」后生效。</p>}
                  <Select
                    label={snap.multiAgent ? "飞行高度（多机自动分层）" : "飞行高度"}
                    disabled={snap.multiAgent || snap.mode === "ugv"}
                    value={`${engine.uavAltitude}`}
                    options={UAV_ALTITUDE_LAYERS.map((alt): [string, string] => [`${alt}`, `${alt} m`])}
                    onChange={(v) => change(() => engine.setUavAltitude(Number(v)))}
                  />
                  <Slider label="侧风速度" display={`${engine.wind.speed.toFixed(1)} m/s`} min={0} max={4} step={0.1} value={engine.wind.speed} onChange={(v) => change(() => { engine.wind.speed = v; })} />
                  <Slider label="侧风方向" display={`${engine.wind.directionDeg.toFixed(0)}°`} min={0} max={359} step={1} value={engine.wind.directionDeg} onChange={(v) => change(() => { engine.wind.directionDeg = v; })} />
                  <Slider label="低电量返航阈值" display={`${engine.battery.threshold.toFixed(0)}%`} min={10} max={40} step={1} value={engine.battery.threshold} onChange={(v) => change(() => { engine.battery.threshold = v; })} />
                </section>
                <section>
                  <h2>禁飞区</h2>
                  <Slider label="升限" display={`${nfzCeiling} m`} min={10} max={40} step={5} value={nfzCeiling} onChange={setNfzCeiling} />
                  <button type="button" className="btn wide" onClick={() => change(() => engine.addNoFlyZone(8.2, 4.6, 2.4, 2.2, nfzCeiling))}>添加禁飞区</button>
                </section>
                <section>
                  <h2>真机导出原点</h2>
                  <p className="note">填写地图左下角 (0, 0) 的实测经纬度，MAVLink 航点才会落在正确位置。</p>
                  <label className="field">
                    <span className="field-head">纬度（°）</span>
                    <input type="text" inputMode="decimal" value={origin.lat} placeholder="例如 31.0251234" onChange={(e) => updateOrigin({ lat: e.target.value })} />
                  </label>
                  <label className="field">
                    <span className="field-head">经度（°）</span>
                    <input type="text" inputMode="decimal" value={origin.lon} placeholder="例如 121.4331234" onChange={(e) => updateOrigin({ lon: e.target.value })} />
                  </label>
                  <label className="field">
                    <span className="field-head">地图 x 轴方位角（°，90 为正东）</span>
                    <input type="text" inputMode="decimal" value={origin.bearing} onChange={(e) => updateOrigin({ bearing: e.target.value })} />
                  </label>
                  <p className={geoOrigin ? "note ok" : "note"}>{geoOrigin ? "原点有效，可以导出 MAVLink 任务。" : "尚未填写有效原点，暂不能导出 MAVLink。"}</p>
                </section>
              </>
            )}
          </div>
        </aside>

        <main className="stage">
          <div className="stage-view">
            {!view3d ? (
              <canvas
                key="map-2d"
                ref={canvasRef}
                data-tool={tool}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onPointerLeave={onPointerLeave}
              />
            ) : (
              <canvas key="map-3d" ref={canvas3dRef} />
            )}
            {view3d && view3dError && <p className="view-error">三维视图不可用：{view3dError}。可切回「二维」继续使用。</p>}
          </div>
          {!view3d && (
            <ul className="legend">
              {legendItems(snap, theme).map(([label, color, shape]) => (
                <li key={label}>
                  <i className={shape} style={{ color }} />
                  {label}
                </li>
              ))}
            </ul>
          )}
        </main>

        <aside className="right">
          <nav className="tabs">
            {RIGHT_TABS.map(([id, label, Icon]) => (
              <button key={id} type="button" aria-pressed={rightTab === id} onClick={() => setRightTab(id)}>
                <Icon size={15} strokeWidth={1.8} />
                {label}
              </button>
            ))}
          </nav>

          <div className="panel" hidden={rightTab !== "ai"}>
            <AiPanel
              engine={engine}
              onBenchmark={(rows) => {
                setBench(rows);
                setRightTab("bench");
              }}
              onChanged={refresh}
            />
          </div>

          {rightTab === "telem" && (
            <div className="panel">
              {snap.rtlAlert && <p className="alert">{snap.rtlAlert}</p>}
              <section>
                <div className="vehicle">
                  {snap.agents.length > 1 ? (
                    <select aria-label="遥测与导出的载具" value={agent?.id} onChange={(e) => setVehicleId(e.target.value)}>
                      {snap.agents.map((a) => (
                        <option key={a.id}>{a.id}</option>
                      ))}
                    </select>
                  ) : (
                    <strong>{agent?.id ?? "-"}</strong>
                  )}
                  <span className="phase" data-phase={snap.phase}>{PHASE_LABEL[snap.phase]}</span>
                </div>
                <div className="readouts">
                  <div>
                    <span>速度</span>
                    <strong>{(agent?.twist.linearV ?? 0).toFixed(2)}</strong>
                    <small>m/s</small>
                  </div>
                  <div>
                    <span>时间</span>
                    <strong>{snap.simTime.toFixed(1)}</strong>
                    <small>s</small>
                  </div>
                </div>
                {snap.mode === "uav" && (
                  <div className="battery" data-low={snap.battery.percent <= snap.battery.threshold}>
                    <span>电量{snap.agents.length > 1 ? `（按 ${snap.agents[0].id} 估算）` : ""}</span>
                    <b>{snap.battery.percent.toFixed(1)}%</b>
                    <div><i style={{ width: `${Math.max(0, snap.battery.percent)}%` }} /></div>
                  </div>
                )}
              </section>
              <section>
                <h2>位姿</h2>
                <dl>
                  <Row label="位置 x, y" topic="/odom">{agent ? `${agent.pose.x.toFixed(2)}, ${agent.pose.y.toFixed(2)} m` : "-"}</Row>
                  <Row label="航向 θ">{(agent?.pose.theta ?? 0).toFixed(2)} rad</Row>
                  <Row label="角速度 ω" topic="/cmd_vel">{(agent?.twist.angularW ?? 0).toFixed(2)} rad/s</Row>
                  {snap.mode === "uav" && <Row label="飞行高度">{(agent?.altitude ?? 0).toFixed(0)} m</Row>}
                  {snap.mode === "uav" && <Row label="侧风">{snap.wind.speed > 0 ? `${snap.wind.speed.toFixed(1)} m/s，吹向 ${snap.wind.directionDeg.toFixed(0)}°` : "无"}</Row>}
                </dl>
              </section>
              <section>
                <h2>安全</h2>
                <dl>
                  <Row label="碰撞" tone={snap.collisions === 0 ? "ok" : "bad"}>{snap.collisions} 次</Row>
                  <Row label="重规划">{snap.replanCount} 次</Row>
                  {snap.agents.length > 1 && <Row label="机间最小距离">{snap.minDistance.toFixed(2)} m</Row>}
                </dl>
              </section>
            </div>
          )}

          {rightTab === "bench" && (
            <div className="panel">
              <section>
                <h2>算法基准</h2>
                <p className="note">在当前地图和起终点上，逐个运行全部规划算法。</p>
                <button type="button" className="btn wide" onClick={runBench}>一键算法基准</button>
                {bench.length > 0 && (
                  <>
                    <BenchmarkChart rows={bench} />
                    <details>
                      <summary>完整数据</summary>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>算法</th>
                              <th>长度 m</th>
                              <th>耗时 ms</th>
                              <th>扩展/采样</th>
                              <th>曲率 1/m</th>
                              <th>间隙 m</th>
                              <th>成功率</th>
                            </tr>
                          </thead>
                          <tbody>
                            {bench.map((row) => (
                              <tr key={row.algorithm}>
                                <td>{row.algorithm}</td>
                                <td>{row.success ? row.pathLength.toFixed(2) : "-"}</td>
                                <td>{row.computeTimeMs.toFixed(1)}</td>
                                <td>{row.expandedNodes}/{row.samples}</td>
                                <td>{row.maxCurvature.toFixed(2)}</td>
                                <td>{row.minClearance.toFixed(2)}</td>
                                <td>{(row.successRate * 100).toFixed(0)}%</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  </>
                )}
              </section>
              <section>
                <h2>批量压测</h2>
                <p className="note">在 20 张随机地图上重复测试，相同种子会得到同一批地图。</p>
                <label className="field">
                  <span className="field-head">随机种子</span>
                  <input type="text" inputMode="numeric" value={monteSeed} onChange={(e) => setMonteSeed(e.target.value)} />
                </label>
                {seedValue === null && <p className="note bad">请输入不超过 9 位的非负整数</p>}
                <button type="button" className="btn wide" disabled={monteProgress !== null || seedValue === null} onClick={() => void runMonte()}>
                  {monteProgress !== null ? `压测中 ${monteProgress}/20` : "20 次随机图批量压测"}
                </button>
                {monte && (
                  <>
                    <h3>蒙特卡洛统计，种子 {monte.seed}</h3>
                    <MonteCarloChart rows={monte.rows} />
                    <details>
                      <summary>均值 ± 标准差</summary>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>算法</th>
                              <th>成功率</th>
                              <th>耗时 ms</th>
                              <th>长度 m</th>
                              <th>扩展节点</th>
                              <th>曲率 1/m</th>
                            </tr>
                          </thead>
                          <tbody>
                            {monte.rows.map((row) => (
                              <tr key={row.algorithm}>
                                <td>{row.algorithm}</td>
                                <td>{(row.successRate * 100).toFixed(0)}%</td>
                                <td>{formatMeanStd(row.computeTimeMs.mean, row.computeTimeMs.std, 1)}</td>
                                <td>{formatMeanStd(row.pathLength.mean, row.pathLength.std)}</td>
                                <td>{formatMeanStd(row.expandedNodes.mean, row.expandedNodes.std, 1)}</td>
                                <td>{formatMeanStd(row.smoothness.mean, row.smoothness.std)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                    <div className="btn-row">
                      <button type="button" className="btn" onClick={exportMonteJson}>导出压测 JSON</button>
                      <button type="button" className="btn" onClick={exportMontePng}>导出压测 PNG</button>
                    </div>
                  </>
                )}
              </section>
            </div>
          )}
        </aside>
      </div>

      <footer className="transport">
        <div className="transport-keys">
          <button type="button" className="btn primary" onClick={() => change(() => (active ? engine.pause() : engine.play()))}>
            {active ? <Pause size={16} fill="currentColor" strokeWidth={0} /> : <Play size={16} fill="currentColor" strokeWidth={0} />}
            {active ? "暂停" : "播放"}
          </button>
          <button type="button" className="btn" onClick={() => change(() => engine.plan(true))}>
            <Route size={15} />
            规划路径
          </button>
          <button type="button" className="btn" onClick={() => change(() => engine.stepSearch())}>
            <StepForward size={15} />
            单步
          </button>
        </div>
        <p role="status">{snap.statusText}</p>
        <div className="search-progress">
          <span>搜索 {snap.searchCursor}/{totalSteps}</span>
          <div><i style={{ width: `${totalSteps > 0 ? (snap.searchCursor / totalSteps) * 100 : 0}%` }} /></div>
        </div>
        <Segmented label="播放速度" value={`${engine.speed}`} options={SPEEDS.map((v): [string, string] => [v, `${v}×`])} onChange={(v) => change(() => { engine.speed = Number(v); })} />
      </footer>

      <Guide open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
}
