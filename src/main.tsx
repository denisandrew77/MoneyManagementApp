import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell } from './components/AppShell';
import { AuthProvider, useAuth } from './components/AuthProvider';
import { Dashboard } from './pages/Dashboard';
import { Login } from './pages/Login';
import { Debts } from './pages/Debts';
import { Settings } from './pages/Settings';
import { BudgetSetup } from './pages/BudgetSetup';
import { AddMoney } from './pages/AddMoney';
import { AddExpense } from './pages/AddExpense';
import { TopUp } from './pages/TopUp';
import { Loans } from './pages/Loans';
import { History } from './pages/History';
import { AppUpdates } from './components/AppUpdates';
import { useScreenTransitions } from './hooks/useScreenTransitions';
import './styles.css';
import './appearance.css';
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30_000, gcTime: 300_000 } } });
function App() {
  const { session, loading } = useAuth();
  useScreenTransitions(!loading);
  if (loading) return <main className="loading-screen" role="status">Opening your pocket…</main>;
  return <Routes>
    <Route path="/login" element={session ? <Navigate to="/" replace/> : <Login/>}/>
    <Route path="/auth/callback" element={session ? <Navigate to="/" replace/> : <Login/>}/>
    <Route element={session ? <AppShell><Outlet/></AppShell> : <Navigate to="/login" replace/>}>
      <Route index element={<Dashboard/>}/>
      <Route path="/settings" element={<Settings/>}/>
      <Route path="/settings/add-money" element={<AddMoney/>}/>
      <Route path="/settings/debts" element={<Debts/>}/>
      <Route path="/settings/budget" element={<BudgetSetup/>}/>
      <Route path="/budget" element={<Navigate to="/settings/budget" replace/>}/>
      <Route path="/expenses/new" element={<AddExpense/>}/>
      <Route path="/top-ups/new" element={<TopUp/>}/>
      <Route path="/history" element={<History/>}/>
      <Route path="/history/loans" element={<Loans/>}/>
    </Route>
    <Route path="*" element={<Navigate to="/" replace/>}/>
  </Routes>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={queryClient}><BrowserRouter><AuthProvider><AppUpdates><App/></AppUpdates></AuthProvider></BrowserRouter></QueryClientProvider></StrictMode>);
