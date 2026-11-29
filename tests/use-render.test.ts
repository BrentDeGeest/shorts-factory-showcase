// A finished video made outside the app (the weekly batch) becomes a Short's newest render while the app runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ShortsService } from '../desktop/shorts-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import type { ShortSettings, ShortProject } from '../packages/contracts/src/shorts.js';

const settings:ShortSettings={start:0,end:10,layout:'fit',crop_x:.5,watermark:'',captions_on:true,font_size:76,caption_y:.78,platform:'youtube'};
const short=(extra:Partial<ShortProject>={}):ShortProject=>({id:randomUUID(),source:{kind:'video',id:randomUUID()},title:'Old title',description:'Old description',created_at:'2026-11-20T10:00:00Z',updated_at:'2026-11-20T10:00:00Z',duration:20,source_url:'x',settings,captions:[],revision:2,status:'review',message:'',...extra});

async function setup(rows:ShortProject[]){
  const root=await mkdtemp(path.join(tmpdir(),'sf-use-')),directory=path.join(root,'shorts'),videos=path.join(root,'Videos'),elsewhere=path.join(root,'elsewhere');
  await mkdir(directory,{recursive:true});await mkdir(videos,{recursive:true});await mkdir(elsewhere,{recursive:true});
  const db=new DatabaseSync(path.join(directory,'shorts.sqlite'));db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  for(const r of rows){db.prepare('INSERT INTO projects VALUES (?,?)').run(r.id,JSON.stringify(r));await mkdir(path.join(directory,r.id),{recursive:true});if(r.render_version)await writeFile(path.join(directory,r.id,`${r.render_version}.mp4`),'old render');}
  db.close();
  // The media tools are not installed here, so the 1080x1920 probe is skipped (it runs in the app).
  const s=new ShortsService({renderFrom:[videos],directory,tools:new CaptureTools({directory:path.join(root,'tools'),python:'unused',script:'unused',changed(){}}),changed(){},source:async()=>({}) as never});
  const video=path.join(videos,'Weekly Shorts','abc.mp4');await mkdir(path.dirname(video),{recursive:true});await writeFile(video,Buffer.alloc(20000,7));
  return {root,directory,videos,elsewhere,s,video,done:async()=>{s.close();await rm(root,{recursive:true,force:true});}};
}
const saved=(directory:string,id:string)=>{const db=new DatabaseSync(path.join(directory,'shorts.sqlite'));try{return JSON.parse(String(db.prepare('SELECT data FROM projects WHERE id=?').get(id)!.data)) as ShortProject;}finally{db.close();}};

test('the video becomes the newest render: copied in, its hash recorded, old render removed, details set, saved at once',async()=>{
  const old=randomUUID(),p=short({render_version:old,render_hash:'old',render_revision:2,render_url:`studio-shorts://render/x/${old}`});
  const t=await setup([p]);
  try{
    const r=await t.s.useRender(p.id,t.video,{title:' New title ',description:'New description',tags:['GTA 6','gta 6','Kai Cenat']});
    const now=t.s.snapshot().projects[0],expected=createHash('sha256').update(await readFile(t.video)).digest('hex');
    assert.equal(r.hash,expected);assert.equal(now.render_hash,expected,'hash of the copied file');
    assert.equal(now.render_version,r.version);assert.equal(now.render_url,`studio-shorts://render/${p.id}/${r.version}`);assert.equal(now.render_revision,now.revision);
    assert.equal(now.status,'review');assert.equal(now.title,'New title');assert.equal(now.description,'New description');assert.ok(now.tags!.length>=1);
    assert.deepEqual(await readFile(path.join(t.directory,p.id,`${r.version}.mp4`)),await readFile(t.video));
    assert.equal(existsSync(path.join(t.directory,p.id,`${old}.mp4`)),false,'old render removed');
    assert.equal((await readdir(path.join(t.directory,p.id))).some(f=>f.endsWith('.part')),false);
    assert.equal(saved(t.directory,p.id).render_hash,expected,'written to shorts.sqlite while running');
    // It can then be approved like an own render.
    t.s.approve(p.id);assert.equal(t.s.snapshot().projects[0].approved_hash,expected);
  }finally{await t.done();}
});

