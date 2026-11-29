import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { mkdir, writeFile, rm, stat, readdir, statfs } from 'node:fs/promises';
import type { ClipCandidate, ClipStory, StoryItem } from '../packages/contracts/src/capture.js';
import { CaptureTools } from './capture-tools.js';
import { runMedia } from './capture-process.js';
export const managedId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function storyItems(input:unknown,clips:ClipCandidate[]):StoryItem[] {
  if(!Array.isArray(input)||input.length<1||input.length>6)throw new Error('Choose between one and six clips.');
  const items=input.map(item=>{
    const clip=clips.find(c=>c.id===item?.clip_id);
    if(!clip||!managedId.test(clip.id)||clip.status!=='ready'||!clip.original_url||typeof item.start!=='number'||typeof item.end!=='number'||!Number.isFinite(item.start)||!Number.isFinite(item.end)||item.start<0||item.end>clip.duration||item.end-item.start<3)throw new Error('Each clip needs a valid cut of at least 3 seconds.');
    return {clip_id:clip.id,start:item.start,end:item.end};
  });
  if(items.reduce((total,i)=>total+i.end-i.start,0)>600)throw new Error('Keep a sequence under ten minutes.');
  return items;
}
export class ClipStories {
  private db:DatabaseSync;private stories=new Map<string,ClipStory>();private controller?:AbortController;private closed=false;
  constructor(private options:{directory:string;clips():ClipCandidate[];original(id:string):string;tools:CaptureTools;changed():void}) {
    mkdirSync(options.directory,{recursive:true});this.db=new DatabaseSync(path.join(options.directory,'stories.sqlite'));
    this.db.exec('CREATE TABLE IF NOT EXISTS stories (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
    for(const row of this.db.prepare('SELECT id,data FROM stories LIMIT 100').all())try{
      const s=JSON.parse(String(row.data)) as ClipStory;if(!managedId.test(String(row.id))||s.id!==row.id)continue;
      if(s.status==='rendering'){s.status='draft';s.message='Export was interrupted. Your sequence is saved; try exporting again.';}
      this.stories.set(s.id,s);
    }catch{}
  }
  list(){return [...this.stories.values()].reverse();}
  private persist(s:ClipStory){if(this.closed)return;this.db.prepare('INSERT OR REPLACE INTO stories VALUES (?,?)').run(s.id,JSON.stringify(s));this.options.changed();}
  references(id:string){return [...this.stories.values()].some(s=>s.items.some(i=>i.clip_id===id));}
  get busy(){return !!this.controller;}
  save(id:unknown,title:unknown,input:unknown) {
    if(this.closed||typeof title!=='string'||title.trim().length<1||title.length>120)throw new Error('Give your sequence a name (up to 120 characters).');
    const items=storyItems(input,this.options.clips());let s:ClipStory;
    if(id!==null){if(typeof id!=='string'||!managedId.test(id)||!this.stories.has(id))throw new Error('Choose a saved sequence.');s=this.stories.get(id)!;if(s.status==='rendering')throw new Error('Wait for this sequence to finish exporting.');}
    else {if(this.stories.size>=50)throw new Error('Remove an old sequence first (50 saved sequences maximum).');const now=new Date().toISOString();s={id:randomUUID(),title:'',created_at:now,updated_at:now,items:[],status:'draft',message:''};this.stories.set(s.id,s);}
    s.title=title.trim().replace(/[\x00-\x1f]/g,'');s.items=items;s.updated_at=new Date().toISOString();s.status='draft';s.message='Sequence saved.';s.render_url=undefined;this.persist(s);return s.id;
  }
  async render(id:string) {
    const s=this.stories.get(id);if(!s||this.controller)throw new Error('Wait for the current sequence export to finish.');
    const items=storyItems(s.items,this.options.clips()),controller=new AbortController();this.controller=controller;s.status='rendering';s.message='Joining your clips…';this.persist(s);
    const dir=path.join(this.options.directory,s.id),version=randomUUID();let diskTimer:ReturnType<typeof setInterval>|undefined;
    try {
      const tools=await this.options.tools.ensure();await mkdir(dir,{recursive:true});
      const space=await statfs(dir);if(space.bavail*space.bsize<2*1024**3)throw new Error();
      diskTimer=setInterval(()=>{void statfs(dir).then(s=>{if(s.bavail*s.bsize<512*1024**2)controller.abort();}).catch(()=>controller.abort());},2000);
      for(let i=0;i<items.length;i++) {
        const item=items[i],file=this.options.original(item.clip_id);if(!file)throw new Error();
        const probe=JSON.parse((await runMedia(tools.ffprobe,['-v','error','-show_streams','-of','json',file],{signal:controller.signal})).stdout);
        const audio=probe.streams.some((v:any)=>v.codec_type==='audio');
        await runMedia(tools.ffmpeg,['-v','error','-nostdin','-y','-ss',String(item.start),'-t',String(item.end-item.start),'-i',file,...(audio?[]:['-f','lavfi','-i','anullsrc=channel_layout=stereo:sample_rate=48000']),'-map','0:v:0','-map',audio?'0:a:0':'1:a:0','-vf','scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=60','-c:v','libx264','-preset','fast','-crf','18','-threads','4','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-ar','48000','-ac','2','-t',String(item.end-item.start),`part-${i}.mp4`],{cwd:dir,signal:controller.signal,timeout:600000});
      }
      await writeFile(path.join(dir,'parts.txt'),items.map((_,i)=>`file 'part-${i}.mp4'`).join('\n'));
      await runMedia(tools.ffmpeg,['-v','error','-nostdin','-y','-f','concat','-safe','1','-i','parts.txt','-c','copy','-movflags','+faststart',`${version}.mp4`],{cwd:dir,signal:controller.signal,timeout:120000});
      const previous=s.render_version;s.render_version=version;s.render_url=`studio-capture://story/${s.id}/${version}`;s.status='ready';s.message='Joined video ready.';
      if(previous&&managedId.test(previous))await rm(path.join(dir,`${previous}.mp4`),{force:true}).catch(()=>{});
    }catch{s.status='error';s.message='Export didn’t finish. Your saved sequence and originals are kept.';}
    finally {
      clearInterval(diskTimer);this.controller=undefined;this.persist(s);
      for(const name of await readdir(dir).catch(()=>[]))if(/^part-\d\.mp4$/.test(name)||name==='parts.txt'||name===`${version}.mp4`&&s.render_version!==version)await rm(path.join(dir,name),{force:true}).catch(()=>{});
    }
  }
  async media(id:string,version:string){const s=this.stories.get(id);if(!managedId.test(id)||!managedId.test(version)||!s||s.render_version!==version)throw new Error();const file=path.join(this.options.directory,id,`${version}.mp4`);return {file,bytes:(await stat(file)).size,mime:'video/mp4'};}
  async remove(id:string){const s=this.stories.get(id);if(!s||s.status==='rendering')throw new Error('Wait for export to finish.');await rm(path.join(this.options.directory,id),{recursive:true,force:true});this.stories.delete(id);this.db.prepare('DELETE FROM stories WHERE id=?').run(id);this.options.changed();}
  close(){if(this.closed)return;this.controller?.abort();this.closed=true;this.db.close();}
}
