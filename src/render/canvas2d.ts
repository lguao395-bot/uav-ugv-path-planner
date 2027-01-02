import { cellToWorld, isOccupiedCell, worldHeight, worldWidth } from "../core/grid";
import type { SearchStep, SearchTrace } from "../core/types";
import type { EngineSnapshot } from "../sim/engine";

export interface ViewTransform {
  scale: number;
  ox: number;
  oy: number;
  width: number;
  height: number;
}

export type CanvasTheme = "light" | "dark";

interface Palette {
  bg: string;
  freeA: string;
  freeB: string;
  obstacle: string;
  obstacleEdge: string;
  fog: string;
  raw: string;
  path: string;
  open: string;
  closed: string;
  jump: string;
  dwa: string;
  winner: string;
  obstacleDyn: string;
  halo: string;
  nofly: string;
  lidar: string;
  hit: string;
  label: string;
  hud: string;
  hudText: string;
  heading: string;
  force: string;
  trail: string;
  collisionArc: string;
  tree: string;
  start: string;
  goal: string;
}

const LIGHT: Palette = {
  bg: "#e8eef6",
  freeA: "#f8fafc",
  freeB: "#f1f5f9",
  obstacle: "#334155",
  obstacleEdge: "#1e293b",
  fog: "rgba(203, 213, 225, 0.65)",
  raw: "#818cf8",
  path: "#059669",
  open: "rgba(125, 211, 252, 0.38)",
  closed: "rgba(167, 243, 208, 0.42)",
  jump: "rgba(45, 212, 191, 0.28)",
  dwa: "rgba(13, 148, 136, 0.28)",
  winner: "#059669",
  obstacleDyn: "#d97706",
  halo: "rgba(217, 119, 6, 0.18)",
  nofly: "#e11d48",
  lidar: "rgba(14, 165, 233, 0.22)",
  hit: "#0284c7",
  label: "#0f172a",
  hud: "rgba(255,255,255,0.88)",
  hudText: "#334155",
  heading: "#0f172a",
  force: "#0f172a",
  trail: "rgba(100, 116, 139, 0.55)",
  collisionArc: "rgba(225, 29, 72, 0.18)",
  tree: "rgba(37, 99, 235, 0.35)",
  start: "#059669",
  goal: "#d97706",
};

const DARK: Palette = {
  bg: "#070b14",
  freeA: "#0f1a2e",
  freeB: "#122036",
  obstacle: "#64748b",
  obstacleEdge: "#94a3b8",
  fog: "rgba(51, 65, 85, 0.72)",
  raw: "#a5b4fc",
  path: "#34d399",
  open: "rgba(56, 189, 248, 0.3)",
  closed: "rgba(52, 211, 153, 0.26)",
  jump: "rgba(45, 212, 191, 0.3)",
  dwa: "rgba(94, 234, 212, 0.3)",
  winner: "#6ee7b7",
  obstacleDyn: "#fbbf24",
  halo: "rgba(251, 191, 36, 0.2)",
  nofly: "#fb7185",
  lidar: "rgba(56, 189, 248, 0.2)",
  hit: "#7dd3fc",
  label: "#e2e8f0",
  hud: "rgba(15, 23, 42, 0.86)",
  hudText: "#cbd5e1",
  heading: "#f8fafc",
  force: "#f8fafc",
  trail: "rgba(148, 163, 184, 0.6)",
  collisionArc: "rgba(251, 113, 133, 0.24)",
  tree: "rgba(96, 165, 250, 0.45)",
  start: "#34d399",
  goal: "#fbbf24",
};

/** width / height 为 CSS 像素；清晰度由 renderCanvas2D 的 dpr 缩放负责。 */
export function makeTransform(width: number, height: number, snap: EngineSnapshot): ViewTransform {
  const pad = Math.min(18, width * 0.03);
  const ww = worldWidth(snap.grid);
  const wh = worldHeight(snap.grid);
  const scale = Math.max(1, Math.min((width - pad * 2) / ww, (height - pad * 2) / wh));
  return { scale, ox: (width - ww * scale) / 2, oy: (height - wh * scale) / 2, width, height };
}

export function worldToScreen(t: ViewTransform, snap: EngineSnapshot, x: number, y: number): { x: number; y: number } {
  const wh = worldHeight(snap.grid);
  return {
    x: t.ox + (x - snap.grid.origin.x) * t.scale,
    y: t.oy + (wh - (y - snap.grid.origin.y)) * t.scale,
  };
}

