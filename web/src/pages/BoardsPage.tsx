import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchBoards } from '../lib/api'
import { sessionStore } from '../lib/session'
import type { BoardSummary } from '../lib/types'

function resumePath(slug: string): { to: string; label: string } | null {
  const p = sessionStore.load(slug)
  if (!p || p.phase === 'done') return null
  return {
    to: `/board/${slug}/${p.phase}/${p.step}`,
    label: `Resume — step ${p.step + 1}, ${p.phase}`,
  }
}

export default function BoardsPage() {
  const [boards, setBoards] = useState<BoardSummary[] | null>(null)
  const [error, setError] = useState('')
  const [, bump] = useState(0)

  useEffect(() => {
    fetchBoards().then(setBoards).catch(e => setError(String(e)))
  }, [])

  if (error) {
    return <p role="alert" className="text-danger">Could not load boards: {error}</p>
  }

  const resetBoard = (slug: string, e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    sessionStore.clear(slug)
    bump(n => n + 1)
  }

  return (
    <section>
      <h2 className="mb-4 text-2xl font-bold">Select a board</h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
        {boards === null
          ? Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-40 animate-pulse rounded-card border border-line bg-panel" />
            ))
          : boards.map(board => {
              const resume = resumePath(board.slug)
              const hasSession = !!sessionStore.load(board.slug)
              return (
                <Link
                  key={board.slug}
                  to={resume ? resume.to : `/board/${board.slug}/collect/0`}
                  className="group rounded-card border border-line bg-panel p-5 transition-colors hover:border-accent focus-visible:border-accent"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-lg font-semibold text-accent">{board.name}</h3>
                    {hasSession && (
                      <button
                        onClick={e => resetBoard(board.slug, e)}
                        className="shrink-0 rounded-lg border border-line px-2 py-1 text-xs text-ink-dim transition-colors hover:border-danger hover:text-danger"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-ink-dim">{board.description}</p>
                  <p className="tabular mt-3 text-xs text-ink-dim">
                    {board.step_count} step{board.step_count === 1 ? '' : 's'} · {board.part_count} parts
                  </p>
                  {resume && (
                    <span className="mt-3 inline-block rounded-full bg-warn/15 px-3 py-1 text-xs font-medium text-warn">
                      {resume.label}
                    </span>
                  )}
                </Link>
              )
            })}
      </div>
    </section>
  )
}
