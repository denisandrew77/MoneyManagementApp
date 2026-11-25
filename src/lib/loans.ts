import { supabase } from './supabase';
export interface CategoryLoan { id:string; category_id:string; category_name:string; category_icon:string; principal:number; loan_month:string; repayment_months:number; first_repayment_month:string; remaining_amount:number; deducted_amount:number; cancelled_at:string|null }
export interface LoanInstallment { id:string; month:string; amount:number; kind:'scheduled'|'early_repayment'; voided_at:string|null }
export function repaymentSchedule(principal:number,months:number,loanMonth:string) {
  if (!Number.isInteger(months) || months<1 || months>60 || !Number.isFinite(principal) || principal<=0) return [];
  const cents=Math.round(principal*100);
  if (months>cents) return [];
  const base=Math.floor(cents/months), extra=cents-base*months;
  const [year,month]=loanMonth.split('-').map(Number);
  return Array.from({length:months},(_,index)=>({month:new Date(Date.UTC(year,month+index,1)).toISOString().slice(0,10),amount:(base+(index<extra?1:0))/100}));
}
export const monthLabel=(month:string)=>new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(`${month}T12:00:00Z`));
function fail(error:{code?:string;message:string}):never {
  if (['PGRST202','PGRST205','42P01'].includes(error.code??'')) throw new Error('Loan setup is missing. Run supabase/migrations/008_category_loans.sql in Supabase SQL Editor.');
  throw new Error(error.message);
}
export async function createCategoryLoan(id:string,categoryId:string,months:number,remaining:number) {
  const {error}=await supabase!.rpc('create_category_loan',{p_id:id,p_category_id:categoryId,p_months:months,p_expected_remaining:remaining});
  if(error) fail(error);
}
export async function loadCategoryLoans(page:number) {
  const {data,error,count}=await supabase!.from('category_loan_summary').select('*',{count:'exact'}).order('created_at',{ascending:false}).order('id').range(page*20,page*20+19);
  if(error) fail(error);
  return {count:count??0,rows:(data??[]).map(row=>({...row,principal:Number(row.principal),remaining_amount:Number(row.remaining_amount),deducted_amount:Number(row.deducted_amount)})) as CategoryLoan[]};
}
export async function loadLoanSchedule(id:string) {
  const {data,error}=await supabase!.from('category_loan_installments').select('id,month,amount,kind,voided_at').eq('loan_id',id).order('month').order('kind');
  if(error) fail(error);
  return (data??[]).map(row=>({...row,amount:Number(row.amount)})) as LoanInstallment[];
}
export async function changeCategoryLoan(id:string,action:'cancel'|'repay') {
  const {error}=await supabase!.rpc(action==='cancel'?'cancel_category_loan':'repay_category_loan',{p_id:id});
  if(error) fail(error);
}
