import { FSR_DISPLAY_KEY } from "./constans";

export const defaultSharpness = 2;

export function getSharpness(): number {
  try {
    const value = JSON.parse(window.localStorage.getItem(FSR_DISPLAY_KEY))?.sharpness;
    if (Number.isFinite(value)) return Math.max(0, Math.min(10, value));
  } catch { /* Ignore malformed preferences. */ }
  return defaultSharpness;
}

export function saveSharpness(sharpness: number) {
  window.localStorage.setItem(FSR_DISPLAY_KEY, JSON.stringify({ sharpness }));
}
