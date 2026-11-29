import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import type { VisualScan } from '../packages/contracts/src/capture.js';
import type { CaptureToolPaths } from './capture-tools.js';
import { runMedia } from './capture-process.js';
import { adEvidence, type FrameReading } from './clip-memory.js';
export async function scanVideo(options:{directory:string;duration:number;event:number;tools:CaptureToolPaths;script:string;signal:AbortSignal}):Promise<{scan:VisualScan;poster:boolean}> {
  const {directory,duration,event,tools,script,signal}=options;
  const frames=path.join(directory,'scan-'+randomUUID());let poster=false;
  try {
    await mkdir(frames);
    await runMedia(tools.ffmpeg,['-v','error','-nostdin','-y','-ss',String(Math.min(Math.max(0,event),Math.max(0,duration-1))),'-i','original.mp4','-frames:v','1','-vf','scale=640:-2','-q:v','3','poster.jpg'],{cwd:directory,signal,timeout:30000});poster=true;
    await runMedia(tools.ffmpeg,['-v','error','-nostdin','-y','-i','original.mp4','-t','140','-vf','fps=1/5,scale=1280:-2','-frames:v','28',path.join(frames,'frame-%03d.png')],{cwd:directory,signal,timeout:45000});
    const powershell=path.join(process.env.SystemRoot??'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
    const result=await runMedia(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-Directory',frames],{signal,timeout:90000,maxOutput:512000});
    const readings:FrameReading[]=result.stdout.split(/\r?\n/).flatMap(line=>{try{const r=JSON.parse(line),m=/^frame-(\d{3})\.png$/.exec(r.frame);return m&&typeof r.text==='string'?[{at:(Number(m[1])-1)*5,text:r.text.slice(0,12000)}]:[];}catch{return [];}});
    if(!readings.length)throw new Error();
    return {scan:adEvidence(readings,duration),poster};
  }catch(error){if(signal.aborted)throw error;return {scan:{status:'unavailable',checked_at:new Date().toISOString(),sampled:0,ranges:[],reason:'Visual check unavailable. Check this clip yourself or try Scan again.'},poster};}
  finally{await rm(frames,{recursive:true,force:true}).catch(()=>{});}
}
