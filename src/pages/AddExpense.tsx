import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Plane, WalletCards } from 'lucide-react';
import { CategoryIcon } from '../components/CategoryIcon';
import { useAppUpdates } from '../components/AppUpdates';
import { useAuth } from '../components/AuthProvider';
import { loadDashboard, type DashboardData } from '../lib/dashboard';
import { currentMonth, money, todayInBucharest } from '../lib/format';
import { categoryBalance } from '../lib/categoryBalances';
import { expenseFieldErrors, expensePreview, saveExpense, type ExpenseFieldErrors, type PaymentSource } from '../lib/expenses';
export function AddExpense() {
  const { session } = useAuth();
  const query = useQuery({ queryKey: ['dashboard', session?.user.id, currentMonth()], queryFn: loadDashboard });
  return <main className="dashboard expense-page"><h1 className="expense-title">Add expense</h1>
    {query.isPending ? <div className="empty-panel" role="status">Loading your budgets…</div> : query.isError && !query.data ? <div className="empty-panel"><p role="alert">{query.error.message}</p><button className="primary-button" onClick={() => query.refetch()}>Try again</button></div> : !query.data.hasSettings || !query.data.categories.length ? <div className="empty-panel"><h2>Give your salary a plan first.</h2><p>Set your salary and category budgets before recording an expense.</p><Link className="primary-button inline-button" to="/settings/budget">Set up salary & budgets</Link></div> : <ExpenseForm data={query.data}/>}
  </main>;
}
function ExpenseForm({ data }: { data: DashboardData }) {
  const queryClient = useQueryClient();
  const { setUpdateBlocked } = useAppUpdates();
  const [amount, setAmount] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [paymentSource, setPaymentSource] = useState<PaymentSource>('flying_blue');
  const [date, setDate] = useState(todayInBucharest);
  const [description, setDescription] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const requestId = useRef<string | null>(null);
  const [result, setResult] = useState<{ remaining: number; category: string; isTarget: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ExpenseFieldErrors>({});
  const category = data.categories.find(c => c.id === categoryId);
  const preview = expensePreview(amount, category?.remaining ?? 0);
  const previewBalance = categoryBalance(preview.after,category?.isTarget ?? false);
  const spendingWarning = !!category && !category.isTarget && preview.overBudget;
  useEffect(() => { setUpdateBlocked(dirty || busy); return () => setUpdateBlocked(false); }, [dirty, busy, setUpdateBlocked]);
  function changed() { setDirty(true); setError(null); setFieldErrors({}); }
  function newExpense() {
    requestId.current = null; setResult(null); setAmount(''); setDescription(''); setDate(todayInBucharest()); setDirty(false); setError(null); setFieldErrors({});
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); if (saving.current || result) return;
    const issues = expenseFieldErrors(amount, categoryId, date, data.categories.map(c => c.id), todayInBucharest());
    setFieldErrors(issues);
    if (Object.keys(issues).length) {
      const id = issues.amount ? 'expense-amount' : issues.categoryId ? 'expense-category' : 'expense-date';
      document.getElementById(id)?.focus();
      return;
    }
    saving.current = true; setBusy(true); setError(null);
    try {
      if (!globalThis.crypto?.randomUUID) throw new Error('Open the app over HTTPS or localhost to save securely.');
      requestId.current ??= crypto.randomUUID();
      const saved = await saveExpense({ id: requestId.current, amount, categoryId, paymentSource, date, description });
      setResult({ remaining: saved.remaining, category: category!.name, isTarget: saved.isTarget }); setDirty(false);
      // Show confirmed success before fetching fresh totals; a refresh failure is not a failed save.
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['dashboard'] }), queryClient.invalidateQueries({ queryKey: ['history'] })]);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save this expense. Please try again.'); }
    finally { saving.current = false; setBusy(false); }
  }
  if (result) {
    const savedBalance = categoryBalance(result.remaining,result.isTarget);
    return <section className="white-panel expense-confirmation"><span className="confirmation-icon"><Check size={30}/></span><h2>{result.isTarget ? 'Contribution saved.' : 'Expense saved.'}</h2><p>{money(preview.amount)} paid from {paymentSource === 'personal' ? 'Personal' : 'Flying Blue'}, assigned to {result.category}.</p><div className={!result.isTarget && result.remaining < 0 ? 'expense-warning' : 'save-success'}><strong>{result.isTarget ? `${savedBalance.shortLabel} in ${result.category}.` : `${money(result.remaining)} remaining in ${result.category}.`}</strong>{!result.isTarget && result.remaining < 0 && <p>This shortfall will reduce next month’s allowance for this category.</p>}</div><div className="expense-actions"><button type="button" className="primary-button" onClick={newExpense}>Add another expense</button><Link to="/" className="setup-link">View overview →</Link></div></section>;
  }
  return <form onSubmit={submit} aria-busy={busy} className="expense-form" noValidate>
    <fieldset className="budget-fieldset" disabled={busy}>
      <div className="budget-editor">
        <section className="white-panel expense-fields" aria-label="Expense details">
          <div className="expense-input-row">
            <div className="expense-field">
              <label className="field-label" htmlFor="expense-amount">Amount (lei)</label>
              <div className="input-suffix salary-input"><input id="expense-amount" aria-invalid={!!fieldErrors.amount} aria-describedby={fieldErrors.amount ? 'expense-amount-error' : undefined} inputMode="decimal" placeholder="0.00" value={amount} onChange={e => { changed(); setAmount(e.target.value); }} required/><span>lei</span></div>{fieldErrors.amount && <p className="field-error" id="expense-amount-error" role="alert">{fieldErrors.amount}</p>}
            </div>
            <div className="expense-field">
              <label className="field-label" htmlFor="expense-date">Date</label>
              <input className="text-input" id="expense-date" aria-invalid={!!fieldErrors.date} aria-describedby={fieldErrors.date ? 'expense-date-error' : undefined} type="date" min={currentMonth()} max={todayInBucharest()} value={date} onChange={e => { changed(); setDate(e.target.value); }} required/>{fieldErrors.date && <p className="field-error" id="expense-date-error" role="alert">{fieldErrors.date}</p>}
            </div>
          </div>
          <div className="expense-field">
            <label className="field-label" htmlFor="expense-category">Category</label>
            <select className="text-input" id="expense-category" aria-invalid={!!fieldErrors.categoryId} aria-describedby={fieldErrors.categoryId ? 'expense-category-error' : undefined} value={categoryId} onChange={e => { changed(); setCategoryId(e.target.value); }} required><option value="" disabled>Choose a category</option>{data.categories.map(c => <option key={c.id} value={c.id}>{c.name} · {categoryBalance(c.remaining,c.isTarget).shortLabel}</option>)}</select>{fieldErrors.categoryId && <p className="field-error" id="expense-category-error" role="alert">{fieldErrors.categoryId}</p>}
          </div>
          <div className="expense-field">
            <span className="field-label" id="payment-label">Paid from</span>
            <div className="account-options" role="radiogroup" aria-labelledby="payment-label">
              <label className={paymentSource === 'personal' ? 'selected' : ''}><input type="radio" name="payment-source" value="personal" checked={paymentSource === 'personal'} onChange={() => { changed(); setPaymentSource('personal'); }}/><WalletCards size={20}/><span>Personal</span></label>
              <label className={paymentSource === 'flying_blue' ? 'selected' : ''}><input type="radio" name="payment-source" value="flying_blue" checked={paymentSource === 'flying_blue'} onChange={() => { changed(); setPaymentSource('flying_blue'); }}/><Plane size={20}/><span>Flying Blue</span></label>
            </div>
          </div>
          <div className="expense-field">
            <label className="field-label" htmlFor="expense-description">Description <span className="optional-label">optional</span></label>
            <input className="text-input" id="expense-description" type="text" maxLength={1000} placeholder="What was it for?" value={description} onChange={event => { changed(); setDescription(event.target.value); }}/>
          </div>
        </section>
        <aside className="plan-summary expense-summary" aria-live="polite">
          <div className="expense-balance-preview">
            <div><span className="eyebrow category-caption">{category && <CategoryIcon name={category.icon} size={16}/>}{category?.isTarget ? 'AFTER THIS CONTRIBUTION' : 'AFTER THIS PURCHASE'}</span><p>{category ? category.isTarget ? `${category.name} · ${previewBalance.caption}` : `${category.name} remaining` : 'Choose a category'}</p></div>
            <strong className={category && !category.isTarget && preview.after < 0 ? 'negative-text' : previewBalance.aboveTarget ? 'positive-text' : ''}>{category ? money(previewBalance.amount) : '—'}</strong>
          </div>
          {paymentSource === 'flying_blue' && <div className="expense-credit-preview"><span>Flying Blue remaining</span><strong className={data.credit - preview.amount < 0 ? 'negative-text' : ''}>{money(data.credit - preview.amount)}</strong></div>}
          {spendingWarning && <div className="expense-warning" role="status"><AlertTriangle size={18}/><p>Over budget by {money(Math.abs(preview.after))}. You can still save; this shortfall reduces next month’s allowance.</p></div>}
          {category?.isTarget && preview.valid && preview.after < 0 && <p className="target-achieved">{money(Math.abs(preview.after))} above target. This extra won’t reduce next month’s target.</p>}
        </aside>
      </div>
      {error && <div role="alert" className="notice error">{error}</div>}
      <div className="budget-save-bar"><button className="primary-button" disabled={busy} type="submit">{busy ? 'Saving expense…' : category?.isTarget ? 'Save contribution' : spendingWarning ? 'Save expense anyway' : 'Save expense'}</button></div>
    </fieldset>
  </form>;
}
