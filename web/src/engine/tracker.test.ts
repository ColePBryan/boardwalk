import { expect, test } from 'vitest'
import { SimpleTracker } from './tracker'
import type { Detection } from '../lib/types'

const det = (x1: number, y1: number, x2: number, y2: number, value: string | null = null): Detection =>
  ({ x1, y1, x2, y2, value, bands: [] })

test('same region keeps the same trackId across frames', () => {
  const t = new SimpleTracker(0.3, 10)
  const [a] = t.update([det(100, 100, 200, 200)])
  const [b] = t.update([det(105, 102, 205, 203)])
  expect(b.trackId).toBe(a.trackId)
})

test('distant detection gets a new trackId', () => {
  const t = new SimpleTracker(0.3, 10)
  const [a] = t.update([det(100, 100, 200, 200)])
  const [b] = t.update([det(500, 500, 600, 600)])
  expect(b.trackId).not.toBe(a.trackId)
})

test('two overlapping frames with two objects keep distinct ids', () => {
  const t = new SimpleTracker(0.3, 10)
  const frame1 = t.update([det(0, 0, 100, 100), det(300, 300, 400, 400)])
  const frame2 = t.update([det(5, 5, 105, 105), det(305, 305, 405, 405)])
  expect(new Set(frame2.map(d => d.trackId))).toEqual(new Set(frame1.map(d => d.trackId)))
})

test('track survives up to maxAge missed frames, then dies', () => {
  const t = new SimpleTracker(0.3, 2)
  const [a] = t.update([det(100, 100, 200, 200)])
  t.update([]) // age 1
  t.update([]) // age 2
  const [b] = t.update([det(100, 100, 200, 200)])
  expect(b.trackId).toBe(a.trackId) // still alive at age 2
  t.update([]); t.update([]); t.update([]) // exceed maxAge
  const [c] = t.update([det(100, 100, 200, 200)])
  expect(c.trackId).not.toBe(a.trackId)
})

test('reset clears ids', () => {
  const t = new SimpleTracker()
  t.update([det(0, 0, 10, 10)])
  t.reset()
  const [a] = t.update([det(0, 0, 10, 10)])
  expect(a.trackId).toBe(1)
})
