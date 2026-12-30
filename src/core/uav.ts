import { dist } from "./math";
import type { Pose2D, VelocityCommand } from "./types";

export const UAV_ALTITUDE_LAYERS = [15, 25, 35] as const;

export interface WindField {
  speed: number;
  directionDeg: number;
}

export interface BatteryState {
  percent: number;
  threshold: number;
  rtlTriggered: boolean;
}

export interface NoFlyZone {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  ceilingM: number;
}

export function altitudeLayer(index: number): number {
  return UAV_ALTITUDE_LAYERS[index % UAV_ALTITUDE_LAYERS.length];
}

export function windVector(wind: WindField): { x: number; y: number } {
  const rad = (wind.directionDeg * Math.PI) / 180;
  return { x: Math.cos(rad) * wind.speed, y: Math.sin(rad) * wind.speed };
}

/** 侧风把机体吹偏；局部控制器用反向速度补偿，剩余量为未完全抵消的漂移。 */
export function applyWindDrift(
  pose: Pose2D,
  command: VelocityCommand,
  wind: WindField,
  dt: number,
  compensation = 0.72,
): { pose: Pose2D; residual: { x: number; y: number } } {
  const w = windVector(wind);
  const residual = { x: w.x * (1 - compensation), y: w.y * (1 - compensation) };
  const next = {
    ...pose,
    x: pose.x + residual.x * dt,
    y: pose.y + residual.y * dt,
  };
  void command;
  return { pose: next, residual };
}

export function compensateWind(command: VelocityCommand, heading: number, wind: WindField, compensation = 0.72): VelocityCommand {
  const w = windVector(wind);
  const along = w.x * Math.cos(heading) + w.y * Math.sin(heading);
  return {
    linearV: Math.max(0, command.linearV - along * compensation * 0.15),
    angularW: command.angularW,
  };
}

export function drainBattery(
  battery: BatteryState,
  distanceM: number,
  speed: number,
  windSpeed: number,
  dt: number,
): BatteryState {
  const drain = distanceM * 0.55 + speed * dt * 0.35 + windSpeed * dt * 0.45 + dt * 0.08;
  return {
    ...battery,
    percent: Math.max(0, battery.percent - drain),
  };
}

export function shouldAutoRtl(battery: BatteryState): boolean {
  return !battery.rtlTriggered && battery.percent <= battery.threshold;
}

export function zoneBlocksAltitude(zone: NoFlyZone, altitudeM: number): boolean {
  return altitudeM <= zone.ceilingM;
}

export function pointInZone(zone: NoFlyZone, x: number, y: number): boolean {
  return x >= zone.x && x <= zone.x + zone.width && y >= zone.y && y <= zone.y + zone.height;
}

export function launchDistance(pose: Pose2D, launch: { x: number; y: number }): number {
  return dist(pose.x, pose.y, launch.x, launch.y);
}
