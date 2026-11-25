import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useAppUpdates } from './AppUpdates';
import { CategoryIcon } from './CategoryIcon';
import { createCategoryLoan, monthLabel, repaymentSchedule } from '../lib/loans';
import { currentMonth, money } from '../lib/format';
export interface LoanCategory { id:string;name:string;icon:string;remaining:number }
export function CategoryLoanDialog({category,onClose}:{category:LoanCategory;onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const queryClient=useQueryClient();
  const {setUpdateBlocked}=useAppUpdates();
  const principal=-category.remaining;
  const maxMonths=Math.min(60,Math.round(principal*100));
  const [months,setMonths]=useState(String(Math.min(3,maxMonths)));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const saving=useRef(false);
  const requestId=useRef<string|null>(null);
  const schedule=repaymentSchedule(principal,Number(months),currentMonth());
  useEffect(()=>{const el=dialog.current;el?.showModal();setUpdateBlocked(true);return()=>{el?.close();setUpdateBlocked(false);};},[setUpdateBlocked]);
  function close(){if(!saving.current)onClose();}
  async function submit(event:FormEvent){
    event.preventDefault();if(!schedule.length||saving.current)return;
    saving.current=true;setBusy(true);setError(null);
    try{
      if(!globalThis.crypto?.randomUUID)throw new Error('Open the app over HTTPS or localhost to save securely.');
      requestId.current??=crypto.randomUUID();
      await createCategoryLoan(requestId.current,category.id,Number(months),category.remaining);
      void queryClient.invalidateQueries({queryKey:['dashboard']});
      void queryClient.invalidateQueries({queryKey:['loans']});
      onClose();
    }catch(err){setError(err instanceof Error?err.message:'Could not create the loan. Please try again.');}
    finally{saving.current=false;setBusy(false);}
  }
  return <dialog ref={dialog} className="transaction-dialog category-loan-dialog" data-no-pull-refresh aria-labelledby="loan-dialog-title" onCancel={event=>{event.preventDefault();close();}}>
    <div className="dialog-heading"><h2 id="loan-dialog-title">Take a category loan</h2><button type="button" onClick={close} disabled={busy} aria-label="Close"><X size={20}/></button></div>
    <p className="dialog-context category-caption"><CategoryIcon name={category.icon}/>{category.name}</p>
    <form onSubmit={submit} aria-busy={busy}><fieldset className="budget-fieldset" disabled={busy}>
      <div className="loan-preview"><div><span>Current shortfall</span><strong>{money(principal)}</strong></div><div><span>This month after adjustment</span><strong>{money(0)}</strong></div></div>
      <label className="field-label" htmlFor="loan-months">Spread over how many months?</label><input className="text-input" id="loan-months" type="number" inputMode="numeric" min={1} max={maxMonths} step={1} value={months} onChange={event=>{setMonths(event.target.value);setError(null);}} required/>
      {schedule.length>0?<><p className="loan-repayment-preview"><strong>{money(schedule[0].amount)}{schedule.some(item=>item.amount!==schedule[0].amount)?` – ${money(schedule[schedule.length-1].amount)}`:''}</strong> deducted each month, starting {monthLabel(schedule[0].month)}.</p><details className="loan-schedule-preview"><summary>View repayment schedule</summary><ol>{schedule.map(item=><li key={item.month}><span>{monthLabel(item.month)}</span><strong>−{money(item.amount)}</strong></li>)}</ol></details></>:<p className="field-error">Choose a whole number from 1 to {maxMonths}.</p>}
      <p className="dialog-note">The full shortfall is rescheduled, so it won’t also carry forward as debt. Repayments reduce this category’s budget automatically. Flying Blue credit stays the same.</p>
      {error&&<div className="notice error" role="alert">{error}</div>}
      <div className="dialog-actions"><button type="button" className="secondary-button" onClick={close}>Cancel</button><button className="primary-button" disabled={busy||!schedule.length} type="submit">{busy?'Saving…':'Adjust this month’s budget'}</button></div>
    </fieldset></form>
  </dialog>;
}
