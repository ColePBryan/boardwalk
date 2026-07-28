export type Phase = 'collect' | 'place' | 'done'

export interface BoardProgress {
  step: number
  phase: Phase
  startedAt: number
  completedAt?: number
  placed: Record<number, string[]>
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const key = (slug: string) => `throughline.progress.${slug}`

export function createSessionStore(storage: StorageLike) {
  const load = (slug: string): BoardProgress | null => {
    const raw = storage.getItem(key(slug))
    if (!raw) return null
    try {
      return JSON.parse(raw) as BoardProgress
    } catch {
      return null
    }
  }

  const save = (slug: string, p: BoardProgress) => {
    storage.setItem(key(slug), JSON.stringify(p))
  }

  return {
    load,
    start(slug: string): BoardProgress {
      const existing = load(slug)
      if (existing) return existing
      const fresh: BoardProgress = { step: 0, phase: 'collect', startedAt: Date.now(), placed: {} }
      save(slug, fresh)
      return fresh
    },
    setPhase(slug: string, phase: Phase, step: number) {
      const p = load(slug) ?? { step: 0, phase: 'collect' as Phase, startedAt: Date.now(), placed: {} }
      save(slug, { ...p, phase, step })
    },
    markPlaced(slug: string, step: number, partId: string) {
      const p = load(slug)
      if (!p) return
      const list = p.placed[step] ?? []
      if (!list.includes(partId)) p.placed[step] = [...list, partId]
      save(slug, p)
    },
    unmarkPlaced(slug: string, step: number, partId: string) {
      const p = load(slug)
      if (!p) return
      p.placed[step] = (p.placed[step] ?? []).filter(id => id !== partId)
      save(slug, p)
    },
    complete(slug: string) {
      const p = load(slug)
      if (!p) return
      save(slug, { ...p, phase: 'done', completedAt: Date.now() })
    },
    clear(slug: string) {
      storage.removeItem(key(slug))
    },
  }
}

export const sessionStore = createSessionStore(
  typeof localStorage !== 'undefined'
    ? localStorage
    : { getItem: () => null, setItem: () => {}, removeItem: () => {} },
)
