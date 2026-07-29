import { useState } from 'react'
import { BAND_HEX } from '../../lib/resistor'
import type { BatchItem } from './types'

export default function BatchPanel({
  batch,
  onRemove,
  onClear,
  onSaved,
}: {
  batch: BatchItem[]
  onRemove(index: number): void
  onClear(): void
  onSaved(): void
}) {
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text })
    setTimeout(() => setToast(null), 4000)
  }

  const save = async () => {
    if (batch.length === 0) return
    setSaving(true)
    try {
      const res = await fetch('/capture/save-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: batch }),
      })
      if (!res.ok) {
        showToast('err', `Save failed (${res.status}): ${(await res.text()).slice(0, 120)}`)
        return
      }
      const data = await res.json()
      showToast('ok', `Saved ${data.count} images to dataset/`)
      onClear()
      onSaved()
    } catch (err) {
      showToast('err', 'Save failed: ' + (err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-4 rounded-card border border-line bg-panel p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-semibold text-accent">
          Batch <span className="tabular text-sm text-ink-dim">({batch.length} images)</span>
        </h3>
        <div className="flex gap-2">
          <button
            onClick={onClear}
            disabled={batch.length === 0}
            className="min-h-11 rounded-lg border border-line px-4 text-sm text-ink-dim disabled:opacity-35"
          >
            Clear
          </button>
          <button
            onClick={save}
            disabled={batch.length === 0 || saving}
            className="min-h-11 rounded-lg bg-accent px-5 text-sm font-semibold text-bg disabled:opacity-35"
          >
            {saving ? 'Saving…' : 'Save batch (Enter after capture adds; click here to save)'}
          </button>
        </div>
      </div>

      {batch.length === 0 ? (
        <p className="text-sm text-ink-dim">No images captured yet</p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-3">
          {batch.map((item, i) => (
            <li key={i} className="animate-fade-up overflow-hidden rounded-xl border border-line bg-panel-2">
              <img src={item.frame} alt={`${item.type} ${item.metadata}`} className="aspect-[4/3] w-full object-cover" />
              <div className="p-2">
                <p className="tabular truncate text-xs font-semibold text-accent">{item.metadata || '?'}</p>
                <div className="mt-1 flex items-center justify-between">
                  {item.bands && item.bands.filter(Boolean).length === 4 ? (
                    <span className="flex gap-0.5">
                      {item.bands.map((c, j) => (
                        <span
                          key={j}
                          title={c}
                          className="h-2.5 w-3.5 rounded-[2px]"
                          style={{ backgroundColor: BAND_HEX[c] ?? '#444', border: c === 'black' ? '1px solid #666' : 'none' }}
                        />
                      ))}
                    </span>
                  ) : (
                    <span className="text-[10px] text-ink-dim">{item.type}</span>
                  )}
                  <button
                    onClick={() => onRemove(i)}
                    aria-label={`Remove item ${i + 1}`}
                    className="rounded px-1.5 min-h-11 min-w-11 text-sm text-ink-dim hover:text-danger"
                  >
                    ×
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {toast && (
        <p
          role="status"
          className={`animate-fade-up mt-3 rounded-lg px-3 py-2 text-sm font-medium ${
            toast.kind === 'ok' ? 'bg-accent/15 text-accent' : 'bg-danger/15 text-danger'
          }`}
        >
          {toast.text}
        </p>
      )}
    </div>
  )
}
