// The posting schedule: approved Shorts go up as scheduled YouTube videos, `per_day` a day, spread by themselves over the
// posting hours (`from`–`to`, which may run past midnight, e.g. 10:00–02:00, local time). What is left of today's posting
// hours is split into as many even slots as today still has room for; each approved Short takes the first free slot, so
// they go out evenly over the rest of today, then the next days.
export type PostingPlan={on:boolean;per_day:number;from:string;to:string};
export type AutoShorts={on:boolean;min:number;per_day:number};
export const defaultPlan:PostingPlan={on:false,per_day:6,from:'10:00',to:'02:00'};
export const defaultAuto:AutoShorts={on:false,min:80,per_day:20};
// Facebook page and Instagram Reels follow the YouTube schedule (desktop/meta-posting.ts).
export type MetaPlan={on:boolean;facebook:boolean;instagram:boolean};
export const defaultMeta:MetaPlan={on:false,facebook:true,instagram:true};
export function checkMeta(input:unknown):MetaPlan{
  const v=input as MetaPlan;
  if(!v||typeof v.on!=='boolean'||typeof v.facebook!=='boolean'||typeof v.instagram!=='boolean')throw new Error('Choose where to post.');
  return {on:v.on,facebook:v.facebook,instagram:v.instagram};
}
const clock=/^([01]\d|2[0-3]):([0-5]\d)$/;
export function checkPlan(input:unknown):PostingPlan{
  const v=input as PostingPlan&{every?:number};
  // Saved by 0.58–0.61 as an interval: turned into about the same number a day.
  const per=Number.isInteger(v?.per_day)?v.per_day:Number.isFinite(v?.every)?Math.max(1,Math.min(20,Math.round(16*60/v.every!))):NaN;
  if(!v||typeof v.on!=='boolean'||!Number.isInteger(per)||per<1||per>20||!clock.test(v.from)||!clock.test(v.to)||v.from===v.to)throw new Error('Choose how many Shorts a day and between which times.');
  return {on:v.on,per_day:per,from:v.from,to:v.to};
}
export function checkAuto(input:unknown):AutoShorts{
  const v=input as AutoShorts;
  if(!v||typeof v.on!=='boolean'||![70,75,80,85,90,95].includes(v.min)||![5,10,20,40].includes(v.per_day))throw new Error('Choose a score and a daily limit.');
  return {on:v.on,min:v.min,per_day:v.per_day};
}
const minutes=(t:string)=>{const m=clock.exec(t)!;return Number(m[1])*60+Number(m[2]);};
// The posting hours that start on the given day (they may end the next morning).
function windowOf(plan:PostingPlan,day:Date){const from=minutes(plan.from),to=minutes(plan.to),start=new Date(day);start.setHours(0,from,0,0);return {start:start.getTime(),end:start.getTime()+((to-from+1440)%1440)*60*1000};}
// The time for the next Short: at least `lead` ms from now, in the first posting day that still has room. Looks 14 days ahead.
export function nextSlot(plan:PostingPlan,taken:number[],now:number,lead=15*60*1000):number|undefined{
  const day=new Date(now);day.setHours(0,0,0,0);
  for(let d=-1;d<15;d++){
    const date=new Date(day);date.setDate(date.getDate()+d);const w=windowOf(plan,date),from=Math.max(w.start,now+lead);
    if(w.end<=from)continue;
    const inDay=taken.filter(t=>t>=w.start&&t<=w.end);if(inDay.length>=plan.per_day)continue;
    // Today's share follows how much of the posting hours is left (10 a day with a quarter of the day left: 3 more today),
    // never more than the day's room; those are spread evenly over the rest of the posting hours.
    const share=Math.max(1,Math.round(plan.per_day*(w.end-from)/(w.end-w.start))),room=Math.min(share,plan.per_day-inDay.filter(t=>t<from).length),step=(w.end-from)/room;
    if(inDay.filter(t=>t>=from).length>=room)continue;
    for(let i=0;i<room;i++){const at=Math.round((from+step*(i+.5))/60000)*60000;if(!inDay.some(t=>Math.abs(t-at)<step/2))return at;}
  }
  return undefined;
}
