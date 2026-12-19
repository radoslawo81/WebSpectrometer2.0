// Exposure sliders on a log scale: exposure ranges span 3–6 decades (e.g. 0.1 ms … 10 s), and on a
// linear slider every useful setting below ~1 s would sit in the first few pixels
export const EXPO_STEPS = 1000

export function expoToPos(v: number, min: number, max: number): number {
  const lo = Math.max(min, 1e-6)
  if (max <= lo) return 0
  const p = (Math.log(Math.max(lo, Math.min(max, v))) - Math.log(lo)) / (Math.log(max) - Math.log(lo))
  return Math.round(p * EXPO_STEPS)
}

export function posToExpo(pos: number, min: number, max: number, step = 1): number {
  const lo = Math.max(min, 1e-6)
  if (max <= lo) return min
  const v = Math.exp(Math.log(lo) + (pos / EXPO_STEPS) * (Math.log(max) - Math.log(lo)))
  const s = step > 0 ? step : 1
  return Math.max(min, Math.min(max, Math.round(v / s) * s))
}

// exposureTime is in 100 µs units (Image Capture spec)
export function formatExposure100us(v: number): string {
  const ms = v / 10
  if (ms < 1) return `${Math.round(ms * 1000)} µs`
  if (ms < 10) return `${ms.toFixed(2)} ms`
  if (ms < 1000) return `${ms.toFixed(ms < 100 ? 1 : 0)} ms`
  return `${(ms / 1000).toFixed(2)} s`
}
