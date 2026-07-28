import type { Detection, TrackedDetection } from '../lib/types'

interface Track {
  id: number
  box: Detection
  age: number
}

export class SimpleTracker {
  private tracks: Track[] = []
  private nextId = 1
  private iouThreshold: number
  private maxAge: number

  constructor(iouThreshold = 0.3, maxAge = 10) {
    this.iouThreshold = iouThreshold
    this.maxAge = maxAge
  }

  private iou(a: Detection, b: Detection): number {
    const x1 = Math.max(a.x1, b.x1)
    const y1 = Math.max(a.y1, b.y1)
    const x2 = Math.min(a.x2, b.x2)
    const y2 = Math.min(a.y2, b.y2)
    if (x2 <= x1 || y2 <= y1) return 0
    const intersection = (x2 - x1) * (y2 - y1)
    const areaA = (a.x2 - a.x1) * (a.y2 - a.y1)
    const areaB = (b.x2 - b.x1) * (b.y2 - b.y1)
    return intersection / (areaA + areaB - intersection)
  }

  update(detections: Detection[]): TrackedDetection[] {
    const matched = new Set<number>()
    const matchedTracks = new Set<number>()

    const pairs: { di: number; ti: number; score: number }[] = []
    for (let di = 0; di < detections.length; di++) {
      for (let ti = 0; ti < this.tracks.length; ti++) {
        const score = this.iou(detections[di], this.tracks[ti].box)
        if (score >= this.iouThreshold) pairs.push({ di, ti, score })
      }
    }
    pairs.sort((a, b) => b.score - a.score)

    const results: TrackedDetection[] = []
    for (const { di, ti } of pairs) {
      if (matched.has(di) || matchedTracks.has(ti)) continue
      matched.add(di)
      matchedTracks.add(ti)
      this.tracks[ti].box = detections[di]
      this.tracks[ti].age = 0
      results.push({ ...detections[di], trackId: this.tracks[ti].id })
    }

    for (let di = 0; di < detections.length; di++) {
      if (matched.has(di)) continue
      const id = this.nextId++
      this.tracks.push({ id, box: detections[di], age: 0 })
      results.push({ ...detections[di], trackId: id })
    }

    this.tracks = this.tracks.filter((t, i) => {
      if (matchedTracks.has(i)) return true
      // Freshly added tracks this frame have age 0 and must survive.
      if (t.age === 0 && results.some(r => r.trackId === t.id)) return true
      t.age++
      return t.age <= this.maxAge
    })

    return results
  }

  reset(): void {
    this.tracks = []
    this.nextId = 1
  }
}
