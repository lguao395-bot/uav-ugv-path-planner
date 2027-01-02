import { cellToWorld, worldHeight, worldWidth } from "../core/grid";
import type { SearchStep, SearchTrace } from "../core/types";
import type { EngineSnapshot } from "../sim/engine";
import type { Scenario } from "../sim/scenarios";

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
  free: string;
  gridLine: string;
  obstacle: string;
  obstacleSide: string;
  boundary: string;
  shade: string;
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
  noflyFill: string;
  lidar: string;
  hit: string;
  label: string;
  hud: string;
  hudText: string;
  trail: string;
  collisionArc: string;
  tree: string;
  rewire: string;
  ink: string;
  paper: string;
}

// 底图只用中性灰，颜色全部留给数据：绿色是规划，橙色是移动障碍，红色是禁止。
const LIGHT: Palette = {
  bg: "#edf2f0",
  free: "#ffffff",
  gridLine: "rgba(23, 25, 28, 0.055)",
  obstacle: "#c9d3cf",
  obstacleSide: "#94a39d",
  boundary: "#dbe3e0",
  shade: "rgba(24, 56, 46, 0.2)",
  fog: "#dbe2df",
  raw: "#6f7f79",
  path: "#0a8f6a",
  open: "rgba(10, 143, 106, 0.26)",
  closed: "rgba(10, 143, 106, 0.09)",
  jump: "rgba(10, 143, 106, 0.2)",
  dwa: "rgba(10, 143, 106, 0.3)",
  winner: "#075e46",
  obstacleDyn: "#e8701a",
  halo: "rgba(232, 112, 26, 0.16)",
  nofly: "#d63333",
  noflyFill: "rgba(214, 51, 51, 0.1)",
  lidar: "rgba(47, 111, 222, 0.16)",
  hit: "#2f6fde",
  label: "#17191c",
  hud: "rgba(255, 255, 255, 0.92)",
  hudText: "#5d636b",
  trail: "rgba(23, 25, 28, 0.34)",
  collisionArc: "rgba(214, 51, 51, 0.22)",
  tree: "rgba(10, 143, 106, 0.32)",
  rewire: "rgba(142, 92, 247, 0.6)",
  ink: "#17191c",
  paper: "#ffffff",
};

const DARK: Palette = {
  bg: "#0e1413",
  free: "#1b2422",
  gridLine: "rgba(255, 255, 255, 0.045)",
  obstacle: "#51605a",
  obstacleSide: "#34403b",
  boundary: "#2c3733",
  shade: "rgba(0, 0, 0, 0.45)",
  fog: "#121917",
  raw: "#a3a9b1",
  path: "#2fcf9c",
  open: "rgba(47, 207, 156, 0.36)",
  closed: "rgba(47, 207, 156, 0.14)",
  jump: "rgba(47, 207, 156, 0.26)",
  dwa: "rgba(120, 228, 194, 0.34)",
  winner: "#b5f2de",
  obstacleDyn: "#ff9447",
  halo: "rgba(255, 148, 71, 0.18)",
  nofly: "#ff7b7b",
  noflyFill: "rgba(255, 123, 123, 0.12)",
  lidar: "rgba(122, 167, 255, 0.15)",
  hit: "#7aa7ff",
  label: "#eceef0",
  hud: "rgba(28, 30, 33, 0.9)",
  hudText: "#9da3ab",
  trail: "rgba(255, 255, 255, 0.36)",
  collisionArc: "rgba(255, 123, 123, 0.26)",
  tree: "rgba(47, 207, 156, 0.45)",
  rewire: "rgba(178, 148, 255, 0.7)",
  ink: "#eceef0",
  paper: "#17191c",
};

const FONT = 'Barlow, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';

type LegendShape = "fill" | "line" | "dash" | "dot";

