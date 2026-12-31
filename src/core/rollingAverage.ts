// Rolling mean of the last N frames for the live filter curve (web-only). Unlike the Average of the
// Filters panel it never starts over by itself and saves nothing. When the light changes (a filter put
// in or taken out) the older frames are dropped at once, so the curve does not fade over N frames.

export const BLOCKS = 32

// Mean of the spectrum in BLOCKS equal parts: nearly free of pixel noise, used to notice a change
export function blockMeans(v: ArrayLike<number>): Float64Array {
  const out = new Float64Array(BLOCKS)
  for (let k = 0; k < BLOCKS; k++) {
    const a = Math.floor((k * v.length) / BLOCKS)
    const b = Math.floor(((k + 1) * v.length) / BLOCKS)
    let s = 0
    for (let i = a; i < b; i++) s += v[i]
    out[k] = b > a ? s / (b - a) : 0
  }
  return out
}

// What counts as a change of the light in each block, from the 100 % spectrum and the frame-to-frame
// spread of its blocks (null = not known, a fixed share of the lamp is used)
export function changeLimits(blankAboveDark: ArrayLike<number>, blockStd: ArrayLike<number> | null): Float64Array {
  const b = blockMeans(blankAboveDark)
  const peak = Math.max(...b, 0)
  return b.map((x, k) => (blockStd ? Math.max(0.05 * x, 0.002 * peak, 6 * blockStd[k]) : 0.03 * peak))
}

export class RollingAverage {
  private ring: Float64Array[] = []
  private next = 0
  private sum = new Float64Array(0)
  mean = new Float64Array(0)

  get count(): number {
    return this.ring.length
  }

  clear(): void {
    this.ring = []
    this.next = 0
    this.sum.fill(0)
  }

  push(frame: Float64Array, size: number, limits: Float64Array): void {
    const n = frame.length
    if (this.sum.length !== n) {
      this.sum = new Float64Array(n)
      this.mean = new Float64Array(n)
      this.clear()
    }
    if (this.ring.length > size) this.clear()
    if (this.ring.length) {
      const now = blockMeans(frame)
      const avg = blockMeans(this.mean)
      if (now.some((x, k) => Math.abs(x - avg[k]) > limits[k])) this.clear()
    }
    if (this.ring.length < size) {
      // Growing: the ring is in order, `next` is the oldest frame once it is full
      this.ring.push(frame.slice())
      this.next = 0
    } else {
      const old = this.ring[this.next]
      for (let i = 0; i < n; i++) this.sum[i] -= old[i]
      old.set(frame)
      this.next = (this.next + 1) % size
    }
    for (let i = 0; i < n; i++) {
      this.sum[i] += frame[i]
      this.mean[i] = this.sum[i] / this.ring.length
    }
  }
}
