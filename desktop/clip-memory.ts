import { priorityGame } from './clip-quality.js';
import type { ClipCandidate } from '../packages/contracts/src/capture.js';
export type FrameReading={at:number;text:string};
export function adEvidence(frames:FrameReading[],duration:number) {
  // Explicit break-screen language only: a game HUD saying "ad" is not evidence.
  const markers=[/commercial\s+break/i,/ad(?:vertisement)?s?\s+(?:in\s+progress|break)/i,/stream\s+(?:will\s+)?resumes?\s+(?:after|shortly)/i,/(?:back|return)\s+after\s+(?:these\s+)?(?:ads|messages)/i,/support\s+(?:the|this)\s+stream(?:er)?\s+by\s+watching/i];
  const hits=frames.filter(f=>Number.isFinite(f.at)&&f.at>=0&&f.at<=duration&&markers.some(pattern=>pattern.test(f.text.replace(/\s+/g,' '))));
  return {status:hits.length?'possible_ad' as const:'no_marker' as const,checked_at:new Date().toISOString(),sampled:frames.length,ranges:hits.map(f=>({start:f.at,end:Math.min(duration,f.at+5)})),reason:hits.length?'Visible commercial-break text found.':'No break-screen text found in sampled frames.'};
}
const stop=new Set('about after again against also because before being could doing every from going have here into just like more much really right should some something still than that them then there these they thing think this those through very want well were what when where which while will with would your you know yeah okay good bad'.split(' '));
export function clipTopics(clip:ClipCandidate):string[] {
  const text=`${clip.title??''} ${clip.notes??''} ${clip.transcript.map(s=>s.text).join(' ')}`.toLowerCase();
  return [...new Set((text.match(/[a-z]{4,}/g)??[]).filter(t=>!stop.has(t)))].slice(0,150);
}
export function relatedClips(selected:ClipCandidate,clips:ClipCandidate[]) {
  const words=new Set(clipTopics(selected));
  return clips.filter(c=>c.id!==selected.id&&c.streamer===selected.streamer&&c.status==='ready'&&c.ad_override!=='ad'&&!(c.ad_override!=='content'&&c.visual_scan?.status==='possible_ad')).map(clip=>({clip,shared:clipTopics(clip).filter(w=>words.has(w))})).filter(r=>r.shared.length>=2).sort((a,b)=>b.shared.length-a.shared.length || Math.abs(Date.parse(a.clip.created_at)-Date.parse(selected.created_at))-Math.abs(Date.parse(b.clip.created_at)-Date.parse(selected.created_at))).slice(0,5);
}
export const isAd=(clip:ClipCandidate)=>clip.ad_override==='ad'||clip.ad_override!=='content'&&clip.visual_scan?.status==='possible_ad'&&!priorityGame(clip.game||clip.game_guess);
