import { useMemo } from 'react'
import { BAND_HEX, DIGIT_COLORS, MULT_COLORS, TOLERANCE_COLORS, decodeBands } from '../../lib/resistor'
import type { InferenceResult } from './types'

const POSITION_OPTIONS = [DIGIT_COLORS, DIGIT_COLORS, MULT_COLORS, TOLERANCE_COLORS]
const POSITION_LABELS = ['Band 1 (digit)', 'Band 2 (digit)', 'Band 3 (multiplier)', 'Band 4 (tolerance)']

export function normalizeValue(v: string): string {
  return v.trim().toUpperCase().replace('OHM', '').replace(/Ω/g, '')
}

interface Props {
  value: string
  bands: string[]
  inference: InferenceResult | null
  frozen: boolean
  valueLookup: Record<string, string[]>
  savedCounts: Record<string, number>
  pendingCount: number
  onValueChange(v: string): void
  onBandsChange(b: string[]): void
  onReverse(): void
}

export default function ResistorForm({
  value, bands, inference, frozen, valueLookup, savedCounts, pendingCount,
  onValueChange, onBandsChange, onReverse,
}: Props) {
  const norm = normalizeValue(value)

  const mismatches = useMemo(() => {
    if (!inference) return []
    const chosen = bands.filter(Boolean)
    const inferred = inference.inferred_colors ?? []
    if (chosen.length !== 4 || inferred.length === 0) return []
    const out: string[] = []
    for (let i = 0; i < Math.min(chosen.length, inferred.length); i++) {
      if (chosen[i] !== inferred[i]) {
        out.push(`Band ${i + 1}: model said "${inferred[i]}", you chose "${chosen[i]}"`)
      }
    }
    return out
  }, [bands, inference])

  const handleValue = (v: string) => {
    onValueChange(v)
    const lookedUp = valueLookup[normalizeValue(v)]
    if (lookedUp) onBandsChange(lookedUp)
  }

  const handleBand = (i: number, color: string) => {
    const next = [...bands]
    next[i] = color
    onBandsChange(next)
    const filled = next.filter(Boolean)
    if (filled.length === 4) {
      const decoded = decodeBands(filled)
      if (decoded) onValueChange(decoded)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center gap-3">
        <span className="w-44 text-sm text-ink-dim">Value</span>
        <input
          type="text"
          value={value}
          onChange={e => handleValue(e.target.value)}
          placeholder="e.g. 220, 4.7K"
          className="tabular min-h-11 flex-1 rounded-lg border border-line bg-panel-2 px-3 text-ink"
        />
      </label>
      {norm && (
        <p className="tabular text-xs font-semibold text-accent">
          {norm}: {savedCounts[norm] ?? 0} saved + {pendingCount} pending
        </p>
      )}

      {POSITION_LABELS.map((label, i) => (
        <label key={i} className="flex items-center gap-3">
          <span className="w-44 text-sm text-ink-dim">{label}</span>
          <select
            value={bands[i] ?? ''}
            onChange={e => handleBand(i, e.target.value)}
            className="min-h-11 flex-1 rounded-lg border border-line bg-panel-2 px-2 text-ink"
          >
            <option value="">--</option>
            {(POSITION_OPTIONS[i].includes(bands[i]) || !bands[i]
              ? POSITION_OPTIONS[i]
              : [...POSITION_OPTIONS[i], bands[i]]
            ).map(c => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <span
            aria-hidden
            className="h-6 w-6 rounded border-2"
            style={{
              backgroundColor: bands[i] ? BAND_HEX[bands[i]] ?? 'transparent' : 'transparent',
              borderColor: bands[i] ? '#fff' : 'var(--color-line)',
            }}
          />
        </label>
      ))}

      {frozen && inference && (
        <div className="rounded-lg border border-line bg-panel-2 p-3 text-sm">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-semibold text-ink-dim">Inference</span>
            <button onClick={onReverse} className="rounded border border-line px-2 py-1 min-h-11 text-xs text-ink-dim hover:text-ink">
              Reverse (R)
            </button>
          </div>
          <p className="tabular whitespace-pre-line text-warn">
            {`Raw: ${(inference.inferred_colors ?? []).join('-')}` +
              (JSON.stringify(inference.inferred_colors) !== JSON.stringify(inference.corrected_colors)
                ? `\nCorrected: ${(inference.corrected_colors ?? []).join('-')}`
                : '') +
              (inference.inferred_value ? ` = ${inference.inferred_value}` : ' (no decode)')}
          </p>
          {mismatches.length > 0 && (
            <p
              role="alert"
              title={mismatches.join('\n')}
              className={`mt-2 font-semibold ${mismatches.length >= 3 ? 'text-danger' : 'text-warn'}`}
            >
              {mismatches.length >= 3
                ? `Warning: ${mismatches.length} of 4 bands differ from inference. Double check the part.`
                : `${mismatches.length} band${mismatches.length > 1 ? 's' : ''} differ from inference (corrections applied).`}
            </p>
          )}
        </div>
      )}
      {frozen && !inference && <p className="text-sm text-ink-dim">No resistor body detected</p>}
    </div>
  )
}
