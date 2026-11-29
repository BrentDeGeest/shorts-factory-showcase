import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findMoments, gameFromTitle, isGamblingText, loudnessFrom, rawChannelUrl } from '../desktop/raw-moments.js';
import { RawImport, type RawVideo } from '../desktop/raw-import.js';
import { CaptureService } from '../desktop/capture-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import { runMedia } from '../desktop/capture-process.js';

test('gambling is cases, casinos and gamble sites, not the skin market or game slots', () => {
  for(const t of ['opening 50 cases','Case opening with chat','UNBOXING a knife','Stake.com slots','I won on gamdom','roulette is rigged','csgoroll giveaway','we hit the jackpot'])assert.ok(isGamblingText(t),t);
  for(const t of ['The CS2 Market Is Dying...','this skin price went up','put it in the inventory slot','in case you missed it','open the door','I bet he dies'])assert.ok(!isGamblingText(t),t);
});

test('the game comes from the title, channel links are made into the videos tab', () => {
  assert.equal(gameFromTitle('GTA 6 IS TOO FUNNY'),'Grand Theft Auto VI');assert.equal(gameFromTitle('I Finally Beat Krillion'),'Krillion');
  assert.equal(gameFromTitle('They Ported CS2 to Roblox...'),'Counter-Strike');assert.equal(gameFromTitle('Someone Leaked My Past'),'');
  assert.equal(rawChannelUrl('youtube.com/@ohnepixelraw'),'https://www.youtube.com/@ohnepixelraw/videos');
  assert.equal(rawChannelUrl('https://www.youtube.com/@ohnepixelraw/featured'),'https://www.youtube.com/@ohnepixelraw/videos');
  assert.equal(rawChannelUrl('@ohnepixelraw'),'https://www.youtube.com/@ohnepixelraw/videos');
  for(const bad of ['https://www.youtube.com/watch?v=LoJBra5GLkw','https://evil.example/@x','https://www.youtube.com:444/@ohnepixelraw','x'])assert.throws(()=>rawChannelUrl(bad));
  assert.deepEqual(loudnessFrom('frame:0\nlavfi.astats.Overall.RMS_level=-23.5\nlavfi.astats.Overall.RMS_level=-inf\n'),[-23.5,-90]);
});

// 20 minutes of small talk with a strong story at 5:00 and the same kind of story during a case opening at 15:00.
const line=(start:number,text:string)=>({start,end:start+4,text});
function talk(){
  const out:{start:number;end:number;text:string}[]=[];
  for(let t=0;t<1200;t+=6)out.push(line(t,'okay let me go over here and open the door'));
  const story=['So yesterday I was in the lobby and this guy said to me, "you are terrible at this".','And then I told him, honestly, the reason I lost is because the game crashed.','He typed in chat that I was lying, and I was like, no way, that is insane!','Turns out he was the developer the whole time, oh my god, I am dead, haha!','The thing is I think he was right, because I always play worse when people watch.','Which is why I stopped playing ranked, it is honestly too stressful for me!'];
  const at=(from:number,extra='')=>{for(let i=0;i<out.length;i++)if(out[i].start>=from&&out[i].start<from+36)out[i]={...out[i],text:story[Math.floor((out[i].start-from)/6)]+extra};};
  at(300);at(900,' Opening another case now.');
  return out;
}
test('the best moments are kept, apart, and gambling moments are left out', () => {
  const loud=Array.from({length:1200},(_,i)=>i>=310&&i<315?-8:-30);
  const {moments,gambling}=findMoments(talk(),loud,1200);
  assert.ok(moments.length>=1,'the story at 5:00 is found');
  assert.ok(moments.some(m=>m.start<=300&&m.end>=330),JSON.stringify(moments));
  assert.ok(!moments.some(m=>m.start<=930&&m.end>=900),'nothing from the case opening');
  assert.ok(gambling>=1);
  for(const [i,m] of moments.entries())for(const o of moments.slice(i+1))assert.ok(o.start>=m.end+10||o.end<=m.start-10,'no overlap');
  assert.ok(moments.every(m=>m.end-m.start<=120));
});

