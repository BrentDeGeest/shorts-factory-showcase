// The app's own diary of what it did and why something failed: one JSON line per event in
// <userData>/logs/activity.jsonl (about 5 MB, then the previous file is kept as activity.1.jsonl).
// It stays on this computer and is never uploaded. Read it with `node scripts/weekly/app.mjs log`.
// Lines hold ids, step names, timings, counts and short error reasons only. Before writing, text is cleaned: file paths
// become just their type ("….mp4"), the Windows user name is hidden, links keep only their site, token-like values and
// quoted text (where a tool may repeat what was said) are hidden, secret-looking fields are dropped, and text is cut
// short (no transcripts or chat). Logging never throws: a line that cannot be written is skipped.
import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type LogFields=Record<string,unknown>;
const secret=/token|secret|password|cookie|auth|key|signature|session|credential/i;
const user=(()=>{try{const name=os.userInfo().username;return name&&name.length>1?new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi'):undefined;}catch{return undefined;}})();

export function cleanText(text:string){
  let out=text
    .replace(/\bfile:\/\/\S*/gi,'[file]')
    .replace(/https?:\/\/[^\s'"<>]+/gi,u=>{try{return `${new URL(u).protocol}//${new URL(u).host}${/^https?:\/\/[^/]+\/./i.test(u)?'/…':''}`;}catch{return '[link]';}})
    .replace(/\b(Bearer)\s+\S+/gi,'$1 [hidden]')
    // Any link value that looks like an id or token (16+ characters), whatever its name (upload_id=…).
    .replace(/([?&;][\w-]+=)[^&\s'"]{16,}/g,'$1[hidden]')
    .replace(/((?:^|[?&;\s])[\w-]*(?:token|sig|signature|key|auth|code|secret|password|session|upload|id)[\w-]*=)[^&\s'"]+/gi,'$1[hidden]')
    // A path runs up to ": " or the end of the line (paths can hold spaces and apostrophes); only its type is kept.
    .replace(/(?<![A-Za-z])(?:[A-Za-z]:|\\\\)[\\/][^\n]*?(?=: |\n|$)/g,p=>{const ext=path.win32.extname(p.replace(/['"”’)\].,]+$/,''));return `…${/^\.[A-Za-z0-9]{1,5}$/.test(ext)?ext:''}`;})
    .replace(/(["“‘])[^"”’\n]{3,}?(["”’]|$)/g,'"…"');
  if(user)out=out.replace(user,'[user]');
  return out.slice(0,300);
}
export function clean(value:unknown,depth=0):unknown{
  if(value===null||value===undefined||typeof value==='boolean')return value;
  if(typeof value==='number')return Number.isFinite(value)?Math.round(value*1000)/1000:String(value);
  if(typeof value==='string')return cleanText(value);
  if(value instanceof Error)return clean(describe(value),depth);
  if(depth>3)return '…';
  if(Array.isArray(value))return value.slice(0,20).map(v=>clean(v,depth+1));
  if(typeof value==='object'){const out:LogFields={};for(const [k,v] of Object.entries(value as LogFields).slice(0,30))out[k]=secret.test(k)?'[hidden]':clean(v,depth+1);return out;}
  return typeof value==='bigint'?String(value):typeof value;
}

export class ActivityLog {
  private file:string;private bytes=0;
  constructor(private directory:string,private limit=5*1024**2){
    this.file=path.join(directory,'activity.jsonl');
    try{mkdirSync(directory,{recursive:true});this.bytes=statSync(this.file).size;}catch{this.bytes=0;}
  }
  get path(){return this.file;}
  // area: render, capture, clip-check, music, speech, media, upload, app… what: a short step name.
  event(area:string,what:string,fields:LogFields={},level:'info'|'warn'|'error'='info'){
    try{
      const line=JSON.stringify({at:new Date().toISOString(),level,area,what,...(clean(fields) as LogFields)})+'\n';
      if(this.bytes+line.length>this.limit){rmSync(this.file.replace(/\.jsonl$/,'.1.jsonl'),{force:true});renameSync(this.file,this.file.replace(/\.jsonl$/,'.1.jsonl'));this.bytes=0;}
      appendFileSync(this.file,line);this.bytes+=line.length;
    }catch{}
  }
  // A timed step: start it, then ok() or fail(). Each logs how long it took.
  step(area:string,what:string,fields:LogFields={}){
    const started=Date.now();this.event(area,`${what}:start`,fields);
    return {
      ok:(more:LogFields={})=>{try{this.event(area,`${what}:ok`,{...fields,...more,ms:Date.now()-started});}catch{}},
      fail:(error:unknown,more:LogFields={})=>{try{this.event(area,`${what}:fail`,{...fields,...more,ms:Date.now()-started,error:describe(error)},'error');}catch{}},
    };
  }
}

// The useful part of an error: its type and message plus the video tool's own reason when there is one. A JSON parse
// error is named only, since its message can quote the text it failed on (a transcript, for example).
export function describe(error:unknown):LogFields{
  try{
    if(error instanceof SyntaxError)return {message:'the file was not in the expected format',type:'SyntaxError'};
    if(error instanceof Error){const e=error as Error&{detail?:string;logged?:string;timedOut?:boolean;code?:unknown};const detail=e.logged??e.detail;
      return {message:String(e.message||e.name),...(detail?{detail}:{}),...(e.timedOut?{timed_out:true}:{}),...(typeof e.code==='string'?{code:e.code}:{})};}
    return {message:typeof error==='string'?error:typeof error};
  }catch{return {message:'unreadable error'};}
}

// One log for the whole app; a no-op until main sets it, so services and tests work without it.
let current:ActivityLog|undefined;
export function useActivityLog(log:ActivityLog|undefined){current=log;}
export const activity={
  event:(area:string,what:string,fields?:LogFields,level?:'info'|'warn'|'error')=>{try{current?.event(area,what,fields,level);}catch{}},
  step:(area:string,what:string,fields?:LogFields)=>{try{if(current)return current.step(area,what,fields);}catch{}return {ok:(_?:LogFields)=>{},fail:(_e?:unknown,_m?:LogFields)=>{}};},
};
