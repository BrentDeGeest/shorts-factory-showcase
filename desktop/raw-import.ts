// Raw channel import: turns the uploads of a streamer's "raw" YouTube channel (full edited streams, about 45 minutes
// each) into clips in the Library, newest first, in the background next to the live captures.
// One video at a time: list → download → length check → speech text of the whole video → loudness per second → the
// strongest moments (raw-moments.ts, at most 3) → each one cut with a stream copy from the keyframe before it → handed to
// the clip library (CaptureService.importClip: same checks and scoring as live clips) → the download is deleted.
// Live work always goes first: before every step it waits while live clips are processed or a Short renders, it keeps
// 10 GB free on the clips drive (live buffers need 2 GB) and stops a download that eats into that, and raw clips stop at
// rawLimit active clips so live clips keep room. Gambling titles and moments that mention gambling are left out; the
// owner still reviews every Short before it is posted (a case opening nobody talks about can't be heard).
// Progress lives in raw-import.json, so it carries on after a restart or an update. Every step is in the activity log.
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, readdirSync } from 'node:fs';
import { mkdir, readFile, rm, statfs } from 'node:fs/promises';
import path from 'node:path';
import type { SpeechSegment } from '../packages/contracts/src/capture.js';
import { activity } from './activity-log.js';
import { findMoments, gameFromTitle, gamblingWords, isGamblingText, loudnessFrom, rawChannelUrl } from './raw-moments.js';

export type RawVideo={id:string;title:string;duration:number};
type Done={at:string;clips:number;skipped?:string};
// stable: Twitch broadcasts listed with the same length at two listings in a row (a stream still running keeps growing).
type Channel={id:string;url:string;streamer:string;name:string;on:boolean;listed_at?:string;list_failed?:boolean;videos:RawVideo[];done:Record<string,Done>;stable?:string[]};
// hold_until/hold_reason: YouTube waits (kept as they were); twitch_hold: Twitch waits, separately, so a YouTube block
// never stops the Twitch source.
type State={version:1;hold_until?:number;hold_reason?:string;twitch_hold?:{until:number;reason:string};deferred?:Record<string,number>;channels:Channel[]};
export type Source='youtube'|'twitch';
export type RawStatus={channels:{id:string;name:string;streamer:string;url:string;on:boolean;total:number;done:number;clips:number;skipped:number;gambling:number;current?:{title:string;step:string};message:string}[]};
export type RawTools={ffmpeg:string;ffprobe:string;whisper:string;model:string};
type Run=(executable:string,args:string[],options:{cwd?:string;signal?:AbortSignal;timeout?:number;maxOutput?:number})=>Promise<{stdout:string;stderr:string}>;
type ImportInput=Parameters<import('./capture-service.js').CaptureService['importClip']>[0];
export type RawImportOptions={
  file:string;
  tools():Promise<RawTools>;
  run:Run;
  // Channel listing (id, title, seconds), newest first.
  list(url:string,signal:AbortSignal):Promise<RawVideo[]>;
  // YouTube: the whole video. Twitch: only the sound of the broadcast (the picture comes per moment from section()).
  download(id:string,directory:string,signal:AbortSignal,source:Source):Promise<string>;
  // Twitch: just the seconds from..from+length of a broadcast, cut exactly there (1080p at most).
  section?(id:string,from:number,length:number,file:string,signal:AbortSignal):Promise<string>;
  library:{rawRoot():string;canImport():string;importClip(input:ImportInput,signal?:AbortSignal):Promise<{id:string;ok:boolean}>};
  // Live clips being processed or a Short rendering: raw work waits before each step.
  busy():boolean;
  changed(status:RawStatus):void;
  wait?(ms:number,signal:AbortSignal):Promise<void>;
  now?():number;
  free?(directory:string):Promise<number>;
  // How often free space is checked while a video is worked on (ms).
  watchEvery?:number;
};
const sleep=(ms:number,signal:AbortSignal)=>new Promise<void>(resolve=>{if(signal.aborted)return resolve();const t=setTimeout(()=>{signal.removeEventListener('abort',done);resolve();},ms),done=()=>{clearTimeout(t);resolve();};signal.addEventListener('abort',done,{once:true});});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const relist=6*3600e3,pause=20e3,gb=1024**3;
// Space kept free on the clips drive: no download starts under 10 GB, and one is stopped under 6 GB.
export const startReserve=10*gb,keepReserve=6*gb;
// Uploads shorter than 3 minutes (teasers) or longer than 4 hours (rare full VODs) are skipped. Twitch broadcasts are
// whole streams: up to 16 hours.
const minVideo=180,maxVideo=(s:Source)=>s==='twitch'?16*3600:4*3600;
export const sourceOf=(url:string):Source=>/twitch\.tv\//i.test(url)?'twitch':'youtube';
const validId=(id:string)=>/^[A-Za-z0-9_-]{11}$/.test(id)||/^v\d{5,14}$/.test(id);
// Long streams give more clips: about 1.5 per hour, at most 12. Raw YouTube uploads: at most 3.
const clipCap=(s:Source,seconds:number)=>s==='twitch'?Math.min(12,Math.max(1,Math.ceil(seconds/3600*1.5))):3;
const clean=(text:unknown,n:number)=>String(text??'').replace(/[\x00-\x1f‪-‮⁦-⁩]/g,' ').trim().slice(0,n);
const codeOf=(error:unknown)=>String((error as {code?:unknown})?.code??(error instanceof Error?error.message:''));

