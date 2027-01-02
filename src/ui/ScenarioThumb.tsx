import { useEffect, useRef } from "react";
import type { CanvasTheme } from "../render/canvas2d";
import { renderThumbnail } from "../render/canvas2d";
import type { Scenario } from "../sim/scenarios";

export function ScenarioThumb({ scenario, theme }: { scenario: Scenario; theme: CanvasTheme }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) renderThumbnail(ref.current, scenario, theme);
  }, [scenario, theme]);
  return <canvas ref={ref} width={320} height={192} aria-hidden="true" />;
}
