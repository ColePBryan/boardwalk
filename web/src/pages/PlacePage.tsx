import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import Stepper from '../components/Stepper'
import { fetchBoard } from '../lib/api'
import { sessionStore } from '../lib/session'
import type { BoardDetail, Part } from '../lib/types'

export default function PlacePage() {
  const { slug, step } = useParams()
  const stepIndex = Number(step ?? 0)
  const navigate = useNavigate()

  const [board, setBoard] = useState<BoardDetail | null>(null)
  const [placed, setPlaced] = useState<Set<string>>(new Set())
  const [imgOk, setImgOk] = useState(true)

  useEffect(() => {
    fetchBoard(slug!).then(b => {
      setBoard(b)
      sessionStore.start(slug!)
      sessionStore.setPhase(slug!, 'place', stepIndex)
      const saved = sessionStore.load(slug!)?.placed[stepIndex] ?? []
      setPlaced(new Set(saved))
    })
  }, [slug, stepIndex])

  if (!board) return <div className="h-96 animate-pulse rounded-card bg-panel" />

  // Guard against stale/invalid step indices
  if (stepIndex >= board.recipe.steps.length) {
    navigate(`/board/${slug}/collect/0`, { replace: true })
    return null
  }

  const recipeStep = board.recipe.steps[stepIndex]
  const isLast = stepIndex >= board.recipe.steps.length - 1
  const allPlaced = recipeStep.parts.every(p => placed.has(p.id))

  const toggle = (part: Part) => {
    const next = new Set(placed)
    if (next.has(part.id)) {
      next.delete(part.id)
      sessionStore.unmarkPlaced(slug!, stepIndex, part.id)
    } else {
      next.add(part.id)
      sessionStore.markPlaced(slug!, stepIndex, part.id)
    }
    setPlaced(next)
  }

  const advance = () => {
    if (isLast) {
      sessionStore.complete(slug!)
      navigate(`/board/${slug}/done`)
    } else {
      sessionStore.setPhase(slug!, 'collect', stepIndex + 1)
      navigate(`/board/${slug}/collect/${stepIndex + 1}`)
    }
  }

  return (
    <section>
      <Stepper stepNames={board.recipe.steps.map(s => s.name)} current={stepIndex} phase="place" />
      <h2 className="mb-3 text-xl font-bold">Place: {recipeStep.name}</h2>

      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="rounded-card border border-line bg-panel p-4">
          <h3 className="mb-3 font-semibold text-accent">Board</h3>
          {board.recipe.board_image && imgOk ? (
            <div className="relative inline-block w-full">
              <img
                src={`/static/${board.recipe.board_image}`}
                alt={`${board.recipe.name} board diagram`}
                className="w-full rounded-lg"
                onError={() => setImgOk(false)}
              />
              {recipeStep.parts.map(
                part =>
                  part.location && (
                    <button
                      key={part.id}
                      onClick={() => toggle(part)}
                      aria-label={`${part.id} marker, ${placed.has(part.id) ? 'placed' : 'not placed'}`}
                      style={{ left: `${part.location.x}%`, top: `${part.location.y}%` }}
                      className={`absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 text-xs font-bold transition-colors ${
                        placed.has(part.id)
                          ? 'border-accent bg-accent/85 text-bg'
                          : 'animate-pulse-ring border-warn bg-bg/80 text-warn'
                      }`}
                    >
                      {part.id}
                    </button>
                  ),
              )}
            </div>
          ) : (
            <p className="text-sm text-ink-dim">No board image available</p>
          )}
        </div>

        <div className="rounded-card border border-line bg-panel p-4">
          <h3 className="mb-3 font-semibold text-accent">Place these parts</h3>
          <ul aria-live="polite" className="flex flex-col gap-2">
            {recipeStep.parts.map(part => {
              const done = placed.has(part.id)
              return (
                <li
                  key={part.id}
                  className={`rounded-xl border p-3 transition-colors duration-200 ${
                    done ? 'border-accent/50 bg-accent/10' : 'border-line bg-panel-2'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold">{part.id}</span>
                      <span className="tabular ml-2 text-sm text-ink-dim">
                        {part.type} {part.value ?? ''}
                      </span>
                      {part.placement && <p className="mt-1 text-sm text-warn">{part.placement}</p>}
                    </div>
                    <button
                      onClick={() => toggle(part)}
                      className={`min-h-11 shrink-0 rounded-lg px-4 text-sm font-semibold transition-colors ${
                        done
                          ? 'border border-accent/50 text-accent'
                          : 'bg-accent text-bg hover:opacity-90'
                      }`}
                    >
                      {done ? '✓ Placed' : 'I placed it'}
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between rounded-card border border-line bg-panel px-4 py-3">
        <span className="tabular text-sm text-ink-dim">
          {placed.size} of {recipeStep.parts.length} placed
        </span>
        <button
          onClick={advance}
          disabled={!allPlaced}
          className="min-h-11 rounded-lg bg-accent px-6 py-2.5 font-semibold text-bg transition-opacity disabled:cursor-not-allowed disabled:opacity-35"
        >
          {isLast ? 'Finish assembly' : 'Next step → Collect'}
        </button>
      </div>
    </section>
  )
}
