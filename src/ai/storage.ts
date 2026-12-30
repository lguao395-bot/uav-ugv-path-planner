import { BYOK_STORAGE_KEY, type ByokConfig } from "./types";

const EMPTY: ByokConfig = { baseUrl: "", apiKey: "", model: "" };

export function loadByokConfig(): ByokConfig {
  if (typeof localStorage === "undefined") return { ...EMPTY };
  try {
    const raw = localStorage.getItem(BYOK_STORAGE_KEY);
    if (!raw) return { ...EMPTY };
    const parsed = JSON.parse(raw) as Partial<ByokConfig>;
    return {
      baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : "",
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
      model: typeof parsed.model === "string" ? parsed.model : "",
    };
  } catch {
    return { ...EMPTY };
  }
}

export function saveByokConfig(config: ByokConfig): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(
    BYOK_STORAGE_KEY,
    JSON.stringify({
      baseUrl: config.baseUrl.trim(),
      apiKey: config.apiKey.trim(),
      model: config.model.trim(),
    }),
  );
}

export function clearByokConfig(): void {
  if (typeof localStorage === "undefined") return;
  localStorage.removeItem(BYOK_STORAGE_KEY);
}

export function hasUsableByok(config: ByokConfig): boolean {
  return Boolean(config.baseUrl.trim() && config.apiKey.trim() && config.model.trim());
}

export function isAllowedBaseUrl(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl);
    if (url.protocol === "https:") return true;
    if (url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost")) return true;
    return false;
  } catch {
    return false;
  }
}
