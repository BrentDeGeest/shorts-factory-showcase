// Compilations: one long 16:9 video from clip cuts, with an intro card, a lower-third title on each clip, a short
// dip-to-black transition with a whoosh between clips, and an outro card with room for YouTube's end screen.
// Every piece is rendered with the same codec settings, so the pieces join without re-encoding.
import { copyFile, mkdir, readdir, rm, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runMedia } from './capture-process.js';
import { cutFor, type SyncCut } from './av-sync.js';

// cam: where the streamer's webcam sits, as fractions of the frame (from the Short's facecam box).
export type CompilationClip={file:string;start:number;end:number;title:string;streamer:string;game?:string;cam?:{x:number;y:number;w:number;h:number}};
// The title goes on the other half of the frame from the webcam, so it never covers the streamer's face.
export const titleAtTop=(cam?:CompilationClip['cam'])=>!!cam&&cam.y+cam.h/2>0.5;
export type CompilationPlan={title:string;subtitle?:string;clips:CompilationClip[]};
export const INTRO=3.5, OUTRO=20, FADE=0.3;
// The lower-third title shows from LOWER_IN to LOWER_OUT seconds into each clip.
export const LOWER_IN=0.4, LOWER_OUT=3.6;
const MAX_CLIPS=40, MAX_TOTAL=30*60;

const clean=(text:string,max:number)=>text.replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
export function checkPlan(plan:CompilationPlan):CompilationPlan {
  const title=clean(String(plan?.title??''),80);if(!title)throw new Error('Give the compilation a title.');
  if(!Array.isArray(plan.clips)||plan.clips.length<2||plan.clips.length>MAX_CLIPS)throw new Error(`Choose between 2 and ${MAX_CLIPS} clips.`);
  const clips=plan.clips.map(c=>{
    if(typeof c?.file!=='string'||!c.file||!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.start<0||c.end-c.start<3||c.end-c.start>180)throw new Error('Each clip needs a cut between 3 seconds and 3 minutes.');
    const cam=c.cam&&[c.cam.x,c.cam.y,c.cam.w,c.cam.h].every(v=>Number.isFinite(v)&&v>=0&&v<=1)?{x:c.cam.x,y:c.cam.y,w:c.cam.w,h:c.cam.h}:undefined;
    return {file:c.file,start:c.start,end:c.end,title:clean(String(c.title??''),90)||'Clip',streamer:clean(String(c.streamer??''),40),game:c.game?clean(String(c.game),40):undefined,cam};
  });
  if(total({clips})>MAX_TOTAL)throw new Error('Keep a compilation under 30 minutes.');
  return {title,subtitle:plan.subtitle?clean(plan.subtitle,80):undefined,clips};
}
export const total=(plan:Pick<CompilationPlan,'clips'>)=>INTRO+plan.clips.reduce((s,c)=>s+(c.end-c.start),0)+OUTRO;
export function clock(seconds:number){const s=Math.floor(seconds),h=Math.floor(s/3600),m=Math.floor(s%3600/60),r=String(s%60).padStart(2,'0');return h?`${h}:${String(m).padStart(2,'0')}:${r}`:`${m}:${r}`;}
// YouTube chapters: the first must start at 0:00 and each must last at least 10 seconds, so the intro belongs to the
// first clip's chapter and clips shorter than 10 seconds are folded into the one before.
export function chapters(plan:CompilationPlan){
  const lines:string[]=[];let at=INTRO;
  plan.clips.forEach((c,i)=>{const start=i===0?0:at,len=c.end-c.start+(i===0?INTRO:0);if(i===0||len>=10)lines.push(`${clock(start)} ${c.title}${c.streamer?` (${c.streamer})`:''}`);at+=c.end-c.start;});
  return lines.join('\n');
}
// Anton is a condensed face: about 0.45 em per character. Long titles get smaller instead of running off the frame.
export const titleSize=(text:string,width:number,max:number)=>Math.max(28,Math.min(max,Math.floor(width/(Math.max(1,text.length)*0.45))));

