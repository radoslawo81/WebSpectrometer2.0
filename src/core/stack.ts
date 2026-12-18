// Frame stacking (web-only): work around the camera's maximum exposure by summing N short frames.
// Signal grows ×N, random noise only ×√N, so the SNR of a stack of N frames is close to that of a
// single N-times longer exposure. A dark frame (mean of N frames with the light blocked) removes the
// offset, hot pixels and fixed-pattern noise; it is subtracted from every stacked frame.
// All arrays here are in camera-column space (index = sensor column, before the nm resampling),
// in the camera's raw per-column brightness units (0~255 per frame).

export interface StackAccumulator {
  width: number
  frames: number
  sum: Float64Array // Σ samples
  sumSq: Float64Array // Σ samples² (noise estimate for dark frames)
  satFrames: number // frames with clipped pixels inside the visible window
  satMax: Uint16Array // per column: largest clipped-pixel count seen in any frame
}

export function createAccumulator(width: number): StackAccumulator {
  return {
    width,
    frames: 0,
    sum: new Float64Array(width),
    sumSq: new Float64Array(width),
    satFrames: 0,
    satMax: new Uint16Array(width),
  }
}

// Minimum clipped ROI pixels in a column for it to count as saturated (same threshold as the HDR tool)
export const SAT_PIXELS = 2

// Add one frame. Returns true when the frame had clipped pixels inside the visible columns [x0, x0+len).
export function addFrame(
  acc: StackAccumulator,
  samples: Float64Array,
  clipped: Uint16Array | null,
  x0 = 0,
  len = acc.width,
): boolean {
  const n = acc.width
  for (let i = 0; i < n; i++) {
    const v = samples[i]
    acc.sum[i] += v
    acc.sumSq[i] += v * v
  }
  let saturated = false
  if (clipped) {
    for (let i = 0; i < n; i++) {
      const c = clipped[i]
      if (c > acc.satMax[i]) acc.satMax[i] = c
      if (c >= SAT_PIXELS && i >= x0 && i < x0 + len) saturated = true
    }
  }
  if (saturated) acc.satFrames++
  acc.frames++
  return saturated
}

export interface DarkFrame {
  mean: Float64Array // per-column mean of the dark frames
  noise: number // median per-column standard deviation of one frame (raw units)
  frames: number
}

export function finishDark(acc: StackAccumulator): DarkFrame | null {
  const n = acc.frames
  if (n < 1) return null
  const mean = new Float64Array(acc.width)
  const sd: number[] = []
  for (let i = 0; i < acc.width; i++) {
    const m = acc.sum[i] / n
    mean[i] = m
    if (n >= 2) sd.push(Math.sqrt(Math.max(0, (acc.sumSq[i] - n * m * m) / (n - 1))))
  }
  sd.sort((a, b) => a - b)
  return { mean, noise: sd.length ? sd[Math.floor(sd.length / 2)] : NaN, frames: n }
}

export type StackMode = 'sum' | 'mean'

// Result in column space: Σ(frame − dark) for 'sum', mean(frame − dark) for 'mean'; clamped to ≥ 0
// (like the Background subtraction). Returns an error key when the dark frame does not fit.
export function finishStack(acc: StackAccumulator, dark: DarkFrame | null, mode: StackMode): Float64Array | string {
  const n = acc.frames
  if (n < 1) return 'St_ErrEmpty'
  if (dark && dark.mean.length !== acc.width) return 'St_ErrDark'
  const out = new Float64Array(acc.width)
  const div = mode === 'mean' ? n : 1
  for (let i = 0; i < acc.width; i++) {
    let v = acc.sum[i]
    if (dark) v -= n * dark.mean[i]
    v /= div
    out[i] = v > 0 ? v : 0
  }
  return out
}

// Column space → nm-equidistant output samples, like pipeline steps ④⑤⑧: irradiance coefficients
// (per column), ×scale (0~255 → 0~65535 per frame), then the calibration bin lookup.
export function toOutputSamples(
  cols: Float64Array,
  binLut: Int32Array,
  coeffLut: Float64Array | null,
  scale = 256,
): number[] {
  const n = binLut.length
  const out = new Array<number>(n)
  for (let i = 0; i < n; i++) {
    const b = binLut[i]
    const c = coeffLut ? coeffLut[b] : 1
    out[i] = (cols[b] ?? 0) * c * scale
  }
  return out
}
