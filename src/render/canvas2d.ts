import { cellToWorld, isOccupiedCell, worldHeight, worldWidth } from "../core/grid";
import type { SearchStep } from "../core/types";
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
};

const DARK: Palette = {
  ...LIGHT,
  bg: "#070b14",
  freeA: "#0b1220",
  freeB: "#0d1626",
  obstacle: "#475569",
  obstacleEdge: "#1e293b",
  fog: "rgba(51, 65, 85, 0.72)",
  label: "#e2e8f0",
  hud: "rgba(15,23,42,0.78)",
  hudText: "#cbd5e1",
};

export function makeTransform(canvas: HTMLCanvasElement, snap: EngineSnapshot): ViewTransform {
  const pad = 18;
  const ww = worldWidth(snap.grid);
  const wh = worldHeight(snap.grid);
  const scale = Math.min((canvas.width - pad * 2) / ww, (canvas.height - pad * 2) / wh);
  const ox = (canvas.width - ww * scale) / 2;
  const oy = (canvas.height - wh * scale) / 2;
  return { scale, ox, oy, width: canvas.width, height: canvas.height };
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

function collectVisibleSteps(snap: EngineSnapshot): SearchStep[] {
  const steps: SearchStep[] = [];
  let remain = snap.searchCursor;
  for (const trace of snap.traces) {
    const take = Math.min(remain, trace.steps.length);
    for (let i = 0; i < take; i++) steps.push(trace.steps[i]);
    remain -= take;
    if (remain <= 0) break;
  }
  return steps;
}

function drawSearch(ctx: CanvasRenderingContext2D, snap: EngineSnapshot, t: ViewTransform, pal: Palette): void {
  if (snap.phase === "idle") return;
  const steps = collectVisibleSteps(snap);
  const cell = snap.grid.resolution * t.scale;
  for (const s of steps) {
    if (s.kind === "tree" || s.kind === "rewire") {
      if (s.x2 === undefined || s.y2 === undefined) continue;
      const a = worldToScreen(t, snap, s.x, s.y);
      const b = worldToScreen(t, snap, s.x2, s.y2);
      ctx.strokeStyle = s.kind === "rewire" ? "#d97706" : "rgba(37,99,235,0.35)";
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
    const w = cellToWorld(snap.grid, s.x, s.y);
    const p = worldToScreen(t, snap, w.x - snap.grid.resolution / 2, w.y + snap.grid.resolution / 2);
    if (s.kind === "open") ctx.fillStyle = pal.open;
    else if (s.kind === "closed") ctx.fillStyle = pal.closed;
    else if (s.kind === "jump") ctx.fillStyle = pal.jump;
    else continue;
    ctx.fillRect(p.x, p.y, cell, cell);
  }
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

function drawWind(ctx: CanvasRenderingContext2D, snap: EngineSnapshot, pal: Palette, canvas: HTMLCanvasElement): void {
  if (snap.mode !== "uav") return;
  const cx = canvas.width - 54;
  const cy = 78;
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
  ctx.fillText(`${snap.wind.speed.toFixed(1)} m/s`, cx - 16, cy + 42);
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
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + Math.cos(theta) * r * 1.5, p.y - Math.sin(theta) * r * 1.5);
    ctx.stroke();
  }
}

export function renderCanvas2D(canvas: HTMLCanvasElement, snap: EngineSnapshot, theme: CanvasTheme = "light"): ViewTransform {
  const pal = theme === "dark" ? DARK : LIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return makeTransform(canvas, snap);
  const t = makeTransform(canvas, snap);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  drawGrid(ctx, snap, t, pal);
  drawSearch(ctx, snap, t, pal);
  drawNoFly(ctx, snap, t, pal);
  if (snap.exploration || snap.lidarScan) drawLidar(ctx, snap, t, pal);

  for (const agent of snap.agents) {
    drawPath(ctx, snap, t, agent.trail, "rgba(100,116,139,0.45)", 1.4);
    drawPath(ctx, snap, t, agent.rawPath, pal.raw, 2, [6, 4]);
    if (!snap.showRawPath) drawPath(ctx, snap, t, agent.path, agent.color === "#2563eb" ? pal.path : agent.color, 2.8);
  }

  if (snap.localDebug?.planner === "dwa") {
    for (const arc of snap.localDebug.arcs) {
      if (arc.points.length < 2) continue;
      ctx.strokeStyle = arc.winner ? pal.winner : arc.collision ? "rgba(225,29,72,0.18)" : pal.dwa;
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
      ctx.strokeStyle = f.kind === "attractive" ? "#2563eb" : f.kind === "repulsive" ? "#e11d48" : "#0f172a";
      ctx.lineWidth = f.kind === "total" ? 2.4 : 1.5;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + f.fx * 18, p.y - f.fy * 18);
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
  ctx.fillStyle = "#059669";
  ctx.beginPath();
  ctx.arc(start.x, start.y, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#d97706";
  ctx.beginPath();
  ctx.arc(goal.x, goal.y, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.label;
  ctx.font = "12px ui-sans-serif, system-ui";
  ctx.fillText("起点", start.x + 10, start.y + 16);
  ctx.fillText("终点", goal.x + 10, goal.y - 8);

  for (const agent of snap.agents) {
    drawRobot(ctx, snap, t, agent.pose.x, agent.pose.y, agent.pose.theta, agent.radius, agent.color, snap.mode === "uav");
    if (snap.multiAgent || snap.mode === "uav") {
      const p = worldToScreen(t, snap, agent.pose.x, agent.pose.y);
      ctx.fillStyle = pal.label;
      ctx.fillText(snap.mode === "uav" ? `${agent.id} ${agent.altitude.toFixed(0)}m` : agent.id, p.x + 14, p.y - 14);
    }
  }

  drawWind(ctx, snap, pal, canvas);

  if (snap.rtlAlert) {
    ctx.fillStyle = "rgba(225, 29, 72, 0.92)";
    roundRect(ctx, canvas.width / 2 - 210, 16, 420, 36, 10);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.font = "13px ui-sans-serif, system-ui";
    ctx.fillText(snap.rtlAlert, canvas.width / 2 - 190, 39);
  }

  if (snap.hoverHint) {
    ctx.fillStyle = "rgba(225, 29, 72, 0.94)";
    roundRect(ctx, 12, canvas.height - 44, Math.min(460, canvas.width - 24), 32, 8);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.font = "13px ui-sans-serif, system-ui";
    ctx.fillText(snap.hoverHint, 22, canvas.height - 23);
  }

  return t;
}
