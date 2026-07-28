import { expect, test } from 'vitest'
import { ValueStabilizer } from './stabilizer'
import type { TrackedDetection } from '../lib/types'

const det = (trackId: number, value: string | null, bands: string[] = []): TrackedDetection =>
  ({ trackId, x1: 0, y1: 0, x2: 10, y2: 10, value, bands })

test('no stable value until quorum reached', () => {
  const s = new ValueStabilizer(5, 3)
  expect(s.observe([det(1, '220')])[0].stableValue).toBeNull()
  expect(s.observe([det(1, '220')])[0].stableValue).toBeNull()
  expect(s.observe([det(1, '220')])[0].stableValue).toBe('220')
})

test('carries bands of the winning value', () => {
  const s = new ValueStabilizer(5, 3)
  const bands = ['red', 'red', 'brown', 'gold']
  s.observe([det(1, '220', bands)])
  s.observe([det(1, '220', bands)])
  const [r] = s.observe([det(1, '220', bands)])
  expect(r.stableBands).toEqual(bands)
})

test('noise below quorum does not flip a stable value', () => {
  const s = new ValueStabilizer(5, 3)
  for (let i = 0; i < 3; i++) s.observe([det(1, '220')])
  s.observe([det(1, '1K')])
  const [r] = s.observe([det(1, '220')])
  expect(r.stableValue).toBe('220')
})

test('window slides: sustained new value eventually wins', () => {
  const s = new ValueStabilizer(5, 3)
  for (let i = 0; i < 5; i++) s.observe([det(1, '220')])
  s.observe([det(1, '1K')])
  s.observe([det(1, '1K')])
  const [r] = s.observe([det(1, '1K')])
  expect(r.stableValue).toBe('1K')
})

test('tracks are stabilized independently', () => {
  const s = new ValueStabilizer(5, 3)
  for (let i = 0; i < 3; i++) s.observe([det(1, '220'), det(2, '1K')])
  const out = s.observe([det(1, '220'), det(2, '1K')])
  expect(out.find(d => d.trackId === 1)!.stableValue).toBe('220')
  expect(out.find(d => d.trackId === 2)!.stableValue).toBe('1K')
})
