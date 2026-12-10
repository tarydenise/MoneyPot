import { ConvexAuthProvider } from '@convex-dev/auth/react'
import { ConvexReactClient } from 'convex/react'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import RedirectIfLoggedIn from './components/RedirectIfLoggedIn'
import RequireAuth from './components/RequireAuth'
import './i18n'
import './index.css'
import Dashboard from './pages/Dashboard'
import Home from './pages/Home'
import LogIn from './pages/LogIn'
import SignUp from './pages/SignUp'

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL as string)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConvexAuthProvider client={convex}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<RedirectIfLoggedIn><Home /></RedirectIfLoggedIn>} />
          <Route path="/signup" element={<RedirectIfLoggedIn><SignUp /></RedirectIfLoggedIn>} />
          <Route path="/login" element={<RedirectIfLoggedIn><LogIn /></RedirectIfLoggedIn>} />
          <Route path="/dashboard" element={<RequireAuth><Dashboard /></RequireAuth>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ConvexAuthProvider>
  </StrictMode>,
)
