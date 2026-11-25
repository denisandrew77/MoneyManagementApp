import { describe,it,expect } from 'vitest';
import { repaymentSchedule } from '../src/lib/loans';
describe('Category loan schedule preview',()=>{
  it('starts in the next month, including across year boundaries',()=>{
    expect(repaymentSchedule(600,3,'2026-12-01')).toEqual([{month:'2027-01-01',amount:200},{month:'2027-02-01',amount:200},{month:'2027-03-01',amount:200}]);
  });
  it('splits in cents and preserves the entire principal',()=>{
    const schedule=repaymentSchedule(100,3,'2026-11-01');
    expect(schedule.map(row=>row.amount)).toEqual([33.34,33.33,33.33]);
    expect(schedule.reduce((sum,row)=>sum+Math.round(row.amount*100),0)).toBe(10000);
  });
  it('rejects invalid terms and sub-cent installments',()=>{
    for(const months of [0,61,2.5,NaN])expect(repaymentSchedule(600,months,'2026-11-01')).toEqual([]);
    expect(repaymentSchedule(.01,2,'2026-11-01')).toEqual([]);
    expect(repaymentSchedule(.01,1,'2026-11-01')[0].amount).toBe(.01);
  });
});
