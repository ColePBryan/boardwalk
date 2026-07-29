import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import Stepper from '../components/Stepper'
import { InferenceEngine, type EngineStatus } from '../engine/engine'
import type { Checklist, ChecklistEntry } from '../engine/checklist'
import { fetchBoard } from '../lib/api'
import { BAND_HEX } from '../lib/resistor'
import { sessionStore } from '../lib/session'
import type { BoardDetail, Part } from '../lib/types'

const STATUS_COPY: Record<EngineStatus, { label: string; cls: string }> = {
  starting: { label: 'Starting camera…', cls: 'bg-panel-2 text-ink-dim' },
  live: { label: 'Live', cls: 'bg-accent/15 text-accent' },
  'http-fallback': { label: 'Reconnecting · HTTP fallback', cls: 'bg-warn/15 text-warn' },
  'camera-error': { label: 'Camera error', cls: 'bg-danger/15 text-danger' },
}

export default function CollectPage() {
  const { slug, step } = useParams()
  const stepIndex = Number(step ?? 0)
  const navigate = useNavigate()

  const [board, setBoard] = useState<BoardDetail | null>(null)
  const [checklist, setChecklist] = useState<Checklist>({})
  const [allDone, setAllDone] = useState(false)
  const [status, setStatus] = useState<EngineStatus>('starting')
  const [statusDetail, setStatusDetail] = useState('')

  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<InferenceEngine | null>(null)

  useEffect(() => {
    fetchBoard(slug!).then(setBoard).catch(e => {
      setStatus('camera-error')
      setStatusDetail(String(e))
    })
  }, [slug])

  useEffect(() => {
    if (!board || !videoRef.current || !canvasRef.current) return
    sessionStore.start(slug!)
    sessionStore.setPhase(slug!, 'collect', stepIndex)
    const parts = board.recipe.steps[stepIndex].parts
    const engine = new InferenceEngine(parts, {
      onChecklist: (c, done) => {
        setChecklist(c)
        setAllDone(done)
      },
      onStatus: (s, d) => {
        setStatus(s)
        setStatusDetail(d ?? '')
      },
    })
    engineRef.current = engine
    void engine.start(videoRef.current, canvasRef.current)
    return () => engine.stop()
  }, [board, stepIndex, slug])

  if (!board) return <div className="h-96 animate-pulse rounded-card bg-panel" />

  // Guard against stale/invalid step indices
  if (stepIndex >= board.recipe.steps.length) {
    navigate(`/board/${slug}/collect/0`, { replace: true })
    return null
  }

  const recipeStep = board.recipe.steps[stepIndex]
  const badge = STATUS_COPY[status]

  const confirm = () => {
    engineRef.current?.stop()
    sessionStore.setPhase(slug!, 'place', stepIndex)
    navigate(`/board/${slug}/place/${stepIndex}`)
  }

  // Hint: what band colors to look for, straight from the parts catalog.
  const expectedBands = (part: Part): string[] =>
    part.type === 'resistor'
      ? board.catalog.resistor?.values?.[part.value ?? '']?.bands ?? []
      : []

  return (
    <section>
      <Stepper stepNames={board.recipe.steps.map(s => s.name)} current={stepIndex} phase="collect" />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold">{recipeStep.name}</h2>
          <p className="text-sm text-ink-dim">
            {recipeStep.description || 'Place each part under the microscope to verify it.'}
          </p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${badge.cls}`}>
          {badge.label}
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="overflow-hidden rounded-card border border-line bg-black">
          <video ref={videoRef} autoPlay playsInline className="hidden" />
          <canvas ref={canvasRef} className="block w-full" />
          {status === 'camera-error' && (
            <p role="alert" className="p-4 text-sm text-danger">
              Could not access the camera{statusDetail ? `: ${statusDetail}` : ''}. Check that the
              microscope is plugged in and the browser has camera permission.
            </p>
          )}
        </div>

        <div className="rounded-card border border-line bg-panel p-4">
          <h3 className="mb-3 font-semibold text-accent">Parts needed</h3>
          <ul aria-live="polite" className="flex flex-col gap-2">
            {recipeStep.parts.map(part => (
              <ChecklistRow
                key={part.id}
                part={part}
                entry={checklist[part.id]}
                expected={expectedBands(part)}
                onManualCheck={() => engineRef.current?.manualCheck(part.id)}
                onRemove={() => engineRef.current?.uncheck(part.id)}
              />
            ))}
          </ul>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between rounded-card border border-line bg-panel px-4 py-3">
        <span className="tabular text-sm text-ink-dim">
          {Object.values(checklist).filter(e => e?.status === 'matched').length} of{' '}
          {recipeStep.parts.length} verified
        </span>
        <button
          onClick={confirm}
          disabled={!allDone}
          className="min-h-11 rounded-lg bg-accent px-6 py-2.5 font-semibold text-bg transition-opacity disabled:cursor-not-allowed disabled:opacity-35"
        >
          Confirm parts → Place
        </button>
      </div>
    </section>
  )
}

function ChecklistRow({
  part,
  entry,
  expected,
  onManualCheck,
  onRemove,
}: {
  part: Part
  entry: ChecklistEntry | undefined
  expected: string[]
  onManualCheck: () => void
  onRemove: () => void
}) {
  const matched = entry?.status === 'matched'
  return (
    <li
      className={`flex min-h-14 items-center gap-3 rounded-xl border px-3 py-2 transition-colors duration-200 ${
        matched ? 'border-accent/50 bg-accent/10' : 'border-line bg-panel-2'
      }`}
    >
      <button
        onClick={matched ? onRemove : onManualCheck}
        aria-label={matched ? `Uncheck ${part.id}` : `Mark ${part.id} as collected`}
        className={`flex h-8 w-8 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-xs font-bold transition-colors ${
          matched
            ? 'animate-pop-in bg-accent text-bg hover:bg-danger'
            : 'border-2 border-line text-ink-dim hover:border-accent hover:text-accent'
        }`}
      >
        ✓
      </button>
      <div className="min-w-0 flex-1">
        <span className="font-semibold">{part.id}</span>
        <span className="tabular ml-2 text-sm text-ink-dim">
          {part.type} {part.value ?? ''}
        </span>
        {matched && entry!.bands.length > 0 && (
          <span className="ml-2 inline-flex gap-0.5 align-middle" aria-label={`bands ${entry!.bands.join(', ')}`}>
            {entry!.bands.map((b, i) => (
              <span
                key={i}
                title={b}
                className="h-3.5 w-2.5 rounded-[2px] border border-white/40"
                style={{ backgroundColor: BAND_HEX[b] ?? '#888' }}
              />
            ))}
          </span>
        )}
        {!matched && expected.length > 0 && (
          <span
            className="mt-1 flex items-center gap-1.5 text-xs text-ink-dim"
            aria-label={`look for bands ${expected.join(', ')}`}
          >
            look for
            <span className="flex gap-0.5">
              {expected.map((b, i) => (
                <span
                  key={i}
                  title={b}
                  className="h-3.5 w-2.5 rounded-[2px] border border-white/25 opacity-80"
                  style={{ backgroundColor: BAND_HEX[b] ?? '#888' }}
                />
              ))}
            </span>
          </span>
        )}
      </div>
      <span className="sr-only">{matched ? `${part.id} verified` : `${part.id} waiting`}</span>
    </li>
  )
}