test('a stale approval is cleared: the Short needs approving again before it can be scheduled',async()=>{
  const p=short({status:'ready',render_version:randomUUID(),render_hash:'h',render_revision:2,render_url:'x',approved_hash:'h',approved_revision:2,approved_at:'2026-11-21T10:00:00Z'});
  const t=await setup([p]);
  try{
    await t.s.useRender(p.id,t.video);
    const now=t.s.snapshot().projects[0];
    assert.equal(now.status,'review');assert.equal(now.approved_hash,undefined);assert.equal(now.approved_revision,undefined);assert.equal(now.approved_at,undefined);
    assert.equal(now.title,'Old title','details left alone when not given');
    await assert.rejects(t.s.approvedMedia(p.id),/approve/);
  }finally{await t.done();}
});

test('refused for Shorts on YouTube, uploading or with an unsure upload; nothing changes',async()=>{
  const v=randomUUID(),base={render_version:v,render_hash:'h',render_revision:2,render_url:'x'};
  const uploaded=short({...base,status:'uploaded',uploaded_at:'2026-11-21T10:00:00Z',upload:{state:'done',hash:'h',revision:2,visibility:'private',sent:1,total:1,message:'',video_id:'abcdefghijk',url:'https://youtu.be/abcdefghijk'} as never});
  // A live upload (a saved "uploading" state is read back as interrupted when the app starts).
  const oldHash=createHash('sha256').update('old render').digest('hex');
  const uploading=short({...base,render_hash:oldHash,status:'ready',approved_hash:oldHash,approved_revision:2});
  const unsure=short({...base,status:'ready',upload:{state:'unknown',hash:'h',revision:2,visibility:'private',sent:1,total:1,message:'',final_sent:true} as never});
  const t=await setup([uploaded,uploading,unsure]);
  try{
    let started!:()=>void;const sending=new Promise<void>(r=>{started=r;});
    const upload=t.s.upload(uploading.id,'private',{ready:async()=>{},confirm:async()=>({privacy:'private',processing:false}),send:job=>new Promise((_,reject)=>{started();job.signal.addEventListener('abort',()=>reject(new Error('cancelled')));})});
    await sending;
    for(const p of [uploaded,uploading,unsure]){
      await assert.rejects(t.s.useRender(p.id,t.video),/already on YouTube or being uploaded/);
      const now=t.s.snapshot().projects.find(x=>x.id===p.id)!;assert.equal(now.render_version,v);assert.equal(now.render_hash,p===uploading?oldHash:'h');
      assert.deepEqual((await readdir(path.join(t.directory,p.id))),[`${v}.mp4`],'nothing copied in');
    }
    t.s.cancelUpload(uploading.id);await assert.rejects(upload);
  }finally{await t.done();}
});

test('only .mp4 files from the allowed folders',async()=>{
  const p=short({status:'editing'}),t=await setup([p]);
  try{
    const outside=path.join(t.elsewhere,'x.mp4');await writeFile(outside,Buffer.alloc(20000,1));
    await assert.rejects(t.s.useRender(p.id,outside),/Videos folder/);
    await assert.rejects(t.s.useRender(p.id,path.join(t.videos,'..','elsewhere','x.mp4')),/Videos folder/,'no way out with ..');
    const mov=path.join(t.videos,'x.mov');await writeFile(mov,Buffer.alloc(20000,1));await assert.rejects(t.s.useRender(p.id,mov),/\.mp4/);
    await assert.rejects(t.s.useRender(p.id,'Weekly Shorts/abc.mp4'),/\.mp4/,'relative paths refused');
    await assert.rejects(t.s.useRender(p.id,path.join(t.videos,'missing.mp4')),/not found/);
    await assert.rejects(t.s.useRender(p.id,t.video,{title:'x'.repeat(101)}),/100 characters/);
    await assert.rejects(t.s.useRender('not-an-id',t.video),/Choose a Short/);
    assert.equal(t.s.snapshot().projects[0].render_version,undefined);
  }finally{await t.done();}
});
