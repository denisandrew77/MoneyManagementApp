import { describe,it,expect } from 'vitest';
import { categoryBalance } from '../src/lib/categoryBalances';
describe('Category target presentation',()=>{
  it('shows a positive extra amount for targets and retains negative spending balances',()=>{
    const target=categoryBalance(-100,true);expect(target.amount).toBe(100);expect(target.aboveTarget).toBe(true);expect(target.shortLabel).toContain('above target');
    expect(categoryBalance(-100,false).amount).toBe(-100);
  });
  it('distinguishes an unmet target from one exactly reached',()=>{
    expect(categoryBalance(100,true).caption).toContain('still to contribute');
    expect(categoryBalance(0,true).shortLabel).toBe('Target reached');
  });
});
