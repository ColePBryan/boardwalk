import { NavLink, Outlet, useLocation } from 'react-router-dom'

export default function Layout() {
  const location = useLocation()
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
      isActive ? 'bg-panel-2 text-accent' : 'text-ink-dim hover:text-ink'
    }`

  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-4 py-3">
      <header className="mb-4 flex items-center justify-between">
        <NavLink to="/" className="text-lg font-bold tracking-tight text-accent">
          Through<span className="text-ink">Line</span>
        </NavLink>
        <nav className="flex gap-1" aria-label="Primary">
          <NavLink to="/" end className={navClass}>Boards</NavLink>
          <NavLink to="/capture" className={navClass}>Capture</NavLink>
        </nav>
      </header>
      {/* keyed on pathname so each page fades in */}
      <main key={location.pathname} className="animate-fade-up flex-1">
        <Outlet />
      </main>
    </div>
  )
}
