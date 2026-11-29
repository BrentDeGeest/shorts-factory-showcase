import { DatabaseSync } from 'node:sqlite';
import { randomUUID,createHash } from 'node:crypto';
import { createReadStream,mkdirSync } from 'node:fs';
import { mkdir,readFile,writeFile,stat,statfs,rm,readdir } from 'node:fs/promises';
import path from 'node:path';
import type { ShortSource,ShortProject,ShortSettings,SubtitleLine,ShortsSnapshot,UploadVisibility } from '../packages/contracts/src/shorts.js';
import { CaptureTools } from './capture-tools.js';
import { MediaError, runMedia } from './capture-process.js';
import { activity } from './activity-log.js';
import { managedId } from './clip-stories.js';
import { withBadge,shortSettings,subtitleLines,sourceLines,captionAss,verticalFilter,thumbnailAss,thumbnailFilter } from './shorts-format.js';
import { captionChars,wordTimed,regroup,parseFixes,fixLines,tidyRules,punctuateFrom,addFaces,type WordFix } from '../packages/contracts/src/captions.js';
import { envelope,speechArguments,speechLines } from './speech-words.js';
import { priorityGame } from './clip-quality.js';
import { nameOf } from '../packages/contracts/src/titles.js';
import { renameIn } from './streamer-names.js';
import { checkPlan, checkAuto, checkMeta, defaultPlan, defaultAuto, defaultMeta, nextSlot } from './posting-plan.js';
import type { SocialPost } from '../packages/contracts/src/shorts.js';
import type { ShortContext } from '../packages/contracts/src/shorts.js';
import { bigHeight, chatWidth, camPixels } from '../packages/contracts/src/shorts.js';
import { cleanTags, guessedAboutLine } from '../packages/contracts/src/titles.js';
import { suggestedFont,fitSize,defaultFontSize } from '../packages/contracts/src/fonts.js';
import { copyFile,realpath,rename } from 'node:fs/promises';
import { closeHoles, cutFor, cutLength } from './av-sync.js';
export type Uploader={stats?(ids:string[]):Promise<Map<string,import('./youtube-upload.js').VideoStats>>;update?(videoId:string,details:{title:string;description:string;tags?:string[]}):Promise<void>;retire?(videoId:string):Promise<void>;publish?(videoId:string):Promise<void>;thumbnail?(videoId:string,image:Buffer):Promise<void>;ready():Promise<void>;send(job:{publish_at?:string;file:string;bytes:number;title:string;description:string;tags?:string[];visibility:UploadVisibility;session?:string;signal:AbortSignal;onSession(uri:string):void;onProgress(sent:number,finalSent:boolean):void}):Promise<string>;confirm(id:string,visibility:UploadVisibility,publishAt?:string):Promise<{privacy:UploadVisibility;processing:boolean}>};
// Facebook and Instagram (desktop/meta-posting.ts). An error with noAnswer: the request was sent but Meta did not answer.
export type MetaPoster={caption(title:string,description:string):string;facebook(job:{file:string;bytes:number;caption:string;title:string;at?:string},hooks:{started(id:string):void;finishing():void}):Promise<string>;prepare(job:{file:string;bytes:number;caption:string;title:string},started:(id:string)=>void):Promise<string>;state(container:string):Promise<string>;publish(container:string):Promise<string>};
const sha=async(file:string)=>{const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');};
// moment: when chat reacted, in source seconds (used to pick the thumbnail frame).
export type EditorSource={chat?():Promise<{chat:import('./chat-render.js').SavedChat;streamer:string}|undefined>;moment?:number;poster?:string;tags?:string[];context?:ShortContext;description?:string;file:string;url:string;title:string;duration:number;start:number;end:number;captions:SubtitleLine[]};
// The description is still the app's own: what it last wrote, or (for Shorts from before 0.35.0) only lines the app makes.
function appWritten(p:ShortProject){
  if(p.description_auto!==undefined)return p.description===p.description_auto;
  const parts=p.description.split('\n\n'),from=parts.findIndex(x=>x.startsWith('Clip from '));if(from<0)return false;
  return parts.slice(0,from).every(x=>x.startsWith('“')||guessedAboutLine.test(x)||/^[A-Z][\w'’]* (?:talks about|tells a story about|playing) [^\n]+\.$/.test(x));
}
// A YouTube video id from a link the owner pastes: youtu.be/ID, youtube.com/watch?v=ID, /shorts/ID, or Studio's /video/ID.
export function videoIdFrom(link:string){const m=/^(?:https?:\/\/)?(?:www\.|m\.|studio\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|video\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&#/].*)?$/.exec(link.trim());return m?.[1];}
// The layout follows what the clip is about. Talking (a discussion or story): the streamer takes the top half of the phone,
// the gameplay below it, with the Twitch chat running beside the gameplay when it was saved, so something moves on
// screen. The facecam area comes from the streamer's saved look or from face detection; when it is not known the
// whole picture is shown (never zoomed gameplay, which cuts the facecam off). Everything else: gameplay big.
// With the facecam area known, the gameplay half is moved sideways so the stream's own webcam is not shown twice.
export function talkLayout(chat?:{count:number},cam?:{cam_x?:number;cam_w?:number}):Partial<ShortSettings>{
  const out:Partial<ShortSettings>={layout:'stack',cam_share:.5,cam_below:false,caption_y:.66,cam_chat:(chat?.count??0)>=5};
  if(cam?.cam_x!==undefined&&cam.cam_w!==undefined){const shown=Math.min(1,1080/(960*16/9)),room=1-shown;
    // A small margin: webcam frames and borders often reach a little past the face area.
    if(room>0&&cam.cam_x+cam.cam_w<=.5)out.crop_x=Math.round(Math.min(1,(cam.cam_x+cam.cam_w+.025)/room)*1000)/1000;
    else if(room>0&&cam.cam_x>=.5)out.crop_x=Math.round(Math.max(0,(cam.cam_x-.025-shown)/room)*1000)/1000;}
  return out;
}
// Gameplay first (the priority game, GTA 6): the game on top, bigger, the streamer below with the chat beside them.
export function gameLayout(chat?:{count:number},cam?:{cam_x?:number;cam_w?:number}):Partial<ShortSettings>{
  const out:Partial<ShortSettings>={layout:'stack',cam_share:.4,cam_below:true,caption_y:.52,cam_chat:(chat?.count??0)>=5};
  if(cam?.cam_x!==undefined&&cam.cam_w!==undefined){const shown=Math.min(1,1080/(1152*16/9)),room=1-shown;
    if(room>0&&cam.cam_x+cam.cam_w<=.5)out.crop_x=Math.round(Math.min(1,(cam.cam_x+cam.cam_w+.025)/room)*1000)/1000;
    else if(room>0&&cam.cam_x>=.5)out.crop_x=Math.round(Math.max(0,(cam.cam_x-.025-shown)/room)*1000)/1000;}
  return out;
}
export function autoLayout(kind:string|undefined,look:Partial<ShortSettings>|undefined,chat?:{count:number;hype:boolean},game?:string):Partial<ShortSettings> {
  const talking=kind==='discussion'||kind==='story',camKnown=look?.cam_x!==undefined&&look?.cam_w!==undefined;
  // GTA 6: talking clips get the streamer on top, everything else the game on top and the streamer below.
  if(priorityGame(game)&&!talking)return camKnown?gameLayout(chat,look):{layout:'big'};
  // Chat's reaction is the point (not mostly talking, chat went off) and the chat was saved: Twitch chat on the right.
  if(!talking&&chat&&chat.count>=5&&chat.hype)return {layout:'chat'};
  if(talking)return camKnown?talkLayout(chat,look):{layout:'fit'};
  return {layout:'big'};
}
// No usable written description: the strongest line the streamer says in the cut, as a quote (specific, never generic).
export function quoteLine(p:{captions:{start:number;end:number;text:string;speaker?:number}[];settings:{start:number;end:number}}){
  const lines=p.captions.filter(c=>c.end>p.settings.start&&c.start<p.settings.end&&!c.speaker).map(c=>c.text.replace(/\s+/g,' ').trim());
  // Neighbouring lines joined into sentences, then the one with the most words between 6 and 18.
  const sentences=lines.join(' ').split(/(?<=[.!?])\s+/).map(s=>s.trim()).filter(s=>{const n=s.split(' ').length;return n>=6&&n<=18;});
  const best=sentences.sort((a,b)=>b.split(' ').length-a.split(' ').length)[0];
  return best?`“${best.replace(/^[a-z]/,c=>c.toUpperCase()).replace(/[,;:]$/,'')}”`:'';
}
export class ShortsService {
 private db:DatabaseSync;private projects=new Map<string,ShortProject>();private controller?:AbortController;private closed=false;private sending?:{id:string;controller:AbortController};private background?:Promise<void>;private publishing=new Set<string>();
 constructor(private options:{renderFrom?:string[];music?:{state:{ready:boolean;phase:string;percent:number};separate(input:string,output:string,signal?:AbortSignal,progress?:(percent:number)=>void):Promise<void>};betterModel?():string|undefined;badge?:string;facecam?(o:{video:string;start:number;end:number;signal?:AbortSignal}):Promise<import('./facecam.js').CamRegion|undefined>;directory:string;tools:CaptureTools;source(source:ShortSource):Promise<EditorSource>;changed():void;font?(id:string|undefined):Promise<{family:string;file?:string}|undefined>;fonts?():Promise<import('../packages/contracts/src/fonts.js').CaptionFont[]>;chatRenderer?:{render(o:{chat:import('./chat-render.js').SavedChat;streamer:string;hidden?:string[];start:number;end:number;width:number;height:number;dir:string;ffmpeg:string;signal:AbortSignal}):Promise<string>};writer?:{state:{phase:string;percent:number;ready:boolean;busy?:boolean};write(input:{text:string;streamer?:string;game?:string;kind?:string},urgent?:boolean):Promise<{titles:string[];description:string}>;describe?(input:{text:string;streamer?:string;game?:string;kind?:string},urgent?:boolean):Promise<string>;tidy?(lines:string[],options:{streamer?:string;game?:string}):Promise<string>}}) {
  mkdirSync(options.directory,{recursive:true});this.db=new DatabaseSync(path.join(options.directory,'shorts.sqlite'));this.db.exec('CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');this.db.exec('CREATE TABLE IF NOT EXISTS presets (name TEXT PRIMARY KEY,data TEXT NOT NULL)');
  for(const row of this.db.prepare('SELECT id,data FROM projects LIMIT 2000').all())try{const p=JSON.parse(String(row.data)) as ShortProject;if(!managedId.test(String(row.id))||p.id!==row.id)continue;if(p.status==='working'){p.status='editing';p.message='Work was interrupted. Your changes are saved; try again.';this.resume.push(p.id);}else if(/^Waiting to render/.test(p.message??'')&&['prepared','editing','error','review'].includes(p.status))this.resume.push(p.id);
   // An upload cut off after its last bytes left may have finished: never resend it blindly.
   if(p.upload?.thumbnail?.state==='waiting'){p.upload.thumbnail.state='failed';p.upload.thumbnail.message='The app closed before the thumbnail was sent. Send it again.';}
   if(p.upload&&p.upload.state==='failed'&&p.upload.final_sent&&!p.upload.video_id){p.upload.state='unknown';p.upload.message='The last part of this upload was sent, so it may have arrived. Check YouTube Studio before uploading again.';}
   if(p.upload&&['uploading','checking'].includes(p.upload.state)){const unsure=p.upload.final_sent||p.upload.state==='checking';p.upload.state=unsure?'unknown':'failed';p.upload.message=unsure?'The app closed as the upload was finishing. Check YouTube Studio before uploading again.':'The upload was interrupted. Upload again to continue where it stopped.';}
   // 0.14.0 grouped words six at a time, cutting sentences apart. Regroup every Short that is not uploaded, once.
   if((p.caption_version??1)<2){if(p.status!=='uploaded'&&!p.upload?.video_id&&p.captions.some(wordTimed)){try{p.captions=subtitleLines(regroup(p.captions,captionChars(fitSize(p.settings.font_size,this.fontFor(p)))),p.duration);p.revision++;p.approved_hash=undefined;p.approved_revision=undefined;if(['review','ready'].includes(p.status)){p.status='editing';p.message='Subtitles were regrouped into whole sentences. Render again to review.';}}catch{}}p.caption_version=2;this.db.prepare('INSERT OR REPLACE INTO projects VALUES (?,?)').run(p.id,JSON.stringify(p));}
   // 0.31.0: descriptions no longer open with a guessed topic. Drop that line from Shorts not uploaded or approved yet.
   if(p.status!=='uploaded'&&!p.upload?.video_id&&p.approved_hash===undefined){const parts=p.description.split('\n\n');if(parts.length>1&&guessedAboutLine.test(parts[0].trim())){p.description=parts.slice(1).join('\n\n');this.db.prepare('INSERT OR REPLACE INTO projects VALUES (?,?)').run(p.id,JSON.stringify(p));}}
   this.projects.set(p.id,p);}catch{}
 }
 // 0.69.0: the render line lives in memory. Shorts still waiting (or cut off mid-render) when the app closed are
 // handed back once at start-up, so they render again instead of saying "Waiting to render" forever.
 private resume:string[]=[];
 resumable(){const r=this.resume;this.resume=[];return r;}
 // A Short that could not be rendered by itself says why, and stays in Ready to edit.
 note(id:string,message:string){const p=this.projects.get(id);if(p&&p.status!=='working'){p.message=message.slice(0,300);this.persist(p);}}
 markHandoff(id:string){const p=this.projects.get(id);if(p){p.ai_handoff=new Date().toISOString();this.persist(p);}}
 // Resolves when the automatic subtitle timing started by create() has finished.
 async settle(){await this.background;}
 // Posting schedule and automatic Shorts, saved with the Shorts.
 private setting<T>(name:string,fallback:T,check:(v:unknown)=>T):T{try{const row=this.db.prepare('SELECT data FROM presets WHERE name=?').get(name);return row?check(JSON.parse(String(row.data))):fallback;}catch{return fallback;}}
 postingPlan(){return this.setting('__posting',defaultPlan,checkPlan);}
 autoShorts(){return this.setting('__auto',defaultAuto,checkAuto);}
 metaPlan(){return this.setting('__meta',defaultMeta,checkMeta);}
 setMetaPlan(input:unknown){const v=checkMeta(input);this.db.prepare('INSERT OR REPLACE INTO presets VALUES (?,?)').run('__meta',JSON.stringify(v));this.options.changed();return v;}
 setPostingPlan(input:unknown){const v=checkPlan(input);this.db.prepare('INSERT OR REPLACE INTO presets VALUES (?,?)').run('__posting',JSON.stringify(v));this.options.changed();return v;}
 setAutoShorts(input:unknown){const v=checkAuto(input);this.db.prepare('INSERT OR REPLACE INTO presets VALUES (?,?)').run('__auto',JSON.stringify(v));this.options.changed();return v;}
 autoToday(){const day=new Date();day.setHours(0,0,0,0);return [...this.projects.values()].filter(p=>p.auto&&Date.parse(p.created_at)>=day.getTime()).length;}
 // Approved Shorts waiting for a slot, oldest approval first.
 private waitingToPost(){return [...this.projects.values()].filter(p=>p.status==='ready'&&!!p.approved_hash&&p.approved_hash===p.render_hash&&p.approved_revision===p.revision&&!p.upload?.video_id&&!['uploading','checking','unknown'].includes(p.upload?.state??'')&&!p.uploaded_at).sort((a,b)=>Date.parse(a.approved_at??a.updated_at)-Date.parse(b.approved_at??b.updated_at));}
 private takenSlots(){const now=Date.now();return [...this.projects.values()].flatMap(p=>{const t=Date.parse(p.upload?.publish_at??'');return Number.isFinite(t)&&t>now&&p.upload?.state!=='failed'?[t]:[];});}
 posting():import('../packages/contracts/src/shorts.js').Posting{
  const plan=this.postingPlan(),now=Date.now(),upcoming:import('../packages/contracts/src/shorts.js').Posting['upcoming']=[];
  for(const p of this.projects.values()){const t=Date.parse(p.upload?.publish_at??'');if(Number.isFinite(t)&&t>now&&p.upload?.state!=='failed'&&!p.upload?.public_at)upcoming.push({id:p.id,title:p.title,at:new Date(t).toISOString(),state:p.upload?.state==='done'?'scheduled':'uploading',...(p.social?.facebook?{facebook:p.social.facebook.state}:{}),...(p.social?.instagram?{instagram:p.social.instagram.state}:{})});}
  if(plan.on){const taken=this.takenSlots();for(const p of this.waitingToPost()){const t=nextSlot(plan,taken,now);if(t===undefined)break;taken.push(t);upcoming.push({id:p.id,title:p.title,at:new Date(t).toISOString(),state:'waiting'});}}
  upcoming.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  return {plan,auto:this.autoShorts(),auto_today:this.autoToday(),upcoming:upcoming.slice(0,50),meta:this.metaPlan()};
 }
 // Uploads the next approved Short into its slot (one at a time; an upload that fails waits 30 minutes).
 private postBackoff=new Map<string,number>();
 // View counts of every Short that is on YouTube (also earlier uploads of it: the newest one counts). Stored on the
 // Short; the clip clean-up and the Shorts list read them. Returns how many Shorts got numbers.
 async refreshViews(uploader:Uploader){
  if(!uploader.stats)return 0;
  const ids=new Map<string,ShortProject>();for(const p of this.projects.values())if(p.upload?.video_id&&p.upload.state==='done')ids.set(p.upload.video_id,p);
  if(!ids.size)return 0;
  const step=activity.step('youtube','views',{videos:ids.size});
  try{
   const stats=await uploader.stats([...ids.keys()]),at=new Date().toISOString();let n=0,total=0;
   for(const [id,p] of ids){const s=stats.get(id);if(!s)continue;p.views={count:s.views,likes:s.likes,comments:s.comments,at,...(s.published_at?{published_at:s.published_at}:{}),...(s.privacy?{privacy:s.privacy}:{})};total+=s.views;n++;if(!this.closed)this.db.prepare('INSERT OR REPLACE INTO projects VALUES (?,?)').run(p.id,JSON.stringify(p));}
   if(n)this.options.changed();step.ok({read:n,missing:ids.size-n,total_views:total});return n;
  }catch(error){step.fail(error);throw error;}
 }
 async postTick(uploader:Uploader){
  const plan=this.postingPlan();if(!plan.on||this.sending||this.closed)return;
  const p=this.waitingToPost().find(p=>(this.postBackoff.get(p.id)??0)<=Date.now());if(!p)return;
  const t=nextSlot(plan,this.takenSlots(),Date.now());if(t===undefined)return;
  try{await this.upload(p.id,'private',uploader,new Date(t).toISOString());}catch(error){this.postBackoff.set(p.id,Date.now()+30*60*1000);this.note(p.id,`Not scheduled yet: ${error instanceof Error?error.message:'the upload did not start.'} Tried again in 30 minutes.`);}
 }
 // Facebook and Instagram follow the YouTube schedule: a Short scheduled on YouTube goes out on both at the same time.
 // Facebook is scheduled ahead (Meta publishes it); Instagram cannot be scheduled, so its video is sent 20 minutes before
 // the slot and the app publishes it at the slot. Only the approved video that went to YouTube is sent. One request at a
 // time. A post whose last request got no answer becomes "unknown" and is never sent again by itself.
 private socialBusy=false;
 private socialDue(p:ShortProject){
  const u=p.upload,at=Date.parse(u?.publish_at??'');
  return !!u&&u.state==='done'&&Number.isFinite(at)&&!!p.approved_hash&&u.hash===p.approved_hash&&p.approved_hash===p.render_hash&&!!p.render_version&&at>Date.now()-60*60000?at:undefined;
 }
 private setSocial(p:ShortProject,where:'facebook'|'instagram',post:Partial<SocialPost>&{state:SocialPost['state']}){
  const old=p.social?.[where];if(old?.state!==post.state||post.message&&old?.message!==post.message)activity.event(where,post.state,{short:p.id.slice(0,8),message:post.message,tries:post.tries},post.state==='failed'||post.state==='unknown'?'warn':'info');p.social={...p.social,[where]:{at:p.upload!.publish_at!,hash:p.approved_hash!,message:'',...old,...post,updated_at:new Date().toISOString()}};this.persist(p);
 }
 // A failed post is tried again up to 3 times, 15 minutes apart.
 private retryable(post?:SocialPost){return !post||(post.state==='failed'&&(post.tries??0)<3&&Date.parse(post.updated_at)<Date.now()-15*60000);}
 // The owner posted this one by hand (or wants it left out): the app leaves Facebook and Instagram alone for it.
 skipSocial(id:unknown){const p=this.project(id);if(!p.upload?.publish_at||!p.approved_hash)throw new Error('Only a scheduled Short can be left out.');for(const w of ['facebook','instagram'] as const){const post=p.social?.[w];if(!post||post.state==='failed')this.setSocial(p,w,{state:'skipped',message:'Left out: posted by hand or not wanted here.'});}}
 async socialTick(poster:MetaPoster){
  const plan=this.metaPlan();if(!plan.on||this.socialBusy||this.closed)return;
  this.socialBusy=true;
  try{
   const now=Date.now(),due=[...this.projects.values()].flatMap(p=>{const at=this.socialDue(p);return at===undefined?[]:[{p,at}];}).sort((a,b)=>a.at-b.at);
   for(const {p,at} of due){
    const fb=p.social?.facebook,ig=p.social?.instagram;
    // Instagram first when its slot is here: posting on time matters more than starting the next upload.
    if(plan.instagram&&ig?.state==='preparing'&&ig.container&&now>=at){await this.instagramGo(p,poster,ig.container,at);return;}
    if(plan.facebook&&this.retryable(fb)&&(at>now+12*60000||now>=at)){await this.facebookGo(p,poster,at>now+12*60000?new Date(at).toISOString():undefined);return;}
    if(plan.instagram&&this.retryable(ig)&&at-now<=20*60000){await this.instagramReady(p,poster);return;}
   }
  }finally{this.socialBusy=false;}
 }
 private async socialMedia(p:ShortProject){const media=await this.media(p.id,p.render_version!);if(await sha(media.file)!==p.approved_hash)throw new Error('The saved video no longer matches the approved version.');return media;}
 private async facebookGo(p:ShortProject,poster:MetaPoster,at?:string){
  const tries=(p.social?.facebook?.tries??0)+1;let finishing=false;
  this.setSocial(p,'facebook',{state:'failed',tries,message:'Sending to Facebook…',id:undefined});
  try{
   const media=await this.socialMedia(p);
   const id=await poster.facebook({file:media.file,bytes:media.bytes,caption:poster.caption(p.title,p.description),title:p.title,...(at?{at}:{})},{started:id=>this.setSocial(p,'facebook',{state:'failed',id}),finishing:()=>{finishing=true;}});
   this.setSocial(p,'facebook',{state:at?'scheduled':'published',id,message:at?`Scheduled on Facebook for ${new Date(at).toLocaleString()}.`:'Posted on Facebook.'});
  }catch(error){
   const unknown=finishing&&(error as {noAnswer?:boolean}).noAnswer===true,message=error instanceof Error?error.message:'Facebook did not take it.';
   this.setSocial(p,'facebook',unknown?{state:'unknown',message:'Facebook did not answer after the Reel was sent. Check the page in Meta Business Suite; the app does not send it again.'}:{state:'failed',message:`${message}${tries<3?' Tried again in 15 minutes.':''}`});
  }
 }
 private async instagramReady(p:ShortProject,poster:MetaPoster){
  const tries=(p.social?.instagram?.tries??0)+1;
  this.setSocial(p,'instagram',{state:'failed',tries,message:'Sending the video to Instagram…',container:undefined,id:undefined});
  try{
   const media=await this.socialMedia(p);
   const container=await poster.prepare({file:media.file,bytes:media.bytes,caption:poster.caption(p.title,p.description),title:p.title},id=>this.setSocial(p,'instagram',{state:'failed',container:id}));
   this.setSocial(p,'instagram',{state:'preparing',container,message:'Instagram has the video. It goes up at its time.'});
  }catch(error){this.setSocial(p,'instagram',{state:'failed',message:`${error instanceof Error?error.message:'Instagram did not take it.'}${tries<3?' Tried again in 15 minutes.':''}`});}
 }
 private async instagramGo(p:ShortProject,poster:MetaPoster,container:string,at:number){
  try{
   const state=await poster.state(container);
   if(state==='IN_PROGRESS'){if(Date.now()>at+45*60000)this.setSocial(p,'instagram',{state:'failed',message:'Instagram was still processing the video 45 minutes after its time. Tried again in 15 minutes.'});return;}
   if(state==='PUBLISHED'){this.setSocial(p,'instagram',{state:'published',message:'Posted on Instagram.'});return;}
   if(state!=='FINISHED'){this.setSocial(p,'instagram',{state:'failed',container:undefined,message:'Instagram could not process the video. Tried again in 15 minutes.'});return;}
  }catch(error){if((error as {kind?:string}).kind==='auth')this.setSocial(p,'instagram',{state:'preparing',message:error instanceof Error?error.message:'Instagram sign-in is needed.'});return;}
  // The video Instagram has must still be the approved one.
  const now=await this.media(p.id,p.render_version!).then(m=>sha(m.file)).catch(()=>'');
  if(now!==p.approved_hash||p.approved_hash!==p.social?.instagram?.hash){this.setSocial(p,'instagram',{state:'failed',tries:3,message:'The video changed after it was sent to Instagram, so it was not posted.'});return;}
  try{const id=await poster.publish(container);this.setSocial(p,'instagram',{state:'published',id,message:'Posted on Instagram.'});}
  catch(error){const unknown=(error as {noAnswer?:boolean}).noAnswer===true;this.setSocial(p,'instagram',unknown?{state:'unknown',message:'Instagram did not answer when the Reel was posted. Check @mychannel; the app does not post it again.'}:{state:'failed',message:`${error instanceof Error?error.message:'Instagram did not post it.'} Tried again in 15 minutes.`});}
 }
 // The render line. Renders the owner presses go first; background renders (start-up upgrades, AI answers) wait at the
 // back. One render at a time; the next starts when the current one (or other work on a Short) is done.
 private line:string[]=[];private pumping=false;private now?:{id:string;step:string;percent:number;started:number;steps:number};
 // Seconds of work per second of Short, learned from finished renders (premium Shorts take longer).
 private speed(premium:boolean){try{const row=this.db.prepare('SELECT data FROM presets WHERE name=?').get(premium?'__speed_premium':'__speed');const v=Number(row?.data);if(Number.isFinite(v)&&v>.2&&v<60)return v;}catch{}return premium?9:4;}
 private learnSpeed(premium:boolean,seconds:number,length:number){if(length<3||seconds<=0)return;const v=Math.max(.3,Math.min(50,seconds/length)),old=this.speed(premium);try{this.db.prepare('INSERT OR REPLACE INTO presets VALUES (?,?)').run(premium?'__speed_premium':'__speed',String(Math.round((old*.6+v*.4)*100)/100));}catch{}}
 private estimate(p:ShortProject){return Math.round((p.settings.end-p.settings.start)*this.speed(this.premium(p)))+5;}
 renderQueue():import('../packages/contracts/src/shorts.js').RenderQueue{
  const cur=this.now&&this.projects.get(this.now.id);let left=0;
  const current=cur&&this.now?{id:cur.id,title:cur.title,step:this.now.step,percent:Math.round(this.now.percent),left:Math.max(0,Math.round(this.now.percent>=10?(Date.now()-this.now.started)/1000*(100-this.now.percent)/this.now.percent:this.estimate(cur)*(1-this.now.percent/100)))}:undefined;
  left=current?.left??0;
  const waiting=this.line.flatMap(id=>{const p=this.projects.get(id);if(!p)return [];left+=this.estimate(p);return [{id,title:p.title,left}];});
  return {current,waiting};
 }
 // Puts a Short in the render line: first (the owner pressed Render) or last. Returns its place (1 = next).
 queueRender(id:unknown,first=false){
  const p=this.project(id);this.idle(p);shortSettings(p.settings,p.duration);
  if(p.source.kind==='clip'&&!p.context?.game?.trim())throw new Error('Which game is this? Choose it in Upload details (or “Not a game”) before rendering.');
  this.line=this.line.filter(x=>x!==p.id);if(first)this.line.unshift(p.id);else this.line.push(p.id);
  this.lineMessages();this.options.changed();void this.pump();return this.line.indexOf(p.id)+1;
 }
 private lineMessages(){const q=this.renderQueue();for(const [i,w] of q.waiting.entries()){const p=this.projects.get(w.id);if(p&&p.status!=='working'){p.message=`Waiting to render · ${i===0?'next':`${i+1}th in line`.replace(/^2th/,'2nd').replace(/^3th/,'3rd')} · about ${Math.max(1,Math.round(w.left/60))} min`;this.persist(p);}}}
 private async pump(){
  if(this.pumping)return;this.pumping=true;
  try{while(this.line.length&&!this.closed){
   while((this.controller||this.sending)&&!this.closed)await new Promise(r=>setTimeout(r,1000));
   await this.background;if(this.controller||this.sending)continue;
   const id=this.line.shift()!;const p=this.projects.get(id);if(!p||!['prepared','editing','error','review'].includes(p.status))continue;
   try{await this.render(id);}catch(error){this.note(id,`Not rendered yet: ${error instanceof Error?error.message:'the render did not start.'}`);}
   this.lineMessages();this.options.changed();
  }}finally{this.pumping=false;}
 }
 private step(step:string,percent:number){if(this.now){this.now.step=step;this.now.percent=Math.max(this.now.percent,Math.min(99,percent));const t=Date.now();if(t-(this.lastTick??0)>700){this.lastTick=t;this.options.changed();}}}
 private lastTick?:number;
 get busy(){return !!this.controller||!!this.sending;}
 snapshot():ShortsSnapshot{return {posting:this.posting(),render_queue:this.renderQueue(),music_tool:this.options.music?{...this.options.music.state}:undefined,writer:this.options.writer?{...this.options.writer.state}:undefined,word_fixes:this.wordFixes(),projects:[...this.projects.values()].reverse().map(p=>this.thumbnailStale(p)?{...p,thumbnail:{...p.thumbnail!,stale:true}}:p).map(p=>p.settings.font===undefined?{...p,font_auto:this.fontFor(p)}:p).map(p=>p.upload?{...p,upload:{...p.upload,details_sent:undefined,details_current:p.upload.details_sent===undefined?undefined:p.upload.details_sent===this.detailsKey(p),session:undefined,job:undefined,resumable:!!p.upload.session&&!p.upload.video_id}}:p),tools:{...this.options.tools.state}};}
 references(kind:ShortSource['kind'],id:string){return [...this.projects.values()].some(p=>p.source.kind===kind&&p.source.id===id);}
 private persist(p:ShortProject){if(!this.closed){this.db.prepare('INSERT OR REPLACE INTO projects VALUES (?,?)').run(p.id,JSON.stringify(p));this.options.changed();}}
 private project(id:unknown){if(typeof id!=='string'||!managedId.test(id)||!this.projects.has(id))throw new Error('Choose a Short.');return this.projects.get(id)!;}
 // A saved look (layout, banner, subtitle appearance) per streamer; '*' is used when no streamer is known.
 // It only seeds new Shorts. Existing projects are never changed by it.
 private lookKey(p:{context?:ShortContext}){return (p.context?.streamer??'').toLowerCase().replace(/[^a-z0-9_]/g,'').slice(0,40)||'*';}
 private look(key:string):Partial<ShortSettings>{try{const row=this.db.prepare('SELECT data FROM presets WHERE name=?').get(key)??this.db.prepare('SELECT data FROM presets WHERE name=?').get('*');if(!row)return {};const v=JSON.parse(String(row.data));return {layout:v.layout,crop_x:v.crop_x,watermark:v.watermark,captions_on:v.captions_on,font_size:v.font_size,caption_y:v.caption_y,...('banner_style' in v?{banner_style:v.banner_style,corner_left:v.corner_left,corner_right:v.corner_right}:{}),...(v.layout==='stack'&&v.cam_x!==undefined?{cam_x:v.cam_x,cam_y:v.cam_y,cam_w:v.cam_w,cam_h:v.cam_h}:this.camFor(key)??{})};}catch{return this.camFor(key)??{};}}
 // The facecam area found by face detection for a streamer ('cam:<streamer>'); a look saved with the facecam layout wins.
 private camFor(key:string):import('./facecam.js').CamRegion|undefined{if(key==='*')return undefined;try{const row=this.db.prepare('SELECT data FROM presets WHERE name=?').get('cam2:'+key);if(!row)return undefined;const v=JSON.parse(String(row.data));return [v.cam_x,v.cam_y,v.cam_w,v.cam_h].every(n=>Number.isFinite(n)&&n>=0&&n<=1)?{cam_x:v.cam_x,cam_y:v.cam_y,cam_w:v.cam_w,cam_h:v.cam_h,...(Number.isFinite(v.cam_face)&&v.cam_face>=0&&v.cam_face<=1?{cam_face:v.cam_face}:{})}:undefined;}catch{return undefined;}}
 // Finds the facecam in this Short's video (Windows face detection) and remembers it for the streamer.
 async findFacecam(id:unknown,signal?:AbortSignal){const p=this.project(id);if(!this.options.facecam)return undefined;const source=await this.options.source(p.source),cam=await this.options.facecam({video:source.file,start:p.settings.start,end:p.settings.end,signal}).catch(()=>undefined);if(cam){const key=this.lookKey(p);if(key!=='*')this.db.prepare('INSERT OR REPLACE INTO presets VALUES (?,?)').run('cam2:'+key,JSON.stringify(cam));}return cam;}
 // Startup upgrade (0.65.0), once per Short: renders made before the sound was kept with the picture render again when
 // their cut has holes (the sound ran up to 2% ahead). Shorts uploaded or sent to YouTube are left as they are.
 async upgradeSync(){const again:string[]=[];
  for(const p of [...this.projects.values()]){if((p.sync_version??0)>=1)continue;
   if(p.render_version&&!p.uploaded_at&&!p.upload?.video_id&&['review','ready','error'].includes(p.status)){
    try{const tools=await this.options.tools.ensure(),source=await this.options.source(p.source),cut=await cutFor(tools.ffprobe,source.file,p.settings.start,p.settings.end-p.settings.start);if(cut.removed>0.05)again.push(p.id);}catch{continue;}}
   const fresh=this.projects.get(p.id);if(!fresh||fresh.status==='working')continue;fresh.sync_version=1;this.persist(fresh);}
  return again;}
 // Startup upgrade (0.56.0), once per Short: facecam areas found before the webcam's borders were looked for are found
 // again (they were often too small: Kai Cenat's wide webcam came out as a blurry close-up). Shorts not uploaded or
 // approved; rendered ones render again.
 async upgradeFacecam(){const again:string[]=[];
  for(const p of [...this.projects.values()]){if((p.cam_version??0)>=2||p.settings.layout!=='stack'||p.uploaded_at||p.upload?.video_id||!['prepared','editing','review','error'].includes(p.status))continue;
   const cam=await this.findFacecam(p.id).catch(()=>undefined),fresh=this.projects.get(p.id);if(!fresh||fresh.status==='working')continue;
   fresh.cam_version=2;
   if(cam){try{fresh.settings=shortSettings({...fresh.settings,...cam,...(fresh.settings.cam_below?{crop_x:gameLayout(undefined,cam).crop_x??fresh.settings.crop_x}:{crop_x:talkLayout(undefined,cam).crop_x??fresh.settings.crop_x})},fresh.duration);fresh.revision++;fresh.updated_at=new Date().toISOString();if(fresh.render_version){fresh.approved_hash=undefined;fresh.approved_revision=undefined;fresh.status='editing';fresh.message='The facecam was found again, more exactly. Rendering again…';again.push(fresh.id);}}catch{}}
   this.persist(fresh);}
  return again;}
 // Startup upgrade, once per Short: talking Shorts not uploaded yet that still have zoomed gameplay or the whole
 // picture get the streamer on top with chat beside them (0.49.0); those already upgraded get their subtitles moved
 // down onto the gameplay, the handles on the gameplay and the channel badge (0.50.0). Returns the ones that had a
 // render, to render again.
 async upgradeTalking(){const again:string[]=[];
  for(const p of [...this.projects.values()]){if((p.talk_layout??0)>=3||p.uploaded_at||p.upload?.video_id||!['prepared','editing','review','error'].includes(p.status))continue;
   // 0.51.0: subtitles just under the line between streamer and gameplay (from .5 in 0.49.0 and .74 in 0.50.0).
   if(p.talk_layout===1||p.talk_layout===2){p.talk_layout=3;if(p.settings.layout==='stack'&&!p.settings.cam_below&&(p.settings.caption_y===.5||p.settings.caption_y===.74)){p.settings={...p.settings,caption_y:.66};p.revision++;p.updated_at=new Date().toISOString();if(p.render_version){p.status='editing';p.message='Subtitles moved just under the streamer, handles and channel badge added. Rendering again…';again.push(p.id);}}this.persist(p);continue;}
   const talking=p.context?.kind==='discussion'||p.context?.kind==='story';
   if(!talking||!['big','fit'].includes(p.settings.layout)){p.talk_layout=3;this.persist(p);continue;}
   const cam=await this.facecamOf(p.id).catch(()=>undefined),fresh=this.projects.get(p.id);if(!fresh||fresh.status==='working')continue;
   fresh.talk_layout=3;
   if(cam){try{fresh.settings=shortSettings({...fresh.settings,...cam,...talkLayout(fresh.context?.chat,cam)},fresh.duration);fresh.revision++;fresh.updated_at=new Date().toISOString();if(fresh.render_version){fresh.status='editing';fresh.message='New talking layout: the streamer on top with chat beside them. Rendering again…';again.push(fresh.id);}}catch{}}
   this.persist(fresh);}
  return again;}
 // Start-up (0.54.0): Shorts not rendered yet get the music removed too, like new ones; rendered ones keep their sound.
 upgradeMusic(){let n=0;for(const p of this.projects.values())if(p.settings.music===undefined&&!p.render_version&&!p.uploaded_at&&['prepared','editing','error'].includes(p.status)){p.settings={...p.settings,music:'remove'};this.persist(p);n++;}return n;}
 // Start-up: text written with the login capitalised ("Kaicenat") gets the streamer's name ("Kai Cenat"), in Shorts not on
 // YouTube yet. The link (twitch.tv/kaicenat) stays.
 renameStreamers(){let n=0;for(const p of this.projects.values()){const login=p.context?.streamer;if(!login||p.upload?.video_id||p.uploaded_at)continue;const name=nameOf(login),title=renameIn(p.title,login,name),description=renameIn(p.description,login,name),tags=(p.tags??[]).map(t=>renameIn(t,login,name)),titles=p.ai_titles?.titles.map(t=>renameIn(t,login,name));
  if(title!==p.title||description!==p.description||JSON.stringify(tags)!==JSON.stringify(p.tags??[])||JSON.stringify(titles)!==JSON.stringify(p.ai_titles?.titles)){const wasAuto=p.description_auto===p.description;p.title=title.slice(0,100);p.description=description;if(wasAuto)p.description_auto=description;p.tags=tags;if(p.ai_titles&&titles)p.ai_titles={...p.ai_titles,titles,...(p.ai_titles.description?{description:renameIn(p.ai_titles.description,login,name)}:{})};
   if(p.status==='ready'&&p.approved_hash){p.status='review';p.approved_hash=undefined;p.approved_revision=undefined;p.message='The streamer\'s name was corrected in the title or description. Approve again before uploading.';}
   this.persist(p);n++;}}return n;}
 // The facecam area for this Short: its own, the streamer's, or found now.
 async facecamOf(id:unknown){const p=this.project(id);if(p.settings.cam_x!==undefined&&p.settings.cam_w!==undefined)return {cam_x:p.settings.cam_x,cam_y:p.settings.cam_y!,cam_w:p.settings.cam_w,cam_h:p.settings.cam_h!};return this.camFor(this.lookKey(p))??await this.findFacecam(id);}
 saveLook(id:unknown){const p=this.project(id),s=shortSettings(p.settings,p.duration),key=this.lookKey(p);this.db.prepare('INSERT OR REPLACE INTO presets VALUES (?,?)').run(key,JSON.stringify({layout:s.layout,crop_x:s.crop_x,watermark:s.watermark,captions_on:s.captions_on,font_size:s.font_size,caption_y:s.caption_y,banner_style:s.banner_style??'box',corner_left:s.corner_left??'',corner_right:s.corner_right??'',cam_x:s.cam_x,cam_y:s.cam_y,cam_w:s.cam_w,cam_h:s.cam_h}));return key==='*'?'new Shorts':`new ${p.context!.streamer} Shorts`;}
 // The owner's word fixes ("prop warrior = prot warrior"), applied to every new subtitle text.
 wordFixes():string{try{const row=this.db.prepare('SELECT data FROM presets WHERE name=?').get('__fixes');return row?String(row.data):'prop warrior = prot warrior';}catch{return '';}}
 private fixes():WordFix[]{return parseFixes(this.wordFixes());}
 // Saving the list also applies it to the Short that is open, when given.
 setWordFixes(text:unknown,id?:unknown){if(typeof text!=='string'||text.length>8000)throw new Error('Keep the word list shorter.');const fixes=parseFixes(text);this.db.prepare('INSERT OR REPLACE INTO presets VALUES (?,?)').run('__fixes',fixes.map(f=>`${f[0]} = ${f[1]}`).join('\n'));
  if(id===undefined||id===null)return;const p=this.project(id);if(p.status==='working')throw new Error('Wait for this Short to finish.');this.idle(p);const next=subtitleLines(fixLines(p.captions,fixes),p.duration);if(JSON.stringify(next)===JSON.stringify(p.captions))return;
  p.captions=next;p.revision++;p.approved_hash=undefined;p.approved_revision=undefined;p.status='editing';p.message='Word fixes applied. Render and review before uploading.';p.updated_at=new Date().toISOString();this.persist(p);}
 // Caption font per game ("World of Warcraft" → Marcellus). Chosen by the owner; otherwise a built-in suggestion.
 private gameKey(game?:string){const g=(game??'').trim().toLowerCase();return g?`font:${g.slice(0,80)}`:'';}
 gameFont(game?:string):string|undefined{const key=this.gameKey(game);if(!key)return undefined;try{const row=this.db.prepare('SELECT data FROM presets WHERE name=?').get(key);if(row)return String(row.data);}catch{}return suggestedFont(game);}
 // The font a Short is drawn with: the one picked for it, else the font of the game the owner chose for the clip.
 fontFor(p:Pick<ShortProject,'settings'|'context'>):string|undefined{return p.settings.font??this.gameFont(p.context?.game);}
 // Titles from the local writer, for the speech inside the cut. Kept with the Short so they survive a restart.
 // pressed: the owner asked (first in the writer's line, titles only, the description is left alone).
 async writeTitles(id:unknown,pressed=false){const p=this.project(id),writer=this.options.writer;if(!writer?.state.ready)throw new Error('Set up the title writer first.');
  const text=p.captions.filter(c=>c.end>p.settings.start&&c.start<p.settings.end).map(c=>c.text).join(' ').trim();if(text.split(/\s+/).length<4)throw new Error('There is too little speech in this cut to write titles from.');
  const written=await writer.write({text,streamer:p.context?.streamer?nameOf(p.context.streamer):undefined,game:p.context?.game,kind:p.context?.kind},pressed),titles=written.titles,description=pressed?'':written.description||quoteLine(p);const q=this.projects.get(p.id);if(!q)return titles;
  q.ai_titles={titles,at:new Date().toISOString(),...(description?{description}:q.ai_titles?.description?{description:q.ai_titles.description}:{})};
  // The written sentence opens the description while the owner has not changed it (the link, hashtags and the rest stay).
  // Only while the Short is still being prepared: once it is rendered, its description is the one being reviewed.
  if(description&&['prepared','editing'].includes(q.status)&&!q.render_version&&!q.upload?.video_id&&q.approved_hash===undefined&&appWritten(q)){const parts=q.description.split('\n\n'),from=Math.max(0,parts.findIndex(x=>x.startsWith('Clip from ')));q.description=[description,...parts.slice(from)].join('\n\n');q.description_auto=q.description;q.updated_at=new Date().toISOString();}
  this.persist(q);return titles;}
 // A new description only (the owner pressed): it replaces the first paragraph; the link, hashtags and the rest stay.
 async writeDescription(id:unknown){const p=this.project(id),writer=this.options.writer;if(!writer?.state.ready||!writer.describe)throw new Error('Set up the title writer first.');
  if(p.status==='uploaded'||p.upload?.video_id)throw new Error('This Short is already on YouTube. Change the description there or use Update on YouTube.');
  const text=p.captions.filter(c=>c.end>p.settings.start&&c.start<p.settings.end).map(c=>c.text).join(' ').trim();if(text.split(/\s+/).length<4)throw new Error('There is too little speech in this cut to write a description from.');
  const written=(await writer.describe({text,streamer:p.context?.streamer?nameOf(p.context.streamer):undefined,game:p.context?.game,kind:p.context?.kind},true))||quoteLine(p);if(!written)throw new Error('No usable description came back. Try again.');
  const q=this.projects.get(p.id);if(!q)return written;const parts=q.description.split('\n\n'),from=parts.findIndex(x=>x.startsWith('Clip from '));
  q.description=[written,...(from>=0?parts.slice(from):parts.slice(1))].join('\n\n');q.description_auto=q.description;q.ai_titles={titles:q.ai_titles?.titles??[],at:q.ai_titles?.at??new Date().toISOString(),description:written};
  if(q.approved_hash!==undefined&&q.status==='ready'){q.status='review';q.approved_hash=undefined;q.approved_revision=undefined;q.message='Description changed. Approve again before uploading.';}
  q.updated_at=new Date().toISOString();this.persist(q);return written;}
 // Writes titles and the description in the background when a Short opens, once, if the writer is set up. Nothing to press.
 // Waits for the subtitles being heard again (better words than the capture's quick read), then writes.
 private autoWrite(p:ShortProject){if(this.closed||!this.options.writer?.state.ready||p.ai_titles||p.status==='uploaded'||p.upload||this.autoWriting.has(p.id))return;this.autoWriting.add(p.id);void (async()=>{for(let i=0;i<600&&(this.background||this.controller)&&!this.closed;i++){await this.background;if(this.controller)await new Promise(r=>setTimeout(r,1000));}if(!this.closed)await this.writeTitles(p.id);})().catch(()=>{}).finally(()=>this.autoWriting.delete(p.id));}
 private autoWriting=new Set<string>();
 // Subtitle text made nicer: capitals by rule, and punctuation (plus optional text faces) from the local writer when it is
 // set up. Works on the lines the editor sends and returns them; the editor saves them like any other edit.
 async tidySubtitles(id:unknown,input:unknown,faces:unknown){const p=this.project(id),lines=subtitleLines(input,p.duration),writer=this.options.writer;
  const names=[...(p.context?.streamer?nameOf(p.context.streamer).split(' '):[]),p.context?.game??'',...this.fixes().map(f=>f[1])].filter(Boolean);
  let out=tidyRules(lines,names),ai=false;
  if(writer?.state.ready&&writer.tidy&&out.length){const text=await writer.tidy(out.map(l=>l.text),{streamer:p.context?.streamer?nameOf(p.context.streamer):undefined,game:p.context?.game});out=tidyRules(punctuateFrom(out,text),names);ai=true;}
  if(faces===true)out=addFaces(out);
  return {lines:out,changed:out.filter((l,i)=>l.text!==lines[i].text).length,ai};}
 gameFonts(){const out:Record<string,string>={};try{for(const row of this.db.prepare("SELECT name,data FROM presets WHERE name LIKE 'font:%'").all())out[String(row.name).slice(5)]=String(row.data);}catch{}return out;}
 setGameFont(id:unknown,font:unknown){const p=this.project(id),key=this.gameKey(p.context?.game);if(!key)throw new Error('Confirm the game first (Upload details).');if(typeof font!=='string'||!/^(?:[a-z]{2,20}|own-[0-9a-f]{16})$/.test(font))throw new Error('Choose a font from the list.');this.db.prepare('INSERT OR REPLACE INTO presets VALUES (?,?)').run(key,font);this.options.changed();return p.context!.game;}
 private idle(p:ShortProject){if(this.sending?.id===p.id)throw new Error('Wait for the upload to finish, or cancel it.');}
 // auto: prepared by the app itself (a strong chat reaction), not by the owner's press.
 async create(input:unknown,options:{auto?:boolean}={}) {
  const s=input as ShortSource;if(!s||!['clip','video','story'].includes(s.kind)||!managedId.test(s.id))throw new Error('Choose a saved clip or video.');
  // The cut shown on the clip card (even when it was not saved as an edited version) becomes the Short's cut.
  const cut=Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.start!>=0&&s.end!-s.start!>=3?{start:s.start!,end:s.end!}:undefined;
  const existing=[...this.projects.values()].find(p=>p.source.kind===s.kind&&p.source.id===s.id);if(existing)return existing.id;
  if(this.projects.size>=1000)throw new Error('Remove an old Short first (1,000 projects maximum).');
  const source=await this.options.source(s),id=randomUUID(),now=new Date().toISOString();
  if(!Number.isFinite(source.duration)||source.duration<3)throw new Error('Choose a video at least 3 seconds long.');
  const start=Math.max(0,Math.min(cut?.start??source.start,source.duration-3)),end=Math.min(source.duration,cut?.end??source.end,start+180);
  const base:ShortSettings={music:'remove',start,end,layout:'fit',crop_x:.5,watermark:'MyChannel',captions_on:true,font_size:defaultFontSize,caption_y:.78,platform:'youtube',banner_style:'accent',corner_left:'@MyChannel',corner_right:'IG @mychannel'};let settings=base;
  let look=this.look(this.lookKey({context:source.context}));
  const talking=source.context?.kind==='discussion'||source.context?.kind==='story'||priorityGame(source.context?.game);
  if(talking&&look.cam_x===undefined&&this.options.facecam){const cam=await this.options.facecam({video:source.file,start:Math.max(0,cut?.start??source.start),end:Math.min(source.duration,cut?.end??source.end)}).catch(()=>undefined),key=this.lookKey({context:source.context});if(cam){look={...look,...cam};if(key!=='*')this.db.prepare('INSERT OR REPLACE INTO presets VALUES (?,?)').run('cam2:'+key,JSON.stringify(cam));}}
  try{settings=shortSettings({...base,...look,...autoLayout(source.context?.kind,look,source.context?.chat,source.context?.game)},source.duration);}catch{}
  const p:ShortProject={sync_version:1,cam_version:2,...(options.auto?{auto:true}:{}),poster_url:source.poster,tags:cleanTags(source.tags),caption_version:2,context:source.context,id,source:{kind:s.kind,id:s.id},title:source.title.slice(0,100),description:(source.description??'').slice(0,5000),created_at:now,updated_at:now,duration:source.duration,source_url:source.url,settings,captions:subtitleLines(sourceLines(source.captions,source.duration),source.duration),revision:1,status:'prepared',message:'Ready to edit. Check the cut, subtitles and phone layout.'};
  this.projects.set(id,p);this.persist(p);
  // Captured text has no word timing yet. When the speech tools are already installed, time it now.
  p.description_auto=p.description;this.autoTime(p);this.autoWrite(p);
  return id;
 }
 save(id:unknown,input:unknown) {
  const p=this.project(id),v=input as {title:string;description:string;tags?:string[];settings:ShortSettings;captions:SubtitleLine[]};
  if(p.status==='working')throw new Error('Wait for this Short to finish.');this.idle(p);
  if(!v||typeof v.title!=='string'||!v.title.trim()||v.title.length>100||typeof v.description!=='string'||v.description.length>5000)throw new Error('Add a title up to 100 characters and a description up to 5,000.');
  const settings=shortSettings(v.settings,p.duration),captions=subtitleLines(v.captions,p.duration);
  const title=v.title.trim().replace(/[\x00-\x1f<>]/g,''),picture=(s:ShortSettings,c:SubtitleLine[])=>JSON.stringify([{...s,platform:''},c]);
  // The video only changes when the cut, layout, banner or subtitles change. A new title, description or
  // platform keeps the same render (no re-encode) but still needs a fresh review before upload.
  const media=picture(settings,captions)!==picture(p.settings,p.captions);
  const tags=v.tags===undefined?p.tags??[]:cleanTags(v.tags);
  if(!media&&title===p.title&&v.description===p.description&&settings.platform===p.settings.platform&&JSON.stringify(tags)===JSON.stringify(p.tags??[]))return;
  p.tags=tags;p.title=title;p.description=v.description;p.settings=settings;p.captions=captions;p.approved_hash=undefined;p.approved_revision=undefined;p.updated_at=new Date().toISOString();
  if(media){p.revision++;p.status='editing';p.message='Changes saved. Render and review before uploading.';}
  else if(p.render_revision===p.revision&&p.render_url&&p.render_hash){p.status='review';p.message='Details saved. The video is unchanged; check the title and description, then approve again.';}
  else{p.status='editing';p.message='Changes saved. Render and review before uploading.';}
  this.persist(p);this.autoTime(p);if(!media&&this.thumbnailStale(p))this.background=this.rethumb(p);
 }
 // Subtitles are timed to the speech without being asked: when a Short is prepared, when its cut grows past the
 // part already timed, when an older Short is opened, and before a render. Never during other work, never for
 // approved or uploaded versions, and only once the speech tools are installed.
 // Premium treatment for the priority game: better speech model, finer video encoding.
 premium(p:ShortProject){return priorityGame(p.context?.game);}
 needsTiming(p:ShortProject){return p.settings.captions_on&&!(p.timed_range&&p.timed_range.start<=p.settings.start+.05&&p.timed_range.end>=p.settings.end-.05);}
 private autoTime(p:ShortProject){if(this.closed||this.controller||!this.options.tools.state.ready||!this.needsTiming(p)||!['prepared','editing','error'].includes(p.status))return;this.background=this.transcribe(p.id,true).catch(()=>{});}
 // Opening a Short also picks up a game the owner confirmed on the clip since it was prepared.
 async open(id:unknown){const p=this.project(id);if(p.status!=='working'){try{const source=await this.options.source(p.source),context=source.context;if((context&&JSON.stringify(context)!==JSON.stringify(p.context))||source.poster!==p.poster_url){p.context=context??p.context;p.poster_url=source.poster;
   // A game confirmed after the Short was made brings its font (unless one was picked): a video rendered in another font is made again.
   if(p.settings.font===undefined&&p.render_version&&p.rendered_font!==this.fontFor(p)&&['review','ready'].includes(p.status)&&!p.upload?.video_id){p.status='editing';p.message='The game changed, so the subtitle font did too. Render again.';p.revision++;p.approved_hash=undefined;p.approved_revision=undefined;}
   this.persist(p);}}catch{}}this.autoTime(p);this.autoWrite(p);if(!this.controller&&this.thumbnailStale(p))this.background=this.rethumb(p);}
 private begin(p:ShortProject,message:string){if(this.controller)throw new Error('Wait for the current Short to finish.');this.controller=new AbortController();p.status='working';p.message=message;this.persist(p);return this.controller;}
 async transcribe(id:unknown,automatic=false) {
  const p=this.project(id);this.idle(p);const was=p.status==='working'?'editing':p.status,job=this.begin(p,'Timing subtitles to the speech…'),range=automatic?p.timed_range:undefined,dir=path.join(this.options.directory,p.id);let previous=p.captions;
  try {const tools=await this.options.tools.ensure(),source=await this.options.source(p.source);await mkdir(dir,{recursive:true});const cut=await cutFor(tools.ffprobe,source.file,p.settings.start,p.settings.end-p.settings.start,job.signal);
   await runMedia(tools.ffmpeg,['-v','error','-nostdin','-y','-ss',String(p.settings.start),'-t',String(cut.input),'-i',source.file,'-vn','-ar','16000','-ac','1','-c:a','pcm_s16le','audio.wav'],{cwd:dir,signal:job.signal,timeout:120000});
   // Priority Shorts (GTA 6) are heard with the better speech model when it is installed.
   const better=this.premium(p)?this.options.betterModel?.():undefined,model=better||tools.model;
   await runMedia(tools.whisper,speechArguments(model,better?'small.en':'tiny.en'),{cwd:dir,signal:job.signal,timeout:600000});
   const json=JSON.parse(await readFile(path.join(dir,'speech.json'),'utf8'));
   const captions=speechLines(json,p.settings.start,p.settings.end-p.settings.start,captionChars(fitSize(p.settings.font_size,this.fontFor(p))),envelope(await readFile(path.join(dir,'audio.wav'))),this.fixes(),source.context?.streamer?nameOf(source.context.streamer).split(' '):[]).slice(0,400);
   if(!captions.length)throw new Error();
   // Automatic timing keeps what was already timed (and possibly corrected) and only adds the newly included part.
   // Asked for by hand, it replaces everything inside the cut. Lines outside the cut are always kept.
   const kept=previous.filter(c=>c.end<=p.settings.start||c.start>=p.settings.end||(range&&c.start>=range.start-.05&&c.end<=range.end+.05));
   const added=captions.filter(c=>!kept.some(k=>k.start<c.end&&k.end>c.start)),timed=captions.filter(wordTimed).length;
   const next=subtitleLines([...kept,...added].sort((a,b)=>a.start-b.start).map((c,i,all)=>({...c,end:Math.max(c.start+.05,Math.min(c.end,all[i+1]?.start??Infinity))})).slice(0,400),p.duration);
   const changed=JSON.stringify(next)!==JSON.stringify(previous);
   p.captions=next;p.context=source.context??p.context;p.caption_version=2;p.status=automatic?(was as ShortProject['status']):'editing';
   p.timed_range=range?{start:Math.min(range.start,p.settings.start),end:Math.max(range.end,p.settings.end)}:{start:p.settings.start,end:p.settings.end};
   if(changed&&p.render_version){p.revision++;p.approved_revision=undefined;p.approved_hash=undefined;p.status='editing';}else if(changed&&!automatic)p.revision++;
   p.message=timed===captions.length?'Subtitles follow the speech. Check names and words before rendering.':`Subtitles created. ${captions.length-timed} of ${captions.length} lines could not be timed to the speech; check when they appear.`;
  }catch(error){activity.event('speech','subtitles-failed',{short:p.id.slice(0,8),automatic,error},'warn');p.captions=previous;p.status=automatic?(was as ShortProject['status']):'editing';
   // No speech found (or the tools failed): remember the attempt so it is not repeated for the same cut.
   if(automatic&&!job.signal.aborted)p.timed_range={start:Math.min(p.timed_range?.start??Infinity,p.settings.start),end:Math.max(p.timed_range?.end??-Infinity,p.settings.end)};
   p.message=automatic?(was==='prepared'?'Ready to edit. Check the cut, subtitles and phone layout.':'Changes saved. Render and review before uploading.'):'Subtitles could not be created. Existing text is kept; you can add lines manually.';}
  finally{this.controller=undefined;this.persist(p);await rm(path.join(dir,'audio.wav'),{force:true}).catch(()=>{});await rm(path.join(dir,'speech.json'),{force:true}).catch(()=>{});}
 }
 async render(id:unknown) {
  const p=this.project(id);this.idle(p);shortSettings(p.settings,p.duration);subtitleLines(p.captions,p.duration);
  await this.background;if(this.options.tools.state.ready&&this.needsTiming(p)&&!this.controller){await this.transcribe(p.id,true).catch(()=>{});}
  // The game decides the font, the tags and the folder, so a clip's Short is never rendered without it.
  if(p.source.kind==='clip'&&!p.context?.game?.trim())throw new Error('Which game is this? Choose it in Upload details (or “Not a game”) before rendering.');
  if(p.settings.captions_on&&!p.captions.some(c=>c.end>p.settings.start&&c.start<p.settings.end&&c.text.trim()))throw new Error('Generate or add subtitles, or switch captions off for this Short.');
  const job=this.begin(p,'Rendering the phone version…'),dir=path.join(this.options.directory,p.id),version=randomUUID();let diskTimer:ReturnType<typeof setInterval>|undefined,lowDisk=false;
  const logStep=activity.step('render','phone',{short:p.id.slice(0,8),source:p.source.kind,clip:p.source.id?.slice(0,8),seconds:p.settings.end-p.settings.start,music:p.settings.music,layout:p.settings.layout,captions:p.settings.captions_on});
  this.line=this.line.filter(x=>x!==p.id);const started=Date.now(),voiceShare=p.settings.music==='remove'&&this.options.music?.state.ready?45:0;this.now={id:p.id,step:'Starting',percent:0,started,steps:0};
  try {const tools=await this.options.tools.ensure(),source=await this.options.source(p.source);await mkdir(dir,{recursive:true});const space=await statfs(dir);if(space.bavail*space.bsize<2*1024**3)throw new Error('less than 2 GB is free on the drive with the app’s data');
   diskTimer=setInterval(()=>{void statfs(dir).then(s=>{if(s.bavail*s.bsize<512*1024**2){lowDisk=true;job.abort();}}).catch(()=>{lowDisk=true;job.abort();});},2000);
   const fontId=this.fontFor(p),font=await this.options.font?.(fontId).catch(()=>undefined);await rm(path.join(dir,'fonts'),{recursive:true,force:true});await mkdir(path.join(dir,'fonts'),{recursive:true});
   if(font?.file)await copyFile(font.file,path.join(dir,'fonts',path.basename(font.file)));
   await writeFile(path.join(dir,'captions.ass'),captionAss(p.settings,p.captions,font?.family,fontId));
   const probe=JSON.parse((await runMedia(tools.ffprobe,['-v','error','-show_format','-show_streams','-of','json',source.file],{signal:job.signal})).stdout),audio=probe.streams.some((s:any)=>s.codec_type==='audio');
   // Old clips have tiny holes at every 2-second join; the cut closes them so the sound stays with the picture.
   const cut=audio?await cutFor(tools.ffprobe,source.file,p.settings.start,p.settings.end-p.settings.start,job.signal):{input:p.settings.end-p.settings.start,removed:0};
   // A cut that runs to the end of the clip ends where the footage ends (av-sync.ts cutLength).
   const length=cutLength(p.settings.end-p.settings.start,Number(probe.format?.duration)-p.settings.start,cut);
   // How much picture and sound the source itself has for this cut (a clip's sound can end a little before its picture).
   const has=(kind:string)=>{const s=probe.streams.find((x:any)=>x.codec_type===kind);return cutLength(length,(Number(s?.start_time)||0)+Number(s?.duration)-p.settings.start,cut);};
   const pictureLength=has('video'),soundLength=audio?has('audio'):length;
   // Chat on the right: TwitchDownloader draws the saved chat for exactly this cut; it is the next input.
   let chatFile:string|undefined;
   if(p.settings.layout==='stack'&&p.settings.cam_chat&&this.options.chatRenderer){const saved=await source.chat?.().catch(()=>undefined);if(saved?.chat.messages.length)chatFile=await this.options.chatRenderer.render({chat:saved.chat,streamer:saved.streamer,hidden:p.settings.chat_hidden,start:p.settings.start,end:p.settings.end,width:chatWidth,height:camPixels(p.settings),dir,ffmpeg:tools.ffmpeg,signal:job.signal}).catch(()=>undefined);}
   else if(p.settings.layout==='chat'){const saved=await source.chat?.();if(!saved?.chat.messages.length)throw new Error('This clip has no saved chat. Choose another layout.');if(!this.options.chatRenderer)throw new Error('Install the chat renderer first (Home → Finish setting up).');chatFile=await this.options.chatRenderer.render({chat:saved.chat,streamer:saved.streamer,hidden:p.settings.chat_hidden,start:p.settings.start,end:p.settings.end,width:chatWidth,height:bigHeight,dir,ffmpeg:tools.ffmpeg,signal:job.signal});}
   // Copyright safety: with the music remover installed, only the voices of the cut are kept (music and background left out).
   let voice:string|undefined,musicNote='';
   if(p.settings.music==='remove'&&audio){if(this.options.music?.state.ready){try{await runMedia(tools.ffmpeg,['-v','error','-nostdin','-y','-ss',String(p.settings.start),'-t',String(cut.input),'-i',source.file,'-vn','-ar','44100','-ac','2','-c:a','pcm_s16le','sound.wav'],{cwd:dir,signal:job.signal,timeout:120000});this.step('Removing music',1);await this.options.music.separate(path.join(dir,'sound.wav'),path.join(dir,'voice.wav'),job.signal,n=>this.step('Removing music',n*voiceShare/100));voice=path.join(dir,'voice.wav');}catch(error){if(job.signal.aborted)throw error;activity.event('render','music-removal-skipped',{short:p.id.slice(0,8),error},'warn');musicNote=' The music could not be removed this time; the original sound is used.';}}else musicNote=' Music not removed: install the music remover (Home → Finish setting up).';}
   const own=audio&&!voice,chatIndex=chatFile?(own?1:2):undefined;
   await runMedia(tools.ffmpeg,['-v','error','-nostdin','-y','-progress','pipe:1','-nostats','-ss',String(p.settings.start),'-t',String(cut.input),'-i',source.file,...(voice?['-i',voice]:audio?[]:['-f','lavfi','-i','anullsrc=channel_layout=stereo:sample_rate=48000']),...(chatFile?['-i',chatFile]:[]),...(this.options.badge?['-i',this.options.badge]:[]),'-filter_complex',closeHoles(this.options.badge?withBadge(verticalFilter(p.settings,'captions.ass',chatIndex),1+(own?0:1)+(chatFile?1:0)):verticalFilter(p.settings,'captions.ass',chatIndex),cut),'-map','[outv]','-map',own?'0:a:0':'1:a:0','-c:v','libx264',...(this.premium(p)?['-preset','slow','-crf','16']:['-preset','fast','-crf','18']),'-threads','4','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-ar','48000','-ac','2','-t',String(length),'-movflags','+faststart',`${version}.mp4`],{cwd:dir,signal:job.signal,timeout:900000,line:line=>{const m=/^out_time_us=(\d+)/.exec(line);if(m)this.step('Rendering video',voiceShare+(100-voiceShare)*Math.min(1,Number(m[1])/1e6/(p.settings.end-p.settings.start)));}});
   const file=path.join(dir,`${version}.mp4`),info=JSON.parse((await runMedia(tools.ffprobe,['-v','error','-show_format','-show_streams','-of','json',file],{signal:job.signal})).stdout),v=info.streams.find((s:any)=>s.codec_type==='video'),seconds=Number(info.format.duration);
   // Picture and sound are measured on their own: each must be as long as the source allows, and the whole no longer
   // than the cut, so a picture or sound that stopped early is caught too.
   const a=info.streams.find((s:any)=>s.codec_type==='audio'),vs=Number(v?.duration),as=Number(a?.duration),short=(x:number,want:number)=>Number.isFinite(x)&&x<want-.5;
   const off=(x:number)=>Number.isFinite(x)&&(x>length+.5||x<Math.min(pictureLength,soundLength)-.5);
   if(v?.width!==1080||v?.height!==1920||off(seconds)||short(vs,pictureLength)||short(as,soundLength)||!a)throw new Error(`the finished video came out wrong (${v?.width??0}×${v?.height??0}, ${Number.isFinite(seconds)?seconds.toFixed(1):'?'} s instead of ${length.toFixed(1)} s${a?short(vs,pictureLength)||short(as,soundLength)?`, picture ${Number.isFinite(vs)?vs.toFixed(1):'?'} s, sound ${Number.isFinite(as)?as.toFixed(1):'?'} s`:'':', no sound'})`);
   const old=p.render_version;p.rendered_font=fontId;p.render_version=version;p.render_revision=p.revision;p.render_hash=await sha(file);p.render_url=`studio-shorts://render/${p.id}/${version}`;p.approved_hash=undefined;p.approved_revision=undefined;p.status='review';p.message='Phone version ready. Watch it through before marking it ready to upload.'+musicNote;this.learnSpeed(this.premium(p),(Date.now()-started)/1000,p.settings.end-p.settings.start);
   if(old&&managedId.test(old)&&!p.uploaded_at)await rm(path.join(dir,`${old}.mp4`),{force:true}).catch(()=>{});
   // A thumbnail comes with every render; if it cannot be made, the Short simply has none.
   await this.thumbnailCore(p,source,tools,job.signal).catch(error=>activity.event('render','thumbnail-failed',{short:p.id.slice(0,8),error},'warn'));
   logStep.ok({seconds_out:seconds,music_removed:!!voice,chat:!!chatFile,font:fontId});
  }catch(error){logStep.fail(error,{reason:renderFailure(error,lowDisk,job.signal.aborted),step:this.now?.step});p.status='error';p.message=error instanceof Error&&/chat/i.test(error.message)?error.message:`The phone render did not finish: ${renderFailure(error,lowDisk,job.signal.aborted)}. Your source, subtitles and settings are kept.`;await rm(path.join(dir,`${version}.mp4`),{force:true}).catch(()=>{});}
  finally{this.now=undefined;clearInterval(diskTimer);this.controller=undefined;this.persist(p);await rm(path.join(dir,'sound.wav'),{force:true}).catch(()=>{});await rm(path.join(dir,'voice.wav'),{force:true}).catch(()=>{});}
 }
 // A finished phone video made outside the app (the weekly batch in the approved style) becomes the Short's newest
 // render while the app runs, with optional new title, description and tags. Only .mp4 files from the allowed folders
 // (the owner's Videos folder and the app's own data); never for a Short that is on YouTube, uploading or busy. The
 // Short goes to Review: any approval is cleared, so it is only scheduled after the owner (or the batch) approves it.
 async useRender(id:unknown,fileInput:unknown,details?:unknown){
  const p=this.project(id);
  if(p.uploaded_at||p.upload?.video_id||['uploading','checking','unknown'].includes(p.upload?.state??'')||p.status==='uploaded')throw new Error('This Short is already on YouTube or being uploaded.');
  if(p.status==='working'||this.sending?.id===p.id||this.now?.id===p.id||this.publishing.has(p.id))throw new Error('Wait for this Short to finish.');
  if(typeof fileInput!=='string'||!fileInput.trim()||fileInput.length>1000||/[\x00-\x1f]/.test(fileInput)||!path.isAbsolute(fileInput)||path.extname(fileInput).toLowerCase()!=='.mp4')throw new Error('Choose an .mp4 file.');
  const d=(details??{}) as {title?:unknown;description?:unknown;tags?:unknown};
  if(typeof d!=='object'||(d.title!==undefined&&(typeof d.title!=='string'||!d.title.trim()||d.title.length>100))||(d.description!==undefined&&(typeof d.description!=='string'||d.description.length>5000))||(d.tags!==undefined&&!Array.isArray(d.tags)))throw new Error('Use a title up to 100 characters and a description up to 5,000.');
  // Resolved through links and junctions, then checked against the allowed folders.
  const file=await realpath(fileInput).catch(()=>{throw new Error('That video file was not found.');}),inside=async(root:string)=>{const r=await realpath(root).catch(()=>undefined);if(!r)return false;const rel=path.relative(r.toLowerCase(),file.toLowerCase());return !!rel&&!rel.startsWith('..')&&!path.isAbsolute(rel);};
  let allowed=false;for(const root of this.options.renderFrom??[])if(await inside(root)){allowed=true;break;}
  if(!allowed)throw new Error('Only videos from your Videos folder or the app\'s own folders can be used.');
  const info=await stat(file);if(!info.isFile()||info.size<10000||info.size>4*1024**3)throw new Error('That is not a usable video file.');
  // With the media tools installed the video is checked like an own render: 1080×1920, with sound, 3 s to 3 min.
  if(this.options.tools.state.ready){const tools=await this.options.tools.ensure();let ok=false;try{const probe=JSON.parse((await runMedia(tools.ffprobe,['-v','error','-show_format','-show_streams','-of','json',file],{timeout:30000})).stdout),v=probe.streams.find((s:any)=>s.codec_type==='video'),seconds=Number(probe.format?.duration);ok=v?.width===1080&&v?.height===1920&&seconds>=3&&seconds<=181&&probe.streams.some((s:any)=>s.codec_type==='audio');}catch{}if(!ok)throw new Error('The video must be a 1080×1920 phone video with sound, 3 seconds to 3 minutes long.');}
  const dir=path.join(this.options.directory,p.id),version=randomUUID(),dest=path.join(dir,`${version}.mp4`),part=dest+'.part';
  await mkdir(dir,{recursive:true});
  try{await copyFile(file,part);await rename(part,dest);}catch(error){await rm(part,{force:true}).catch(()=>{});throw new Error('The video could not be copied into the Short\'s folder.');}
  const hash=await sha(dest);
  // Checked again after the copy: an upload or render may have started meanwhile.
  const q=this.projects.get(p.id);
  if(!q||q.status==='working'||q.status==='uploaded'||q.uploaded_at||q.upload?.video_id||this.sending?.id===q.id||['uploading','checking','unknown'].includes(q.upload?.state??'')){await rm(dest,{force:true}).catch(()=>{});throw new Error('This Short changed while the video was copied. Try again.');}
  if(d.title!==undefined)q.title=d.title.trim().replace(/[\x00-\x1f<>]/g,'');if(d.description!==undefined)q.description=d.description;if(d.tags!==undefined)q.tags=cleanTags(d.tags);
  const old=q.render_version;
  q.render_version=version;q.render_revision=q.revision;q.render_hash=hash;q.render_url=`studio-shorts://render/${q.id}/${version}`;
  q.approved_hash=undefined;q.approved_revision=undefined;q.approved_at=undefined;q.status='review';q.message='Made outside the app in the weekly style. Watch it through, then approve.';q.updated_at=new Date().toISOString();
  this.line=this.line.filter(x=>x!==q.id);this.persist(q);
  if(old&&managedId.test(old)&&old!==version)await rm(path.join(dir,`${old}.mp4`),{force:true}).catch(()=>{});
  if(this.thumbnailStale(q))this.background=this.rethumb(q);
  return {id:q.id,version,hash};
 }
 approve(id:unknown){const p=this.project(id);if(this.thumbnailStale(p)){void this.rethumb(p);throw new Error('The thumbnail still shows the old title. It is being made again; try in a moment.');}if(p.status!=='review'||p.render_revision!==p.revision||!p.render_hash||!p.render_url)throw new Error('Render and review the current version first.');p.approved_hash=p.render_hash;p.approved_revision=p.revision;p.approved_at=new Date().toISOString();p.status='ready';p.message='Ready to upload. This exact version is approved.';this.persist(p);}
 uploaded(id:unknown){const p=this.project(id);if(p.status!=='ready'||p.approved_hash!==p.render_hash||p.approved_revision!==p.revision)throw new Error('Approve the current version first.');p.status='uploaded';p.uploaded_at=new Date().toISOString();p.message='Marked as uploaded by you.';this.persist(p);}
 // Sends only the exact approved render. One upload per approved version; an unsure outcome blocks retries until the owner has looked.
 // What exactly is being uploaded: the approved video plus every detail YouTube receives with it. A resumable
 // session belongs to one such job; a different title, description, tags, visibility or schedule is another job.
 private detailsKey(p:ShortProject){return createHash('sha256').update(JSON.stringify([p.title,p.description,p.tags??[]])).digest('hex').slice(0,16);}
 private jobKey(p:ShortProject,hash:string,visibility:UploadVisibility,publishAt?:string){return createHash('sha256').update(JSON.stringify([hash,p.title,p.description,p.tags??[],visibility,publishAt??''])).digest('hex');}
 async upload(id:unknown,visibilityInput:unknown,uploader:Uploader,publishInput?:unknown) {
  const p=this.project(id),visibility=visibilityInput==='private'?'private':visibilityInput==='unlisted'?'unlisted':undefined;
  if(!visibility)throw new Error('Choose Unlisted or Private.');
  // A scheduled Short is uploaded Private with a time at which YouTube makes it public.
  // Asking YouTube again about an upload whose outcome is unknown is not a new schedule: its saved time is used as
  // it is, even when that time is now near or past.
  const earlier=p.upload,recheck=!!earlier&&!earlier.video_id&&!!earlier.session&&(earlier.state==='unknown'||!!earlier.final_sent)&&earlier.visibility===visibility&&(earlier.publish_at??null)===(typeof publishInput==='string'?publishInput:null);
  let publishAt:string|undefined;if(recheck)publishAt=earlier!.publish_at;else if(publishInput!==undefined&&publishInput!==null){const at=typeof publishInput==='string'?Date.parse(publishInput):NaN;if(visibility!=='private'||!Number.isFinite(at)||at<Date.now()+10*60*1000||at>Date.now()+366*24*3600*1000)throw new Error('Choose a publish time at least 10 minutes from now and within a year.');publishAt=new Date(at).toISOString();}
  if(this.sending)throw new Error('Another upload is running. Wait for it to finish.');
  if(p.status!=='ready'||!p.approved_hash||p.approved_hash!==p.render_hash||p.approved_revision!==p.revision||!p.render_version)throw new Error('Review and approve the current phone version first.');
  if(p.upload?.hash===p.approved_hash&&p.upload.video_id)throw new Error('This video is already on YouTube. Use “Update on YouTube” to change its title, description or tags.');
  const hash=p.approved_hash,version=p.render_version,job=this.jobKey(p,hash,visibility,publishAt),previous=p.upload,same=!!previous&&previous.hash===hash&&previous.job===job;
  // An earlier upload whose outcome is not known blocks any different upload. The same job may be sent again on
  // its saved session: YouTube is then asked how much arrived, so a finished upload is found, never duplicated.
  if(previous&&(previous.state==='unknown'||(previous.final_sent&&!previous.video_id))&&!(same&&previous.session&&!previous.video_id))throw new Error('Check YouTube Studio first, then choose what happened to the earlier upload.');
  // Reserved here, before anything is awaited, so two requests can never both start.
  const controller=new AbortController();this.sending={id:p.id,controller};
  let u:NonNullable<ShortProject['upload']>|undefined;
  try {
   const media=await this.media(p.id,version);
   // A session left by a different job is dropped. That is safe: it never received its last bytes (checked above),
   // and YouTube only creates a video from a completed session.
   const resume=same&&previous!.total===media.bytes?previous!.session:undefined;
   // A corrected video is a new upload; the one already on YouTube is remembered so it can be opened or made private.
   if(previous?.video_id&&previous.url&&previous.hash!==hash&&!(p.earlier_uploads??[]).some(e=>e.video_id===previous.video_id))p.earlier_uploads=[...(p.earlier_uploads??[]),{video_id:previous.video_id,url:previous.url,uploaded_at:previous.finished_at,visibility:previous.public_at?'public':previous.visibility}].slice(-10);
   u=p.upload={...(publishAt?{publish_at:publishAt}:{}),...(resume&&previous!.final_sent?{final_sent:true}:{}),job,state:'uploading',hash,revision:p.revision,visibility,sent:0,total:media.bytes,message:resume&&previous!.final_sent?'Asking YouTube whether the upload arrived…':'Uploading to YouTube…',started_at:new Date().toISOString(),session:resume};this.persist(p);
   const record=u;
   if(await sha(media.file)!==hash)throw new Error('The saved video no longer matches the approved version. Render and review it again.');
   await uploader.ready();
   let saved=0;
   const video=await uploader.send({...(publishAt?{publish_at:publishAt}:{}),file:media.file,bytes:media.bytes,title:p.title,description:p.description,tags:p.tags,visibility,session:resume,signal:controller.signal,onSession:uri=>{record.session=uri;this.persist(p);},onProgress:(sent,finalSent)=>{record.sent=sent;if(finalSent||sent-saved>=media.bytes/20||sent===0){record.final_sent=finalSent||record.final_sent;saved=sent;this.persist(p);}else this.options.changed();}});
   u.video_id=video;u.url=`https://youtu.be/${video}`;u.sent=media.bytes;u.state='checking';u.message='Checking the video on YouTube…';u.session=undefined;this.persist(p);
   const result=await uploader.confirm(video,visibility,publishAt);
   if(await sha(media.file)!==hash||p.approved_hash!==hash)throw new Error('The local video changed during upload. Check the uploaded video in YouTube Studio.');
   u.state='done';activity.event('youtube','upload-done',{short:p.id.slice(0,8),bytes:media.bytes,scheduled:!!publishAt,processing:result.processing});u.processing=result.processing;u.finished_at=new Date().toISOString();if((result.privacy as string)==='public')u.public_at=publishAt??u.finished_at;
   u.message=u.public_at?'Public on YouTube: its scheduled time has passed.':publishAt?`Scheduled: Private until ${new Date(publishAt).toLocaleString()}, then Public.`:visibility==='unlisted'?'On YouTube as Unlisted: anyone with the link can watch.':'On YouTube as Private: only the channel can watch.';
   u.details_sent=this.detailsKey(p);
   p.status='uploaded';p.uploaded_at=u.finished_at;p.message='Uploaded to YouTube.';
   // The thumbnail follows in the background once YouTube has processed the video.
   if(p.thumbnail?.version&&uploader.thumbnail)queueMicrotask(()=>{void this.sendThumbnail(p.id,uploader).catch(()=>{});});
  }catch(error){
   // Nothing was started (the file could not be read): the earlier record is untouched.
   if(!u)throw error;
   const kind=(error as {kind?:string}).kind,message=error instanceof Error?error.message:'The upload did not finish.';
   // Once the last part may have left this PC, only YouTube knows whether a video exists. A later sign-in,
   // quota or expired-session answer says nothing about that earlier send, and neither does cancelling. So the
   // upload stays "unknown" until YouTube shows the video on its saved session, or the owner says it is not there.
   if(kind==='expired'&&!u.final_sent)u.session=undefined;
   u.state=u.video_id||u.final_sent?'unknown':'failed';
   u.message=u.state==='failed'&&controller.signal.aborted?'Upload cancelled. Upload again to continue.':u.state==='unknown'&&!u.video_id?(controller.signal.aborted?'Cancelled just as the last part was sent, so it may have arrived.':kind==='auth'?'YouTube sign-in is needed before the app can ask whether the upload arrived.':kind==='quota'?'YouTube’s daily limit is reached, so the app cannot ask yet whether the upload arrived.':'The last part was sent but YouTube did not answer, so it may have arrived.')+' Check YouTube Studio, or press Check again with YouTube.':message;
   if(u.state==='unknown'&&!/Studio/.test(u.message))u.message+=' Check YouTube Studio before uploading again.';
   activity.event('youtube',`upload-${u.state}`,{short:p.id.slice(0,8),kind,sent:u.sent,total:u.total,video:!!u.video_id,message:u.message,error},'warn');
   // Cancelled after the last part left: ask YouTube on the saved session by itself, once. Nothing more is sent;
   // if the video is there the Short learns its link, so a corrected version can replace it later.
   if(u.state==='unknown'&&controller.signal.aborted&&u.session&&u.final_sent&&!this.autoChecked.has(p.id)){this.autoChecked.add(p.id);u.message='Cancelled just as the last part was sent. Asking YouTube whether it arrived…';setTimeout(()=>{void this.upload(p.id,visibility,uploader,publishAt).catch(()=>{}).finally(()=>this.autoChecked.delete(p.id));},1500);}
   throw new Error(u.message);
  }finally{this.sending=undefined;if(u)this.persist(p);}
 }
 private autoChecked=new Set<string>();
 cancelUpload(id:unknown){const p=this.project(id);if(this.sending?.id===p.id)this.sending.controller.abort();}
 // The owner looked in YouTube Studio: either nothing arrived (allow a fresh upload) or it is there (keep the record).
 resolveUpload(id:unknown,arrived:unknown,link?:unknown){const p=this.project(id);if(p.upload?.state!=='unknown')throw new Error('Nothing needs checking for this Short.');if(arrived===true){const vid=typeof link==='string'&&link.trim()?videoIdFrom(link):undefined;if(typeof link==='string'&&link.trim()&&!vid)throw new Error('That is not a YouTube video link. Copy it from YouTube Studio (Share or the video details).');if(vid){p.upload.video_id=vid;p.upload.url=`https://youtu.be/${vid}`;p.upload.session=undefined;}p.upload.state='done';p.upload.message=vid?'Marked as uploaded by you; the app knows its link, so a corrected version can replace it.':'Marked as uploaded by you after checking YouTube Studio.';if(p.status==='ready'){p.status='uploaded';p.uploaded_at=new Date().toISOString();}}else if(p.upload.video_id)throw new Error('YouTube returned a video for this upload. Open it in YouTube Studio.');else p.upload=undefined;this.persist(p);}
 // The thumbnail frame: the chat reaction (plus a moment for the face to react) when it is inside the cut, otherwise a third in.
 // What a thumbnail was made from: the title on it (when shown) and the look. A different key means it is out of date.
 private thumbKey(p:ShortProject,title:boolean){const s=p.settings;return createHash('sha256').update(JSON.stringify([title?p.title:'',s.layout,s.crop_x,s.watermark,s.banner_style??'',s.corner_left??'',s.corner_right??'',this.fontFor(p)??'',s.cam_x??'',s.cam_y??'',s.cam_w??'',s.cam_h??''])).digest('hex').slice(0,16);}
 thumbnailStale(p:ShortProject){const t=p.thumbnail;return !!t?.version&&t.made_for!==undefined&&t.made_for!==this.thumbKey(p,t.title);}
 // After a title change the picture is made again by itself (one frame, no video encode). While it is out of date
 // it cannot be approved or sent.
 private async rethumb(p:ShortProject){
  if(this.controller||this.closed||!this.thumbnailStale(p)||!this.options.tools.state.ready)return;
  const controller=this.controller=new AbortController();
  try{const tools=await this.options.tools.ensure(),source=await this.options.source(p.source);if(this.thumbnailStale(p))await this.thumbnailCore(p,source,tools,controller.signal);}catch{}
  finally{this.controller=undefined;if(!this.closed)this.persist(p);}
 }
 private thumbTime(p:ShortProject,source:EditorSource){const {start,end}=p.settings,t=p.thumbnail?.time;if(t!==undefined&&t>=start&&t<=end-.05)return t;const m=source.moment;return m!==undefined&&m>=start&&m<=end-.6?m+.4:start+(end-start)*.35;}
 private async thumbnailCore(p:ShortProject,source:EditorSource,tools:{ffmpeg:string},signal:AbortSignal){
  const dir=path.join(this.options.directory,p.id),time=this.thumbTime(p,source),title=p.thumbnail?.title!==false,version=randomUUID(),name=`thumb-${version}.jpg`;
  const font=await this.options.font?.(this.fontFor(p)).catch(()=>undefined);await mkdir(path.join(dir,'fonts'),{recursive:true});
  if(font?.file)await copyFile(font.file,path.join(dir,'fonts',path.basename(font.file))).catch(()=>{});
  await writeFile(path.join(dir,'thumb.ass'),thumbnailAss(p.settings,title?p.title:'',font?.family));
  for(const quality of ['3','7']){await runMedia(tools.ffmpeg,['-v','error','-nostdin','-y','-ss',String(time),'-i',source.file,'-filter_complex',thumbnailFilter(p.settings),'-map','[outv]','-frames:v','1','-q:v',quality,name],{cwd:dir,signal,timeout:60000});if((await stat(path.join(dir,name))).size<=2*1024**2)break;}
  if((await stat(path.join(dir,name))).size>2*1024**2){await rm(path.join(dir,name),{force:true});throw new Error();}
  const old=p.thumbnail?.version;p.thumbnail={time:Math.round(time*100)/100,title,version,hash:await sha(path.join(dir,name)),url:`studio-shorts://thumb/${p.id}/${version}`,made_for:this.thumbKey(p,title)};
  if(old&&managedId.test(old)&&old!==version)await rm(path.join(dir,`thumb-${old}.jpg`),{force:true}).catch(()=>{});
 }
 // The owner picks another frame or switches the title text off. The thumbnail is part of what gets published,
 // so a Short that was ready to upload needs a fresh check; the video itself is not rendered again.
 async thumbnail(id:unknown,input:unknown){
  const p=this.project(id),v=input as {time?:unknown;title?:unknown};this.idle(p);if(p.status==='working')throw new Error('Wait for this Short to finish.');
  if(!v||(v.time!==undefined&&(typeof v.time!=='number'||!Number.isFinite(v.time)||v.time<p.settings.start||v.time>p.settings.end))||(v.title!==undefined&&typeof v.title!=='boolean'))throw new Error('Choose a moment inside the cut.');
  const was=p.status,job=this.begin(p,'Making the thumbnail…');
  try{const tools=await this.options.tools.ensure(),source=await this.options.source(p.source);p.thumbnail={...(p.thumbnail??{time:p.settings.start,title:true}),...(v.time!==undefined?{time:v.time as number}:{}),...(v.title!==undefined?{title:v.title as boolean}:{})};await this.thumbnailCore(p,source,tools,job.signal);
   if(was==='ready'){p.status='review';p.approved_hash=undefined;p.approved_revision=undefined;p.message='Thumbnail changed. Check it, then approve again.';}else{p.status=was;p.message='Thumbnail updated.';}}
  catch{p.status=was;p.message='The thumbnail could not be made. Try another moment.';}
  finally{this.controller=undefined;this.persist(p);}
 }
 async thumbMedia(id:string,version:string){const p=this.project(id);if(!managedId.test(version)||version!==p.thumbnail?.version)throw new Error();const file=path.join(this.options.directory,p.id,`thumb-${version}.jpg`);return {file,bytes:(await stat(file)).size,mime:'image/jpeg'};}
 // Sends the current thumbnail to the uploaded video (after an upload, or again later). Never re-uploads the video.
 async sendThumbnail(id:unknown,uploader:Uploader){
  const p=this.project(id),u=p.upload,t=p.thumbnail;
  if(!u?.video_id||u.state!=='done')throw new Error('Upload the Short first.');if(!t?.version||!t.hash||!uploader.thumbnail)throw new Error('This Short has no thumbnail yet. Render it first.');
  if(u.thumbnail?.state==='waiting')throw new Error('The thumbnail is already being sent.');
  if(this.thumbnailStale(p)){void this.rethumb(p);throw new Error('The thumbnail still shows the old title. It is being made again; send it in a moment.');}
  const image=await readFile(path.join(this.options.directory,p.id,`thumb-${t.version}.jpg`));
  u.thumbnail={state:'waiting',hash:t.hash,message:'Waiting for YouTube to finish processing, then setting the thumbnail…'};this.persist(p);
  try{await uploader.thumbnail(u.video_id,image);u.thumbnail={state:'set',hash:t.hash,message:'Thumbnail set on YouTube.'};}
  catch(error){u.thumbnail={state:(error as {kind?:string}).kind==='refused'?'refused':'failed',hash:t.hash,message:error instanceof Error?error.message:'The thumbnail was not set.'};}
  finally{this.persist(p);}
 }
 // Public only when the owner asks, after a confirmation in the main window (see main.ts). Never re-uploads.
 // The same video is already on YouTube and only its title, description or tags were edited (and approved):
 // they are changed there in place. Nothing is uploaded again.
 async updateDetails(id:unknown,uploader:Uploader){
  const p=this.project(id),u=p.upload;
  if(!u?.video_id||u.state!=='done')throw new Error('Upload the Short first.');if(!uploader.update)throw new Error('Changing videos on YouTube is not available.');
  if(u.hash!==p.render_hash)throw new Error('The video itself changed. Upload the new version instead.');
  if(p.status!=='ready'||!p.approved_hash||p.approved_hash!==p.render_hash||p.approved_revision!==p.revision)throw new Error('Review and approve the changed details first.');
  if(u.details_sent===this.detailsKey(p))throw new Error('YouTube already has this title, description and tags.');
  if(this.publishing.has(p.id))throw new Error('This Short is already being changed on YouTube.');this.publishing.add(p.id);
  try{await uploader.update(u.video_id,{title:p.title,description:p.description,tags:p.tags});}finally{this.publishing.delete(p.id);}
  u.details_sent=this.detailsKey(p);p.status='uploaded';p.message='Title, description and tags updated on YouTube.';this.persist(p);
  // A thumbnail that shows the title follows the new title.
  if(p.thumbnail?.version&&uploader.thumbnail&&u.thumbnail?.hash!==p.thumbnail.hash&&!this.thumbnailStale(p))queueMicrotask(()=>{void this.sendThumbnail(p.id,uploader).catch(()=>{});});
 }
 // After a corrected version was uploaded: the earlier one is made Private (it can be made visible again in YouTube Studio).
 async retireEarlier(id:unknown,videoId:unknown,uploader:Uploader){
  const p=this.project(id),e=(p.earlier_uploads??[]).find(v=>v.video_id===videoId);
  if(!e)throw new Error('That earlier version is not known.');if(e.made_private_at)throw new Error('That version is already Private.');if(!uploader.retire)throw new Error('Changing videos on YouTube is not available.');
  if(p.upload?.video_id===e.video_id)throw new Error('That is the current version.');
  await uploader.retire(e.video_id);e.made_private_at=new Date().toISOString();e.visibility='private';this.persist(p);
 }
 forgetEarlier(id:unknown,videoId:unknown){const p=this.project(id);p.earlier_uploads=(p.earlier_uploads??[]).filter(v=>v.video_id!==videoId);this.persist(p);}
 async makePublic(id:unknown,uploader:Uploader){
  const p=this.project(id),u=p.upload;
  if(!u?.video_id||u.state!=='done')throw new Error('Upload the Short first.');if(u.public_at)throw new Error('This Short is already public.');if(!uploader.publish)throw new Error('Making videos public is not available.');
  if(this.publishing.has(p.id))throw new Error('This Short is already being made public.');this.publishing.add(p.id);
  try{await uploader.publish(u.video_id);}finally{this.publishing.delete(p.id);}
  u.public_at=new Date().toISOString();u.message='Public on YouTube: anyone can find and watch it.';p.message='Public on YouTube.';this.persist(p);
 }
 async media(id:string,version:string){const p=this.project(id);if(!managedId.test(version)||version!==p.render_version)throw new Error();const file=path.join(this.options.directory,p.id,`${version}.mp4`);return {file,bytes:(await stat(file)).size,mime:'video/mp4'};}
 async approvedMedia(id:unknown){const p=this.project(id);if(!['ready','uploaded'].includes(p.status)||p.approved_revision!==p.revision||p.approved_hash!==p.render_hash||!p.render_version)throw new Error('Review and approve the current phone version first.');return this.media(p.id,p.render_version);}
 async remove(id:unknown){const p=this.project(id);if(p.status==='working')throw new Error('Wait for this Short to finish.');this.idle(p);await rm(path.join(this.options.directory,p.id),{recursive:true,force:true});this.projects.delete(p.id);this.db.prepare('DELETE FROM projects WHERE id=?').run(p.id);this.options.changed();}
 close(){if(this.closed)return;this.controller?.abort();this.sending?.controller.abort();this.closed=true;this.db.close();}
}

// Why a render stopped, in words the owner can act on (never a file path).
export function renderFailure(error:unknown,lowDisk=false,aborted=false){
  if(lowDisk)return 'the drive with the app’s data ran low on space';
  if(error instanceof MediaError)return error.timedOut?'a step took too long and was stopped (the computer may have been busy)':error.detail?`the video tool reported “${error.detail}”`:'the video tool stopped without saying why';
  if(aborted)return 'it was stopped';
  if(error instanceof Error&&error.message&&error.message!=='cancelled'&&!/[A-Za-z]:[\\/]/.test(error.message))return error.message.slice(0,200);
  return 'an unknown error';
}