export function screenToWorld(
  t: ViewTransform,
  snap: EngineSnapshot,
  sx: number,
  sy: number,
): { x: number; y: number } {
  const wh = worldHeight(snap.grid);
  return {
    x: snap.grid.origin.x + (sx - t.ox) / t.scale,
    y: snap.grid.origin.y + wh - (sy - t.oy) / t.scale,
  };
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawGrid(ctx: CanvasRenderingContext2D, snap: EngineSnapshot, t: ViewTransform, pal: Palette): void {
  const g = snap.grid;
  for (let cy = 0; cy < g.height; cy++) {
    for (let cx = 0; cx < g.width; cx++) {
      const w = cellToWorld(g, cx, cy);
      const p = worldToScreen(t, snap, w.x - g.resolution / 2, w.y + g.resolution / 2);
      const s = g.resolution * t.scale;
      const value = g.data[cy * g.width + cx];
      if (snap.exploration && value < 0) {
        ctx.fillStyle = pal.fog;
        ctx.fillRect(p.x, p.y, s + 0.4, s + 0.4);
        continue;
      }
      if (isOccupiedCell(g, cx, cy) && value >= 50) {
        ctx.fillStyle = pal.obstacle;
        ctx.fillRect(p.x, p.y, s + 0.6, s + 0.6);
        const edge = (nx: number, ny: number) => {
          if (nx < 0 || ny < 0 || nx >= g.width || ny >= g.height) return true;
          const nv = g.data[ny * g.width + nx];
          if (snap.exploration && nv < 0) return true;
          return nv < 50;
        };
        ctx.strokeStyle = pal.obstacleEdge;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        if (edge(cx, cy + 1)) {
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x + s, p.y);
        }
        if (edge(cx, cy - 1)) {
          ctx.moveTo(p.x, p.y + s);
          ctx.lineTo(p.x + s, p.y + s);
        }
        if (edge(cx - 1, cy)) {
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x, p.y + s);
        }
        if (edge(cx + 1, cy)) {
          ctx.moveTo(p.x + s, p.y);
          ctx.lineTo(p.x + s, p.y + s);
        }
        ctx.stroke();
      } else {
        ctx.fillStyle = (cx + cy) % 2 === 0 ? pal.freeA : pal.freeB;
        ctx.fillRect(p.x, p.y, s + 0.4, s + 0.4);
      }
    }
  }
}

/** 静态栅格只在内容、缩放或主题变化时重画，其余帧直接贴图。 */
interface Layer {
  key: string;
  canvas: HTMLCanvasElement;
}

interface SearchLayer extends Layer {
  traces: SearchTrace[];
  cursor: number;
}

const gridLayers = new WeakMap<HTMLCanvasElement, Layer>();
const searchLayers = new WeakMap<HTMLCanvasElement, SearchLayer>();

