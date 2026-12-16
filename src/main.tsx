import { ConvexAuthProvider } from '@convex-dev/auth/react'
import { ConvexReactClient } from 'convex/react'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import AppLayout from './components/AppLayout'
import LoggedInShell from './components/LoggedInShell'
import RedirectIfLoggedIn from './components/RedirectIfLoggedIn'
import RequireAuth from './components/RequireAuth'
import './i18n'
import './index.css'
import AnnouncementRoom from './pages/AnnouncementRoom'
import CreateGroup from './pages/CreateGroup'
import Dashboard from './pages/Dashboard'
import GoalCard from './pages/GoalCard'
import Group from './pages/Group'
import Home from './pages/Home'
import Invite from './pages/Invite'
import LogIn from './pages/LogIn'
import PayContribution from './pages/PayContribution'
import RepayDebt from './pages/RepayDebt'
import SignUp from './pages/SignUp'
import TransactionHistory from './pages/TransactionHistory'
import Withdraw from './pages/Withdraw'

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL as string)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConvexAuthProvider client={convex}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<RedirectIfLoggedIn><Home /></RedirectIfLoggedIn>} />
          <Route path="/signup" element={<RedirectIfLoggedIn><SignUp /></RedirectIfLoggedIn>} />
          <Route path="/login" element={<RedirectIfLoggedIn><LogIn /></RedirectIfLoggedIn>} />
          <Route element={<RequireAuth><LoggedInShell /></RequireAuth>}>
            <Route element={<AppLayout />}>
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/groups/new" element={<CreateGroup />} />
              <Route path="/groups/:groupId" element={<Group />} />
              <Route path="/groups/:groupId/goal-card" element={<GoalCard />} />
              <Route path="/invites/:groupId" element={<Invite />} />
              <Route path="/contributions/:contributionId/pay" element={<PayContribution />} />
              <Route path="/debts/:debtId/repay" element={<RepayDebt />} />
              <Route path="/transactions" element={<TransactionHistory />} />
              <Route path="/withdraw" element={<Withdraw />} />
            </Route>
            {/* SR6: full screen, without the top bar. */}
            <Route path="/groups/:groupId/room" element={<AnnouncementRoom />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ConvexAuthProvider>
  </StrictMode>,
)
