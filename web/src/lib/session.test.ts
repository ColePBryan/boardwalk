import { expect, test } from 'vitest'
import { createSessionStore } from './session'

function memoryStorage() {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  }
}

test('load returns null for unknown board', () => {
  const s = createSessionStore(memoryStorage())
  expect(s.load('practice-a')).toBeNull()
})

test('start creates fresh progress once and is idempotent', () => {
  const s = createSessionStore(memoryStorage())
  const p1 = s.start('practice-a')
  expect(p1).toMatchObject({ step: 0, phase: 'collect' })
  expect(p1.startedAt).toBeGreaterThan(0)
  const p2 = s.start('practice-a')
  expect(p2.startedAt).toBe(p1.startedAt)
})

test('setPhase and markPlaced persist', () => {
  const s = createSessionStore(memoryStorage())
  s.start('practice-a')
  s.setPhase('practice-a', 'place', 0)
  s.markPlaced('practice-a', 0, 'R1')
  s.markPlaced('practice-a', 0, 'R1') // no duplicates
  const p = s.load('practice-a')!
  expect(p.phase).toBe('place')
  expect(p.placed[0]).toEqual(['R1'])
  s.unmarkPlaced('practice-a', 0, 'R1')
  expect(s.load('practice-a')!.placed[0]).toEqual([])
})

test('complete stamps completedAt and phase done', () => {
  const s = createSessionStore(memoryStorage())
  s.start('practice-a')
  s.complete('practice-a')
  const p = s.load('practice-a')!
  expect(p.phase).toBe('done')
  expect(p.completedAt).toBeGreaterThanOrEqual(p.startedAt)
})

test('clear removes progress', () => {
  const s = createSessionStore(memoryStorage())
  s.start('practice-a')
  s.clear('practice-a')
  expect(s.load('practice-a')).toBeNull()
})
