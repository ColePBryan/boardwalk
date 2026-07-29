import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import Stepper from '../components/Stepper'
import { InferenceEngine, type EngineStatus } from '../engine/engine'
import type { Checklist } from '../engine/checklist'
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
  const [focusedPartId, setFocusedPartId] = useState<string | null>(null)
  const [scanStatus, setScanStatus] = useState<EngineStatus>('starting')
  const [detectedLabel, setDetectedLabel] = useState<string | null>(null)

  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<InferenceEngine | null>(null)
  const prevChecklistRef = useRef<Checklist>({})
  const placedRef = useRef<Set<string>>(new Set())

  useEffect(() => { placedRef.current = placed }, [placed])

  useEffect(() => {
    fetchBoard(slug!).then(b => {
      setBoard(b)
      sessionStore.start(slug!)
      sessionStore.setPhase(slug!, 'place', stepIndex)
      const saved = sessionStore.load(slug!)?.placed[stepIndex] ?? []
      setPlaced(new Set(saved))
    })
  }, [slug, stepIndex])

  useEffect(() => {
    if (!board || !videoRef.current || !canvasRef.current) return
    const parts = board.recipe.steps[stepIndex]?.parts ?? []
    const engine = new InferenceEngine(parts, {
      onChecklist: (checklist: Checklist) => {
        const prev = prevChecklistRef.current
        for (const [id, entry] of Object.entries(checklist)) {
          if (entry?.status === 'matched' && prev[id]?.status !== 'matched') {
            const part = parts.find(p => p.id === id)
            if (part && !placedRef.current.has(id)) {
              setFocusedPartId(id)
              setDetectedLabel(`${id} · ${part.type} ${part.value ?? ''}`)
            }
          }
        }
        prevChecklistRef.current = checklist
      },
      onStatus: (s: EngineStatus) => setScanStatus(s),
    })
    engineRef.current = engine
    void engine.start(videoRef.current, canvasRef.current)
    return () => engine.stop()
  }, [board, stepIndex, slug])

  if (!board) return <div className="h-96 animate-pulse rounded-card bg-panel" />

  if (stepIndex >= board.recipe.steps.length) {
    navigate(`/board/${slug}/collect/0`, { replace: true })
    return null
  }

  const recipeStep = board.recipe.steps[stepIndex]
  const isLast = stepIndex >= board.recipe.steps.length - 1
  const allPlaced = recipeStep.parts.every(p => placed.has(p.id))

  const priorParts: (Part & { stepName: string })[] = []
  for (let i = 0; i < stepIndex; i++) {
    const s = board.recipe.steps[i]
    for (const p of s.parts) {
      if (p.location) priorParts.push({ ...p, stepName: s.name })
    }
  }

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
    if (focusedPartId === part.id) setFocusedPartId(null)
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

  const focusPart = (partId: string) => {
    setFocusedPartId(prev => prev === partId ? null : partId)
  }

  const scanBadge =
    scanStatus === 'live'
      ? 'bg-accent'
      : scanStatus === 'http-fallback'
        ? 'bg-warn'
        : scanStatus === 'camera-error'
          ? 'bg-danger'
          : 'bg-ink-dim'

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

              {priorParts.map(part => (
                <div
                  key={`prior-${part.id}`}
                  style={{ left: `${part.location!.x}%`, top: `${part.location!.y}%` }}
                  className="absolute -translate-x-1/2 -translate-y-1/2"
                >
                  <div
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-line/50 bg-panel/60 text-[10px] font-semibold text-ink-dim/50"
                    title={`${part.id} (${part.stepName})`}
                  >
                    {part.id}
                  </div>
                </div>
              ))}

              {recipeStep.parts.map(part => {
                if (!part.location) return null
                const isPlaced = placed.has(part.id)
                const isFocused = focusedPartId === part.id && !isPlaced
                return (
                  <div
                    key={part.id}
                    style={{ left: `${part.location.x}%`, top: `${part.location.y}%` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2"
                  >
                    <button
                      onClick={() => toggle(part)}
                      aria-label={`${part.id}, ${isPlaced ? 'placed' : 'not placed'}`}
                      className={`flex h-11 w-11 items-center justify-center rounded-full border-2 text-xs font-bold transition-all duration-300 ${
                        isPlaced
                          ? 'animate-pop-in border-accent bg-accent/85 text-bg'
                          : isFocused
                            ? 'animate-focus-marker border-accent bg-accent/20 text-accent'
                            : 'animate-pulse-ring border-warn bg-bg/80 text-warn'
                      }`}
                    >
                      {isPlaced ? '✓' : part.id}
                    </button>
                    {isFocused && part.placement && (
                      <div className="animate-fade-up pointer-events-none absolute left-1/2 top-full z-20 mt-2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-panel-2 px-2.5 py-1 text-[11px] font-semibold text-accent shadow-lg ring-1 ring-accent/30">
                        {part.placement}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          ) : (
            <p className="text-sm text-ink-dim">No board image available</p>
          )}
        </div>

        <div className="flex flex-col gap-4">
          <div className="overflow-hidden rounded-card border border-line bg-panel">
            <div className="relative h-40 bg-black">
              <video ref={videoRef} autoPlay playsInline className="hidden" />
              <canvas ref={canvasRef} className="block h-full w-full object-contain" />
              {scanStatus === 'camera-error' && (
                <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-ink-dim">
                  Connect microscope to scan parts,<br />or tap a part below to see its location
                </div>
              )}
              {scanStatus === 'starting' && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="h-5 w-5 animate-spin rounded-full border-2 border-accent border-t-transparent" />
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 px-3 py-2 text-sm">
              <div className={`h-2 w-2 shrink-0 rounded-full ${scanBadge}`} />
              {(scanStatus === 'live' || scanStatus === 'http-fallback') && !detectedLabel && (
                <span className="text-ink-dim">Hold a part under the microscope...</span>
              )}
              {detectedLabel && (
                <span key={detectedLabel} className="animate-fade-up font-semibold text-accent">
                  {detectedLabel}
                </span>
              )}
              {scanStatus === 'camera-error' && (
                <span className="text-ink-dim">Camera not connected</span>
              )}
              {scanStatus === 'starting' && (
                <span className="text-ink-dim">Starting camera...</span>
              )}
            </div>
          </div>

          <div className="rounded-card border border-line bg-panel p-4">
            <h3 className="mb-3 font-semibold text-accent">Place these parts</h3>
            <ul aria-live="polite" className="flex flex-col gap-2">
              {recipeStep.parts.map(part => {
                const done = placed.has(part.id)
                const isFocused = focusedPartId === part.id && !done
                return (
                  <li
                    key={part.id}
                    onClick={() => !done && focusPart(part.id)}
                    className={`cursor-pointer rounded-xl border p-3 transition-all duration-200 ${
                      done
                        ? 'border-accent/50 bg-accent/10'
                        : isFocused
                          ? 'border-accent bg-accent/15 ring-1 ring-accent/30'
                          : 'border-line bg-panel-2 hover:border-ink-dim'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold">{part.id}</span>
                        <span className="tabular ml-2 text-sm text-ink-dim">
                          {part.type} {part.value ?? ''}
                        </span>
                        {part.placement && (
                          <p className={`mt-1 text-sm ${isFocused ? 'text-accent' : 'text-warn'}`}>
                            {part.placement}
                          </p>
                        )}
                      </div>
                      <button
                        onClick={e => { e.stopPropagation(); toggle(part) }}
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
