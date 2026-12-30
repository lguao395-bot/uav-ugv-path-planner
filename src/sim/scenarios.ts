import { createGrid, fillRect, paintDisk } from "../core/grid";
import type { DynamicObstacle, OccupancyGrid, VehicleMode } from "../core/types";

export interface AgentSpawn {
  id: string;
  x: number;
  y: number;
  theta: number;
  gx: number;
  gy: number;
  altitude: number;
  color: string;
  priority: number;
}

export interface Scenario {
  id: string;
  name: string;
  blurb: string;
  grid: OccupancyGrid;
  start: { x: number; y: number; theta: number };
  goal: { x: number; y: number };
  obstacles: DynamicObstacle[];
  agents: AgentSpawn[];
  multiAgent: boolean;
  recommendedLocal: "dwa" | "apf";
}

const W = 80;
const H = 48;
const RES = 0.25;

function emptyMap(): OccupancyGrid {
  const grid = createGrid(W, H, RES);
  fillRect(grid, 0, 0, W * RES, RES);
  fillRect(grid, 0, (H - 1) * RES, W * RES, H * RES);
  fillRect(grid, 0, 0, RES, H * RES);
  fillRect(grid, (W - 1) * RES, 0, W * RES, H * RES);
  return grid;
}

function warehouse(): Scenario {
  const grid = emptyMap();
  const shelves: Array<[number, number, number, number]> = [
    [2.2, 2.2, 4.2, 4.4],
    [2.2, 6.6, 4.2, 9.4],
    [6.6, 2.2, 8.2, 3.5],
    [6.6, 5.4, 8.2, 9.4],
    [9.8, 2.4, 12.0, 6.4],
    [9.8, 8.0, 12.0, 10.0],
    [13.6, 2.2, 15.2, 4.6],
    [13.6, 6.6, 15.2, 9.6],
    [17.2, 3.4, 18.4, 8.2],
  ];
  for (const [x0, y0, x1, y1] of shelves) fillRect(grid, x0, y0, x1, y1);
  paintDisk(grid, 8.8, 7.4, 0.45, true);
  paintDisk(grid, 12.8, 3.4, 0.4, true);

  return {
    id: "warehouse",
    name: "密集城市 / 仓储通道",
    blurb: "货架与楼宇形成狭窄通道，适合展示全局规划、膨胀安全半径与平滑轨迹。",
    grid,
    start: { x: 1.4, y: 1.15, theta: 0 },
    goal: { x: 18.4, y: 10.5 },
    obstacles: [
      {
        id: "forklift",
        x: 5.1,
        y: 5.4,
        vx: 0,
        vy: 0.45,
        radius: 0.28,
        patrolAx: 5.1,
        patrolAy: 4.8,
        patrolBx: 5.1,
        patrolBy: 6.0,
        speed: 0.45,
        patrolDir: 1,
      },
    ],
    agents: [],
    multiAgent: false,
    recommendedLocal: "dwa",
  };
}

function utrap(): Scenario {
  const grid = emptyMap();
  fillRect(grid, 7.4, 3.6, 12.8, 4.3);
  fillRect(grid, 7.4, 7.7, 12.8, 8.4);
  fillRect(grid, 12.1, 3.6, 12.8, 8.4);
  fillRect(grid, 15.4, 0.4, 16.1, 4.4);
  fillRect(grid, 15.4, 7.6, 16.1, 11.6);
  return {
    id: "utrap",
    name: "狭窄瓶颈与 U 型陷阱",
    blurb: "U 口朝向起点。APF 会被吸入局部极小；A* + DWA 会绕开并穿过瓶颈。",
    grid,
    start: { x: 2.2, y: 6.0, theta: 0 },
    goal: { x: 18.2, y: 6.0 },
    obstacles: [],
    agents: [],
    multiAgent: false,
    recommendedLocal: "dwa",
  };
}

