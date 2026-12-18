import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CategoryLoanDialog, type LoanCategory } from '../components/CategoryLoanDialog';
import { YearlyStatsDialog } from '../components/YearlyStatsDialog';
import { CategoryIcon } from '../components/CategoryIcon';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, ChartNoAxesColumnIncreasing, CircleHelp, Plane, WalletCards } from 'lucide-react';
import { useAppearance } from '../components/AppShell';
import { useAuth } from '../components/AuthProvider';
import { loadDashboard } from '../lib/dashboard';
import { categoryBalance } from '../lib/categoryBalances';
import { greetingName } from '../lib/profile';
import { currentMonth, money } from '../lib/format';
export function Dashboard() {
  const { appearance } = useAppearance();
  const { session } = useAuth();
  const query = useQuery({ queryKey: ['dashboard', session?.user.id, currentMonth()], queryFn: loadDashboard });
  const firstName = greetingName(session?.user.user_metadata ?? {}, session?.user.identities);
  const preferenceKey = `pocket:featured-category:${session?.user.id}`;
  const [preferredCategory, setPreferredCategory] = useState('');
  const [statsOpen, setStatsOpen] = useState(false);
  const [loanCategory, setLoanCategory] = useState<LoanCategory | null>(null);
  useEffect(() => {
    try { setPreferredCategory(localStorage.getItem(preferenceKey) ?? ''); }
    catch { setPreferredCategory(''); }
  }, [preferenceKey]);
  const featuredCategory = query.data?.categories.find(category => category.id === preferredCategory)
    ?? query.data?.categories.find(category => ['expenses', 'cheltuieli'].includes(category.name.trim().toLocaleLowerCase()));
  const featuredBalance = featuredCategory ? categoryBalance(featuredCategory.remaining,featuredCategory.isTarget) : null;
  function selectCategory(id: string) {
    setPreferredCategory(id);
    try { localStorage.setItem(preferenceKey, id); } catch { /* Keep the selection in memory when storage is unavailable. */ }
  }
  return (
      <main className="dashboard overview-page"><div className="page-heading"><div><span className="eyebrow muted">YOUR OVERVIEW</span><h1>Hello, {firstName}<span className="wave">.</span></h1></div><span className="month-chip">{new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'Europe/Bucharest' }).format(new Date())}</span></div>
      {query.isPending ? <div className="empty-panel" role="status">Loading your overview…</div> : query.isError && !query.data ? <div className="empty-panel"><h2>We couldn’t load your overview.</h2><p role="alert">{query.error.message}</p><button className="primary-button" onClick={() => query.refetch()}>Try again</button></div> : <>
        <section className="balance-card featured-balances" aria-label="Available balances">
          {appearance === 'cobalt' && <svg className="balance-lines" viewBox="0 0 360 320" preserveAspectRatio="none" aria-hidden="true">
            {Array.from({ length: 28 }, (_, i) => <path key={i} d={`M ${80+i*7} 340 C ${395+i*3} 210 ${30+i*11} 102 ${345+i*4} -20`}/>)}
          </svg>}
          <div className="featured-section">
            <div className="featured-heading"><span className="featured-icon"><CategoryIcon name={featuredCategory?.icon} size={23}/></span><div className="featured-heading-copy"><label htmlFor="featured-category" className="card-label">CATEGORY BUDGET</label><select id="featured-category" className="featured-category-select" value={featuredCategory?.id ?? ''} onChange={event => selectCategory(event.target.value)} disabled={!query.data.categories.length}>{!featuredCategory && <option value="" disabled>Choose a category</option>}{query.data.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div><button type="button" className="yearly-stats-button" aria-label="View yearly category stats" title="Yearly category stats" aria-haspopup="dialog" onClick={() => setStatsOpen(true)}><ChartNoAxesColumnIncreasing size={21}/></button></div>
            <span className={`balance-amount${featuredCategory && !featuredCategory.isTarget && featuredCategory.remaining < 0 ? ' featured-negative' : ''}`}>{featuredBalance ? money(featuredBalance.amount) : '—'}</span>
            <p>{featuredBalance ? featuredBalance.caption : 'Set up or select your Expenses category'}</p>
            {featuredCategory && featuredCategory.carryIn !== 0 && !featuredCategory.loanAdjustment && <p className="carry-note">Includes {money(Math.abs(featuredCategory.carryIn))} {featuredCategory.isTarget ? 'unmet target carried' : `carried ${featuredCategory.carryIn < 0 ? 'shortfall' : 'forward'}`}</p>}
            {featuredCategory && !featuredCategory.isTarget && featuredCategory.remaining < 0 && <button type="button" className="take-loan-button" onClick={() => setLoanCategory(featuredCategory)}>Take a loan</button>}
          </div>
          <div className="featured-section">
            <div className="featured-heading"><span className="featured-icon"><Plane size={23}/></span><div className="featured-heading-copy"><h2 className="card-label">FLYING BLUE</h2><span className="featured-subtitle">Card credit</span></div></div>
            <span className={`balance-amount${query.data.credit < 0 ? ' featured-negative' : ''}`}>{money(query.data.credit)}</span>
            <p>{query.data.credit < 0 ? 'to top up' : 'available to spend'}</p>
          </div>
        </section>
        {!query.data.hasSettings && <div className="setup-banner"><CircleHelp size={22}/><div><strong>A fresh start.</strong><p>Set your expected salary and give every leu a place in your monthly budget.</p><Link className="setup-link" to="/settings/budget">Set up salary & budgets →</Link></div></div>}
        <div className="detail-grid"><section className="white-panel"><div className="section-heading"><h2>Your budgets</h2><Link className="setup-link" to="/settings/budget">Edit budgets →</Link></div>{query.data.categories.length === 0 ? <div className="empty-state"><WalletCards size={30}/><h3>A plan for every leu.</h3><p>No category budgets yet. Once set up, you’ll see what’s left in each one here.</p></div> : query.data.categories.map(c => <div className="budget-row" key={c.id}><div><strong className="category-caption"><CategoryIcon name={c.icon} size={17}/>{c.name}</strong><span className={!c.isTarget && c.remaining < 0 ? 'negative-text' : c.isTarget && c.remaining < 0 ? 'positive-text' : ''}>{categoryBalance(c.remaining,c.isTarget).shortLabel}</span></div><progress max={Math.max(c.availableBudget, 1)} value={Math.min(Math.max(c.spent, 0), Math.max(c.availableBudget, 1))}/><small>{money(c.spent)} {c.isTarget ? 'contributed' : 'spent'} · {money(c.allowance)} {c.isTarget ? 'target' : 'allowance'}{c.carryIn !== 0 && !c.loanAdjustment && <> · {money(Math.abs(c.carryIn))} {c.isTarget ? 'unmet target carried' : c.carryIn < 0 ? 'previous shortfall' : 'carried forward'}</>}</small></div>)}</section>
        <section className="white-panel"><div className="section-heading"><h2>Recent expenses</h2><Link className="setup-link" to="/history">View all →</Link></div>{query.data.expenses.length === 0 ? <div className="empty-state"><ArrowUpRight size={30}/><h3>A clean slate.</h3><p>Your latest purchases will appear here, with their category and payment source.</p></div> : query.data.expenses.map(e => <div className="expense-row" key={e.id}><div><strong className="category-caption"><CategoryIcon name={query.data.categories.find(c => c.name === e.category_name)?.icon} size={16}/>{e.description || e.category_name}</strong><small>{e.category_name} · {e.payment_source === 'flying_blue' ? 'Flying Blue' : 'Personal'} · {e.date}</small></div><strong>−{money(e.amount)}</strong></div>)}</section></div>
        <p className="dashboard-footnote"><ShieldIcon/> Your budget is a plan, not your actual bank balance.</p>
      </>}
      {statsOpen && <YearlyStatsDialog categories={query.data?.categories ?? []} initialCategoryId={featuredCategory?.id ?? ''} onClose={() => setStatsOpen(false)}/>}
      {loanCategory && <CategoryLoanDialog category={loanCategory} onClose={() => setLoanCategory(null)}/>}
      </main>);
}
function ShieldIcon() { return <CircleHelp size={14}/>; }
