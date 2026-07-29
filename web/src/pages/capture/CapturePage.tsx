import { useCallback, useEffect, useRef, useState } from 'react'
import { decodeBands } from '../../lib/resistor'
import CameraPanel, { type CameraPanelHandle } from './CameraPanel'
import ResistorForm from './ResistorForm'
import { COLOR_MODES, type BatchItem, type InferenceResult } from './types'

export default function CapturePage() {
  const camRef = useRef<CameraPanelHandle>(null)
  const [compType, setCompType] = useState('resistor')
  const [colorMode, setColorMode] = useState('normal')
  const [frozen, setFrozen] = useState(false)
  const [frozenFrame, setFrozenFrame] = useState<string | null>(null)
  const [inference, setInference] = useState<InferenceResult | null>(null)
  const [inferBusy, setInferBusy] = useState(false)
  const [camError, setCamError] = useState('')

  const [resValue, setResValue] = useState('')
  const [resBands, setResBands] = useState<string[]>(['', '', '', ''])
  // genericFields/setGenericFields and batch/setBatch are wired up by the
  // generic component form and batch panel in Task 11; only the reads used
  // below are needed for now.
  const [genericFields, setGenericFields] = useState<Record<string, string>>({})
  void setGenericFields

  const [valueLookup, setValueLookup] = useState<Record<string, string[]>>({})
  const [savedCounts, setSavedCounts] = useState<Record<string, number>>({})
  const [batch, setBatch] = useState<BatchItem[]>([])
  void setBatch

  const loadCounts = useCallback(async () => {
    try {
      const data = await (await fetch('/capture/stats')).json()
      const resistors = (data.types ?? {}).resistor ?? {}
      const counts: Record<string, number> = {}
      for (const [val, count] of Object.entries(resistors)) {
        counts[val.toUpperCase()] = count as number
      }
      setSavedCounts(counts)
    } catch { /* stats are best-effort */ }
  }, [])

  useEffect(() => {
    fetch('/capture/values')
      .then(r => r.json())
      .then(data => setValueLookup(data.values ?? {}))
      .catch(() => {})
    void loadCounts()
  }, [loadCounts])

  const capture = useCallback(async () => {
    const full = camRef.current?.captureFullRes()
    if (!full) return
    setFrozen(true)
    setFrozenFrame(full)
    setInference(null)
    if (compType !== 'resistor') return
    setInferBusy(true)
    try {
      const small = camRef.current!.captureSmall()!
      const res = await fetch('/capture/infer-bands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ frame: small }),
      })
      const data = await res.json()
      const result: InferenceResult | null = data.results?.[0] ?? null
      setInference(result)
      if (result) {
        const colors = result.corrected_colors?.length ? result.corrected_colors : result.inferred_colors
        if (colors?.length === 4) {
          setResBands(colors)
          const decoded = decodeBands(colors)
          if (decoded) setResValue(decoded)
        }
      }
    } catch (err) {
      console.error('infer-bands failed:', err)
    } finally {
      setInferBusy(false)
    }
  }, [compType])

  const recapture = useCallback(() => {
    setFrozen(false)
    setFrozenFrame(null)
    setInference(null)
  }, [])

  const reverse = useCallback(() => {
    setInference(prev => {
      if (!prev) return prev
      const raw = [...(prev.inferred_colors ?? [])].reverse()
      const boxes = [...(prev.band_boxes ?? [])].reverse()
      const value = decodeBands(raw)
      const next = { ...prev, inferred_colors: raw, corrected_colors: raw, band_boxes: boxes, inferred_value: value }
      if (raw.length === 4) {
        setResBands(raw)
        if (value) setResValue(value)
      }
      return next
    })
  }, [])

  const pendingCount = batch.filter(
    it => it.type === 'resistor' && it.value?.toUpperCase() === resValue.trim().toUpperCase(),
  ).length

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-bold">Dataset capture</h2>
        <select
          value={compType}
          onChange={e => setCompType(e.target.value)}
          aria-label="Component type"
          className="min-h-11 rounded-lg border border-line bg-panel-2 px-3"
        >
          {['resistor', 'led', 'capacitor', 'diode', 'other'].map(t => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <select
          value={colorMode}
          onChange={e => setColorMode(e.target.value)}
          aria-label="Color filter"
          className="min-h-11 rounded-lg border border-line bg-panel-2 px-3"
        >
          {Object.entries(COLOR_MODES).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </select>
      </div>

      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <div>
          <CameraPanel
            ref={camRef}
            frozen={frozen}
            frozenFrame={frozenFrame}
            colorMode={colorMode}
            inference={inference}
            onError={setCamError}
          />
          {camError && <p role="alert" className="mt-2 text-sm text-danger">{camError}</p>}
          <div className="mt-3 flex gap-2">
            {!frozen ? (
              <button onClick={capture} className="min-h-11 rounded-lg bg-accent px-6 font-semibold text-bg">
                Capture (Space)
              </button>
            ) : (
              <button onClick={recapture} className="min-h-11 rounded-lg border border-line px-6 font-semibold text-ink-dim hover:text-ink">
                Recapture
              </button>
            )}
            {inferBusy && <span className="self-center text-sm text-warn">Running inference…</span>}
          </div>
        </div>

        <div className="rounded-card border border-line bg-panel p-4">
          <h3 className="mb-3 font-semibold text-accent">Component metadata</h3>
          {compType === 'resistor' ? (
            <ResistorForm
              value={resValue}
              bands={resBands}
              inference={inference}
              frozen={frozen}
              valueLookup={valueLookup}
              savedCounts={savedCounts}
              pendingCount={pendingCount}
              onValueChange={setResValue}
              onBandsChange={setResBands}
              onReverse={reverse}
            />
          ) : (
            <p className="text-sm text-ink-dim">
              {compType} form arrives with the batch panel (Task 11).
            </p>
          )}
        </div>
      </div>
      {/* Batch panel added in Task 11; genericFields state consumed there too. */}
      <span className="hidden">{JSON.stringify(genericFields) && null}</span>
    </section>
  )
}