const video=['-c:v','libx264','-preset','fast','-crf','18','-threads','4','-pix_fmt','yuv420p','-r','60'];
const audio=['-c:a','aac','-b:a','192k','-ar','48000','-ac','2'];
const scale='scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=60';
const whoosh=(d:number)=>['-f','lavfi','-t',String(d),'-i',`anoisesrc=color=pink:amplitude=0.6:duration=${d}`];
const sweep='highpass=f=500,lowpass=f=5000,afade=t=in:d=0.12,afade=t=out:st=0.15:d=0.35,volume=0.35';
const fades=(d:number)=>`fade=t=in:st=0:d=${FADE},fade=t=out:st=${(d-FADE).toFixed(3)}:d=${FADE}`;
const afades=(d:number)=>`afade=t=in:st=0:d=${FADE},afade=t=out:st=${(d-FADE).toFixed(3)}:d=${FADE}`;
const fade=(a:number,b:number)=>`if(lt(t,${a}),0,if(lt(t,${a+0.3}),(t-${a})/0.3,if(lt(t,${b-0.3}),1,if(lt(t,${b}),(${b}-t)/0.3,0))))`;

/** ffmpeg arguments for one clip part; files are relative to the work folder. */
export function clipArgs(c:CompilationClip,i:number,hasAudio:boolean,cut?:SyncCut){
  const d=c.end-c.start,on=`enable='between(t,${LOWER_IN},${LOWER_OUT})'`,size=titleSize(c.title,1500,72),top=titleAtTop(c.cam),y=top?'70':'ih-250',ty=top?'70':'h-250';
  const v=`[0:v]${cut?.expr?cut.expr+',':''}${scale},drawbox=x=70:y=${y}:w=12:h=170:color=0xF5C542:t=fill:${on},`+
    `drawtext=expansion=none:fontfile=title.ttf:textfile=t${i}.txt:fontsize=${size}:fontcolor=white:x=110:y=${ty}+(100-${size})/2+6:box=1:boxcolor=black@0.65:boxborderw=18:alpha='${fade(LOWER_IN,LOWER_OUT)}',`+
    `drawtext=expansion=none:fontfile=text.ttf:textfile=s${i}.txt:fontsize=40:fontcolor=0xF5C542:x=110:y=${ty}+122:box=1:boxcolor=black@0.65:boxborderw=12:alpha='${fade(LOWER_IN,LOWER_OUT)}',${fades(d)}[v]`;
  const a=`${hasAudio?'[0:a]':'[2:a]'}aresample=48000,aformat=channel_layouts=stereo,${afades(d)}[a0];[1:a]${sweep}[w];[a0][w]amix=inputs=2:duration=first:normalize=0[a]`;
  return ['-v','error','-nostdin','-y','-ss',String(c.start),'-t',String(cut?.input??d),'-i',c.file,...whoosh(0.5),...(hasAudio?[]:['-f','lavfi','-t',String(d),'-i','anullsrc=channel_layout=stereo:sample_rate=48000']),
    '-filter_complex',`${v};${a}`,'-map','[v]','-map','[a]',...video,...audio,'-t',String(d),`part-${String(i+1).padStart(3,'0')}.mp4`];
}
export function introArgs(plan:CompilationPlan){
  const size=titleSize(plan.title,1600,120);
  const v=`[1:v]scale=240:-1[l];[0:v][l]overlay=(W-w)/2:230,drawtext=expansion=none:fontfile=title.ttf:textfile=intro-title.txt:fontsize=${size}:fontcolor=white:x=(w-text_w)/2:y=540,`+
    (plan.subtitle?`drawtext=expansion=none:fontfile=text.ttf:textfile=intro-sub.txt:fontsize=50:fontcolor=0xF5C542:x=(w-text_w)/2:y=${560+size+30},`:'')+`format=yuv420p,${fades(INTRO)}[v]`;
  return ['-v','error','-nostdin','-y','-f','lavfi','-i',`color=c=0x0e1116:s=1920x1080:r=60:d=${INTRO}`,'-i','logo.png',...whoosh(INTRO),
    '-filter_complex',`${v};[2:a]${sweep},apad[a]`,'-map','[v]','-map','[a]',...video,...audio,'-t',String(INTRO),'part-000.mp4'];
}
// The right half stays plain: YouTube's end screen puts two videos and the subscribe button there.
export function outroArgs(n:number){
  const v=`[1:v]scale=200:-1[l];[0:v][l]overlay=150:300,drawtext=fontfile=title.ttf:text='Thanks for watching':fontsize=96:fontcolor=white:x=150:y=540,`+
    `drawtext=fontfile=text.ttf:text='Subscribe for more clips':fontsize=50:fontcolor=0xF5C542:x=150:y=670,`+
    `drawbox=x=1000:y=220:w=780:h=300:color=white@0.12:t=4,drawbox=x=1000:y=580:w=780:h=300:color=white@0.12:t=4,format=yuv420p,fade=t=in:st=0:d=${FADE}[v]`;
  return ['-v','error','-nostdin','-y','-f','lavfi','-i',`color=c=0x0e1116:s=1920x1080:r=60:d=${OUTRO}`,'-i','logo.png','-f','lavfi','-t',String(OUTRO),'-i','anullsrc=channel_layout=stereo:sample_rate=48000',
    '-filter_complex',`${v}`,'-map','[v]','-map','2:a',...video,...audio,'-t',String(OUTRO),`part-${String(n+1).padStart(3,'0')}.mp4`];
}