/** 图例只列当前画面里真正出现的内容。 */
export function legendItems(snap: EngineSnapshot, theme: CanvasTheme): Array<[string, string, LegendShape]> {
  const pal = theme === "dark" ? DARK : LIGHT;
  const items: Array<[string, string, LegendShape]> = [["障碍", pal.obstacle, "fill"]];
  if (snap.exploration) items.push(["未探明", pal.fog, "fill"], ["激光雷达", pal.hit, "fill"]);
  if (snap.agents.some((a) => a.path.length > 1)) {
    if (snap.multiAgent) items.push(["各机轨迹（按颜色区分）", pal.path, "line"]);
    else {
      items.push(["执行轨迹", pal.path, "line"]);
      if (snap.showRawPath) items.push(["原始路径", pal.raw, "dash"]);
    }
  }
  if (snap.phase !== "idle" && snap.traces.length > 0) {
    if (snap.traces.some((t) => t.algorithm.startsWith("RRT"))) items.push(["采样树", pal.tree, "line"]);
    else items.push(["Open 集", pal.open, "fill"], ["Closed 集", pal.closed, "fill"]);
  }
  if (snap.obstacles.length > 0) items.push(["动态障碍", pal.obstacleDyn, "dot"]);
  if (snap.noFlyZones.length > 0) items.push(["禁飞区", pal.nofly, "fill"]);
  return items;
}

/** width / height 为 CSS 像素；清晰度由 renderCanvas2D 的 dpr 缩放负责。 */
export function makeTransform(width: number, height: number, snap: EngineSnapshot): ViewTransform {
  // 左侧和下方要留出坐标数字的位置。
  const pad = Math.max(24, Math.min(32, width * 0.035));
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

/** 场地围墙占最外两格，画得比建筑轻。 */
export function isPerimeter(g: EngineSnapshot["grid"], cx: number, cy: number): boolean {
  return cx < 2 || cy < 2 || cx >= g.width - 2 || cy >= g.height - 2;
}

/** 障碍画成带侧面的矮块：先整体向下错开画一层深色，再画顶面，不需要逐格描边。 */
function drawGrid(ctx: CanvasRenderingContext2D, snap: EngineSnapshot, t: ViewTransform, pal: Palette): void {
  const g = snap.grid;
  const s = g.resolution * t.scale;
  const width = g.width * s;
  const height = g.height * s;
  const fillCells = (match: (v: number, cx: number, cy: number) => boolean, color: string, lift = 0) => {
    ctx.fillStyle = color;
    for (let cy = 0; cy < g.height; cy++) {
      for (let cx = 0; cx < g.width; cx++) {
        if (!match(g.data[cy * g.width + cx], cx, cy)) continue;
        // 同一行连续的格子合成一条，避免半透明接缝。
        let end = cx + 1;
        while (end < g.width && match(g.data[cy * g.width + end], end, cy)) end++;
        ctx.fillRect(t.ox + cx * s, t.oy + (g.height - 1 - cy) * s + lift, (end - cx) * s, s + 0.5);
        cx = end;
      }
    }
  };
  ctx.fillStyle = pal.free;
  ctx.fillRect(t.ox, t.oy, width, height);

  // 1 m 网格铺满整个画面，地图不会像一张贴在空白里的图片。
  ctx.strokeStyle = pal.gridLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = t.ox % t.scale; x < t.width; x += t.scale) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, t.height);
  }
  for (let y = t.oy % t.scale; y < t.height; y += t.scale) {
    ctx.moveTo(0, y);
    ctx.lineTo(t.width, y);
  }
  ctx.stroke();

  if (snap.exploration) fillCells((v) => v < 0, pal.fog);
  const occupied = (v: number, cx: number, cy: number) => v >= 50 && !isPerimeter(g, cx, cy);
  fillCells((v, cx, cy) => v >= 50 && isPerimeter(g, cx, cy), pal.boundary);
  const depth = Math.max(2, t.scale * 0.11);
  ctx.shadowColor = pal.shade;
  ctx.shadowBlur = t.scale * 0.5 * (ctx.canvas.width / t.width);
  ctx.shadowOffsetY = depth * (ctx.canvas.width / t.width);
  fillCells(occupied, pal.obstacleSide, depth);
  ctx.shadowColor = "transparent";
  fillCells(occupied, pal.obstacle);

  ctx.fillStyle = pal.hudText;
  ctx.font = `500 11px ${FONT}`;
  ctx.textAlign = "center";
  for (let x = 0; x <= worldWidth(g); x += 5) ctx.fillText(x === 0 ? "0 m" : `${x}`, t.ox + x * t.scale, t.oy + height + 16);
  ctx.textAlign = "right";
  for (let y = 5; y <= worldHeight(g); y += 5) ctx.fillText(`${y}`, t.ox - 7, t.oy + height - y * t.scale + 4);
  ctx.textAlign = "left";
}