// The whole loop with stand-ins for YouTube and the video tools: newest first, gambling and teaser uploads skipped,
// each moment handed to the library, the download deleted, and the progress kept for the next start.
test('raw import goes through the channel, skips gambling and short uploads and keeps only the clips', async () => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'raw-import-'));
  const videos:RawVideo[]=[{id:'aaaaaaaaaa1',title:'GTA 6 IS TOO FUNNY',duration:1200},{id:'aaaaaaaaaa2',title:'Opening 100 Cases on Stake',duration:1800},{id:'aaaaaaaaaa3',title:'Teaser',duration:60}];
  const imported:any[]=[],probes:number[]=[];let downloads=0;
  const run=async(exe:string,args:string[],o:{cwd?:string})=>{
    if(exe==='whisper')await writeFile(path.join(o.cwd!,'speech.json'),JSON.stringify({transcription:talk().map(s=>({offsets:{from:s.start*1000,to:s.end*1000},text:s.text}))}));
    if(exe==='ffmpeg'&&args.some(a=>a.includes('astats')))await writeFile(path.join(o.cwd!,'loud.txt'),Array.from({length:1200},(_,i)=>`lavfi.astats.Overall.RMS_level=${i>=310&&i<315?-8:-30}`).join('\n'));
    if(exe==='ffmpeg'&&args.includes('copy'))await writeFile(args.at(-1)!,'piece');
    if(exe==='ffprobe'&&args.includes('json'))return {stdout:JSON.stringify({format:{duration:'1200'},streams:[{codec_type:'video',start_time:'0'}]}),stderr:''};
    if(exe==='ffprobe'){const [a,b]=args[args.indexOf('-read_intervals')+1].split('%').map(Number);probes.push(b-a);return {stdout:Array.from({length:600},(_,i)=>`${i*2}.000000,K__`).filter(l=>{const t=Number(l.split(',')[0]);return t>=a&&t<=b;}).join('\n'),stderr:''};}
    return {stdout:'',stderr:''};
  };
  const make=()=>{const r:RawImport=new RawImport({file:path.join(dir,'raw-import.json'),tools:async()=>({ffmpeg:'ffmpeg',ffprobe:'ffprobe',whisper:'whisper',model:'model'}),run,
    list:async()=>videos,download:async(_id,d)=>{downloads++;const f=path.join(d,'video.mp4');await writeFile(f,'video');return f;},
    library:{rawRoot:()=>path.join(dir,'raw'),canImport:()=>'',importClip:async input=>{assert.ok(existsSync(input.file));imported.push(input);return {id:'id',ok:true};}},
    busy:()=>false,changed(){},free:async()=>100*1024**3,wait:async(ms)=>{if(ms>=30*60e3)r.close();}});return r;};
  try{
    let raw=make();raw.add('youtube.com/@ohnepixelraw','ohnepixel');await raw.idle();
    const s=raw.status().channels[0];
    assert.equal(s.total,3);assert.equal(s.done,3);assert.equal(s.gambling,1);assert.equal(s.skipped,2);assert.equal(downloads,1,'gambling and teaser uploads are never downloaded');
    assert.ok(imported.length>=1);assert.equal(s.clips,imported.length);
    const first=imported[0];assert.equal(first.streamer,'ohnepixel');assert.equal(first.game,'Grand Theft Auto VI');assert.equal(first.origin.video,'aaaaaaaaaa1');
    assert.ok(first.transcript.length&&first.transcript.every((l:any)=>l.end>0),'speech lines are moved to the clip’s own time');
    assert.equal(first.origin.at%2,0,'pieces start on a keyframe');
    assert.ok(probes.every(p=>p<=21),'only the keyframes near each moment are read');
    assert.deepEqual(readdirSync(path.join(dir,'raw')),[],'the download is deleted');
    // Next start: nothing is downloaded again.
    raw=make();raw.start();await raw.idle();assert.equal(downloads,1);assert.equal(raw.status().channels[0].done,3);
  }finally{await rm(dir,{recursive:true,force:true});}
});

