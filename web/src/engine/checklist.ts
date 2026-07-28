import type { Part, StabilizedDetection } from '../lib/types'

export interface ChecklistEntry {
  status: 'pending' | 'matched'
  trackId: number | null
  value: string | null
  bands: string[]
}

export type Checklist = Record<string, ChecklistEntry>

export function emptyChecklist(parts: Part[]): Checklist {
  const c: Checklist = {}
  for (const part of parts) {
    c[part.id] = { status: 'pending', trackId: null, value: null, bands: [] }
  }
  return c
}

export function matchDetections(
  parts: Part[],
  checklist: Checklist,
  dets: StabilizedDetection[],
): { next: Checklist; changed: boolean } {
  let next = checklist
  let changed = false
  const claimedTracks = new Set(
    Object.values(checklist).map(e => e.trackId).filter((t): t is number => t !== null),
  )

  for (const det of dets) {
    if (!det.stableValue) continue
    if (claimedTracks.has(det.trackId)) continue

    for (const part of parts) {
      const entry = next[part.id]
      if (entry.status !== 'pending') continue
      if (part.type === 'resistor' && det.stableValue === part.value) {
        if (!changed) {
          next = { ...next }
          changed = true
        }
        next[part.id] = {
          status: 'matched',
          trackId: det.trackId,
          value: det.stableValue,
          bands: det.stableBands,
        }
        claimedTracks.add(det.trackId)
        break
      }
    }
  }

  return { next, changed }
}

export function allMatched(checklist: Checklist): boolean {
  const entries = Object.values(checklist)
  return entries.length > 0 && entries.every(e => e.status === 'matched')
}

export function detectionStatus(
  det: StabilizedDetection,
  parts: Part[],
): 'green' | 'yellow' | 'red' {
  if (!det.stableValue) return 'yellow'
  return parts.some(p => p.type === 'resistor' && p.value === det.stableValue) ? 'green' : 'red'
}