export class RawImport {
  private state:State;private controller=new AbortController();private running?:Promise<void>;
  private current?:{channel:string;title:string;step:string;stop:AbortController};
  private messages=new Map<string,string>();private failed=new Map<string,number>();private transient=new Map<string,number>();
  constructor(private options:RawImportOptions){
    this.state=this.load();
    // A download left behind by a closed app is removed (only our own UUID-named folders).
    try{const root=options.library.rawRoot();for(const name of readdirSync(root))if(uuid.test(name))void rm(path.join(root,name),{recursive:true,force:true}).catch(()=>{});}catch{}
  }
  private load():State{try{const v=JSON.parse(readFileSync(this.options.file,'utf8'));if(v?.version===1&&Array.isArray(v.channels))return {version:1,...(Number.isFinite(v.hold_until)?{hold_until:v.hold_until,hold_reason:clean(v.hold_reason,200)}:{}),...(Number.isFinite(v.twitch_hold?.until)?{twitch_hold:{until:v.twitch_hold.until,reason:clean(v.twitch_hold.reason,200)}}:{}),...(v.deferred&&typeof v.deferred==='object'?{deferred:v.deferred}:{}),channels:v.channels.filter((c:Channel)=>uuid.test(c?.id)&&typeof c.url==='string'&&/^[a-z0-9_]{1,25}$/.test(c.streamer)).map((c:Channel)=>({...c,videos:Array.isArray(c.videos)?c.videos:[],done:c.done&&typeof c.done==='object'?c.done:{}}))};}catch{}return {version:1,channels:[]};}
  private save(){try{const tmp=`${this.options.file}.tmp`;writeFileSync(tmp,JSON.stringify(this.state));renameSync(tmp,this.options.file);}catch(error){activity.event('raw','save-failed',{error},'warn');}}
  private now(){return this.options.now?.()??Date.now();}
  status():RawStatus{
    return {channels:this.state.channels.map(c=>{const done=Object.values(c.done);return {id:c.id,name:c.name,streamer:c.streamer,url:c.url,on:c.on,total:c.videos.length,done:done.length,clips:done.reduce((t,d)=>t+d.clips,0),skipped:done.filter(d=>d.skipped).length,gambling:done.filter(d=>d.skipped==='gambling').length,...(this.current?.channel===c.id?{current:{title:this.current.title,step:this.current.step}}:{}),message:this.messages.get(c.id)??this.waiting(sourceOf(c.url))};})};
  }
  // A source's wait (YouTube refusing, Twitch not answering, no space…), remembered across restarts.
  private heldUntil(s:Source){return s==='twitch'?this.state.twitch_hold?.until??0:this.state.hold_until??0;}
  // While a source waits (also right after a restart), its reason and until when.
  private waiting(s:Source){const until=this.heldUntil(s);if(until<=this.now())return '';const reason=s==='twitch'?this.state.twitch_hold?.reason:this.state.hold_reason;const at=new Date(until).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});return `${(reason||'Waiting.').replace(/ Trying again in (?:an hour|30 minutes|10 minutes)\.?$/,'')} Next try at ${at}.`;
  }
  private changed(){try{this.options.changed(this.status());}catch{}}
  private note(c:Channel,message:string){this.messages.set(c.id,message);this.changed();}
  // Still in the list and switched on (Remove or Pause can happen during any wait).
  private live(c:Channel){return this.state.channels.includes(c)&&c.on&&!this.controller.signal.aborted;}
  add(url:unknown,streamer:unknown,name?:unknown){
    const link=rawChannelUrl(url);
    if(typeof streamer!=='string'||!/^[a-z0-9_]{1,25}$/.test(streamer.trim().toLowerCase()))throw new Error('Type the streamer’s Twitch name, for example ohnepixel.');
    if(this.state.channels.some(c=>c.url===link))throw new Error('That channel is already in the list.');
    if(this.state.channels.length>=10)throw new Error('Ten channels at most.');
    const handle=sourceOf(link)==='twitch'?`${/twitch\.tv\/([^/?]+)/.exec(link)?.[1]} (Twitch broadcasts)`:/\/(@[^/]+|c\/[^/]+|user\/[^/]+|channel\/[^/]+)\//.exec(link)?.[1]??link;
    const c:Channel={id:randomUUID(),url:link,streamer:streamer.trim().toLowerCase(),name:clean(name,60)||handle,on:true,videos:[],done:{}};
    this.state.channels.push(c);this.save();activity.event('raw','channel-added',{channel:c.name,streamer:c.streamer});this.changed();this.start();this.wake();return this.status();
  }
  set(id:string,on:boolean){const c=this.state.channels.find(x=>x.id===id);if(!c)throw new Error('Choose a channel.');c.on=on;this.save();activity.event('raw',on?'resumed':'paused',{channel:c.name});
    if(!on&&this.current?.channel===id)this.current.stop.abort();if(on){this.start();this.wake();}else this.note(c,'Paused.');return this.status();}
  remove(id:string){const i=this.state.channels.findIndex(x=>x.id===id);if(i<0)throw new Error('Choose a channel.');if(this.current?.channel===id)this.current.stop.abort();activity.event('raw','channel-removed',{channel:this.state.channels[i].name});this.state.channels.splice(i,1);this.messages.delete(id);this.save();this.changed();return this.status();}
  start(){if(this.running||this.controller.signal.aborted)return;this.running=this.loop().catch(error=>{activity.event('raw','stopped',{error},'error');}).finally(()=>{this.running=undefined;this.current=undefined;this.changed();});}
  close(){this.controller.abort();this.current?.stop.abort();}
  // For tests: resolves when the loop has nothing left to do.
  idle(){return this.running??Promise.resolve();}
  // A long idle sleep ends early when a channel is added or switched on (wake).
  private nap?:AbortController;
  private wait(ms:number){if(this.options.wait)return this.options.wait(ms,this.controller.signal);const nap=this.nap=new AbortController(),stop=()=>nap.abort();this.controller.signal.addEventListener('abort',stop,{once:true});return sleep(ms,nap.signal).finally(()=>this.controller.signal.removeEventListener('abort',stop));}
  private wake(){this.nap?.abort();}
  private free(dir:string){return this.options.free?this.options.free(dir):statfs(dir).then(s=>s.bavail*s.bsize);}
  // Waiting for the whole importer (YouTube refusing, no space, tools missing), remembered across restarts.
  // 'all' for things that stop every source (no space, the library full); otherwise only that source waits.
  // A shared wait never shortens a longer wait a source already has (a YouTube block stays as long as it was).
  private hold(ms:number,reason:string,s:Source|'all'='all'){const until=this.now()+ms;
    if(s!=='twitch'&&until>(this.state.hold_until??0)){this.state.hold_until=until;this.state.hold_reason=reason;}
    if(s!=='youtube'&&until>(this.state.twitch_hold?.until??0))this.state.twitch_hold={until,reason};
    this.save();activity.event('raw','hold',{minutes:Math.round(ms/60e3),reason,source:s},'warn');for(const c of this.state.channels)if(s==='all'||sourceOf(c.url)===s)this.note(c,reason);}
  private async idleUntilFree(c:Channel,attempt?:AbortSignal){while(this.options.busy()&&this.live(c)&&!attempt?.aborted){this.note(c,'Waiting while live clips are processed or a Short renders…');await this.wait(5e3);}}
  private async loop(){
    while(!this.controller.signal.aborted){
      const on=this.state.channels.filter(c=>c.on);if(!on.length)return;
      // Every source that has channels is waiting: sleep until the first wait ends.
      const holds=[...new Set(on.map(c=>sourceOf(c.url)))].map(s=>this.heldUntil(s)-this.now());
      if(holds.every(h=>h>0)){await this.wait(Math.min(60e3,...holds));continue;}
      let worked=false;
      for(const c of [...this.state.channels]){
        if(!this.live(c))continue;
        const source=sourceOf(c.url);if(this.heldUntil(source)>this.now())continue;
        // A Twitch list that was due but could not be read is not used (a broadcast may have gone since).
        if(!c.listed_at||this.now()-Date.parse(c.listed_at)>relist)await this.relist(c);
        if(source==='twitch'&&c.list_failed)continue;
        if(!this.live(c))continue;
        // Twitch: oldest first (broadcasts disappear after about two months), and only once a broadcast's length has
        // stayed the same between two listings (a stream that is still live keeps growing). YouTube: newest first.
        const left=c.videos.filter(v=>!c.done[v.id]&&(source==='youtube'||c.stable?.includes(v.id))&&!((this.state.deferred?.[v.id]??0)>this.now()));
        const next=source==='twitch'?left.at(-1):left[0];
        if(!next){this.note(c,c.videos.length?(source==='twitch'&&c.videos.some(v=>!c.done[v.id])?(c.videos.some(v=>!c.done[v.id]&&!v.duration)?'Waiting for Twitch to give the length of a broadcast. Checked every 6 hours.':'Waiting for the newest broadcast to finish. Checked every 6 hours.'):`All ${c.videos.length} videos done. New uploads are checked every 6 hours.`):'No videos found on this channel.');continue;}
        const refused=this.options.library.canImport();if(refused){this.note(c,`Waiting: ${refused}`);await this.wait(10*60e3);worked=true;break;}
        await this.idleUntilFree(c);if(!this.live(c))continue;
        await this.video(c,next);worked=true;
        await this.wait(pause);
      }
      if(!worked)await this.wait(30*60e3);
    }
  }
  // true when the list was read. An empty Twitch list is believed (every broadcast expired): nothing old stays queued.
  private async relist(c:Channel){
    try{
      const videos=(await this.options.list(c.url,this.controller.signal)).filter(v=>validId(v.id)).map(v=>({id:v.id,title:clean(v.title,200),duration:Number(v.duration)||0})).slice(0,5000);
      if(!this.live(c))return false;
      c.list_failed=false;if(videos.length||sourceOf(c.url)==='twitch'){const before=new Map(c.videos.map(v=>[v.id,v.duration]));c.stable=videos.filter(v=>v.duration>0&&before.get(v.id)===v.duration).map(v=>v.id);c.videos=videos;}
      c.listed_at=new Date(this.now()).toISOString();this.save();activity.event('raw','listed',{channel:c.name,videos:videos.length,left:c.videos.filter(v=>!c.done[v.id]).length});
      return true;
    }catch(error){if(!this.controller.signal.aborted){c.list_failed=true;activity.event('raw','list-failed',{channel:c.name,error},'warn');this.note(c,'Couldn’t read the channel’s video list. Trying again in 30 minutes.');c.listed_at=new Date(this.now()-relist+30*60e3).toISOString();}return false;}
  }
  private finish(c:Channel,v:RawVideo,done:Omit<Done,'at'>){if(!this.state.channels.includes(c))return;c.done[v.id]={at:new Date(this.now()).toISOString(),...done};this.save();}
  private async video(c:Channel,v:RawVideo){
    const source=sourceOf(c.url),total=c.videos.length,place=source==='twitch'?total-c.videos.indexOf(v):c.videos.indexOf(v)+1,label=`${source==='twitch'?'Broadcast':'Video'} ${place} of ${total}: ${v.title}`;
    if(gamblingWords.test(v.title)){activity.event('raw','skipped',{channel:c.name,video:v.id,reason:'gambling title'});this.finish(c,v,{clips:0,skipped:'gambling'});return;}
    if(v.duration&&(v.duration<minVideo||v.duration>maxVideo(source))){activity.event('raw','skipped',{channel:c.name,video:v.id,reason:'length',seconds:v.duration});this.finish(c,v,{clips:0,skipped:'length'});return;}
    const stop=new AbortController(),stopAll=()=>stop.abort();this.controller.signal.addEventListener('abort',stopAll,{once:true});
    this.current={channel:c.id,title:v.title,step:'Downloading',stop};
    const step=async(name:string)=>{await this.idleUntilFree(c,stop.signal);if(stop.signal.aborted||!this.live(c))throw new Error('cancelled');this.current!.step=name;this.note(c,`${label} · ${name}…`);};
    const timer=activity.step('raw','video',{channel:c.name,video:v.id,seconds:v.duration});
    let made=0,dir='',lowSpace=false,watch:ReturnType<typeof setInterval>|undefined;
    try{
      const root=this.options.library.rawRoot();await mkdir(root,{recursive:true});
      if(await this.free(root)<startReserve){timer.fail(new Error('low space'));this.hold(30*60e3,'Waiting: less than 10 GB free on the clips drive.');return;}
      dir=path.join(root,randomUUID());await mkdir(dir,{recursive:true});
      // A download or cut that eats into the space live captures need is stopped.
      watch=setInterval(()=>{void this.free(root).then(free=>{if(free<keepReserve){lowSpace=true;stop.abort();}}).catch(()=>{});},this.options.watchEvery??5000);
      await step('Downloading');
      // Failures of the Twitch downloads are marked remote, so only they are judged as Twitch trouble.
      // stage: 'audio' (the whole broadcast was asked for) or 'section' (one piece). Errors marked local are not Twitch's.
      const remote=(stage:'audio'|'section')=>(e:unknown)=>{if(source==='twitch'&&e&&typeof e==='object'&&!(e as {local?:boolean}).local)Object.assign(e,{remote:stage});throw e;};
      const file=await this.options.download(v.id,dir,stop.signal,source).catch(remote('audio'));
      const tools=await this.options.tools();
      // The real length (the listing can be missing or out of date) and where the video track starts.
      const probe=JSON.parse((await this.options.run(tools.ffprobe,['-v','error','-show_entries','format=duration:stream=codec_type,start_time','-of','json',file],{signal:stop.signal,timeout:60e3})).stdout||'{}');
      const duration=Number(probe.format?.duration)||v.duration,videoStart=Number(probe.streams?.find((s:any)=>s.codec_type==='video')?.start_time)||0;
      // Twitch: the sound must be as long as the broadcast, or its times would not match the picture fetched later.
      if(source==='twitch'&&(!Number(probe.format?.duration)||v.duration>0&&Math.abs(duration-v.duration)>Math.max(10,v.duration*0.003)))throw Object.assign(new Error(`The broadcast sound is ${Math.round(duration)} s long but the broadcast is ${Math.round(v.duration)} s.`),{code:'twitch_gap'});
      if(!Number.isFinite(duration)||duration<minVideo||duration>maxVideo(source)){activity.event('raw','skipped',{channel:c.name,video:v.id,reason:'length',seconds:duration});this.finish(c,v,{clips:0,skipped:'length'});timer.ok({clips:0,skipped:'length'});return;}
      await step('Reading the speech');
      await this.options.run(tools.ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-y','-i',file,'-vn','-ar','16000','-ac','1','-c:a','pcm_s16le','audio.wav'],{cwd:dir,signal:stop.signal,timeout:20*60e3});
      await this.idleUntilFree(c,stop.signal);if(stop.signal.aborted)throw new Error('cancelled');
      await this.options.run(tools.whisper,['-m',tools.model,'-f','audio.wav','-l','en','-t','2','-ng','-oj','-of','speech','-np','-ml','100'],{cwd:dir,signal:stop.signal,timeout:Math.max(20*60e3,duration*3e3)});
      const json=JSON.parse(await readFile(path.join(dir,'speech.json'),'utf8'));
      const transcript:SpeechSegment[]=(json.transcription??[]).flatMap((s:any):SpeechSegment[]=>{const start=Number(s.offsets?.from)/1000,end=Number(s.offsets?.to)/1000;return Number.isFinite(start)&&Number.isFinite(end)&&typeof s.text==='string'?[{start,end,text:s.text.trim().slice(0,500)}]:[];});
      await step('Finding the moments');
      await this.options.run(tools.ffmpeg,['-hide_banner','-nostdin','-y','-i','audio.wav','-af','asetnsamples=16000,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=loud.txt','-f','null','-'],{cwd:dir,signal:stop.signal,timeout:20*60e3});
      const loud=loudnessFrom(await readFile(path.join(dir,'loud.txt'),'utf8').catch(()=>''));
      const game=gameFromTitle(v.title),{moments,gambling}=findMoments(transcript,loud,duration,{game,max:clipCap(source,duration)});
      activity.event('raw','moments',{channel:c.name,video:v.id,found:moments.length,gambling,speech_lines:transcript.length,game});
      let left=gambling,lost=0;
      for(const [i,m] of moments.entries()){
        await step(`Saving clip ${i+1} of ${moments.length}`);
        const refused=this.options.library.canImport();if(refused)throw Object.assign(new Error(refused),{code:'library_full'});
        // Twitch: the piece is fetched from Twitch cut exactly at the moment (only these seconds are downloaded).
        let from:number|undefined,piece=path.join(dir,`piece-${i}.mp4`);
        if(source==='twitch'){
          if(!this.options.section)throw new Error('Twitch pieces are not available.');
          from=Math.max(0,Math.floor(m.start));const length=Math.min(135,m.end-from);
          if(isGamblingText(transcript.filter(s=>s.end>from!-30&&s.start<from!+length).map(s=>s.text).join(' '))){left++;continue;}
          piece=await this.options.section(v.id,from,length,piece,stop.signal).catch(remote('section'));
        }else{
        // Only the keyframes just before this moment are read (a whole 60 fps video has too many packets to list).
        const keyBefore=async(back:number)=>{
          const packets=(await this.options.run(tools.ffprobe,['-v','error','-select_streams','v:0','-read_intervals',`${(Math.max(0,m.start-back)+videoStart).toFixed(3)}%${(m.start+videoStart+0.5).toFixed(3)}`,'-show_entries','packet=pts_time,flags','-of','csv=p=0',file],{signal:stop.signal,timeout:60e3})).stdout;
          const keys=packets.split(/\r?\n/).flatMap(l=>{const [t,f]=l.split(',');const at=Number(t)-videoStart;return f?.includes('K')&&Number.isFinite(at)&&at<=m.start?[at]:[];});
          return keys.length?Math.max(0,Math.max(...keys)):undefined;};
        // No keyframe found even a minute back: the cut would start somewhere unchecked, so this moment is left out.
        from=await keyBefore(20)??await keyBefore(60);
        if(from===undefined){activity.event('raw','no-keyframe',{video:v.id,at:Math.round(m.start)},'warn');continue;}
        const length=Math.min(135,m.end-from);
        // Checked again over the piece as it will really be cut (from the keyframe), plus the 30 seconds before it.
        if(isGamblingText(transcript.filter(s=>s.end>from!-30&&s.start<from!+length).map(s=>s.text).join(' '))){left++;continue;}
        await this.options.run(tools.ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-y','-ss',from.toFixed(3),'-i',file,'-t',length.toFixed(3),'-map','0:v:0','-map','0:a:0?','-c','copy','-avoid_negative_ts','make_zero','-movflags','+faststart',piece],{cwd:dir,signal:stop.signal,timeout:5*60e3});
        }
        const length=Math.min(135,m.end-from);
        const lines=transcript.filter(s=>s.end>from&&s.start<from+length).map(s=>({start:Math.max(0,s.start-from),end:s.end-from,text:s.text}));
        const hh=Math.floor(m.start/3600),mm=Math.floor(m.start%3600/60),ss=String(Math.floor(m.start%60)).padStart(2,'0'),at=hh?`${hh}:${String(mm).padStart(2,'0')}:${ss}`:`${mm}:${ss}`;
        const r=await this.options.library.importClip({file:piece,source_id:c.id,streamer:c.streamer,game,reason:`${c.name}: “${v.title}” at ${at}`,event:m.event-from,transcript:lines,origin:{kind:'raw',video:v.id,title:v.title,at:Math.round(from*10)/10}},stop.signal);
        if(r.ok)made++;else lost++;
      }
      if(stop.signal.aborted)throw new Error('cancelled');
      // A piece that failed: the video is tried again later (pieces already saved are reused, not doubled), then skipped.
      if(lost)throw new Error(`${lost} piece${lost===1?'':'s'} failed`);
      this.finish(c,v,{clips:made});timer.ok({clips:made,gambling:left});
      this.note(c,`${label}: ${made} clip${made===1?'':'s'}${left?` (${left} gambling part${left===1?'':'s'} left out)`:''}.`);
    }catch(error){
      const code=codeOf(error);
      if(lowSpace){timer.fail(error,{clips:made,reason:'low space'});this.hold(30*60e3,'Paused: the clips drive got below 6 GB free, so live captures keep their room.');return;}
      // Paused, removed or the app closing: nothing counts against this video.
      if(stop.signal.aborted||/cancelled/.test(code)){timer.fail(error,{stopped:true,clips:made});return;}
      timer.fail(error,{clips:made,code});
      if(code==='youtube_blocked'){this.hold(60*60e3,'YouTube is refusing downloads for now. Trying again in an hour.','youtube');return;}
      if(['youtube_unavailable','youtube_live','youtube_format','youtube_size'].includes(code)){this.finish(c,v,{clips:made,skipped:'unavailable'});this.note(c,`Skipped “${v.title}”: YouTube doesn’t give it out.`);return;}
      if(code==='no_space'){this.hold(30*60e3,'Waiting: the clips drive is low on space.');return;}
      if(code==='youtube_tools'){this.hold(6*3600e3,'The download tool couldn’t start. Update the app or report the problem.');return;}
      if(code==='youtube_network'){this.hold(10*60e3,'No connection to YouTube. Trying again in 10 minutes.','youtube');return;}
      if(code==='library_full'||/clips folder|being moved/i.test(code)){this.hold(10*60e3,`Waiting: ${error instanceof Error?error.message:'the library is full.'}`);return;}
      // Twitch, only for failures of the Twitch downloads themselves (remote): a broadcast that is gone, private or for
      // subscribers only is skipped. Anything else (network trouble, Twitch asking to slow down, a time-out, a missing
      // piece, sound shorter than the broadcast) never skips it: Twitch pauses 30 minutes, and after 5 failed tries in a
      // row this broadcast is put aside for a day while the next ones go ahead.
      if(source==='twitch'&&((error as {remote?:string}).remote||code==='twitch_gap')){
        const detail=`${code} ${(error as {detail?:string}).detail??''}`,timedOut=!!(error as {timedOut?:boolean}).timedOut;
        // Only a failure asking for the whole broadcast can say the broadcast is gone; a piece failing never does.
        const piece=/fragment/i.test(detail)||(error as {remote?:string}).remote!=='audio';
        if(!timedOut&&!piece&&/does not exist|\b404\b|subscriber|sub-only|restricted|deleted|private|video .* (?:is )?(?:not found|unavailable)/i.test(detail)){this.finish(c,v,{clips:made,skipped:'unavailable'});this.note(c,`Skipped “${v.title}”: Twitch doesn’t give it out.`);return;}
        const tries=(this.transient.get(v.id)??0)+1;this.transient.set(v.id,tries);
        if(tries>=5){this.transient.delete(v.id);this.state.deferred={...this.state.deferred,[v.id]:this.now()+24*3600e3};this.hold(30*60e3,'Twitch didn’t deliver the broadcast. Trying again in 30 minutes.','twitch');this.note(c,`“${v.title}” failed 5 times; tried again tomorrow, the next broadcasts go first.`);return;}
        this.hold(30*60e3,'Twitch didn’t deliver the broadcast. Trying again in 30 minutes.','twitch');return;
      }
      // Anything else: this video is tried once more later, then skipped, so one bad upload never blocks the rest.
      const prior=(this.failed.get(v.id)??0)+1;this.failed.set(v.id,prior);
      if(prior>=2)this.finish(c,v,{clips:made,skipped:'failed'});
      this.note(c,`“${v.title}” didn’t finish${prior>=2?', skipped':', it will be tried again'}.`);
    }finally{
      clearInterval(watch);this.controller.signal.removeEventListener('abort',stopAll);if(this.current?.stop===stop)this.current=undefined;
      if(dir)await rm(dir,{recursive:true,force:true}).catch(error=>activity.event('raw','cleanup-failed',{error},'warn'));
      this.changed();
    }
  }
}

// The channel's uploads (Videos tab), newest first, without downloading anything. Each field is printed as JSON, so a
// title with a tab or odd characters can't shift the columns.
export async function listChannel(run:Run,python:string,url:string,signal:AbortSignal):Promise<RawVideo[]>{
  const twitch=sourceOf(url)==='twitch';
  const {stdout}=await run(python,['-I','-m','yt_dlp','--ignore-config','--no-plugin-dirs','--no-remote-components','--no-warnings','--no-colors','--flat-playlist','--playlist-end',twitch?'300':'5000','--socket-timeout','20','--use-extractors',twitch?'twitch:videos':'youtube:tab,youtube','--print','%(id)j\t%(duration)j\t%(title)j','--',rawChannelUrl(url)],{signal,timeout:10*60e3,maxOutput:8_000_000});
  return stdout.split(/\r?\n/).flatMap(line=>{try{const [id,duration,title]=line.split('\t').map(x=>JSON.parse(x));return typeof id==='string'&&validId(id)?[{id,duration:Number(duration)||0,title:typeof title==='string'?title:''}]:[];}catch{return [];}});
}

// Twitch: the sound of a past broadcast only (about 85 MB an hour), for reading the speech and finding the moments.
export async function twitchAudio(run:Run,python:string,id:string,directory:string,signal:AbortSignal){
  if(!/^v\d{5,14}$/.test(id))throw new Error('Not a Twitch broadcast.');
  await run(python,['-I','-m','yt_dlp','--ignore-config','--no-plugin-dirs','--no-remote-components','--no-warnings','--no-colors','--no-progress','--use-extractors','twitch:vod','--socket-timeout','20','--retries','5','--fragment-retries','10','--abort-on-unavailable-fragments','-f','Audio_Only/audio_only/bestaudio','-o',path.join(directory,'audio.%(ext)s'),'--',`https://www.twitch.tv/videos/${id.slice(1)}`],{signal,timeout:3*3600e3});
  const file=readdirSync(directory).find(n=>/^audio\.(mp4|m4a|aac|ts)$/.test(n));if(!file)throw new Error('The broadcast sound did not download.');
  return path.join(directory,file);
}
// Twitch: only from..from+length seconds of a broadcast, at up to 1080p, cut exactly there (so the speech lines up).
export async function twitchSection(run:Run,python:string,ffmpeg:string,id:string,from:number,length:number,file:string,signal:AbortSignal){
  if(!/^v\d{5,14}$/.test(id))throw new Error('Not a Twitch broadcast.');
  const out=file.replace(/\.mp4$/,'');
  await run(python,['-I','-m','yt_dlp','--ignore-config','--no-plugin-dirs','--no-remote-components','--no-warnings','--no-colors','--no-progress','--use-extractors','twitch:vod','--socket-timeout','20','--retries','5','--fragment-retries','10','--abort-on-unavailable-fragments','-f','1080p60/1080p/1080p30/720p60/720p/best[height<=1080][ext=mp4]','--download-sections',`*${from.toFixed(1)}-${(from+length).toFixed(1)}`,'--force-keyframes-at-cuts','--ffmpeg-location',ffmpeg,'--merge-output-format','mp4','-o',`${out}.%(ext)s`,'--',`https://www.twitch.tv/videos/${id.slice(1)}`],{signal,timeout:20*60e3});
  // The file yt-dlp really wrote. Clips are MP4: any other container is remuxed to MP4 (no re-encode) first.
  const name=path.basename(out),made=readdirSync(path.dirname(file)).find(n=>n.startsWith(`${name}.`)&&/\.(mp4|mkv|ts|webm)$/.test(n));
  if(!made)throw new Error('The broadcast piece did not download.');
  if(made.endsWith('.mp4'))return path.join(path.dirname(file),made);
  await run(ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-y','-i',path.join(path.dirname(file),made),'-map','0:v:0','-map','0:a:0?','-c','copy','-movflags','+faststart',`${out}.mp4`],{signal,timeout:5*60e3}).catch(e=>{throw Object.assign(e,{local:true});});
  return `${out}.mp4`;
}
