import '@fontsource-variable/inter'
import './index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout.tsx'
import BoardsPage from './pages/BoardsPage.tsx'
import CollectPage from './pages/CollectPage.tsx'
import DonePage from './pages/DonePage.tsx'
import PlacePage from './pages/PlacePage.tsx'

const Placeholder = ({ name }: { name: string }) => (
  <p className="text-ink-dim">{name} — coming in a later task</p>
)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<BoardsPage />} />
          <Route path="/board/:slug/collect/:step" element={<CollectPage />} />
          <Route path="/board/:slug/place/:step" element={<PlacePage />} />
          <Route path="/board/:slug/done" element={<DonePage />} />
          <Route path="/capture" element={<Placeholder name="Capture" />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)