export async function renderCompilation(o:{ffmpeg:string;ffprobe:string;plan:CompilationPlan;work:string;out:string;fonts:{title:string;text:string};logo:string;signal?:AbortSignal;progress?(done:number,of:number):void}){
  const plan=checkPlan(o.plan),run=(args:string[])=>runMedia(o.ffmpeg,args,{cwd:o.work,signal:o.signal,timeout:900000});
  await mkdir(o.work,{recursive:true});
  const space=await statfs(o.work);if(space.bavail*space.bsize<3*1024**3)throw new Error('Free at least 3 GB of disk space first.');
  await copyFile(o.fonts.title,path.join(o.work,'title.ttf'));await copyFile(o.fonts.text,path.join(o.work,'text.ttf'));await copyFile(o.logo,path.join(o.work,'logo.png'));
  await writeFile(path.join(o.work,'intro-title.txt'),plan.title);if(plan.subtitle)await writeFile(path.join(o.work,'intro-sub.txt'),plan.subtitle);
  const steps=plan.clips.length+3;let done=0;const step=()=>o.progress?.(++done,steps);
  await run(introArgs(plan));step();
  for(const [i,c] of plan.clips.entries()){
    await writeFile(path.join(o.work,`t${i}.txt`),c.title);await writeFile(path.join(o.work,`s${i}.txt`),[c.streamer,c.game].filter(Boolean).join(' · ')||' ');
    const probe=JSON.parse((await runMedia(o.ffprobe,['-v','error','-show_streams','-of','json',c.file],{signal:o.signal})).stdout);
    const audio=probe.streams.some((s:any)=>s.codec_type==='audio');
    await run(clipArgs(c,i,audio,audio?await cutFor(o.ffprobe,c.file,c.start,c.end-c.start,o.signal):undefined));step();
  }
  await run(outroArgs(plan.clips.length));step();
  const parts=(await readdir(o.work)).filter(f=>/^part-\d{3}\.mp4$/.test(f)).sort();
  await writeFile(path.join(o.work,'parts.txt'),parts.map(p=>`file '${p}'`).join('\n'));
  await run(['-v','error','-nostdin','-y','-f','concat','-safe','1','-i','parts.txt','-c','copy','-movflags','+faststart',path.resolve(o.out)]);step();
  for(const f of await readdir(o.work))if(/^part-\d{3}\.mp4$/.test(f)||/\.(txt|ttf|png)$/.test(f))await rm(path.join(o.work,f),{force:true});
  return {file:path.resolve(o.out),seconds:total(plan),chapters:chapters(plan)};
}
