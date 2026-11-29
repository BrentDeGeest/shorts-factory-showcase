import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rename,rm,readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {confirmVideo} from '../../desktop/youtube-upload.ts';
import {CaptureService} from '../../desktop/capture-service.ts';
import {CaptureTools} from '../../desktop/capture-tools.ts';
import {ShortsService} from '../../desktop/shorts-service.ts';
const ID='11111111-1111-4111-8111-111111111111', VERSION='22222222-2222-4222-8222-222222222222';
const base=await mkdtemp(path.join(tmpdir(),'sf-review-'));
const tools=(dir:string)=>new CaptureTools({directory:dir,python:'unused',script:'unused',changed(){}});
try {
 for(const publishAt of [undefined,'not-a-date']){
  const a={token:async()=>'dummy',api:{channel:'c',endpoints:{api:'https://stub.invalid'},fetch:async()=>new Response(JSON.stringify({items:[{id:'video1',snippet:{channelId:'c'},status:{privacyStatus:'private',uploadStatus:'processed',...(publishAt?{publishAt}:{})}}]}))}};
  const r=await confirmVideo(a as any,'video1','private',undefined,new Date(Date.now()+3600000).toISOString());
  console.log('BUG schedule accepted missing/invalid publishAt:',publishAt??'missing',JSON.stringify(r));
 }
 // Exact disk state after the first same-device rename and before database updates.
 const cap=path.join(base,'capture');await mkdir(cap);const old=path.join(cap,ID),dest=path.join(base,'target','streamer','game','clip '+ID.slice(0,8));await mkdir(old);await mkdir(path.dirname(dest),{recursive:true});await writeFile(path.join(old,'original.mp4'),'only original copy');
 let db=new DatabaseSync(path.join(cap,'captures.sqlite'));db.exec('CREATE TABLE candidates(id TEXT PRIMARY KEY,data TEXT NOT NULL)');db.prepare('INSERT INTO candidates VALUES(?,?)').run(ID,JSON.stringify({id:ID,source_id:ID,streamer:'s',created_at:new Date().toISOString(),status:'ready',duration:10,transcript:[],trim_start:0,trim_end:10}));db.close();
 await writeFile(path.join(cap,'storage-move.json'),JSON.stringify({items:[{id:ID,from:old,to:dest}]}));await rename(old,dest);
 const cs=new CaptureService({directory:cap,python:'unused',tools:tools(path.join(base,'unused')),changed(){}});await new Promise(r=>setTimeout(r,100));
 console.log('BUG crash recovery after rename:',JSON.stringify({oldExists:existsSync(old),newExists:existsSync(dest),journalExists:existsSync(path.join(cap,'storage-move.json'))}));cs.close();
 const dir=path.join(base,'shorts');await mkdir(path.join(dir,ID),{recursive:true});const video=Buffer.from('approved bytes'),hash=createHash('sha256').update(video).digest('hex');await writeFile(path.join(dir,ID,VERSION+'.mp4'),video);
 const settings={start:0,end:10,layout:'fit',crop_x:.5,watermark:'brand',captions_on:false,font_size:56,caption_y:.78,platform:'youtube'};
 db=new DatabaseSync(path.join(dir,'shorts.sqlite'));db.exec('CREATE TABLE projects(id TEXT PRIMARY KEY,data TEXT NOT NULL)');db.prepare('INSERT INTO projects VALUES (?,?)').run(ID,JSON.stringify({id:ID,source:{kind:'clip',id:ID},title:'old title',description:'d',created_at:new Date().toISOString(),updated_at:new Date().toISOString(),duration:20,settings,captions:[],revision:1,status:'ready',render_version:VERSION,render_revision:1,render_hash:hash,render_url:'stub',approved_revision:1,approved_hash:hash}));db.close();
 const service=new ShortsService({directory:dir,tools:tools('unused'),changed(){},source:async()=>{throw new Error('unused')}});
 const originalTime=new Date(Date.now()+3600000).toISOString(),newTime=new Date(Date.now()+7200000).toISOString();
 let sends:any[]=[];const up={ready:async()=>{},send:async(job:any)=>{sends.push({session:job.session,publish_at:job.publish_at,title:job.title});if(sends.length===1){job.onSession('https://saved-session.invalid');throw new Error('network interrupted before final bytes');}return 'video1';},confirm:async()=>({privacy:'private' as const,processing:false})};
 await service.upload(ID,'private',up,originalTime).catch(()=>{});
 service.save(ID,{title:'new title',description:'d',settings,captions:[]});service.approve(ID);
 await service.upload(ID,'private',up,newTime);
 console.log('BUG stale metadata/session reused:',JSON.stringify(sends));
 service.close();
} finally {await rm(base,{recursive:true,force:true});}
