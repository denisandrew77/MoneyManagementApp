import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Plus, Search, UserPlus, Users } from 'lucide-react';
import { useAuth } from '../components/AuthProvider';
import { DebtDialog, type DebtAction } from '../components/DebtDialog';
import { debtSummary, filterDebts, loadDebts, type DebtFilters } from '../lib/debts';
import { money } from '../lib/format';

const PAGE_SIZE = 20;
export function Debts() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['personal-debts', session?.user.id], queryFn: loadDebts });
  const [action, setAction] = useState<DebtAction | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [filters, setFilters] = useState<DebtFilters>({ person: '', status: 'all', search: '' });
  const [page, setPage] = useState(0);
  const people = query.data?.people ?? [];
  const debts = query.data?.debts ?? [];
  const summary = debtSummary(people, debts);
  const filtered = filterDebts(debts, people, filters);
  const lastPage = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1);
  const currentPage = Math.min(page, lastPage);
  const visible = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const names = new Map(people.map(person => [person.id, person.name]));
  function filter(patch: Partial<DebtFilters>) { setFilters(current => ({ ...current, ...patch })); setPage(0); }
  function open(next: DebtAction) { setMessage(null); setAction(next); }
  function completed(text: string) {
    setAction(null); setMessage(text);
    void queryClient.invalidateQueries({ queryKey: ['personal-debts'] }).catch(() => {});
  }
  const ready = !!query.data;
  return <main className="dashboard debts-page">
    <Link to="/settings" className="settings-back-link"><ArrowLeft size={16}/>Settings</Link>
    <div className="page-heading debt-page-heading"><div><h1>People & debts<span className="wave">.</span></h1></div><div className="debt-header-actions"><button type="button" className="secondary-button" disabled={!ready} onClick={() => open({ kind: 'person' })}><UserPlus size={16}/>Add person</button><button type="button" className="primary-button" disabled={!ready || !people.length} onClick={() => open({ kind: 'debt' })}><Plus size={17}/>Add debt</button></div></div>
    {message && <div className="save-success" role="status"><Check size={17}/>{message}</div>}
    {query.isPending ? <div className="empty-panel" role="status">Loading people and debts…</div> : query.isError && !query.data ? <div className="empty-panel"><h2>We couldn’t load your debts.</h2><p role="alert">{query.error.message}</p><button type="button" className="primary-button" onClick={() => query.refetch()}>Try again</button></div> : <>
      {query.isError && <div className="notice error" role="alert">Could not refresh. Showing previously loaded debts. <button type="button" className="text-button" onClick={() => query.refetch()}>Retry</button></div>}
      <section className="debt-summary-grid" aria-label="Debt totals"><div className="debt-total-card"><span className="eyebrow">TOTAL OWED TO YOU</span><strong>{money(summary.outstanding)}</strong><span>Across all people · open debts only</span></div><div className="white-panel debt-summary-card"><Users size={20}/><strong>{summary.peopleOwing}</strong><span>People owing you</span></div><div className="white-panel debt-summary-card"><span className="debt-open-symbol"><Plus size={20}/></span><strong>{summary.openCount}</strong><span>Open debts</span></div></section>
      <section className="debt-people-section" aria-labelledby="debt-people-title"><div className="section-heading"><h2 id="debt-people-title">People <span className="debt-section-count">{people.length}</span></h2><button type="button" className="text-button" onClick={() => open({ kind: 'person' })}>+ Add person</button></div>
        {!people.length ? <div className="white-panel empty-state"><Users size={28}/><h3>Who owes you?</h3><p>Add a person, then record the amounts they owe you.</p><button type="button" className="primary-button" onClick={() => open({ kind: 'person' })}>Add your first person</button></div> : <div className="debt-people-list">{summary.people.map(person => <button type="button" key={person.id} className="debt-person-card" aria-pressed={filters.person === person.id} onClick={() => filter({ person: filters.person === person.id ? '' : person.id })}><span className="debt-person-avatar" aria-hidden="true">{Array.from(person.name)[0]?.toLocaleUpperCase()}</span><strong>{person.name}</strong><span className="debt-person-total">{money(person.outstanding)}</span><small>{person.openCount ? `${person.openCount} open debt${person.openCount === 1 ? '' : 's'}` : 'All settled'}</small></button>)}</div>}
      </section>
      <section className="white-panel debt-list-panel" aria-labelledby="debt-list-title"><div className="section-heading"><h2 id="debt-list-title">All debts</h2><span>{filtered.length} result{filtered.length === 1 ? '' : 's'}</span></div>
        <div className="debt-filters"><div><label className="field-label" htmlFor="debt-search">Search</label><div className="debt-search-input"><Search size={16}/><input id="debt-search" type="search" placeholder="Name or note" value={filters.search} onChange={event => filter({ search: event.target.value })}/></div></div><div><label className="field-label" htmlFor="debt-person-filter">Person</label><select id="debt-person-filter" className="text-input" value={filters.person} onChange={event => filter({ person: event.target.value })}><option value="">All people</option>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></div><div><label className="field-label" htmlFor="debt-status-filter">Status</label><select id="debt-status-filter" className="text-input" value={filters.status} onChange={event => filter({ status: event.target.value as DebtFilters['status'] })}><option value="all">All debts</option><option value="open">Open</option><option value="closed">Closed</option></select></div></div>
        {(filters.person || filters.status !== 'all' || filters.search) && <button type="button" className="text-button" onClick={() => filter({ person: '', status: 'all', search: '' })}>Clear filters</button>}
        {!filtered.length ? <div className="empty-state"><h3>{debts.length ? 'No debts match these filters.' : 'No debts recorded yet.'}</h3><p>{debts.length ? 'Try another person, status or search.' : people.length ? 'Choose Add debt to record what someone owes you.' : 'Start by adding a person above.'}</p></div> : <ul className="debt-record-list">{visible.map(debt => <li key={debt.id} className="debt-record"><div className="debt-record-copy"><strong>{names.get(debt.person_id) ?? 'Person'}</strong><p>{debt.description || 'No note'}</p><small>{debt.date}{debt.closed_at && ` · Closed ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Bucharest', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(debt.closed_at))}`}</small></div><div className="debt-record-amount"><strong>{money(debt.amount)}</strong><span className={`debt-status ${debt.closed_at ? 'closed' : ''}`}>{debt.closed_at ? 'Closed' : 'Open'}</span></div>{!debt.closed_at && <button type="button" className="secondary-button debt-close-button" onClick={() => open({ kind: 'close', debt })}><Check size={14}/>Close debt<span className="sr-only"> for {names.get(debt.person_id)}: {money(debt.amount)}</span></button>}</li>)}</ul>}
        {filtered.length > PAGE_SIZE && <div className="history-pagination"><button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button><span>Page {currentPage + 1} of {lastPage + 1}</span><button type="button" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>Next</button></div>}
      </section>
    </>}
    {action && <DebtDialog action={action} people={people} initialPersonId={filters.person} onClose={() => setAction(null)} onComplete={completed}/>}
  </main>;
}