// A stand-in importer whose download fails with `code`; free disk space as given. Runs ~3 hours of fake time.
async function failing(code:string,free=100*1024**3){
  const dir=await mkdtemp(path.join(os.tmpdir(),'raw-refuse-'));let clock=0,waited=0,downloads=0;
  const raw:RawImport=new RawImport({file:path.join(dir,'raw.json'),tools:async()=>({ffmpeg:'f',ffprobe:'p',whisper:'w',model:'m'}),run:async()=>({stdout:'',stderr:''}),
    list:async()=>[{id:'bbbbbbbbbb1',title:'GTA 6',duration:1200},{id:'bbbbbbbbbb2',title:'Krillion',duration:1200}],download:async()=>{downloads++;throw Object.assign(new Error('friendly text'),{code});},
    library:{rawRoot:()=>path.join(dir,'raw'),canImport:()=>'',importClip:async()=>({id:'x',ok:true})},busy:()=>false,changed(){},now:()=>clock,free:async()=>free,
    wait:async(ms)=>{waited+=ms;clock+=ms;if(waited>=3*3600e3)raw.close();}});
  try{raw.add('https://www.youtube.com/@ohnepixelraw','ohnepixel');await raw.idle();return {status:raw.status().channels[0],downloads,state:JSON.parse(await (await import('node:fs/promises')).readFile(path.join(dir,'raw.json'),'utf8'))};}
  finally{await rm(dir,{recursive:true,force:true});}
}
test('YouTube blocking pauses everything for an hour and never skips videos; a removed video is skipped at once', async () => {
  const blocked=await failing('youtube_blocked');
  assert.equal(blocked.status.done,0,'nothing is marked done while YouTube blocks');assert.ok(blocked.downloads>=2&&blocked.downloads<=4,`about one try an hour (${blocked.downloads})`);
  assert.ok(blocked.state.hold_until>0,'the pause is remembered across restarts');
  const gone=await failing('youtube_unavailable');
  assert.equal(gone.status.done,2,'removed or private uploads are skipped');assert.equal(gone.downloads,2);
});
test('with less than 10 GB free nothing is downloaded', async () => {
  const low=await failing('youtube_blocked',5*1024**3);assert.equal(low.downloads,0);assert.match(low.status.message,/10 GB/);
});

