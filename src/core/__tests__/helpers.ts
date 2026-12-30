import { DEFAULT_PLANNER_CONFIG, type PlannerConfig } from "../types";
import { gridFromAscii } from "../grid";
import type { OccupancyGrid } from "../types";

export function testConfig(overrides: Partial<PlannerConfig> = {}): PlannerConfig {
  return {
    ...DEFAULT_PLANNER_CONFIG,
    inflate: false,
    robotRadius: 0.05,
    rrt: { ...DEFAULT_PLANNER_CONFIG.rrt, maxIterations: 700, seed: 7, stepSize: 0.45, goalRadius: 0.4 },
    ...overrides,
  };
}

export function openGrid(w = 24, h = 16, res = 0.25): OccupancyGrid {
  return gridFromAscii(Array.from({ length: h }, () => ".".repeat(w)), res);
}

export function wallGrid(): OccupancyGrid {
  const rows = [
    "........................",
    "........................",
    "..........####..........",
    "..........####..........",
    "..........####..........",
    "..........####..........",
    "..........####..........",
    "..........####..........",
    "........................",
    "........................",
    "........................",
    "........................",
  ];
  return gridFromAscii(rows, 0.25);
}

export function uTrapGrid(): OccupancyGrid {
  const rows = [
    "########################",
    "#......................#",
    "#......................#",
    "#.........######.......#",
    "#.........#............#",
    "#.........#............#",
    "#.........#............#",
    "#.........######.......#",
    "#......................#",
    "#......................#",
    "#......................#",
    "########################",
  ];
  return gridFromAscii(rows, 0.25);
}

export function cellCenter(grid: OccupancyGrid, cx: number, cy: number): { x: number; y: number } {
  return {
    x: grid.origin.x + (cx + 0.5) * grid.resolution,
    y: grid.origin.y + (cy + 0.5) * grid.resolution,
  };
}
