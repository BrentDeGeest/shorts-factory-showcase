// Regression tests for the upload findings of the independent 0.23.0 review (SF-03 to SF-06).
// Fake uploaders and fake HTTP answers only; nothing is sent to YouTube.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ShortsService, type Uploader } from '../desktop/shorts-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import { confirmVideo, UploadError } from '../desktop/youtube-upload.js';

const VERSION='22222222-2222-4222-8222-222222222222',id=(n:number)=>`${String(n).padStart(8,'1')}-1111-4111-8111-111111111111`;
const settings={start:0,end:10,layout:'fit',crop_x:.5,watermark:'MyChannel',captions_on:false,font_size:56,caption_y:.78,platform:'youtube'};
async function ready(count=1,patch:object={}) {
  const directory=await mkdtemp(path.join(tmpdir(),'sf-review-upload-')),video=Buffer.from('approved render bytes'),hash=createHash('sha256').update(video).digest('hex');
  const db=new DatabaseSync(path.join(directory,'shorts.sqlite'));db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  for(let n=1;n<=count;n++){await mkdir(path.join(directory,id(n)));await writeFile(path.join(directory,id(n),VERSION+'.mp4'),video);db.prepare('INSERT INTO projects VALUES (?,?)').run(id(n),JSON.stringify({id:id(n),source:{kind:'clip',id:id(n)},title:'Title',description:'Description',tags:['a'],created_at:'2026-11-15T00:00:00Z',updated_at:'2026-11-15T00:00:00Z',duration:20,source_url:'x',settings,captions:[],revision:3,status:'ready',message:'',render_version:VERSION,render_revision:3,render_url:'x',render_hash:hash,approved_revision:3,approved_hash:hash,...patch}));}
  db.close();
  const open=()=>new ShortsService({directory,tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){},source:async()=>{throw new Error('unused');}});
  return {directory,open,hash};
}
type Sent={session?:string;title:string;publish_at?:string;visibility:string};
const uploader=(send:(job:Parameters<Uploader['send']>[0],n:number)=>Promise<string>)=>{const sent:Sent[]=[];const up:Uploader={ready:async()=>{},send:async job=>{sent.push({session:job.session,title:job.title,publish_at:job.publish_at,visibility:job.visibility});return send(job,sent.length);},confirm:async(_id,visibility)=>({privacy:visibility,processing:false})};return {up,sent};};
const hour=(n:number)=>new Date(Date.now()+n*3600_000).toISOString();