function layerContext(canvas: HTMLCanvasElement, like: HTMLCanvasElement, dpr: number): CanvasRenderingContext2D | null {
  canvas.width = like.width;
  canvas.height = like.height;
  const ctx = canvas.getContext("2d");
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

function gridHash(data: Int8Array): number {
  let hash = 2166136261;
  for (let i = 0; i < data.length; i++) hash = Math.imul(hash ^ (data[i] + 128), 16777619);
  return hash;
}

function viewKey(t: ViewTransform, dpr: number, theme: CanvasTheme): string {
  return `${t.width}x${t.height}@${dpr}:${t.scale}:${theme}`;
}

function gridLayer(main: HTMLCanvasElement, snap: EngineSnapshot, t: ViewTransform, pal: Palette, dpr: number, theme: CanvasTheme) {
  const key = `${viewKey(t, dpr, theme)}:${snap.exploration}:${gridHash(snap.grid.data)}`;
  const cached = gridLayers.get(main);
  if (cached?.key === key) return cached.canvas;
  const layer: Layer = { key, canvas: cached?.canvas ?? document.createElement("canvas") };
  const ctx = layerContext(layer.canvas, main, dpr);
  if (ctx) drawGrid(ctx, snap, t, pal);
  gridLayers.set(main, layer);
  return layer.canvas;
}

function drawSteps(ctx: CanvasRenderingContext2D, steps: SearchStep[], from: number, to: number, snap: EngineSnapshot, t: ViewTransform, pal: Palette): void {
  const cell = snap.grid.resolution * t.scale;
  for (let i = from; i < to; i++) {
    const s = steps[i];
    if (s.kind === "tree" || s.kind === "rewire") {
      if (s.x2 === undefined || s.y2 === undefined) continue;
      const a = worldToScreen(t, snap, s.x, s.y);
      const b = worldToScreen(t, snap, s.x2, s.y2);
      ctx.strokeStyle = s.kind === "rewire" ? pal.goal : pal.tree;
      ctx.lineWidth = s.kind === "rewire" ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      continue;
    }
    if (s.kind === "sample") {
      const p = worldToScreen(t, snap, s.x, s.y);
      ctx.fillStyle = "rgba(217,119,6,0.7)";
      ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
      continue;
    }
    if (s.kind !== "open" && s.kind !== "closed" && s.kind !== "jump") continue;
    const w = cellToWorld(snap.grid, s.x, s.y);
    const p = worldToScreen(t, snap, w.x - snap.grid.resolution / 2, w.y + snap.grid.resolution / 2);
    // 同一格会被反复访问，先清除再填色，只显示最新状态。
    ctx.clearRect(p.x, p.y, cell, cell);
    ctx.fillStyle = s.kind === "open" ? pal.open : s.kind === "closed" ? pal.closed : pal.jump;
    ctx.fillRect(p.x, p.y, cell, cell);
  }
}

/** 搜索动画增量绘制：多机时空搜索有十几万步，逐帧全部重画会掉帧。 */
function searchLayer(main: HTMLCanvasElement, snap: EngineSnapshot, t: ViewTransform, pal: Palette, dpr: number, theme: CanvasTheme) {
  const key = viewKey(t, dpr, theme);
  let layer = searchLayers.get(main);
  const ctxOf = (c: HTMLCanvasElement) => c.getContext("2d");
  if (!layer || layer.key !== key || layer.traces !== snap.traces || layer.cursor > snap.searchCursor) {
    layer = { key, traces: snap.traces, cursor: 0, canvas: layer?.canvas ?? document.createElement("canvas") };
    layerContext(layer.canvas, main, dpr);
    searchLayers.set(main, layer);
  }
  const ctx = ctxOf(layer.canvas);
  if (ctx && layer.cursor < snap.searchCursor) {
    let base = 0;
    for (const trace of snap.traces) {
      const from = Math.max(0, layer.cursor - base);
      const to = Math.min(trace.steps.length, snap.searchCursor - base);
      if (from < to) drawSteps(ctx, trace.steps, from, to, snap, t, pal);
      base += trace.steps.length;
    }
    layer.cursor = snap.searchCursor;
  }
  return layer.canvas;
}

function drawPath(
  ctx: CanvasRenderingContext2D,
  snap: EngineSnapshot,
  t: ViewTransform,
  path: Array<{ x: number; y: number }>,
  color: string,
  width: number,
  dash?: number[],
): void {
  if (path.length < 2) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash ?? []);
  ctx.beginPath();
  const p0 = worldToScreen(t, snap, path[0].x, path[0].y);
  ctx.moveTo(p0.x, p0.y);
  for (let i = 1; i < path.length; i++) {
    const p = worldToScreen(t, snap, path[i].x, path[i].y);
    ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawNoFly(ctx: CanvasRenderingContext2D, snap: EngineSnapshot, t: ViewTransform, pal: Palette): void {
  for (const zone of snap.noFlyZones) {
    const a = worldToScreen(t, snap, zone.x, zone.y + zone.height);
    const b = worldToScreen(t, snap, zone.x + zone.width, zone.y);
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    const w = Math.abs(b.x - a.x);
    const h = Math.abs(b.y - a.y);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = "rgba(225, 29, 72, 0.12)";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = pal.nofly;
    ctx.lineWidth = 1.2;
    for (let i = -h; i < w + h; i += 8) {
      ctx.beginPath();
      ctx.moveTo(x + i, y);
      ctx.lineTo(x + i + h, y + h);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = pal.nofly;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(x, y, w, h);
    const label = `禁飞 ≤${zone.ceilingM.toFixed(0)}m`;
    ctx.font = "11px ui-sans-serif, system-ui";
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = pal.hud;
    roundRect(ctx, x + 4, y + 4, tw + 10, 16, 6);
    ctx.fill();
    ctx.fillStyle = pal.nofly;
    ctx.fillText(label, x + 9, y + 16);
  }
}

function drawLidar(ctx: CanvasRenderingContext2D, snap: EngineSnapshot, t: ViewTransform, pal: Palette): void {
  const scan = snap.lidarScan;
  if (!scan) return;
  const origin = worldToScreen(t, snap, scan.origin.x, scan.origin.y);
  ctx.fillStyle = pal.lidar;
  ctx.beginPath();
  ctx.moveTo(origin.x, origin.y);
  for (const ray of scan.rays) {
    const p = worldToScreen(t, snap, ray.x, ray.y);
    ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = pal.lidar;
  ctx.lineWidth = 1;
  for (let i = 0; i < scan.rays.length; i += 4) {
    const ray = scan.rays[i];
    const p = worldToScreen(t, snap, ray.x, ray.y);
    ctx.beginPath();
    ctx.moveTo(origin.x, origin.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    if (ray.hit) {
      ctx.fillStyle = pal.hit;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawWind(ctx: CanvasRenderingContext2D, snap: EngineSnapshot, pal: Palette, width: number): void {
  if (snap.mode !== "uav") return;
  const cx = width - 46;
  const cy = snap.rtlAlert ? 92 : 46;
  ctx.fillStyle = pal.hud;
  ctx.beginPath();
  ctx.arc(cx, cy, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#94a3b8";
  ctx.stroke();
  const rad = (snap.wind.directionDeg * Math.PI) / 180;
  const len = 8 + Math.min(16, snap.wind.speed * 8);
  ctx.strokeStyle = "#2563eb";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(rad) * len, cy - Math.sin(rad) * len);
  ctx.stroke();
  ctx.fillStyle = pal.hudText;
  ctx.font = "10px ui-sans-serif, system-ui";
  const wx = cx + Math.cos(rad) * len;
  const wy = cy - Math.sin(rad) * len;
  ctx.beginPath();
  ctx.arc(wx, wy, 3, 0, Math.PI * 2);
  ctx.fillStyle = "#2563eb";
  ctx.fill();
  ctx.fillStyle = pal.hudText;
  ctx.fillText(`风 ${snap.wind.speed.toFixed(1)} m/s`, cx - 26, cy + 42);
}

function drawRobot(
  ctx: CanvasRenderingContext2D,
  snap: EngineSnapshot,
  t: ViewTransform,
  x: number,
  y: number,
  theta: number,
  radius: number,
  color: string,
  uav: boolean,
  pal: Palette,
): void {
  const p = worldToScreen(t, snap, x, y);
  const r = radius * t.scale;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(37,99,235,0.35)";
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 3]);
  ctx.stroke();
  ctx.setLineDash([]);

  if (uav) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-theta);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-r * 1.3, -r * 1.3);
    ctx.lineTo(r * 1.3, r * 1.3);
    ctx.moveTo(-r * 1.3, r * 1.3);
    ctx.lineTo(r * 1.3, -r * 1.3);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = pal.heading;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + Math.cos(theta) * r * 1.5, p.y - Math.sin(theta) * r * 1.5);
    ctx.stroke();
  }
}

/** 底部或顶部提示条：宽度随文字自适应，超宽时按可用宽度换行。 */
function drawBanner(ctx: CanvasRenderingContext2D, text: string, width: number, height: number, place: "top" | "bottom"): void {
  ctx.font = "13px ui-sans-serif, system-ui";
  const maxText = Math.max(60, width - 48);
  const lines: string[] = [];
  let line = "";
  for (const ch of text) {
    if (line && ctx.measureText(line + ch).width > maxText) {
      lines.push(line);
      line = "";
    }
    line += ch;
  }
  lines.push(line);
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 24;
  const h = lines.length * 18 + 14;
  const x = place === "top" ? (width - w) / 2 : 12;
  const y = place === "top" ? 12 : height - h - 12;
  ctx.fillStyle = "rgba(190, 18, 60, 0.94)";
  roundRect(ctx, x, y, w, h, 9);
  ctx.fill();
  ctx.fillStyle = "#fff";
  lines.forEach((l, i) => ctx.fillText(l, x + 12, y + 20 + i * 18));
}

export function renderCanvas2D(
  canvas: HTMLCanvasElement,
  snap: EngineSnapshot,
  theme: CanvasTheme = "light",
  dpr = 1,
): ViewTransform {
  const pal = theme === "dark" ? DARK : LIGHT;
  const width = canvas.width / dpr;
  const height = canvas.height / dpr;
  const t = makeTransform(width, height, snap);
  const ctx = canvas.getContext("2d");
  if (!ctx || width < 1 || height < 1) return t;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(gridLayer(canvas, snap, t, pal, dpr, theme), 0, 0, width, height);
  if (snap.phase !== "idle") ctx.drawImage(searchLayer(canvas, snap, t, pal, dpr, theme), 0, 0, width, height);
  drawNoFly(ctx, snap, t, pal);
  if (snap.exploration || snap.lidarScan) drawLidar(ctx, snap, t, pal);

  for (const agent of snap.agents) {
    drawPath(ctx, snap, t, agent.trail, pal.trail, 1.6);
    drawPath(ctx, snap, t, agent.path, snap.multiAgent ? agent.color : pal.path, 3);
    // 多机的时空路径不做平滑，原始与执行轨迹相同，不重复叠加。
    if (snap.showRawPath && !snap.multiAgent) drawPath(ctx, snap, t, agent.rawPath, pal.raw, 1.8, [6, 4]);
  }

  if (snap.localDebug?.planner === "dwa") {
    for (const arc of snap.localDebug.arcs) {
      if (arc.points.length < 2) continue;
      ctx.strokeStyle = arc.winner ? pal.winner : arc.collision ? pal.collisionArc : pal.dwa;
      ctx.lineWidth = arc.winner ? 2.6 : 1;
      ctx.beginPath();
      const a0 = worldToScreen(t, snap, snap.agents[0].pose.x, snap.agents[0].pose.y);
      ctx.moveTo(a0.x, a0.y);
      for (const pt of arc.points) {
        const p = worldToScreen(t, snap, pt.x, pt.y);
        ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }
  }

  if (snap.localDebug?.planner === "apf") {
    for (const f of snap.localDebug.forces) {
      const p = worldToScreen(t, snap, f.x, f.y);
      ctx.strokeStyle = f.kind === "attractive" ? "#2563eb" : f.kind === "repulsive" ? pal.nofly : pal.force;
      ctx.lineWidth = f.kind === "total" ? 2.4 : 1.5;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      const mag = Math.hypot(f.fx, f.fy);
      const len = Math.min(mag * 18, 90) / Math.max(mag, 1e-6);
      ctx.lineTo(p.x + f.fx * len, p.y - f.fy * len);
      ctx.stroke();
    }
  }

  for (const o of snap.obstacles) {
    const p = worldToScreen(t, snap, o.x, o.y);
    ctx.fillStyle = pal.halo;
    ctx.beginPath();
    ctx.arc(p.x, p.y, (o.radius + 0.28) * t.scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = pal.obstacleDyn;
    ctx.beginPath();
    ctx.arc(p.x, p.y, o.radius * t.scale, 0, Math.PI * 2);
    ctx.fill();
  }

  const start = worldToScreen(t, snap, snap.start.x, snap.start.y);
  const goal = worldToScreen(t, snap, snap.goal.x, snap.goal.y);
  ctx.fillStyle = pal.start;
  ctx.beginPath();
  ctx.arc(start.x, start.y, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.goal;
  ctx.beginPath();
  ctx.arc(goal.x, goal.y, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.label;
  ctx.font = "12px ui-sans-serif, system-ui";
  ctx.fillText("起点", start.x + 10, start.y + 16);
  ctx.fillText("终点", goal.x + 10, goal.y - 8);

  for (const agent of snap.agents) {
    drawRobot(ctx, snap, t, agent.pose.x, agent.pose.y, agent.pose.theta, agent.radius, agent.color, snap.mode === "uav", pal);
    if (snap.multiAgent || snap.mode === "uav") {
      const p = worldToScreen(t, snap, agent.pose.x, agent.pose.y);
      ctx.fillStyle = pal.label;
      ctx.fillText(snap.mode === "uav" ? `${agent.id} ${agent.altitude.toFixed(0)}m` : agent.id, p.x + 14, p.y - 14);
    }
  }

  drawWind(ctx, snap, pal, width);
  if (snap.rtlAlert) drawBanner(ctx, snap.rtlAlert, width, height, "top");
  if (snap.hoverHint) drawBanner(ctx, snap.hoverHint, width, height, "bottom");
  return t;
}
