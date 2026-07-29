export default function Stepper({
  stepNames,
  current,
  phase,
}: {
  stepNames: string[]
  current: number
  phase: 'collect' | 'place'
}) {
  return (
    <nav aria-label="Assembly progress" className="mb-4">
      <ol className="flex flex-wrap items-center gap-2">
        {stepNames.map((name, i) => {
          const state = i < current ? 'done' : i === current ? 'current' : 'todo'
          return (
            <li key={i} className="flex items-center gap-2">
              {i > 0 && <span aria-hidden className="h-px w-6 bg-line" />}
              <span
                aria-current={state === 'current' ? 'step' : undefined}
                className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-medium ${
                  state === 'done'
                    ? 'bg-accent/15 text-accent'
                    : state === 'current'
                      ? 'border border-accent bg-panel-2 text-ink'
                      : 'border border-line text-ink-dim'
                }`}
              >
                <span className="tabular">{state === 'done' ? '✓' : i + 1}</span>
                {name}
              </span>
              {state === 'current' && (
                <span className="flex gap-1 text-xs">
                  <span className={`rounded-full px-2 py-1 ${phase === 'collect' ? 'bg-accent text-bg font-semibold' : 'bg-panel-2 text-ink-dim'}`}>
                    Collect
                  </span>
                  <span className={`rounded-full px-2 py-1 ${phase === 'place' ? 'bg-accent text-bg font-semibold' : 'bg-panel-2 text-ink-dim'}`}>
                    Place
                  </span>
                </span>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
