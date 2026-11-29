import type { CaptureSettings, SpeechSegment } from '../packages/contracts/src/capture.js';
// 0.42.0: longer clips by default (more room for the suggested cut); the old default moves up by itself.
export const defaultCaptureSettings:CaptureSettings={pre_seconds:30,length_seconds:120,offset_seconds:0,automatic:true};
export const oldDefaultCapture={pre_seconds:15,length_seconds:60};
export function captureSettings(input:unknown):CaptureSettings {
  const v=input as CaptureSettings;
  if(!v || !Number.isInteger(v.pre_seconds)||v.pre_seconds<5||v.pre_seconds>60 || !Number.isInteger(v.length_seconds)||v.length_seconds<30||v.length_seconds>180 || v.length_seconds<v.pre_seconds+10 || !Number.isInteger(v.offset_seconds)||Math.abs(v.offset_seconds)>30 || typeof v.automatic!=='boolean')throw new Error('Choose a lead-in of 5–60 seconds, a length of 30–180 seconds and an offset between −30 and 30.');
  return {...v};
}
export function eventWindow(at:number,s:CaptureSettings){const event=at+s.offset_seconds*1000;return {start:event-s.pre_seconds*1000,end:event+(s.length_seconds-s.pre_seconds)*1000,event};}
export function mergeWindow(a:{start:number;end:number},b:{start:number;end:number}) {
  const start=Math.min(a.start,b.start),end=Math.max(a.end,b.end);
  return b.start<=a.end && a.start<=b.end && end-start<=120000?{start,end}:null;
}
export type VideoSegment={name:string;start:number;end:number};
export function coveringSegments(segments:VideoSegment[],start:number,end:number) {
  const selected=segments.filter(s=>s.end>start && s.start<end);
  if(!selected.length || selected[0].start>start+.25 || selected.at(-1)!.end<end-.25 || selected.some((s,i)=>i>0 && s.start-selected[i-1].end>.25))throw new Error('The stream had a gap. This candidate could not be saved in full.');
  return selected;
}
export function speechTrim(segments:SpeechSegment[],event:number,duration:number) {
  const usable=segments.filter(s=>Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.start>=0&&s.end>s.start&&s.end<=duration+.5&&s.text.trim()&&!/^\s*[\[(].*[\])]\s*$/.test(s.text));
  // Keep setup and aftermath; speech timestamps suggest boundaries, not gameplay semantics.
  const before=usable.filter(s=>s.start<=event && s.end>=event-18).at(0);
  const after=usable.find(s=>s.end>=event+12 && s.start<=event+30);
  if(!before || !after)return {start:0,end:duration,confident:false};
  return {start:Math.max(0,Math.min(event-5,before.start-1)),end:Math.min(duration,Math.max(event+10,after.end+.7)),confident:true};
}
