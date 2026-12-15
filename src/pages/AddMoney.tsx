import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check } from 'lucide-react';
import { useAuth } from '../components/AuthProvider';
import { useAppUpdates } from '../components/AppUpdates';
import { CategoryIcon } from '../components/CategoryIcon';
import { loadDashboard, type DashboardData } from '../lib/dashboard';
import { currentMonth, money, todayInBucharest } from '../lib/format';
import { categoryBalance } from '../lib/categoryBalances';
import { expenseFieldErrors, type ExpenseFieldErrors } from '../lib/expenses';
import { categoryCreditPreview, saveCategoryCredit } from '../lib/categoryCredits';

export function AddMoney() {
  const { session } = useAuth();
  const query = useQuery({ queryKey: ['dashboard', session?.user.id, currentMonth()], queryFn: loadDashboard });
  return <main className="dashboard expense-page"><Link className="settings-back-link" to="/settings"><ArrowLeft size={16}/>Settings</Link><h1 className="expense-title">Add money to a category</h1>
    {query.isPending ? <div className="empty-panel" role="status">Loading your budgets…</div> : query.isError && !query.data ? <div className="empty-panel"><p role="alert">{query.error.message}</p><button type="button" className="primary-button" onClick={() => query.refetch()}>Try again</button></div> : !query.data.hasSettings || !query.data.categories.length ? <div className="empty-panel"><h2>Set up your category budgets first.</h2><Link className="primary-button inline-button" to="/settings/budget">Set up salary & budgets</Link></div> : <AddMoneyForm data={query.data}/>}
  </main>;
}
function AddMoneyForm({ data }: { data: DashboardData }) {
  const queryClient = useQueryClient();
  const { setUpdateBlocked } = useAppUpdates();
  const [amount, setAmount] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [date, setDate] = useState(todayInBucharest);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ExpenseFieldErrors>({});
  const [result, setResult] = useState<{ remaining: number; isTarget: boolean; category: string; amount: number } | null>(null);
  const saving = useRef(false);
  const requestId = useRef<string | null>(null);
  const category = data.categories.find(row => row.id === categoryId);
  const preview = categoryCreditPreview(amount, category?.remaining ?? 0);
  const balance = categoryBalance(preview.after, category?.isTarget ?? false);
  useEffect(() => { setUpdateBlocked(dirty || busy); return () => setUpdateBlocked(false); }, [dirty, busy, setUpdateBlocked]);
  function changed() { setDirty(true); setError(null); setFieldErrors({}); }
  function reset() { requestId.current = null; setResult(null); setAmount(''); setDate(todayInBucharest()); setDirty(false); setError(null); setFieldErrors({}); }
  async function submit(event: FormEvent) {
    event.preventDefault(); if (saving.current || result) return;
    const issues = expenseFieldErrors(amount, categoryId, date, data.categories.map(row => row.id), todayInBucharest());
    if (issues.categoryId) issues.categoryId = 'Choose a category to add money to.';
    setFieldErrors(issues);
    if (Object.keys(issues).length) { document.getElementById(issues.amount ? 'add-money-amount' : issues.categoryId ? 'add-money-category' : 'add-money-date')?.focus(); return; }
    saving.current = true; setBusy(true); setError(null);
    try {
      if (!globalThis.crypto?.randomUUID) throw new Error('Open the app over HTTPS or localhost to save securely.');
      requestId.current ??= crypto.randomUUID();
      const saved = await saveCategoryCredit(requestId.current, categoryId, amount, date);
      setResult({ ...saved, category: category!.name, amount: preview.amount }); setDirty(false);
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] }).catch(() => {});
      void queryClient.invalidateQueries({ queryKey: ['history'] }).catch(() => {});
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not add money. Please try again.'); }
    finally { saving.current = false; setBusy(false); }
  }
  if (result) return <section className="white-panel expense-confirmation"><span className="confirmation-icon"><Check size={30}/></span><h2>Money added.</h2><p>{money(result.amount)} added to {result.category}.</p><div className="save-success" role="status"><strong>{result.isTarget ? categoryBalance(result.remaining, true).shortLabel : `${money(result.remaining)} remaining`} in {result.category}.</strong></div><div className="expense-actions"><button type="button" className="primary-button" onClick={reset}>Add more money</button><Link className="setup-link" to="/">View overview →</Link></div></section>;
  return <form className="expense-form" onSubmit={submit} noValidate aria-busy={busy}><fieldset className="budget-fieldset" disabled={busy}><div className="budget-editor">
    <section className="white-panel expense-fields" aria-label="Add money details"><div className="expense-input-row">
      <div className="expense-field"><label className="field-label" htmlFor="add-money-amount">Amount (lei)</label><div className="input-suffix salary-input"><input id="add-money-amount" inputMode="decimal" placeholder="0.00" value={amount} onChange={event => { changed(); setAmount(event.target.value); }} required aria-invalid={!!fieldErrors.amount} aria-describedby={fieldErrors.amount ? 'add-money-amount-error' : undefined}/><span>lei</span></div>{fieldErrors.amount && <p className="field-error" id="add-money-amount-error" role="alert">{fieldErrors.amount}</p>}</div>
      <div className="expense-field"><label className="field-label" htmlFor="add-money-date">Date</label><input id="add-money-date" className="text-input" type="date" min={currentMonth()} max={todayInBucharest()} value={date} onChange={event => { changed(); setDate(event.target.value); }} required aria-invalid={!!fieldErrors.date} aria-describedby={fieldErrors.date ? 'add-money-date-error' : undefined}/>{fieldErrors.date && <p className="field-error" id="add-money-date-error" role="alert">{fieldErrors.date}</p>}</div>
    </div><div className="expense-field"><label className="field-label" htmlFor="add-money-category">Category</label><select id="add-money-category" className="text-input" value={categoryId} onChange={event => { changed(); setCategoryId(event.target.value); }} required aria-invalid={!!fieldErrors.categoryId} aria-describedby={fieldErrors.categoryId ? 'add-money-category-error' : undefined}><option value="" disabled>Choose a category</option>{data.categories.map(row => <option key={row.id} value={row.id}>{row.name} · {categoryBalance(row.remaining, row.isTarget).shortLabel}</option>)}</select>{fieldErrors.categoryId && <p className="field-error" id="add-money-category-error" role="alert">{fieldErrors.categoryId}</p>}</div></section>
    <aside className="plan-summary expense-summary" aria-live="polite"><div className="expense-balance-preview"><div><span className="eyebrow category-caption">{category && <CategoryIcon name={category.icon} size={16}/>}AFTER ADDING MONEY</span><p>{category ? `${category.name} · ${balance.caption}` : 'Choose a category'}</p></div><strong className={category && !category.isTarget && preview.after < 0 ? 'negative-text' : ''}>{category ? money(balance.amount) : '—'}</strong></div><div className="expense-credit-preview"><span>Amount added</span><strong>+{money(preview.amount)}</strong></div></aside>
    </div>{error && <div className="notice error" role="alert">{error}</div>}<div className="budget-save-bar"><button type="submit" className="primary-button" disabled={busy}>{busy ? 'Adding money…' : 'Add money'}</button></div></fieldset></form>;
}
