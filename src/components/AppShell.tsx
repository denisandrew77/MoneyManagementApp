import { createContext, useContext, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Plane, History as HistoryIcon, LayoutDashboard, LogOut, PlusCircle, Settings, WalletCards } from 'lucide-react';
import { useAuth } from './AuthProvider';
import { PullToRefresh } from './PullToRefresh';
import { supabase } from '../lib/supabase';

type Appearance = 'classic' | 'cobalt';
const AppearanceContext = createContext<{ appearance: Appearance; choose: (value: Appearance) => void } | null>(null);
export function useAppearance() {
  const value = useContext(AppearanceContext);
  if (!value) throw new Error('Appearance requires AppShell');
  return value;
}

export function AppShell({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const storageKey = 'pocket:appearance:' + session!.user.id;
  return <SignedInShell key={storageKey} storageKey={storageKey}>{children}</SignedInShell>;
}

function SignedInShell({ children, storageKey }: { children: ReactNode; storageKey: string }) {
  const { pathname } = useLocation();
  const [appearance, setAppearance] = useState<Appearance>(() => {
    try { return localStorage.getItem(storageKey) === 'cobalt' ? 'cobalt' : 'classic'; }
    catch { return 'classic'; }
  });
  function choose(value: Appearance) {
    setAppearance(value);
    try { localStorage.setItem(storageKey, value); } catch { /* Keep the selection for this session. */ }
  }
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true); setError(null);
    try {
      const { error } = await supabase!.auth.signOut();
      if (error) throw error;
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not sign out. Please try again.'); }
    finally { setBusy(false); }
  }
  const links = <><NavLink to="/" end><LayoutDashboard size={19}/><span>Overview</span></NavLink><NavLink to="/expenses/new"><PlusCircle size={19}/><span>Add expense</span></NavLink><NavLink to="/top-ups/new"><Plane size={19}/><span>Top up</span></NavLink><NavLink to="/history"><HistoryIcon size={19}/><span>History</span></NavLink><NavLink to="/settings"><Settings size={19}/><span>Settings</span></NavLink></>;
  return <AppearanceContext.Provider value={{ appearance, choose }}>
    <div className={pathname === '/' && appearance === 'cobalt' ? 'app-shell cobalt' : 'app-shell'}>
    <aside className="sidebar"><NavLink className="brand" to="/"><WalletCards size={26}/> pocket<span className="brand-dot">.</span></NavLink><nav className="sidebar-nav" aria-label="Main navigation">{links}</nav><div className="sidebar-bottom"><span>ONE MONTH AT A TIME</span><p>A little clarity goes a long way.</p></div></aside>
    <div className="app-content"><header className="app-header"><NavLink className="mobile-brand" to="/">pocket.</NavLink><span className="desktop-label">Your money, at a glance</span><button className="sign-out" onClick={signOut} disabled={busy}><LogOut size={16}/>{busy ? 'Signing out…' : 'Sign out'}</button></header>
    {error && <div className="shell-error notice error" role="alert">{error}</div>}
    <PullToRefresh>{children}</PullToRefresh>
    <nav className="mobile-nav" aria-label="Mobile navigation">{links}</nav></div>
  </div></AppearanceContext.Provider>;
}
