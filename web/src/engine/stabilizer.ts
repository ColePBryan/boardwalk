import type { StabilizedDetection, TrackedDetection } from '../lib/types'

interface Vote {
  value: string | null
  bands: string[]
}

export class ValueStabilizer {
  private history = new Map<number, Vote[]>()
  private windowSize: number
  private quorum: number

  constructor(windowSize = 5, quorum = 3) {
    this.windowSize = windowSize
    this.quorum = quorum
  }

  observe(dets: TrackedDetection[]): StabilizedDetection[] {
    return dets.map(det => {
      let votes = this.history.get(det.trackId)
      if (!votes) {
        votes = []
        this.history.set(det.trackId, votes)
      }
      votes.push({ value: det.value, bands: det.bands ?? [] })
      if (votes.length > this.windowSize) votes.shift()

      const counts = new Map<string, number>()
      const latestBands = new Map<string, string[]>()
      for (const vote of votes) {
        const key = vote.value ?? '__null__'
        counts.set(key, (counts.get(key) ?? 0) + 1)
        latestBands.set(key, vote.bands)
      }

      let bestVal: string | null = null
      let bestCount = 0
      for (const [val, cnt] of counts) {
        if (cnt >= this.quorum && cnt > bestCount) {
          bestVal = val === '__null__' ? null : val
          bestCount = cnt
        }
      }

      return {
        ...det,
        stableValue: bestVal,
        stableBands: latestBands.get(bestVal ?? '__null__') ?? [],
      }
    })
  }

  reset(): void {
    this.history.clear()
  }
}
