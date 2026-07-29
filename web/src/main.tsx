import '@fontsource-variable/inter'
import './index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout.tsx'
import BoardsPage from './pages/BoardsPage.tsx'
import CapturePage from './pages/capture/CapturePage.tsx'
import CollectPage from './pages/CollectPage.tsx'
import DonePage from './pages/DonePage.tsx'
import PlacePage from './pages/PlacePage.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<BoardsPage />} />
          <Route path="/board/:slug/collect/:step" element={<CollectPage />} />
          <Route path="/board/:slug/place/:step" element={<PlacePage />} />
          <Route path="/board/:slug/done" element={<DonePage />} />
          <Route path="/capture" element={<CapturePage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)
