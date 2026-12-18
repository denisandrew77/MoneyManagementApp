import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, X } from 'lucide-react';
import { useAppUpdates } from './AppUpdates';
import { closePersonalDebt, saveDebtPerson, savePersonalDebt, type DebtPerson, type PersonalDebt } from '../lib/debts';
import { decimalUnits } from '../lib/budget';
import { money, todayInBucharest } from '../lib/format';

export type DebtAction = { kind: 'person' } | { kind: 'debt' } | { kind: 'close'; debt: PersonalDebt };
export function DebtDialog({ action, people, initialPersonId, onClose, onComplete }: {
  action: DebtAction; people: DebtPerson[]; initialPersonId: string; onClose: () => void; onComplete: (text: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  const requestId = useRef<string | null>(null);
  const { setUpdateBlocked } = useAppUpdates();
  const [name, setName] = useState('');
  const [personId, setPersonId] = useState(initialPersonId || people[0]?.id || '');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayInBucharest);
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = decimalUnits(amount, 2);
  const duplicateName = people.some(person => person.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase());
  const valid = action.kind === 'close' || (action.kind === 'person' ? name.trim().length > 0 && name.trim().length <= 80 && !duplicateName : people.some(person => person.id === personId) && cents !== null && cents > 0n && cents <= 99_999_999_999_999n && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= todayInBucharest() && description.trim().length <= 1000);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal(); setUpdateBlocked(true);
    return () => { element?.close(); setUpdateBlocked(false); };
  }, [setUpdateBlocked]);
  function close() { if (!saving.current) onClose(); }
  function changed() { setError(null); }
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!valid || saving.current) return;
    saving.current = true; setBusy(true); setError(null);
    try {
      if (action.kind === 'close') {
        await closePersonalDebt(action.debt.id);
        onComplete('Debt closed. It remains in your history.');
      } else {
        if (!globalThis.crypto?.randomUUID) throw new Error('Open the app over HTTPS or localhost to save securely.');
        requestId.current ??= crypto.randomUUID();
        if (action.kind === 'person') { await saveDebtPerson(requestId.current, name); onComplete(`${name.trim()} added. You can now add a debt for them.`); }
        else { await savePersonalDebt(requestId.current, personId, amount, date, description); onComplete('Debt added. Your totals have been updated.'); }
      }
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save. Please try again.'); }
    finally { saving.current = false; setBusy(false); }
  }
  const title = action.kind === 'person' ? 'Add a person' : action.kind === 'debt' ? 'Add debt' : 'Close debt';
  return <dialog ref={dialog} className="transaction-dialog debt-dialog" data-no-pull-refresh aria-labelledby="debt-dialog-title" onCancel={event => { event.preventDefault(); close(); }}>
    <div className="dialog-heading"><h2 id="debt-dialog-title">{title}</h2><button type="button" aria-label="Close" onClick={close} disabled={busy}><X size={20}/></button></div>
    <form onSubmit={submit} aria-busy={busy}><fieldset className="budget-fieldset" disabled={busy}>
      {action.kind === 'person' ? <><p className="dialog-context">Add someone who owes you money. You can record multiple debts for each person.</p><label className="field-label" htmlFor="debt-person-name">Name</label><input id="debt-person-name" className="text-input" value={name} onChange={event => { changed(); setName(event.target.value); }} maxLength={80} placeholder="Person’s name" autoFocus required/>{duplicateName && <p className="field-error">This person already exists. Choose them when adding a debt.</p>}</> : action.kind === 'debt' ? <>
        <label className="field-label" htmlFor="new-debt-person">Person</label><select id="new-debt-person" className="text-input" value={personId} onChange={event => { changed(); setPersonId(event.target.value); }} required>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select>
        <label className="field-label" htmlFor="new-debt-amount">Amount owed (lei)</label><input id="new-debt-amount" className="text-input" inputMode="decimal" value={amount} onChange={event => { changed(); setAmount(event.target.value); }} placeholder="0.00" autoFocus required/>
        <label className="field-label" htmlFor="new-debt-date">Debt date</label><input id="new-debt-date" className="text-input" type="date" max={todayInBucharest()} value={date} onChange={event => { changed(); setDate(event.target.value); }} required/>
        <label className="field-label" htmlFor="new-debt-description">Note (optional)</label><textarea id="new-debt-description" className="text-input" rows={3} value={description} onChange={event => { changed(); setDescription(event.target.value); }} maxLength={1000} placeholder="What was it for?"/>
      </> : <><p className="dialog-context">Mark this debt as fully settled?</p><div className="loan-preview"><div><span>{people.find(person => person.id === action.debt.person_id)?.name}</span><strong>{money(action.debt.amount)}</strong></div>{action.debt.description && <p className="dialog-note">{action.debt.description}</p>}</div><p className="dialog-note">This removes the amount from outstanding totals and keeps the closed debt in your list.</p></>}
      {error && <div role="alert" className="notice error">{error}</div>}
      <div className="dialog-actions"><button type="button" className="secondary-button" onClick={close}>Cancel</button><button type="submit" className="primary-button" disabled={!valid || busy}>{busy ? 'Saving…' : action.kind === 'person' ? 'Add person' : action.kind === 'debt' ? 'Save debt' : 'Close debt'}</button></div>
    </fieldset></form>
  </dialog>;
}

export function DebtDetails({ debt, personName, onClose, onSettle }: {
  debt: PersonalDebt; personName: string; onClose: () => void; onSettle: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { setUpdateBlocked } = useAppUpdates();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal(); setUpdateBlocked(true);
    return () => { element?.close(); setUpdateBlocked(false); };
  }, [setUpdateBlocked]);
  const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Bucharest' });
  return <dialog ref={dialog} className="transaction-dialog" data-no-pull-refresh aria-labelledby="debt-details-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="dialog-heading"><h2 id="debt-details-title">Debt details</h2><button type="button" aria-label="Close" onClick={onClose}><X size={20}/></button></div>
    <p className="dialog-context">{personName} · {debt.closed_at ? 'Closed' : 'Open'}</p>
    <dl className="history-record-details">
      <div><dt>Person</dt><dd>{personName}</dd></div>
      <div><dt>Amount</dt><dd>{money(debt.amount)}</dd></div>
      <div><dt>Date</dt><dd>{dateFormat.format(new Date(`${debt.date}T12:00:00Z`))}</dd></div>
      <div><dt>Status</dt><dd>{debt.closed_at ? 'Closed' : 'Open'}</dd></div>
      {debt.description && <div><dt>Note</dt><dd className="debt-details-note">{debt.description}</dd></div>}
      {debt.closed_at && <div><dt>Closed on</dt><dd>{dateFormat.format(new Date(debt.closed_at))}</dd></div>}
    </dl>
    {!debt.closed_at && <div className="history-record-actions"><button type="button" className="secondary-button" onClick={onSettle}><Check size={15}/>Close debt</button></div>}
  </dialog>;
}