/** 场景列表的缩略图，直接取自场景数据。 */
export function renderThumbnail(canvas: HTMLCanvasElement, scenario: Scenario, theme: CanvasTheme): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const pal = theme === "dark" ? DARK : LIGHT;
  const g = scenario.grid;
  const s = canvas.width / g.width;
  const scale = s / g.resolution;
  const at = (x: number, y: number): [number, number] => [x * scale, canvas.height - y * scale];
  ctx.fillStyle = pal.free;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = pal.obstacle;
  for (let cy = 2; cy < g.height - 2; cy++) {
    for (let cx = 2; cx < g.width - 2; cx++) {
      if (g.data[cy * g.width + cx] >= 50) ctx.fillRect(cx * s, (g.height - 1 - cy) * s, s, s);
    }
  }
  const dot = (x: number, y: number, r: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(...at(x, y), r, 0, Math.PI * 2);
    ctx.fill();
  };
  for (const o of scenario.obstacles) dot(o.x, o.y, 7, pal.obstacleDyn);
  if (!scenario.multiAgent) {
    dot(scenario.start.x, scenario.start.y, 8, pal.ink);
    dot(scenario.goal.x, scenario.goal.y, 8, pal.path);
    return;
  }
  ctx.lineWidth = 4;
  for (const a of scenario.agents) {
    ctx.strokeStyle = a.color;
    ctx.beginPath();
    ctx.moveTo(...at(a.x, a.y));
    ctx.lineTo(...at(a.gx, a.gy));
    ctx.stroke();
    dot(a.x, a.y, 7, a.color);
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
      ctx.strokeStyle = s.kind === "rewire" ? pal.rewire : pal.tree;
      ctx.lineWidth = s.kind === "rewire" ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      continue;
    }
    if (s.kind === "sample") {
      const p = worldToScreen(t, snap, s.x, s.y);
      ctx.fillStyle = pal.tree;
      ctx.fillRect(p.x - 1, p.y - 1, 2, 2);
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
  ctx.lineJoin = "round";
  ctx.lineCap = dash ? "butt" : "round";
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

/** 以 (x, y) 为中心的文字标签，自带底色，压在任何内容上都能看清。 */
function drawTag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, pal: Palette, color = pal.label): void {
  ctx.font = `600 12px ${FONT}`;
  const w = ctx.measureText(text).width + 12;
  ctx.fillStyle = pal.hud;
  roundRect(ctx, x - w / 2, y - 10, w, 20, 4);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(text, x - w / 2 + 6, y + 4);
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
    ctx.fillStyle = pal.noflyFill;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = pal.nofly;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.45;
    for (let i = -h; i < w + h; i += 9) {
      ctx.beginPath();
      ctx.moveTo(x + i, y);
      ctx.lineTo(x + i + h, y + h);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = pal.nofly;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(x, y, w, h);
    drawTag(ctx, `禁飞 ≤ ${zone.ceilingM.toFixed(0)} m`, x + w / 2, y + h / 2, pal, pal.nofly);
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
  ctx.fillStyle = pal.hit;
  for (let i = 0; i < scan.rays.length; i += 2) {
    const ray = scan.rays[i];
    if (!ray.hit) continue;
    const p = worldToScreen(t, snap, ray.x, ray.y);
    ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
  }
}

function drawWind(ctx: CanvasRenderingContext2D, snap: EngineSnapshot, pal: Palette, width: number): void {
  if (snap.mode !== "uav" || snap.wind.speed <= 0) return;
  const text = `侧风 ${snap.wind.speed.toFixed(1)} m/s`;
  ctx.font = `600 12px ${FONT}`;
  const w = ctx.measureText(text).width + 42;
  const x = width - w - 12;
  const y = snap.rtlAlert ? 58 : 12;
  ctx.fillStyle = pal.hud;
  roundRect(ctx, x, y, w, 30, 6);
  ctx.fill();
  ctx.fillStyle = pal.label;
  ctx.fillText(text, x + 32, y + 19);
  ctx.save();
  ctx.translate(x + 17, y + 15);
  ctx.rotate((-snap.wind.directionDeg * Math.PI) / 180);
  ctx.strokeStyle = pal.label;
  ctx.lineWidth = 1.8;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-7, 0);
  ctx.lineTo(7, 0);
  ctx.moveTo(3, -4);
  ctx.lineTo(7, 0);
  ctx.lineTo(3, 4);
  ctx.stroke();
  ctx.restore();
}

