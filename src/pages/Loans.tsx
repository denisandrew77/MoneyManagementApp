import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, X } from 'lucide-react';
import { CategoryIcon } from '../components/CategoryIcon';
import { useAppUpdates } from '../components/AppUpdates';
import { useAuth } from '../components/AuthProvider';
import { changeCategoryLoan, loadCategoryLoans, loadLoanSchedule, monthLabel, type CategoryLoan } from '../lib/loans';
import { currentMonth, money } from '../lib/format';
export function Loans(){
  const {session}=useAuth();
  const queryClient=useQueryClient();
  const [page,setPage]=useState(0);
  const [selected,setSelected]=useState<CategoryLoan|null>(null);
  const [message,setMessage]=useState<string|null>(null);
  const query=useQuery({queryKey:['loans',session?.user.id,page,currentMonth()],queryFn:()=>loadCategoryLoans(page)});
  function complete(text:string){setSelected(null);setMessage(text);void queryClient.invalidateQueries({queryKey:['loans']});void queryClient.invalidateQueries({queryKey:['loan-schedule']});void queryClient.invalidateQueries({queryKey:['dashboard']});}
  return <main className="dashboard history-page"><Link to="/history" className="back-link"><ArrowLeft size={16}/> Back to transactions</Link><div className="page-heading"><div><span className="eyebrow muted">BUDGET ADJUSTMENTS</span><h1>Category loans<span className="wave">.</span></h1></div></div>
    {message&&<div role="status" className="save-success"><Check size={17}/>{message}</div>}
    {query.isPending?<div className="empty-panel" role="status">Loading loans…</div>:query.isError&&!query.data?<div className="empty-panel"><p role="alert">{query.error.message}</p><button type="button" className="primary-button" onClick={()=>query.refetch()}>Try again</button></div>:<section className="white-panel history-results">
      <div className="section-heading"><h2>{query.data.count} loan{query.data.count===1?'':'s'}</h2></div>
      {query.isError&&<div className="notice error" role="alert">Could not refresh. Showing previously loaded records.</div>}
      {!query.data.rows.length?<div className="empty-state"><h3>No category loans.</h3><p>A negative category on the overview offers a “Take a loan” action.</p></div>:<ul className="transaction-list">{query.data.rows.map(loan=><li className="transaction-item" key={loan.id}><span className="transaction-icon"><CategoryIcon name={loan.category_icon} size={21}/></span><div className="transaction-details"><div className="transaction-topline"><strong>{loan.category_name}</strong><strong>{money(loan.principal)}</strong></div><p>{monthLabel(loan.loan_month)} · {loan.repayment_months} month{loan.repayment_months===1?'':'s'} · {loan.cancelled_at?'Cancelled':loan.remaining_amount===0?'Repaid':'Active'}</p>{!loan.cancelled_at&&<p>{money(loan.remaining_amount)} remaining · {money(loan.deducted_amount)} deducted</p>}<div className="transaction-actions"><button type="button" onClick={()=>{setMessage(null);setSelected(loan);}}>View schedule & options →</button></div></div></li>)}</ul>}
      {query.data.count>20&&<div className="history-pagination"><button type="button" disabled={page===0||query.isFetching} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page+1} of {Math.ceil(query.data.count/20)}</span><button type="button" disabled={(page+1)*20>=query.data.count||query.isFetching} onClick={()=>setPage(p=>p+1)}>Next</button></div>}
    </section>}
    {selected&&<LoanDetails loan={selected} onClose={()=>setSelected(null)} onComplete={complete}/>}
  </main>;
}
function LoanDetails({loan,onClose,onComplete}:{loan:CategoryLoan;onClose:()=>void;onComplete:(text:string)=>void}){
  const {session}=useAuth();
  const {setUpdateBlocked}=useAppUpdates();
  const dialog=useRef<HTMLDialogElement>(null);
  const query=useQuery({queryKey:['loan-schedule',session?.user.id,loan.id],queryFn:()=>loadLoanSchedule(loan.id)});
  const [action,setAction]=useState<'cancel'|'repay'|null>(null);
  const [busy,setBusy]=useState(false);
  const saving=useRef(false);
  const [error,setError]=useState<string|null>(null);
  useEffect(()=>{const el=dialog.current;el?.showModal();setUpdateBlocked(true);return()=>{el?.close();setUpdateBlocked(false);};},[setUpdateBlocked]);
  function close(){if(!saving.current)onClose();}
  async function apply(){if(!action||saving.current)return;saving.current=true;setBusy(true);setError(null);try{await changeCategoryLoan(loan.id,action);onComplete(action==='cancel'?'Loan cancelled. The category budget was recalculated.':'Remaining loan deducted from this month. Future repayments removed.');}catch(err){setError(err instanceof Error?err.message:'Could not update the loan.');}finally{saving.current=false;setBusy(false);}}
  return <dialog ref={dialog} className="transaction-dialog" data-no-pull-refresh aria-labelledby="loan-details-title" onCancel={event=>{event.preventDefault();close();}}><div className="dialog-heading"><h2 id="loan-details-title">{loan.category_name} loan</h2><button type="button" aria-label="Close" onClick={close} disabled={busy}><X size={20}/></button></div><p className="dialog-context">{money(loan.principal)} · created {monthLabel(loan.loan_month)}</p>
    {query.isPending?<p className="dialog-note" role="status">Loading schedule…</p>:query.isError?<div className="notice error" role="alert">{query.error.message}<button type="button" className="text-button" onClick={()=>query.refetch()}>Try again</button></div>:<ol className="loan-installments">{query.data.map(item=><li key={item.id}><div><span>{monthLabel(item.month)}</span><small>{loan.cancelled_at?'Cancelled':item.voided_at?'Replaced by early repayment':item.kind==='early_repayment'?'Early repayment':item.month<=currentMonth()?'Applied':'Scheduled'}</small></div><strong className={loan.cancelled_at||item.voided_at?'voided-installment':''}>−{money(item.amount)}</strong></li>)}</ol>}
    {action?<div className="loan-confirm-action"><p>{action==='cancel'?`Cancel this loan? Its ${money(loan.principal)} budget adjustment and future repayments will be removed. The original shortfall will return.`:`Deduct the remaining ${money(loan.remaining_amount)} from ${loan.category_name} this month? All future repayments will be removed. This can make the category negative.`}</p><div className="dialog-actions"><button type="button" className="secondary-button" disabled={busy} onClick={()=>setAction(null)}>Go back</button><button type="button" className={action==='cancel'?'danger-button':'primary-button'} disabled={busy} onClick={apply}>{busy?'Saving…':action==='cancel'?'Cancel loan':'Repay remaining now'}</button></div></div>:!loan.cancelled_at&&loan.remaining_amount>0&&<div className="loan-options">{loan.first_repayment_month>currentMonth()&&<button type="button" className="secondary-button" onClick={()=>setAction('cancel')}>Cancel loan</button>}<button type="button" className="primary-button" onClick={()=>setAction('repay')}>Repay early</button></div>}
    {error&&<div className="notice error" role="alert">{error}</div>}
  </dialog>;
}