test('SF-03: of many simultaneous upload requests exactly one sends; a failed start frees the slot',async()=>{
  const {directory,open}=await ready(3);const service=open();
  try {
    let release=()=>{};const gate=new Promise<void>(r=>{release=r;}),{up,sent}=uploader(async()=>{await gate;return 'vid_123456';});
    // Twenty requests for the same Short and five for others, all at once.
    const requests=[...Array.from({length:20},()=>service.upload(id(1),'unlisted',up)),...Array.from({length:5},(_,i)=>service.upload(id(2+i%2),'unlisted',up))];
    const settled=Promise.allSettled(requests);await new Promise(r=>setTimeout(r,60));release();
    const results=await settled;
    assert.equal(sent.length,1,'one send in total');assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.ok(results.filter(r=>r.status==='rejected').every(r=>/Another upload is running/.test(String((r as PromiseRejectedResult).reason))));
    assert.equal(service.snapshot().projects.filter(p=>p.upload?.video_id).length,1);
    // Preparation that fails (the render file is gone) releases the reservation and leaves no half record.
    await rm(path.join(directory,id(2),VERSION+'.mp4'));await assert.rejects(service.upload(id(2),'unlisted',up));
    assert.equal(service.snapshot().projects.find(p=>p.id===id(2))!.upload,undefined);
    await service.upload(id(3),'unlisted',up);assert.equal(sent.length,2,'the next Short can upload');
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});

test('SF-04: a schedule counts as confirmed only when YouTube shows that time; an unscheduled upload must show none',async()=>{
  const wanted=hour(2),account=(status:object)=>({token:async()=>'t',api:{channel:'c',endpoints:{api:'https://stub.invalid'},fetch:async()=>new Response(JSON.stringify({items:[{id:'v1',snippet:{channelId:'c'},status:{privacyStatus:'private',uploadStatus:'processed',...status}}]}))}}) as any;
  for(const [name,status] of [['missing',{}],['empty',{publishAt:''}],['null',{publishAt:null}],['malformed',{publishAt:'not-a-date'}],['a number',{publishAt:12345}],['an hour off',{publishAt:hour(3)}]] as const)
    await assert.rejects(confirmVideo(account(status),'v1','private',undefined,wanted),/does not show the scheduled publish time/,name);
  assert.deepEqual(await confirmVideo(account({publishAt:wanted}),'v1','private',undefined,wanted),{privacy:'private',processing:false});
  assert.deepEqual(await confirmVideo(account({publishAt:new Date(Date.parse(wanted)+20_000).toISOString()}),'v1','private',undefined,wanted),{privacy:'private',processing:false},'within a minute');
  await assert.rejects(confirmVideo(account({publishAt:wanted}),'v1','private'),/although none was asked for/);
  assert.deepEqual(await confirmVideo(account({}),'v1','private'),{privacy:'private',processing:false});
  await assert.rejects(confirmVideo(account({}),'v1','private',undefined,'garbage'),/does not show the scheduled/,'a bad requested time never passes either');
});
test('SF-04: when the schedule is not confirmed, the video is kept as "check it", not reported as scheduled',async()=>{
  const {directory,open}=await ready();const service=open();
  try {
    const up:Uploader={ready:async()=>{},send:async()=>'vid_123456',confirm:async()=>{throw new UploadError('YouTube does not show the scheduled publish time for this video. Check YouTube Studio now.');}};
    await assert.rejects(service.upload(id(1),'private',up,hour(2)),/scheduled publish time/);
    const u=service.snapshot().projects[0].upload!;assert.deepEqual([u.state,u.video_id],['unknown','vid_123456']);
    await assert.rejects(service.upload(id(1),'private',up,hour(2)),/already on YouTube/,'never uploaded a second time');
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});

test('SF-05: a saved session is reused only for the very same job; any changed detail starts a new one',async()=>{
  const cases:[string,(s:ShortsService)=>void,[string,string?],[string,string?],boolean][]=[
    ['unchanged',()=>{},['private',hour(2)],['private',undefined],true],
    ['title',s=>{s.save(id(1),{title:'New title',description:'Description',tags:['a'],settings,captions:[]});s.approve(id(1));},['unlisted'],['unlisted'],false],
    ['description',s=>{s.save(id(1),{title:'Title',description:'Other',tags:['a'],settings,captions:[]});s.approve(id(1));},['unlisted'],['unlisted'],false],
    ['tags',s=>{s.save(id(1),{title:'Title',description:'Description',tags:['b'],settings,captions:[]});s.approve(id(1));},['unlisted'],['unlisted'],false],
    ['schedule changed',()=>{},['private',hour(2)],['private',hour(5)],false],
    ['schedule removed',()=>{},['private',hour(2)],['private'],false],
    ['visibility',()=>{},['unlisted'],['private'],false],
  ];
  for(const [name,change,first,second,reuse] of cases) {
    const {directory,open}=await ready();let service=open();
    try {
      const {up,sent}=uploader(async(job,n)=>{if(n===1){job.onSession('https://saved-session.invalid/1');throw new Error('network dropped before the last part');}return 'vid_123456';});
      const firstTime=first[1];await assert.rejects(service.upload(id(1),first[0],up,firstTime));
      assert.equal(service.snapshot().projects[0].upload!.state,'failed');
      // Also after a restart.
      service.close();service=open();change(service);
      await service.upload(id(1),second[0],up,name==='unchanged'?firstTime:second[1]);
      assert.equal(sent[1].session,reuse?'https://saved-session.invalid/1':undefined,`${name}: session ${reuse?'reused':'not reused'}`);
      assert.equal(service.snapshot().projects[0].upload!.state,'done');
      assert.equal('job' in service.snapshot().projects[0].upload!&&service.snapshot().projects[0].upload!.job!==undefined,false,'the fingerprint is not sent to the window');
    }finally{service.close();await rm(directory,{recursive:true,force:true});}
  }
});

test('SF-06: cancelling after the last part left is "unknown", and only a re-check of the same upload is allowed',async()=>{
  const {directory,open}=await ready();let service=open();
  try {
    let mode:'cancel-after-final'|'recheck-fails'|'recheck-finds'='cancel-after-final';
    const {up,sent}=uploader(async job=>{
      if(mode==='cancel-after-final'){job.onSession('https://saved-session.invalid/1');job.onProgress(job.bytes,true);throw new UploadError('Upload cancelled.','cancelled');}
      if(mode==='recheck-fails')throw new Error('still offline');
      return 'vid_123456';
    });
    await assert.rejects(service.upload(id(1),'unlisted',up),/may have arrived/);
    let u=service.snapshot().projects[0].upload!;assert.deepEqual([u.state,u.final_sent,u.resumable,u.video_id],['unknown',true,true,undefined]);
    // A different job (other visibility, or a schedule) is refused while the outcome is unknown.
    await assert.rejects(service.upload(id(1),'private',up),/Check YouTube Studio first/);await assert.rejects(service.upload(id(1),'private',up,hour(2)),/Check YouTube Studio first/);
    service.save(id(1),{title:'Edited',description:'Description',tags:['a'],settings,captions:[]});service.approve(id(1));
    await assert.rejects(service.upload(id(1),'unlisted',up),/Check YouTube Studio first/,'edited details are a different job too');
    service.save(id(1),{title:'Title',description:'Description',tags:['a'],settings,captions:[]});service.approve(id(1));
    assert.equal(sent.length,1,'none of the refused requests reached YouTube');
    // After a restart it is still unknown; a failed re-check keeps it unknown.
    service.close();service=open();mode='recheck-fails';
    await assert.rejects(service.upload(id(1),'unlisted',up),/may have arrived/);
    u=service.snapshot().projects[0].upload!;assert.deepEqual([u.state,u.final_sent,sent[1].session],['unknown',true,'https://saved-session.invalid/1']);
    // The re-check goes to the same session, where YouTube reports the finished video: no second video.
    mode='recheck-finds';await service.upload(id(1),'unlisted',up);
    u=service.snapshot().projects[0].upload!;assert.deepEqual([u.state,u.video_id,sent[2].session],['done','vid_123456','https://saved-session.invalid/1']);
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});
test('SF-06: cancel before or during the transfer is a plain, resumable failure; after the last part every failure is unknown (see R1)',async()=>{
  for(const [name,progress,kind,state] of [['before any bytes',0,'cancelled','failed'],['half-way',.5,'cancelled','failed'],['quota answer after the last part',1,'quota','unknown'],['sign-in answer after the last part',1,'auth','unknown'],['no answer after the last part',1,undefined,'unknown']] as const) {
    const {directory,open}=await ready();const service=open();
    try {
      const {up}=uploader(async job=>{job.onSession('https://saved-session.invalid/1');if(progress)job.onProgress(Math.round(job.bytes*progress),progress===1);throw kind?new UploadError('stopped',kind):new Error('connection lost');});
      await assert.rejects(service.upload(id(1),'unlisted',up));
      assert.equal(service.snapshot().projects[0].upload!.state,state,name);
    }finally{service.close();await rm(directory,{recursive:true,force:true});}
  }
});
test('SF-06: an upload saved as "failed" by 0.23.0 after its last part left is treated as unknown on start',async()=>{
  const {directory,open}=await ready(1,{upload:{state:'failed',hash:'x',revision:3,visibility:'unlisted',sent:21,total:21,final_sent:true,message:'cancelled after final send',started_at:'2026-11-16T10:00:00Z',session:'https://saved-session.invalid/1'}});
  const service=open();
  try {
    const u=service.snapshot().projects[0].upload!;assert.equal(u.state,'unknown');assert.match(u.message,/may have arrived/);
    const {up,sent}=uploader(async()=>'vid_new');await assert.rejects(service.upload(id(1),'unlisted',up),/Check YouTube Studio first/);assert.equal(sent.length,0);
    // The owner looked in YouTube Studio and it is not there: a fresh upload is allowed.
    service.resolveUpload(id(1),false);await service.upload(id(1),'unlisted',up);assert.equal(sent.length,1);
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});
