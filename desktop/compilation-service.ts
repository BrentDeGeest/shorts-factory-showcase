// Compilations: suggested from posted Shorts, edited by the owner, rendered with desktop/compilation.ts, watched,
// approved, then uploaded to YouTube like a Short (only the approved render; an unknown outcome is never resent).
import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import { createReadStream, mkdirSync } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Compilation, CompilationItem, CompilationKind, CompilationsSnapshot } from '../packages/contracts/src/compilations.js';
import { targetSeconds } from '../packages/contracts/src/compilations.js';
import type { ShortProject } from '../packages/contracts/src/shorts.js';
import { checkPlan, chapters, renderCompilation, total, type CompilationPlan } from './compilation.js';

const managedId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const kinds:CompilationKind[]=['week','month','streamer','game'];
const sha=async(file:string)=>{const h=createHash('sha256');for await(const c of createReadStream(file))h.update(c);return h.digest('hex');};
const day=24*3600*1000;
export const gameName=(g?:string)=>!g?'':/grand theft auto vi\b|gta ?(6|vi)\b/i.test(g)?'GTA 6':/world of warcraft/i.test(g)?'World of Warcraft':g.trim();
const postedAt=(p:ShortProject)=>p.upload?.publish_at??p.uploaded_at??p.approved_at??p.updated_at;

/** Shorts that can go into a compilation: made from a saved clip, and posted or approved. */
export function eligibleItems(projects:ShortProject[],name:(login:string)=>string,poster:(clipId:string)=>string|undefined):CompilationItem[]{
  return projects.filter(p=>p.source.kind==='clip'&&(p.status==='uploaded'||p.status==='ready'||!!p.upload?.video_id)&&p.settings.end-p.settings.start>=3)
    .map(p=>{const s=p.settings;return {short_id:p.id,clip_id:p.source.id,start:s.start,end:s.end,title:p.title,streamer:p.context?.streamer?name(p.context.streamer):'',game:gameName(p.context?.game)||undefined,
      poster:poster(p.source.id),posted_at:postedAt(p),...(s.cam_w&&s.cam_h?{cam:{x:s.cam_x??0,y:s.cam_y??0,w:s.cam_w,h:s.cam_h}}:{})};})
    .sort((a,b)=>a.posted_at.localeCompare(b.posted_at));
}
/** Clips for a new compilation, oldest first, up to the kind's target length. used: clips already in one of this kind. */
export function suggest(kind:CompilationKind,key:string|undefined,eligible:CompilationItem[],used:Set<string>,now=Date.now()){
  const since=kind==='week'?now-7*day:kind==='month'?now-31*day:0;
  const pool=eligible.filter(i=>!used.has(i.clip_id)&&Date.parse(i.posted_at)>=since&&Date.parse(i.posted_at)<=now+14*day&&(kind!=='streamer'||i.streamer===key)&&(kind!=='game'||i.game===key));
  const picked:CompilationItem[]=[];let seconds=total({clips:[]});
  for(const i of pool){const len=i.end-i.start;if(seconds+len>targetSeconds[kind])continue;picked.push(i);seconds+=len;}
  return picked;
}
export function defaultTitle(kind:CompilationKind,key:string|undefined,items:CompilationItem[],now=Date.now()){
  const fmt=(t:number,o:Intl.DateTimeFormatOptions)=>new Date(t).toLocaleDateString('en-GB',o);
  const times=items.map(i=>Date.parse(i.posted_at)).filter(Number.isFinite),from=times.length?Math.min(...times):now-7*day,to=times.length?Math.max(...times):now;
  const games=[...new Set(items.map(i=>i.game).filter(Boolean))],about=games.length===1?`${games[0]} · `:'';
  if(kind==='week')return {title:'Clips of the Week',subtitle:`${about}${fmt(from,{day:'numeric',month:'short'})} – ${fmt(to,{day:'numeric',month:'short'})}`};
  if(kind==='month')return {title:'Clips of the Month',subtitle:`${about}${fmt(to,{month:'long',year:'numeric'})}`};
  if(kind==='streamer')return {title:`Best of ${key}`,subtitle:games.length===1?games[0]:'Stream highlights'};
  return {title:`Best ${key} Moments`,subtitle:[...new Set(items.map(i=>i.streamer))].slice(0,3).join(' · ')};
}
/** The YouTube description: the owner's lines, the chapters, who is in it, then a few hashtags. */
export function describe(c:Pick<Compilation,'about'|'title'|'items'>,plan:CompilationPlan,links:(streamer:string)=>string){
  const streamers=[...new Set(c.items.map(i=>i.streamer).filter(Boolean))];
  const credits=streamers.map(s=>`${s}: ${links(s)}`).join('\n');
  const tags=['#'+c.title.replace(/[^A-Za-z0-9]/g,''),...streamers.slice(0,4).map(s=>'#'+s.replace(/[^A-Za-z0-9]/g,'')),...[...new Set(c.items.map(i=>i.game).filter(Boolean))].slice(0,2).map(g=>'#'+g!.replace(/[^A-Za-z0-9]/g,'')),'#twitch','#gaming'];
  return [c.about.trim(),chapters(plan),credits?`Clips from:\n${credits}`:'','Subscribe for more clips.',[...new Set(tags)].join(' ')].filter(Boolean).join('\n\n').slice(0,4900);
}

