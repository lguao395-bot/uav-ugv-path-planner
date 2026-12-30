import { octile } from "./neighbors";
import type { HeuristicKind } from "./types";

export function heuristicCost(
  kind: HeuristicKind,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  if (kind === "manhattan") return Math.abs(dx) + Math.abs(dy);
  if (kind === "diagonal") return octile(dx, dy);
  return Math.hypot(dx, dy);
}