// With the real video tool: a cut piece becomes a ready clip in <clips>/<streamer>/<game>/<clip>, with its speech.
const appTool=path.join(process.env.APPDATA??'','Shorts Factory/tools/capture-v1/video/ffmpeg-9.0.2-essentials_build/bin');
const ffmpeg=process.env.FFMPEG??(existsSync(path.join(appTool,'ffmpeg.exe'))?path.join(appTool,'ffmpeg.exe'):'');
test('a piece of a raw video becomes a normal clip', {skip:!ffmpeg&&'no ffmpeg on this computer'}, async () => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'raw-clip-'));
  const tools=new CaptureTools({directory:path.join(dir,'tools/capture-v1'),python:'unused',script:'unused',changed(){}});(tools as any).paths={ffmpeg,ffprobe:path.join(path.dirname(ffmpeg),'ffprobe.exe'),whisper:'x',model:'x'};
  const service=new CaptureService({directory:dir,python:'unused',tools,scanScript:path.join(dir,'no-scan.ps1'),changed(){}});
  try{
    const piece=path.join(dir,'piece.mp4');
    await runMedia(ffmpeg,['-v','error','-y','-f','lavfi','-i','testsrc2=size=640x360:rate=30','-f','lavfi','-i','sine','-t','40','-pix_fmt','yuv420p','-c:v','libx264','-preset','veryfast','-c:a','aac',piece],{timeout:60000});
    const input=()=>({file:piece,source_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',streamer:'ohnepixel',game:'Grand Theft Auto VI',reason:'ohnepixel raw: “GTA 6” at 5:00',event:10,
      transcript:talk().slice(50,56).map((l,i)=>({start:i*6,end:i*6+4,text:l.text})),origin:{kind:'raw' as const,video:'aaaaaaaaaa1',title:'GTA 6‮ evil',at:300}});
    // A half-finished earlier try of the same piece (it failed) is replaced, not kept next to the new one.
    (service as any).candidates.set('old',{id:'old',source_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',streamer:'ohnepixel',game:'',status:'error',created_at:'2026-11-27T00:00:00Z',origin:{kind:'raw',video:'aaaaaaaaaa1',title:'GTA 6',at:300},transcript:[]});
    const {id,ok}=await service.importClip(input());assert.ok(ok);assert.notEqual(id,'old');assert.ok(!service.snapshot().candidates.some(x=>x.id==='old'));
    const c=service.snapshot().candidates.find(x=>x.id===id)!;
    assert.equal(c.status,'ready');assert.ok(Math.abs(c.duration-40)<0.5);assert.equal(c.video_check?.errors,0);
    assert.equal(c.origin?.video,'aaaaaaaaaa1');assert.ok(c.insight&&c.transcript.length===6);
    assert.ok(existsSync(path.join(dir,'clips','ohnepixel')),'filed under the streamer');assert.ok(!existsSync(piece),'the piece was moved, not copied');
    assert.ok(!c.origin!.title.includes('‮'),'direction tricks are removed from titles');
    // The same piece again (an import that started over): no second clip.
    await runMedia(ffmpeg,['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=30','-t','6','-pix_fmt','yuv420p','-c:v','libx264',piece],{timeout:60000});
    // A clip from an earlier version (no 'complete' mark) that the owner renamed is never replaced or deleted.
    (service as any).candidates.set('mine',{id:'mine',source_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',streamer:'ohnepixel',game:'',status:'error',notes:'my note',created_at:'2026-11-27T00:00:00Z',origin:{kind:'raw',video:'aaaaaaaaaa1',title:'GTA 6',at:900},transcript:[]});
    await runMedia(ffmpeg,['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=30','-t','6','-pix_fmt','yuv420p','-c:v','libx264',piece],{timeout:60000});
    const kept=await service.importClip({...input(),origin:{kind:'raw',video:'aaaaaaaaaa1',title:'GTA 6',at:900}});assert.equal(kept.id,'mine');assert.equal(kept.ok,false,'a kept failed clip is not counted as imported');assert.ok(service.snapshot().candidates.some(x=>x.id==='mine'));
    await runMedia(ffmpeg,['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=30','-t','6','-pix_fmt','yuv420p','-c:v','libx264',piece],{timeout:60000});
    const again=await service.importClip(input());assert.equal(again.id,id);assert.equal(service.snapshot().candidates.length,2);assert.ok(!existsSync(piece));
  }finally{service.close();await rm(dir,{recursive:true,force:true});}
});

test('low space while raw work waits behind live work stops it at once and frees the download', async () => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'raw-low-'));let downloads=0,checks=0;
  const raw:RawImport=new RawImport({file:path.join(dir,'raw.json'),tools:async()=>({ffmpeg:'f',ffprobe:'p',whisper:'w',model:'m'}),
    run:async(exe,args)=>({stdout:exe==='p'&&args.includes('json')?JSON.stringify({format:{duration:'1200'},streams:[]}):'',stderr:''}),
    list:async()=>[{id:'cccccccccc1',title:'GTA 6',duration:1200}],download:async(_id,d)=>{downloads++;const f=path.join(d,'video.mp4');await writeFile(f,'v');return f;},
    library:{rawRoot:()=>path.join(dir,'raw'),canImport:()=>'',importClip:async()=>({id:'x',ok:true})},
    // Live work starts right after the download and never stops.
    busy:()=>downloads>0,changed(){},watchEvery:10,free:async()=>++checks===1?100*1024**3:1024**3,
    wait:ms=>new Promise(r=>setTimeout(()=>{if(ms>=60e3)raw.close();r();},5))});
  try{raw.add('https://www.youtube.com/@ohnepixelraw','ohnepixel');await raw.idle();
    const s=raw.status().channels[0];assert.equal(downloads,1);assert.equal(s.done,0);assert.match(s.message,/6 GB/);
    assert.deepEqual(readdirSync(path.join(dir,'raw')),[],'the download was deleted');
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('YouTube errors: blocking is recognised first, unknown failures are retried, not skipped', async () => {
  const { classifyYoutubeError } = await import('../desktop/youtube.js');
  assert.equal(classifyYoutubeError('ERROR: [youtube] x: Sign in to confirm you’re not a bot. This helps protect our community'),'youtube_blocked');
  assert.equal(classifyYoutubeError('ERROR: [youtube] x: HTTP Error 429: Too Many Requests (live chat)'),'youtube_blocked');
  assert.equal(classifyYoutubeError('ERROR: [youtube] x: Video unavailable. This video has been removed'),'youtube_unavailable');
  assert.equal(classifyYoutubeError('ERROR: something odd happened'),'youtube_failed');
});

test('after a restart the channel line still says it is waiting, and until when', async () => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'raw-wait-'));
  try{
    await writeFile(path.join(dir,'raw.json'),JSON.stringify({version:1,hold_until:Date.now()+3600e3,hold_reason:'YouTube is refusing downloads for now. Trying again in an hour.',channels:[{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',url:'https://www.youtube.com/@x/videos',streamer:'x',name:'@x',on:true,videos:[],done:{}}]}));
    const raw=new RawImport({file:path.join(dir,'raw.json'),tools:async()=>({ffmpeg:'f',ffprobe:'p',whisper:'w',model:'m'}),run:async()=>({stdout:'',stderr:''}),list:async()=>[],download:async()=>'',
      library:{rawRoot:()=>path.join(dir,'raw'),canImport:()=>'',importClip:async()=>({id:'x',ok:true})},busy:()=>false,changed(){}});
    assert.match(raw.status().channels[0].message,/^YouTube is refusing downloads for now\. Next try at \d/);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('Twitch channel links become its past broadcasts', () => {
  assert.equal(rawChannelUrl('twitch.tv/OhnePixel'),'https://www.twitch.tv/ohnepixel/videos?filter=archives&sort=time');
  assert.equal(rawChannelUrl('https://www.twitch.tv/ohnepixel/videos'),'https://www.twitch.tv/ohnepixel/videos?filter=archives&sort=time');
  assert.throws(()=>rawChannelUrl('https://www.twitch.tv/videos/2924046310'));
});

// Twitch: oldest first, a broadcast only once its length stopped changing, only the sound downloaded whole, the
// picture fetched per moment, and a YouTube block does not stop it.
test('Twitch broadcasts: sound first, then only the chosen minutes; oldest first; a running stream waits', async () => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'raw-twitch-'));
  let clock=Date.parse('2026-11-27T12:00:00Z'),listings=0;const sections:{id:string;from:number;length:number}[]=[],downloads:string[]=[],imported:any[]=[];
  const vods=()=>[{id:'v2941322278',title:'GTA 6 LIVE',duration:3600*listings},{id:'v2940322036',title:'GTA 6 FULL PLAYTHROUGH',duration:1200},{id:'v2939324211',title:'OPENING 100 CASES',duration:1200}];
  const run=async(exe:string,args:string[],o:{cwd?:string})=>{
    if(exe==='whisper')await writeFile(path.join(o.cwd!,'speech.json'),JSON.stringify({transcription:talk().map(s=>({offsets:{from:s.start*1000,to:s.end*1000},text:s.text}))}));
    if(exe==='ffmpeg'&&args.some(a=>a.includes('astats')))await writeFile(path.join(o.cwd!,'loud.txt'),Array.from({length:1200},(_,i)=>`lavfi.astats.Overall.RMS_level=${i>=310&&i<315?-8:-30}`).join('\n'));
    if(exe==='ffprobe'&&args.includes('json'))return {stdout:JSON.stringify({format:{duration:'1200'},streams:[]}),stderr:''};
    if(exe==='ffprobe')throw new Error('no keyframe probing for Twitch');
    return {stdout:'',stderr:''};
  };
  const raw:RawImport=new RawImport({file:path.join(dir,'raw.json'),tools:async()=>({ffmpeg:'ffmpeg',ffprobe:'ffprobe',whisper:'whisper',model:'m'}),run,
    list:async()=>{listings++;return vods();},
    download:async(id,d,_s,source)=>{assert.equal(source,'twitch');downloads.push(id);const f=path.join(d,'audio.mp4');await writeFile(f,'a');return f;},
    section:async(id,from,length,file)=>{sections.push({id,from,length});await writeFile(file,'piece');return file;},
    library:{rawRoot:()=>path.join(dir,'raw'),canImport:()=>'',importClip:async input=>{imported.push(input);return {id:'x',ok:true};}},
    busy:()=>false,changed(){},free:async()=>100*1024**3,now:()=>clock,
    wait:async ms=>{clock+=ms;if(clock>Date.parse('2026-11-28T06:00:00Z'))raw.close();}});
  try{
    // A YouTube block is in force: Twitch carries on regardless.
    (raw as any).state.hold_until=clock+24*3600e3;(raw as any).state.hold_reason='YouTube is refusing downloads for now.';
    raw.add('twitch.tv/ohnepixel','ohnepixel');await raw.idle();
    assert.deepEqual(downloads,['v2940322036'],'oldest first; the gambling title is skipped; the stream still growing waits');
    assert.ok(sections.length>=1&&sections.every(s=>s.id==='v2940322036'&&s.length<=135));
    assert.equal(imported[0].origin.at,sections[0].from,'the clip starts exactly where the piece was cut');
    assert.ok(imported[0].transcript.every((l:any)=>l.start>=0));
    const s=raw.status().channels[0];assert.equal(s.gambling,1);assert.match(s.name,/ohnepixel \(Twitch broadcasts\)/);
  }finally{await rm(dir,{recursive:true,force:true});}
});

// A Twitch broadcast whose download fails with `fail`; the listing says it is 1200 s long (stable).
async function twitchFailing(fail:()=>Error,audioSeconds='1200',until='2026-11-27T19:45:00Z',runFail?:(exe:string)=>Error|undefined,sectionFail?:()=>Error){
  const dir=await mkdtemp(path.join(os.tmpdir(),'raw-twfail-'));let clock=Date.parse('2026-11-27T12:00:00Z'),downloads=0;
  const vod={id:'v2915798244',title:'GTA 6 FULL PLAYTHROUGH',duration:1200};
  const raw:RawImport=new RawImport({file:path.join(dir,'raw.json'),tools:async()=>({ffmpeg:'f',ffprobe:'p',whisper:'w',model:'m'}),
    run:async(exe,args,o)=>{const e=runFail?.(exe);if(e)throw e;if(exe==='w')await writeFile(path.join(o.cwd!,'speech.json'),JSON.stringify({transcription:talk().map(x=>({offsets:{from:x.start*1000,to:x.end*1000},text:x.text}))}));if(exe==='f'&&args.some(x=>x.includes('astats')))await writeFile(path.join(o.cwd!,'loud.txt'),'');return {stdout:exe==='p'&&args.includes('json')?JSON.stringify({format:{duration:audioSeconds},streams:[]}):'',stderr:''};},
    list:async()=>[vod],download:async(_i,d)=>{downloads++;const e=fail();if(e)throw e;const f=path.join(d,'audio.mp4');await writeFile(f,'a');return f;},section:async(_i,_f,_l,file)=>{const e=sectionFail?.();if(e)throw e;await writeFile(file,'p');return file;},
    library:{rawRoot:()=>path.join(dir,'raw'),canImport:()=>'',importClip:async()=>({id:'x',ok:true})},busy:()=>false,changed(){},free:async()=>100*1024**3,now:()=>clock,
    wait:async ms=>{clock+=ms;if(clock>Date.parse(until))raw.close();}});
  try{raw.add('twitch.tv/ohnepixel','ohnepixel');
    await raw.idle();return {downloads,status:raw.status().channels[0],state:(raw as any).state};}
  finally{await rm(dir,{recursive:true,force:true});}
}
const media=(detail:string,timedOut=false)=>Object.assign(new Error('Media operation failed'),{detail,timedOut});
// A broadcast that fails 5 times is put aside for a day, never skipped for good.
test('Twitch: network trouble, a missing piece or a time-out pause Twitch and keep the broadcast; a deleted one is skipped', async () => {
  for(const e of [media('ERROR: fragment 12 not found, unable to continue'),media('HTTP Error 429: Too Many Requests'),media('',true)]){
    const r=await twitchFailing(()=>e);
    assert.equal(r.status.done,0,`kept for later: ${e.detail}`);assert.ok(r.state.twitch_hold?.until>0);assert.ok(r.downloads>=2&&r.downloads<=5,`at most every 30 minutes, 5 tries (${r.downloads})`);
  }
  const gone=await twitchFailing(()=>media('ERROR: [twitch:vod] 2915798244: Video 2915798244 does not exist'));
  assert.equal(gone.status.done,1);assert.equal(gone.downloads,1);
});
test('Twitch: sound shorter than the broadcast is not used (the clip times would be off)', async () => {
  const r=await twitchFailing(()=>undefined as any,'1100');
  assert.equal(r.status.done,0);assert.match(r.status.message,/Twitch didn’t deliver/);
});
test('Twitch: a broadcast that keeps failing is put aside for a day, never skipped; a local error is not blamed on Twitch', async () => {
  const r=await twitchFailing(()=>media('HTTP Error 503'),'1200','2026-11-28T03:00:00Z');
  assert.equal(r.status.done,0,'never skipped for Twitch trouble');assert.ok(r.state.deferred?.['v2915798244']>0,'put aside for a day');
  // The speech tool fails locally with "not found": not a Twitch verdict, the broadcast is not marked unavailable.
  const local=await twitchFailing(()=>undefined as any,'1200','2026-11-27T19:45:00Z',exe=>exe==='w'?media('model.bin: not found'):undefined);
  assert.equal(local.status.gambling,0);assert.ok(!Object.values(local.state.channels[0].done).some((d:any)=>d.skipped==='unavailable'));
});
test('Twitch: a 404 on one piece never drops the broadcast; only the whole broadcast missing does', async () => {
  const speech=(exe:string)=>exe==='w'?undefined:undefined;
  const r=await twitchFailing(()=>undefined as any,'1200','2026-11-27T19:45:00Z',speech,()=>media('HTTP Error 404: Not Found'));
  assert.ok(!Object.values(r.state.channels[0].done).some((d:any)=>d.skipped==='unavailable'),'not marked unavailable');
  assert.ok(r.state.twitch_hold?.until>0,'Twitch waits instead');
});