export type CompilationUploader={ready():Promise<unknown>;send(job:{publish_at?:string;file:string;bytes:number;title:string;description:string;tags?:string[];visibility:'unlisted'|'private';session?:string;signal:AbortSignal;onSession(uri:string):void;onProgress(sent:number,finalSent:boolean):void}):Promise<string>;confirm(id:string,visibility:'unlisted'|'private',publishAt?:string):Promise<{processing?:boolean;privacy?:string}>};
type Options={directory:string;projects():ShortProject[];name(login:string):string;login(name:string):string;clip(id:string):Promise<{file:string}>;poster(clipId:string):string|undefined;
  media():Promise<{ffmpeg:string;ffprobe:string}>;fonts:{title:string;text:string};logo:string;changed():void};

export class CompilationService {
  private db:DatabaseSync;private items=new Map<string,Compilation>();private controller?:AbortController;private sending?:AbortController;private closed=false;
  constructor(private o:Options){
    mkdirSync(o.directory,{recursive:true});this.db=new DatabaseSync(path.join(o.directory,'compilations.sqlite'));
    this.db.exec('CREATE TABLE IF NOT EXISTS compilations (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
    for(const row of this.db.prepare('SELECT id,data FROM compilations').all())try{
      const c=JSON.parse(String(row.data)) as Compilation;if(!managedId.test(String(row.id))||c.id!==row.id)continue;
      // Work the app was doing when it closed: a render starts again from the saved list; an upload's outcome is unknown.
      if(c.status==='rendering'){c.status='draft';c.progress=undefined;c.message='The render was interrupted when the app closed. Your list is saved; render it again.';}
      if(c.upload&&(c.upload.state==='uploading'||c.upload.state==='checking')){c.upload.state='unknown';c.upload.message='The app closed during the upload. Check YouTube Studio, then choose what happened.';}
      this.items.set(c.id,c);
    }catch{}
  }
  private persist(c:Compilation){if(this.closed)return;c.updated_at=new Date().toISOString();this.db.prepare('INSERT OR REPLACE INTO compilations VALUES (?,?)').run(c.id,JSON.stringify(c));this.o.changed();}
  private get(id:unknown){if(typeof id!=='string'||!managedId.test(id)||!this.items.has(id))throw new Error('Choose a compilation.');return this.items.get(id)!;}
  private eligible(){return eligibleItems(this.o.projects(),this.o.name,this.o.poster);}
  snapshot():CompilationsSnapshot{
    const eligible=this.eligible();
    return {compilations:[...this.items.values()].sort((a,b)=>b.created_at.localeCompare(a.created_at)),eligible,busy:!!this.controller||!!this.sending,
      streamers:[...new Set(eligible.map(i=>i.streamer).filter(Boolean))].sort(),games:[...new Set(eligible.map(i=>i.game!).filter(Boolean))].sort()};
  }
  create(kindInput:unknown,keyInput:unknown){
    if(this.closed)throw new Error('The app is closing.');
    const kind=kinds.find(k=>k===kindInput);if(!kind)throw new Error('Choose what kind of compilation.');
    const key=kind==='streamer'||kind==='game'?(typeof keyInput==='string'?keyInput.trim().slice(0,60):''):undefined;if(key==='')throw new Error(kind==='streamer'?'Choose a streamer.':'Choose a game.');
    if(this.items.size>=100)throw new Error('Remove an old compilation first (100 saved at most).');
    const used=new Set([...this.items.values()].filter(c=>c.kind===kind&&c.key===key).flatMap(c=>c.items.map(i=>i.clip_id)));
    const items=suggest(kind,key,this.eligible(),used);
    if(items.length<2)throw new Error('Not enough posted Shorts for this yet: it needs at least two that are not in an earlier one.');
    const now=new Date().toISOString(),{title,subtitle}=defaultTitle(kind,key,items);
    const c:Compilation={id:randomUUID(),kind,...(key?{key}:{}),title,subtitle,about:`${title}${subtitle?` · ${subtitle}`:''}: the best clips in one video.`,items,revision:1,status:'draft',message:'Suggested from your posted Shorts. Reorder or remove clips, then render.',created_at:now,updated_at:now};
    this.items.set(c.id,c);this.persist(c);return c.id;
  }
  save(id:unknown,input:unknown){
    const c=this.get(id),v=input as {title?:unknown;subtitle?:unknown;about?:unknown;shorts?:unknown};
    if(c.status==='rendering'||this.sending)throw new Error('Wait for the render or upload to finish.');
    if(c.upload?.video_id||c.upload?.state==='unknown')throw new Error('This compilation is already on YouTube (or its upload is unclear). Make a new one instead.');
    const title=typeof v?.title==='string'?v.title.replace(/[\x00-\x1f]/g,' ').trim().slice(0,80):'';if(!title)throw new Error('Give the compilation a title.');
    if(!Array.isArray(v.shorts)||v.shorts.length<2||v.shorts.length>40)throw new Error('Keep between 2 and 40 clips.');
    const pool=new Map([...c.items,...this.eligible()].map(i=>[i.short_id,i]));
    const items=v.shorts.map(s=>{const i=typeof s==='string'?pool.get(s):undefined;if(!i)throw new Error('One of the clips is no longer available.');return i;});
    if(new Set(items.map(i=>i.short_id)).size!==items.length)throw new Error('A clip is in the list twice.');
    checkPlan({title,clips:items.map(i=>({file:'-',start:i.start,end:i.end,title:i.title,streamer:i.streamer}))});
    c.title=title;c.subtitle=typeof v.subtitle==='string'&&v.subtitle.trim()?v.subtitle.replace(/[\x00-\x1f]/g,' ').trim().slice(0,80):undefined;
    c.about=typeof v.about==='string'?v.about.replace(/\r/g,'').slice(0,1500):c.about;c.items=items;c.revision++;
    c.status='draft';c.approved_hash=undefined;c.approved_at=undefined;c.message='Saved. Render it to watch the result.';this.persist(c);return c.id;
  }
  async render(id:unknown){
    const c=this.get(id);if(this.controller)throw new Error('Another compilation is rendering. Wait for it to finish.');
    if(this.sending||c.upload?.video_id)throw new Error('This compilation is uploading or already on YouTube.');
    const controller=new AbortController();this.controller=controller;
    const version=randomUUID(),dir=path.join(this.o.directory,c.id),revision=c.revision;
    c.status='rendering';c.message='Rendering…';c.progress={done:0,of:c.items.length+3};this.persist(c);
    try{
      const media=await this.o.media(),clips=[];
      for(const i of c.items)clips.push({file:(await this.o.clip(i.clip_id)).file,start:i.start,end:i.end,title:i.title,streamer:i.streamer,game:i.game,cam:i.cam});
      const plan=checkPlan({title:c.title,subtitle:c.subtitle,clips});
      await renderCompilation({...media,plan,work:path.join(dir,'work'),out:path.join(dir,`${version}.mp4`),fonts:this.o.fonts,logo:this.o.logo,signal:controller.signal,progress:(done,of)=>{c.progress={done,of};this.o.changed();}});
      if(c.revision!==revision)throw new Error('The list changed while it rendered. Render it again.');
      const old=c.render_version;c.render_version=version;c.render_revision=revision;c.render_hash=await sha(path.join(dir,`${version}.mp4`));c.render_url=`studio-shorts://compilation/${c.id}/${version}`;
      c.description=describe(c,plan,s=>`https://www.twitch.tv/${this.o.login(s)}`);
      c.status='review';c.progress=undefined;c.message='Rendered. Watch it through, then approve it.';
      if(old&&old!==version)await rm(path.join(dir,`${old}.mp4`),{force:true}).catch(()=>{});
    }catch(error){
      await rm(path.join(dir,`${version}.mp4`),{force:true}).catch(()=>{});
      c.status=controller.signal.aborted?'draft':'error';c.progress=undefined;
      c.message=controller.signal.aborted?'Render stopped. Your list is saved.':`The render did not finish: ${error instanceof Error&&error.message!=='Media operation failed'?error.message:'a clip could not be read or encoded'}. Your list is saved.`;
    }finally{this.controller=undefined;this.persist(c);await rm(path.join(dir,'work'),{recursive:true,force:true}).catch(()=>{});}
  }
  cancel(){this.controller?.abort();}
  approve(id:unknown){
    const c=this.get(id);if(c.status!=='review'||c.render_revision!==c.revision||!c.render_hash)throw new Error('Render and watch the current version first.');
    c.approved_hash=c.render_hash;c.approved_at=new Date().toISOString();c.status='ready';c.message='Approved. Upload it or schedule it on YouTube.';this.persist(c);
  }
  async media(id:string,version:string){
    const c=this.items.get(id);if(!managedId.test(id)||!managedId.test(version)||!c||c.render_version!==version)throw new Error('Not found.');
    const file=path.join(this.o.directory,id,`${version}.mp4`);return {file,bytes:(await stat(file)).size,mime:'video/mp4'};
  }
  // The approved render goes to YouTube. A session left by the same job is resumed (YouTube says what arrived), so
  // a finished upload is found again, never duplicated; an unclear outcome blocks every other upload of it.
  async upload(id:unknown,visibilityInput:unknown,publishInput:unknown,uploader:CompilationUploader){
    const c=this.get(id),visibility=visibilityInput==='private'?'private':visibilityInput==='unlisted'?'unlisted':undefined;if(!visibility)throw new Error('Choose Unlisted or Private.');
    if(this.sending)throw new Error('Another upload is running.');
    if(c.upload?.video_id)throw new Error('This compilation is already on YouTube.');
    if(c.status!=='ready'||!c.approved_hash||c.approved_hash!==c.render_hash||!c.render_version||!c.description)throw new Error('Approve the current render first.');
    let publishAt:string|undefined;
    if(publishInput!==undefined&&publishInput!==null){const at=typeof publishInput==='string'?Date.parse(publishInput):NaN;if(visibility!=='private'||!Number.isFinite(at)||at<Date.now()+10*60*1000||at>Date.now()+366*day)throw new Error('Choose a publish time at least 10 minutes from now.');publishAt=new Date(at).toISOString();}
    const job=createHash('sha256').update(JSON.stringify([c.approved_hash,c.title,c.description,visibility,publishAt??''])).digest('hex'),prev=c.upload,same=!!prev&&prev.job===job;
    if(prev&&(prev.state==='unknown'||(prev.final_sent&&!prev.video_id))&&!(same&&prev.session))throw new Error('Check YouTube Studio first, then choose what happened to the earlier upload.');
    const controller=new AbortController();this.sending=controller;
    try{
      const media=await this.media(c.id,c.render_version),resume=same&&prev!.total===media.bytes?prev!.session:undefined;
      const u:NonNullable<Compilation['upload']>=c.upload={state:'uploading',hash:c.approved_hash,job,visibility,...(publishAt?{publish_at:publishAt}:{}),sent:0,total:media.bytes,session:resume,...(resume&&prev!.final_sent?{final_sent:true}:{}),message:'Uploading to YouTube…',started_at:new Date().toISOString()};this.persist(c);
      if(await sha(media.file)!==c.approved_hash)throw new Error('The saved video no longer matches the approved one. Render it again.');
      await uploader.ready();let saved=0;
      const video=await uploader.send({...(publishAt?{publish_at:publishAt}:{}),file:media.file,bytes:media.bytes,title:c.title+(c.subtitle?` · ${c.subtitle}`:''),description:c.description,tags:[...new Set(c.items.map(i=>i.streamer).filter(Boolean)),'twitch clips','compilation'],visibility,session:resume,signal:controller.signal,
        onSession:uri=>{u.session=uri;this.persist(c);},onProgress:(sent,finalSent)=>{u.sent=sent;if(finalSent||sent-saved>=media.bytes/20){u.final_sent=finalSent||u.final_sent;saved=sent;this.persist(c);}else this.o.changed();}});
      u.video_id=video;u.url=`https://youtu.be/${video}`;u.state='checking';u.session=undefined;u.message='Checking the video on YouTube…';this.persist(c);
      await uploader.confirm(video,visibility,publishAt);
      u.state='done';u.finished_at=new Date().toISOString();u.message=publishAt?`Scheduled: Private until ${new Date(publishAt).toLocaleString()}, then Public.`:visibility==='unlisted'?'On YouTube as Unlisted.':'On YouTube as Private.';
      c.status='uploaded';c.message='On YouTube.';
    }catch(error){
      const u=c.upload;
      if(u&&u.state!=='done'){const unsure=!!u.video_id||!!u.final_sent;u.state=unsure?'unknown':'failed';u.message=unsure?'YouTube did not confirm the upload. Check YouTube Studio before trying again.':`Upload did not finish: ${error instanceof Error?error.message:'try again'}.`;}
      else throw error;
    }finally{this.sending=undefined;this.persist(c);}
  }
  // After checking YouTube Studio: the video is there (paste nothing; it is marked uploaded) or it is not (upload again).
  resolveUpload(id:unknown,arrived:unknown){
    const c=this.get(id);if(c.upload?.state!=='unknown'&&c.upload?.state!=='failed')throw new Error('Nothing to resolve.');
    if(arrived===true){c.upload.state='done';c.upload.message='Marked as on YouTube by you.';c.status='uploaded';c.message='On YouTube.';}
    else {c.upload=undefined;c.message='Ready to upload again.';}
    this.persist(c);
  }
  async remove(id:unknown){
    const c=this.get(id);if(c.status==='rendering'||this.sending)throw new Error('Wait for the render or upload to finish.');
    await rm(path.join(this.o.directory,c.id),{recursive:true,force:true});this.items.delete(c.id);this.db.prepare('DELETE FROM compilations WHERE id=?').run(c.id);this.o.changed();
  }
  close(){if(this.closed)return;this.controller?.abort();this.sending?.abort();this.closed=true;this.db.close();}
}
