// The clip clean-up (owner's rules, 27 Nov 2026), run once a day after the YouTube views are read:
// - A posted clip (a Short of it on YouTube, Public for 7+ days): under 10 views and a score under 95 → it goes, with its
//   Short project (the YouTube video stays online). 100+ views → a keeper, marked "proven" to be uploaded again elsewhere.
// - A clip that was never posted: older than 14 days and a score under 85 → it goes.
// - Never: favourites, kept/restored clips, clips with a title, notes, a saved cut or a review the owner gave, clips in a
//   sequence, clips with a Short that is not on YouTube yet, and anything still being saved.
// "Goes" means the 7-day bin, where it can be restored; only after that is it deleted. Score: the speech score or the
// chat reaction, whichever is higher.
import type { ClipCandidate } from '../packages/contracts/src/capture.js';
import type { ShortProject } from '../packages/contracts/src/shorts.js';

export const cleanupRules={postedDays:7,lowViews:10,keepScore:95,provenViews:100,unpostedDays:14,unpostedScore:85};
export type CleanupStep={clip:string;action:'bin'|'proven';reason:string;shorts:string[];views?:number};
const day=24*3600e3;
export const scoreOf=(c:Pick<ClipCandidate,'insight'|'chat_score'>)=>Math.max(c.insight?.speech_score??0,c.chat_score??0);

export function cleanupPlan(clips:ClipCandidate[],shorts:ShortProject[],options:{now?:number;inStory?(id:string):boolean}={}):CleanupStep[]{
  const now=options.now??Date.now(),r=cleanupRules,out:CleanupStep[]=[];
  const byClip=new Map<string,ShortProject[]>();
  for(const p of shorts)if(p.source.kind==='clip')byClip.set(p.source.id,[...(byClip.get(p.source.id)??[]),p]);
  for(const c of clips){
    if(c.bin||c.status!=='ready')continue;
    const mine=byClip.get(c.id)??[],score=scoreOf(c);
    const touched=c.favorite||c.keep||!!c.title?.trim()||!!c.notes?.trim()||!!c.edited_version||(c.review!==undefined&&c.review!=='new'&&c.review!=='dismissed')||!!options.inStory?.(c.id);
    if(mine.length){
      const posted=mine.filter(p=>p.upload?.state==='done'&&p.upload.video_id&&p.views);
      const best=Math.max(-1,...posted.map(p=>p.views!.count));
      if(best>=r.provenViews){if(!c.proven||c.proven.views!==best)out.push({clip:c.id,action:'proven',reason:`${best} views on YouTube.`,shorts:posted.map(p=>p.id),views:best});continue;}
      if(touched)continue;
      // Every Short of this clip must be on YouTube, Public, for long enough; one still being worked on keeps the clip.
      const old=(p:ShortProject)=>{const at=Date.parse(p.views?.published_at??p.upload?.publish_at??p.upload?.finished_at??'');return Number.isFinite(at)&&now-at>=r.postedDays*day;};
      if(posted.length!==mine.length||!posted.every(p=>p.views!.privacy==='public'&&old(p)))continue;
      if(best<r.lowViews&&score<r.keepScore)out.push({clip:c.id,action:'bin',reason:`Posted ${r.postedDays}+ days ago: ${best} view${best===1?'':'s'} and score ${score} (under ${r.lowViews} views and under ${r.keepScore}).`,shorts:mine.map(p=>p.id),views:best});
      continue;
    }
    if(touched)continue;
    const age=now-Date.parse(c.created_at);
    if(Number.isFinite(age)&&age>=r.unpostedDays*day&&score<r.unpostedScore)out.push({clip:c.id,action:'bin',reason:`Not posted after ${r.unpostedDays} days and score ${score} (under ${r.unpostedScore}).`,shorts:[]});
  }
  return out;
}
