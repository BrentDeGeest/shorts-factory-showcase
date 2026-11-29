import {mkdtemp,mkdir,writeFile,rm,readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';import {tmpdir} from 'node:os';import {DatabaseSync} from 'node:sqlite';import {createHash} from 'node:crypto';
import {CaptureService} from '../../desktop/capture-service.ts';import {CaptureTools} from '../../desktop/capture-tools.ts';import {ShortsService} from '../../desktop/shorts-service.ts';import {UploadError} from '../../desktop/youtube-upload.ts';
const ID='11111111-1111-4111-8111-111111111111',V='22222222-2222-4222-8222-222222222222',base=await mkdtemp(path.join(tmpdir(),'sf-edge-'));
const tools=new CaptureTools({directory:'unused',python:'unused',script:'unused',changed(){}});
async function short(label:string){const d=path.join(base,label);await mkdir(path.join(d,ID),{recursive:true});const bytes=Buffer.from('approved video'),hash=createHash('sha256').update(bytes).digest('hex');await writeFile(path.join(d,ID,V+'.mp4'),bytes);const db=new DatabaseSync(path.join(d,'shorts.sqlite'));db.exec('CREATE TABLE projects(id TEXT PRIMARY KEY,data TEXT NOT NULL)');db.prepare('INSERT INTO projects VALUES(?,?)').run(ID,JSON.stringify({id:ID,source:{kind:'clip',id:ID},title:'t',description:'',duration:10,settings:{start:0,end:5,layout:'fit',crop_x:.5,font_size:56,caption_y:.78,watermark:'b',captions_on:false,platform:'youtube'},captions:[],revision:1,status:'ready',render_revision:1,render_version:V,render_url:'x',render_hash:hash,approved_hash:hash,approved_revision:1}));db.close();return new ShortsService({directory:d,tools,changed(){},source:async()=>{throw Error('unused')}});}
try{
 let s=await short('concurrent'),sent=0;
 let release!:()=>void;const gate=new Promise<void>(r=>release=r);
 const up={ready:async()=>{},send:async()=>{sent++;await gate;return 'video'+sent},confirm:async()=>({privacy:'unlisted' as const,processing:false})};
 const jobs=[s.upload(ID,'unlisted',up),s.upload(ID,'unlisted',up)];await new Promise(r=>setTimeout(r,30));release();const result=await Promise.allSettled(jobs);
 console.log('BUG concurrent uploads:',JSON.stringify({sends:sent,status:result.map(r=>r.status)}));s.close();
 s=await short('final-cancel');
 await s.upload(ID,'unlisted',{...up,send:async j=>{j.onProgress(j.bytes,true);throw new UploadError('cancelled after final send','cancelled')}}).catch(()=>{});
 console.log('BUG cancellation after final bytes:',JSON.stringify(s.snapshot().projects[0].upload));s.close();
 const cap=path.join(base,'cap');await mkdir(path.join(cap,ID),{recursive:true});await mkdir(path.join(cap,'storage.json'));await writeFile(path.join(cap,ID,'original.mp4'),'only copy');const db=new DatabaseSync(path.join(cap,'captures.sqlite'));db.exec('CREATE TABLE candidates(id TEXT PRIMARY KEY,data TEXT NOT NULL)');db.prepare('INSERT INTO candidates VALUES(?,?)').run(ID,JSON.stringify({id:ID,source_id:ID,streamer:'streamer',status:'ready',created_at:'2026-11-16T10:00:00Z',duration:10,transcript:[],trim_start:0,trim_end:10}));db.close();
 const c=new CaptureService({directory:cap,python:'unused',tools,changed(){}});let message='';try{await c.moveTo(path.join(base,'target'));}catch(e){message=String(e)}const media=await c.media(ID,'original').catch(()=>undefined);console.log('BUG settings-write rollback:',JSON.stringify({message,oldExists:existsSync(path.join(cap,ID,'original.mp4')),resolvedMedia:media?.file,resolvedMediaExists:media?existsSync(media.file):false}));c.close();
}finally{await rm(base,{recursive:true,force:true});}
