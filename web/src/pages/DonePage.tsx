import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { fetchBoard } from '../lib/api'
import { sessionStore } from '../lib/session'
import type { BoardDetail } from '../lib/types'

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000))
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return m > 0 ? `${m}m ${s}s` : `${s}s`
}

const CONFETTI_COLORS = ['#00d4aa', '#ffb020', '#0050ff', '#ff5252', '#8000a0']

export default function DonePage() {
  const { slug } = useParams()
  const navigate = useNavigate()
  const [board, setBoard] = useState<BoardDetail | null>(null)

  useEffect(() => {
    fetchBoard(slug!).then(setBoard)
  }, [slug])

  const progress = sessionStore.load(slug!)

  const confetti = useMemo(
    () =>
      Array.from({ length: 28 }, (_, i) => ({
        left: `${(i * 37) % 100}%`,
        delay: `${(i % 7) * 0.18}s`,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        rotate: `${(i * 53) % 360}deg`,
      })),
    [],
  )

  if (!board) return <div className="h-96 animate-pulse rounded-card bg-panel" />

  const partCount = board.recipe.steps.reduce((n, s) => n + s.parts.length, 0)
  const elapsed =
    progress?.completedAt && progress?.startedAt ? progress.completedAt - progress.startedAt : null

  const restart = () => {
    sessionStore.clear(slug!)
    navigate(`/board/${slug}/collect/0`)
  }

  return (
    <section className="relative mx-auto max-w-xl overflow-hidden py-12 text-center">
      <div aria-hidden className="confetti pointer-events-none absolute inset-0">
        {confetti.map((c, i) => (
          <span
            key={i}
            className="confetti-piece"
            style={{
              left: c.left,
              animationDelay: c.delay,
              backgroundColor: c.color,
              transform: `rotate(${c.rotate})`,
            }}
          />
        ))}
      </div>

      <div className="animate-pop-in mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-accent text-4xl font-bold text-bg">
        ✓
      </div>
      <h2 className="text-3xl font-bold text-accent">Assembly complete</h2>
      <p className="mt-2 text-ink-dim">{board.recipe.name} is fully assembled.</p>

      <dl className="mx-auto mt-8 grid max-w-md grid-cols-3 gap-3">
        {[
          ['Steps', String(board.recipe.steps.length)],
          ['Parts', String(partCount)],
          ['Time', elapsed !== null ? formatDuration(elapsed) : '—'],
        ].map(([label, value]) => (
          <div key={label} className="rounded-card border border-line bg-panel p-4">
            <dt className="text-xs uppercase tracking-wide text-ink-dim">{label}</dt>
            <dd className="tabular mt-1 text-2xl font-bold">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-10 flex justify-center gap-3">
        <Link
          to="/"
          className="min-h-11 rounded-lg bg-accent px-6 py-2.5 font-semibold text-bg transition-opacity hover:opacity-90"
        >
          Back to boards
        </Link>
        <button
          onClick={restart}
          className="min-h-11 rounded-lg border border-line px-6 py-2.5 font-semibold text-ink-dim transition-colors hover:text-ink"
        >
          Start again
        </button>
      </div>
    </section>
  )
}