function drawRobot(ctx: CanvasRenderingContext2D, snap: EngineSnapshot, t: ViewTransform, agent: EngineSnapshot["agents"][number], color: string, pal: Palette): void {
  const p = worldToScreen(t, snap, agent.pose.x, agent.pose.y);
  const r = Math.max(7, agent.radius * t.scale);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(-agent.pose.theta);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (snap.mode === "uav") {
    const arm = r * 0.95;
    // 先用底色描一圈，机体压在轨迹上时轮廓仍然清楚。
    for (const [stroke, extra] of [[pal.paper, 4], [color, 0]] as const) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2.4 + extra;
      ctx.beginPath();
      ctx.moveTo(-arm, -arm);
      ctx.lineTo(arm, arm);
      ctx.moveTo(-arm, arm);
      ctx.lineTo(arm, -arm);
      ctx.stroke();
      for (const [x, y] of [[-arm, -arm], [arm, arm], [-arm, arm], [arm, -arm]]) {
        ctx.beginPath();
        ctx.arc(x, y, r * 0.5, 0, Math.PI * 2);
        ctx.lineWidth = 1.8 + extra;
        ctx.stroke();
        if (extra === 0) {
          ctx.fillStyle = pal.paper;
          ctx.fill();
        }
      }
    }
    ctx.fillStyle = color;
    roundRect(ctx, -r * 0.55, -r * 0.4, r * 1.25, r * 0.8, r * 0.35);
    ctx.fill();
  } else {
    ctx.fillStyle = color;
    ctx.strokeStyle = pal.paper;
    ctx.lineWidth = 2.5;
    roundRect(ctx, -r * 1.15, -r * 0.85, r * 2.3, r * 1.7, r * 0.45);
    ctx.stroke();
    ctx.fill();
    ctx.strokeStyle = pal.paper;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(r * 0.1, -r * 0.38);
    ctx.lineTo(r * 0.5, 0);
    ctx.lineTo(r * 0.1, r * 0.38);
    ctx.stroke();
  }
  ctx.restore();
}

/** 底部或顶部提示条：宽度随文字自适应，超宽时按可用宽度换行。 */
function drawBanner(ctx: CanvasRenderingContext2D, text: string, width: number, height: number, place: "top" | "bottom"): void {
  ctx.font = `500 13px ${FONT}`;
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
  ctx.fillStyle = "rgba(190, 40, 40, 0.95)";
  roundRect(ctx, x, y, w, h, 6);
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
    drawPath(ctx, snap, t, agent.trail, pal.trail, 2);
    drawPath(ctx, snap, t, agent.path, snap.multiAgent ? agent.color : pal.path, 3.5);
    // 多机的时空路径不做平滑，原始与执行轨迹相同，不重复叠加。
    if (snap.showRawPath && !snap.multiAgent) drawPath(ctx, snap, t, agent.rawPath, pal.raw, 1.5, [5, 4]);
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
      ctx.strokeStyle = f.kind === "attractive" ? pal.path : f.kind === "repulsive" ? pal.nofly : pal.ink;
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

  if (!snap.multiAgent) {
    const start = worldToScreen(t, snap, snap.start.x, snap.start.y);
    const goal = worldToScreen(t, snap, snap.goal.x, snap.goal.y);
    for (const [p, color] of [[start, pal.ink], [goal, pal.path]] as const) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
      ctx.fillStyle = pal.paper;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(goal.x, goal.y, 3, 0, Math.PI * 2);
    ctx.fillStyle = pal.path;
    ctx.fill();
    drawTag(ctx, "起点", start.x, start.y + 24, pal);
    drawTag(ctx, "终点", goal.x, goal.y + 24, pal);
  }

  for (const agent of snap.agents) {
    if (snap.multiAgent) {
      const end = worldToScreen(t, snap, agent.goal.x, agent.goal.y);
      ctx.beginPath();
      ctx.arc(end.x, end.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = pal.paper;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = agent.color;
      ctx.stroke();
    }
  }
  for (const agent of snap.agents) {
    drawRobot(ctx, snap, t, agent, snap.multiAgent ? agent.color : pal.path, pal);
    if (snap.multiAgent || snap.mode === "uav") {
      const p = worldToScreen(t, snap, agent.pose.x, agent.pose.y);
      drawTag(ctx, snap.mode === "uav" ? `${agent.id} · ${agent.altitude.toFixed(0)} m` : agent.id, p.x, p.y - 28, pal);
    }
  }

  drawWind(ctx, snap, pal, width);
  if (snap.rtlAlert) drawBanner(ctx, snap.rtlAlert, width, height, "top");
  if (snap.hoverHint) drawBanner(ctx, snap.hoverHint, width, height, "bottom");
  return t;
}
