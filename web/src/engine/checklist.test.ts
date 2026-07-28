import { expect, test } from 'vitest'
import { allMatched, detectionStatus, emptyChecklist, matchDetections } from './checklist'
import type { Part, StabilizedDetection } from '../lib/types'

const parts: Part[] = [
  { id: 'R1', type: 'resistor', value: '220' },
  { id: 'R2', type: 'resistor', value: '1K' },
]

const sdet = (trackId: number, stableValue: string | null): StabilizedDetection => ({
  trackId, stableValue, stableBands: [], x1: 0, y1: 0, x2: 10, y2: 10, value: stableValue, bands: [],
})

test('matches a stable detection to the first pending part with the same value', () => {
  const { next, changed } = matchDetections(parts, emptyChecklist(parts), [sdet(7, '220')])
  expect(changed).toBe(true)
  expect(next['R1']).toMatchObject({ status: 'matched', trackId: 7, value: '220' })
  expect(next['R2'].status).toBe('pending')
})

test('one track cannot satisfy two parts', () => {
  const dupParts: Part[] = [
    { id: 'R1', type: 'resistor', value: '220' },
    { id: 'R4', type: 'resistor', value: '220' },
  ]
  const { next } = matchDetections(dupParts, emptyChecklist(dupParts), [sdet(7, '220')])
  const claimed = Object.values(next).filter(e => e.trackId === 7)
  expect(claimed).toHaveLength(1)
})

test('two tracks with same value satisfy two identical parts', () => {
  const dupParts: Part[] = [
    { id: 'R1', type: 'resistor', value: '220' },
    { id: 'R4', type: 'resistor', value: '220' },
  ]
  const { next } = matchDetections(dupParts, emptyChecklist(dupParts), [sdet(7, '220'), sdet(8, '220')])
  expect(next['R1'].status).toBe('matched')
  expect(next['R4'].status).toBe('matched')
})

test('unstable detections are ignored and changed=false when nothing changes', () => {
  const { next, changed } = matchDetections(parts, emptyChecklist(parts), [sdet(7, null)])
  expect(changed).toBe(false)
  expect(allMatched(next)).toBe(false)
})

test('matched entries persist across further calls (input object not mutated)', () => {
  const first = matchDetections(parts, emptyChecklist(parts), [sdet(7, '220')]).next
  const { next, changed } = matchDetections(parts, first, [sdet(7, '220')])
  expect(changed).toBe(false)
  expect(next).toBe(first)
})

test('allMatched true when every entry matched', () => {
  let c = emptyChecklist(parts)
  c = matchDetections(parts, c, [sdet(1, '220'), sdet(2, '1K')]).next
  expect(allMatched(c)).toBe(true)
})

test('detectionStatus: yellow while unstable, green on needed value, red otherwise', () => {
  expect(detectionStatus(sdet(1, null), parts)).toBe('yellow')
  expect(detectionStatus(sdet(1, '220'), parts)).toBe('green')
  expect(detectionStatus(sdet(1, '47K'), parts)).toBe('red')
})