function dynamic(): Scenario {
  const grid = emptyMap();
  fillRect(grid, 4.5, 2.2, 5.4, 5.0);
  fillRect(grid, 8.8, 7.0, 9.8, 10.2);
  fillRect(grid, 13.2, 1.8, 14.2, 4.8);
  paintDisk(grid, 11.2, 5.8, 0.55, true);
  const obstacles: DynamicObstacle[] = [
    {
      id: "cross-1",
      x: 6.6,
      y: 2.0,
      vx: 0,
      vy: 0.7,
      radius: 0.32,
      patrolAx: 6.6,
      patrolAy: 1.6,
      patrolBx: 6.6,
      patrolBy: 10.2,
      speed: 0.75,
      patrolDir: 1,
    },
    {
      id: "cross-2",
      x: 10.6,
      y: 10.0,
      vx: 0,
      vy: -0.65,
      radius: 0.3,
      patrolAx: 10.6,
      patrolAy: 1.8,
      patrolBx: 10.6,
      patrolBy: 10.4,
      speed: 0.65,
      patrolDir: -1,
    },
    {
      id: "cross-3",
      x: 3.0,
      y: 8.6,
      vx: 0.8,
      vy: 0,
      radius: 0.28,
      patrolAx: 2.4,
      patrolAy: 8.6,
      patrolBx: 16.8,
      patrolBy: 8.6,
      speed: 0.8,
      patrolDir: 1,
    },
    {
      id: "cross-4",
      x: 16.4,
      y: 3.4,
      vx: -0.55,
      vy: 0,
      radius: 0.3,
      patrolAx: 15.2,
      patrolAy: 3.4,
      patrolBx: 18.4,
      patrolBy: 3.4,
      speed: 0.55,
      patrolDir: -1,
    },
  ];
  return {
    id: "dynamic",
    name: "动态穿梭障碍",
    blurb: "多组障碍沿走廊往返穿梭，用于展示 DWA 预测轨迹与受阻后的全局重规划。",
    grid,
    start: { x: 1.4, y: 6.0, theta: 0 },
    goal: { x: 18.5, y: 6.2 },
    obstacles,
    agents: [],
    multiAgent: false,
    recommendedLocal: "dwa",
  };
}

function intersection(): Scenario {
  const grid = emptyMap();
  fillRect(grid, 1.0, 1.0, 7.6, 4.4);
  fillRect(grid, 12.4, 1.0, 19.0, 4.4);
  fillRect(grid, 1.0, 7.6, 7.6, 11.0);
  fillRect(grid, 12.4, 7.6, 19.0, 11.0);
  const agents: AgentSpawn[] = [
    { id: "UAV-1", x: 2.0, y: 5.7, theta: 0, gx: 18.0, gy: 5.7, altitude: 1.6, color: "#22d3ee", priority: 0 },
    { id: "UAV-2", x: 18.0, y: 6.5, theta: Math.PI, gx: 2.0, gy: 6.5, altitude: 2.2, color: "#f472b6", priority: 1 },
    { id: "UAV-3", x: 9.4, y: 1.5, theta: Math.PI / 2, gx: 9.4, gy: 10.5, altitude: 1.8, color: "#a3e635", priority: 2 },
    { id: "UAV-4", x: 10.6, y: 10.5, theta: -Math.PI / 2, gx: 10.6, gy: 1.5, altitude: 2.6, color: "#fbbf24", priority: 3 },
    { id: "UAV-5", x: 2.2, y: 6.9, theta: 0.1, gx: 17.6, gy: 6.9, altitude: 3.0, color: "#c084fc", priority: 4 },
    { id: "UAV-6", x: 17.8, y: 5.2, theta: Math.PI, gx: 2.2, gy: 5.2, altitude: 1.4, color: "#fb7185", priority: 5 },
  ];
  return {
    id: "intersection",
    name: "多机交叉路口配送",
    blurb: "6 架无人机 / 无人车同时穿越十字路口，优先级时空规划 + ORCA 局部避让，目标碰撞计数为 0。",
    grid,
    start: { x: agents[0].x, y: agents[0].y, theta: agents[0].theta },
    goal: { x: agents[0].gx, y: agents[0].gy },
    obstacles: [],
    agents,
    multiAgent: true,
    recommendedLocal: "dwa",
  };
}

export const SCENARIOS: Scenario[] = [warehouse(), utrap(), dynamic(), intersection()];

export function cloneScenario(id: string): Scenario {
  const src = SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0];
  return {
    ...src,
    grid: {
      ...src.grid,
      origin: { ...src.grid.origin },
      data: new Int8Array(src.grid.data),
    },
    start: { ...src.start },
    goal: { ...src.goal },
    obstacles: src.obstacles.map((o) => ({ ...o })),
    agents: src.agents.map((a) => ({ ...a })),
  };
}

export function defaultAltitude(mode: VehicleMode, index: number): number {
  return mode === "uav" ? 1.4 + (index % 4) * 0.45 : 0.12;
}
