import { money } from './format';
export function categoryBalance(remaining:number,isTarget:boolean) {
  if(!isTarget)return {amount:remaining,caption:'available this month',shortLabel:`${money(remaining)} left`,aboveTarget:false};
  if(remaining<0)return {amount:Math.abs(remaining),caption:'above this month’s target',shortLabel:`${money(Math.abs(remaining))} above target`,aboveTarget:true};
  if(remaining===0)return {amount:0,caption:'target reached',shortLabel:'Target reached',aboveTarget:false};
  return {amount:remaining,caption:'still to contribute this month',shortLabel:`${money(remaining)} to go`,aboveTarget:false};
}
