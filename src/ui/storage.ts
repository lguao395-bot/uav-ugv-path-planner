import { isValidGeoOrigin, type GeoOrigin } from "../core/export";

const ORIGIN_KEY = "path-planner-geo-origin-v1";

export interface GeoOriginDraft {
  lat: string;
  lon: string;
  bearing: string;
}

export function loadOriginDraft(): GeoOriginDraft {
  try {
    const raw = JSON.parse(localStorage.getItem(ORIGIN_KEY) ?? "{}") as Partial<GeoOriginDraft>;
    return { lat: String(raw.lat ?? ""), lon: String(raw.lon ?? ""), bearing: String(raw.bearing ?? "90") };
  } catch {
    return { lat: "", lon: "", bearing: "90" };
  }
}

export function saveOriginDraft(draft: GeoOriginDraft): void {
  try {
    localStorage.setItem(ORIGIN_KEY, JSON.stringify(draft));
  } catch {
    // 隐私模式下 localStorage 可能不可写，本次会话内仍可使用。
  }
}

export function parseOrigin(draft: GeoOriginDraft): GeoOrigin | null {
  if (!draft.lat.trim() || !draft.lon.trim() || !draft.bearing.trim()) return null;
  const origin = { latDeg: Number(draft.lat), lonDeg: Number(draft.lon), xAxisBearingDeg: Number(draft.bearing) };
  return isValidGeoOrigin(origin) ? origin : null;
}
