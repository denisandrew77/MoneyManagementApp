import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useAuth } from './AuthProvider';
import { useAppUpdates } from './AppUpdates';
import { currentMonth, money } from '../lib/format';
import { loadYearlyStats } from '../lib/yearlyStats';

export function YearlyStatsDialog({ categories, initialCategoryId, onClose }: {
  categories: { id: string; name: string }[];
  initialCategoryId: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { session } = useAuth();
  const { setUpdateBlocked } = useAppUpdates();
  const [categoryId, setCategoryId] = useState(initialCategoryId || categories[0]?.id || '');
  const month = currentMonth();
  const year = Number(month.slice(0, 4));
  const stats = useQuery({
    queryKey: ['dashboard', 'yearly-stats', session?.user.id, month, categoryId],
    queryFn: () => loadYearlyStats(categoryId, month),
    enabled: !!categoryId,
  });
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    setUpdateBlocked(true);
    return () => { element?.close(); setUpdateBlocked(false); };
  }, [setUpdateBlocked]);
  return <dialog ref={dialog} className="transaction-dialog yearly-stats-dialog" data-no-pull-refresh aria-labelledby="yearly-stats-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="dialog-heading"><h2 id="yearly-stats-title">Yearly stats · {year}</h2><button type="button" aria-label="Close" onClick={onClose}><X size={20}/></button></div>
    <label className="field-label" htmlFor="yearly-stats-category">Category</label><select id="yearly-stats-category" className="text-input" value={categoryId} onChange={event => setCategoryId(event.target.value)} disabled={!categories.length}>{!categories.length && <option value="">No categories yet</option>}{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select>
    <div aria-live="polite" aria-busy={stats.isFetching}>
      {!categoryId ? <p className="dialog-note">Set up a category to see its yearly totals.</p> : stats.isPending ? <p className="dialog-note" role="status">Loading yearly stats…</p> : stats.isError ? <div className="notice error" role="alert"><p>{stats.error.message}</p><button type="button" className="text-button" onClick={() => stats.refetch()}>Try again</button></div> : <>
        <dl className="yearly-stats-values"><div><dt>Total available this year</dt><dd className="yearly-budget-content"><div><span>{money(stats.data.available)}</span><p className="yearly-spent-amount">Spent this year <strong>{money(stats.data.spent)}</strong></p></div><SpendingCircle percentage={stats.data.spentPercentage}/></dd></div><div><dt>Remaining this year</dt><dd className={stats.data.remaining < 0 ? 'negative-text' : ''}>{money(stats.data.remaining)}</dd></div><div><dt>Total loaned this year</dt><dd>{money(stats.data.loaned)}</dd></div></dl>
      </>}
    </div>
    <div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose}>Done</button></div>
  </dialog>;
}

function SpendingCircle({ percentage }: { percentage: number | null }) {
  const label = percentage === null ? '—' : `${new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 }).format(percentage)}%`;
  const progress = Math.min(100, Math.max(0, percentage ?? 0));
  return <span className={`yearly-spending-circle${percentage !== null && percentage > 100 ? ' over-budget' : ''}`} role="img" aria-label={percentage === null ? 'Spending percentage unavailable: no budget allocated' : `${label} of allocated budget spent`}>
    <svg viewBox="0 0 100 100" aria-hidden="true"><circle className="spending-circle-track" cx="50" cy="50" r="42"/><circle className="spending-circle-value" cx="50" cy="50" r="42" pathLength="100" strokeDasharray={`${progress} 100`} transform="rotate(-90 50 50)"/></svg>
    <span aria-hidden="true"><strong>{label}</strong><small>spent</small></span>
  </span>;
}
