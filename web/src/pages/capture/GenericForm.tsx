interface Field {
  key: string
  label: string
  kind: 'select' | 'text'
  options?: string[]
  placeholder?: string
}

export const TYPE_FIELDS: Record<string, Field[]> = {
  led: [
    { key: 'color', label: 'Color', kind: 'select', options: ['red', 'green', 'yellow', 'blue', 'white', 'other'] },
  ],
  button: [
    { key: 'color', label: 'Color', kind: 'select', options: ['red', 'green', 'yellow', 'blue', 'black', 'white', 'other'] },
  ],
  capacitor: [
    { key: 'subtype', label: 'Subtype', kind: 'select', options: ['ceramic', 'electrolytic', 'film', 'tantalum'] },
    { key: 'value', label: 'Value', kind: 'text', placeholder: 'e.g. 100uF, 0.1uF' },
  ],
  diode: [
    { key: 'subtype', label: 'Type', kind: 'select', options: ['rectifier', 'signal', 'zener', 'schottky'] },
    { key: 'value', label: 'Part / value', kind: 'text', placeholder: 'e.g. 1N4148, 5.1V' },
  ],
  other: [
    { key: 'type', label: 'Component type', kind: 'text', placeholder: 'e.g. transistor, crystal' },
    { key: 'notes', label: 'Notes', kind: 'text', placeholder: 'any identifying info' },
  ],
}

export function buildMetadata(compType: string, fields: Record<string, string>): {
  type: string
  metadata: string
  color?: string
  subtype?: string
  value?: string
  notes?: string
} {
  if (compType === 'led') {
    const color = fields.color || 'red'
    return { type: 'led', color, metadata: color }
  }
  if (compType === 'button') {
    const color = fields.color || 'red'
    return { type: 'button', color, metadata: `${color} button` }
  }
  if (compType === 'capacitor') {
    const subtype = fields.subtype || 'ceramic'
    const value = (fields.value ?? '').trim()
    return { type: 'capacitor', subtype, value, metadata: `${subtype}_${value || 'unknown'}` }
  }
  if (compType === 'diode') {
    const subtype = fields.subtype || 'rectifier'
    const value = (fields.value ?? '').trim()
    return { type: 'diode', subtype, value, metadata: value || subtype }
  }
  const type = (fields.type ?? '').trim() || 'other'
  const notes = (fields.notes ?? '').trim()
  return { type, notes, metadata: notes || 'unlabeled' }
}

export default function GenericForm({
  compType,
  fields,
  onChange,
}: {
  compType: string
  fields: Record<string, string>
  onChange(next: Record<string, string>): void
}) {
  const defs = TYPE_FIELDS[compType] ?? TYPE_FIELDS.other
  return (
    <div className="flex flex-col gap-3">
      {defs.map(f => (
        <label key={f.key} className="flex items-center gap-3">
          <span className="w-44 text-sm text-ink-dim">{f.label}</span>
          {f.kind === 'select' ? (
            <select
              value={fields[f.key] ?? f.options![0]}
              onChange={e => onChange({ ...fields, [f.key]: e.target.value })}
              className="min-h-11 flex-1 rounded-lg border border-line bg-panel-2 px-2"
            >
              {f.options!.map(o => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              value={fields[f.key] ?? ''}
              placeholder={f.placeholder}
              onChange={e => onChange({ ...fields, [f.key]: e.target.value })}
              className="min-h-11 flex-1 rounded-lg border border-line bg-panel-2 px-3"
            />
          )}
        </label>
      ))}
    </div>
  )
}
