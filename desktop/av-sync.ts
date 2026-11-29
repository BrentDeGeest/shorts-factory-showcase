// Clips captured before 0.65.0 were joined from 2-second stream pieces with a small hole (≈15–50 ms) at every join, in
// the picture and the sound alike. The picture holds a frame over a hole, but the sound plays straight through, so it
// ran ahead of the picture by up to 2% (1.2 s after a minute). A cut from such a clip closes the holes in the picture
// too: the sound and the subtitles (timed on that sound) then line up again.
import { runMedia } from './capture-process.js';

export type Hole={at:number;gap:number};
export type SyncCut={input:number;expr?:string;removed:number};
const MIN=0.004;

/** Holes in the sound: where a frame starts later than the last one ended. Reads ffprobe's compact output of
 *  frame=pts_time,nb_samples with stream=sample_rate (on a line of its own, after the frames). */
export function parseHoles(text:string){
  const rows=text.split(/\r?\n/).map(line=>Object.fromEntries(line.split('|').map(kv=>kv.split('=') as [string,string])));
  const stream=Number(rows.find(r=>r.sample_rate&&r.pts_time===undefined)?.sample_rate);
  const holes:Hole[]=[];let end:number|undefined;
  for(const f of rows){
    const pts=Number(f.pts_time),n=Number(f.nb_samples),rate=Number(f.sample_rate??stream);
    if(!Number.isFinite(pts)||!(n>0)||!(rate>0))continue;
    if(end!==undefined&&pts-end>MIN)holes.push({at:end,gap:pts-end});
    end=pts+n/rate;
  }
  return holes;
}
export async function audioHoles(ffprobe:string,file:string,from:number,to:number,signal?:AbortSignal){
  try{const out=await runMedia(ffprobe,['-v','error','-select_streams','a:0','-read_intervals',`${Math.max(0,from-1)}%${to+1}`,'-show_entries','frame=pts_time,nb_samples:stream=sample_rate','-of','compact=p=0',file],{signal,timeout:60000,maxOutput:8_000_000});return parseHoles(out.stdout);}
  catch(error){if(signal?.aborted)throw error;return [];}
}
/** For a cut of `length` seconds from `start`: how much source to read so the cut keeps its length once the holes are
 *  closed, and the setpts expression that closes them in the picture (relative to the cut's first frame). */
export function syncCut(holes:Hole[],start:number,length:number):SyncCut{
  let input=length;const used:Hole[]=[];
  for(const h of [...holes].sort((a,b)=>a.at-b.at)){if(h.at<=start+0.001)continue;if(h.at>=start+input)break;used.push(h);input+=h.gap;}
  const removed=used.reduce((s,h)=>s+h.gap,0);
  if(removed<0.02)return {input:length,removed:0};
  const terms=used.map(h=>`gte(T-STARTT\\,${(h.at-start+h.gap/2).toFixed(4)})*${h.gap.toFixed(4)}`).join('+');
  return {input:Math.round(input*1000)/1000,expr:`setpts=PTS-STARTPTS-(${terms})/TB`,removed};
}
export async function cutFor(ffprobe:string,file:string,start:number,length:number,signal?:AbortSignal){
  return syncCut(await audioHoles(ffprobe,file,start,start+length*1.05+1,signal),start,length);
}
/** The picture of input 0 with the holes closed, for a filter graph that reads `[0:v]` (a graph without it is left
 *  as it is: there is nothing to close). */
export function closeHoles(filter:string,cut:SyncCut){return cut.expr&&filter.includes('[0:v]')?`[0:v]${cut.expr}[synced];${filter.replace(/\[0:v\]/g,'[synced]')}`:filter;}
/** How long the finished cut really is. Closing the holes takes `removed` seconds out of picture and sound alike, and
 *  syncCut reads that much extra footage to make up for it. When the cut runs to the end of the clip there is no extra
 *  footage, so the cut is that much shorter (26 Nov 2026: a Short came out 0.76 s short and its render was rejected).
 *  It ends where the footage ends; no frozen frame or silence is added. */
export function cutLength(length:number,available:number,cut:SyncCut){
  return Number.isFinite(available)&&available>0?Math.max(0,Math.min(length,available-cut.removed)):length;
}
