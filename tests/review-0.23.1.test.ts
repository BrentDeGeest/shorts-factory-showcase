// Regression tests for the second independent review (docs/reviews/0.23.1/REVIEW.md), findings R1, R2, R4–R8.
// R3 (edits lost on close) and R9 (release gate) are covered in the packaged check and the ship script.
// Synthetic files, fake uploaders; nothing is sent anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile, rename, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ShortsService, type Uploader } from '../desktop/shorts-service.js';
import { CaptureService } from '../desktop/capture-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import { UploadError } from '../desktop/youtube-upload.js';
import { clipFolder, copyVerified, holdsAll, sameContent } from '../desktop/clip-storage.js';

const tools=(directory:string)=>new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}});
const VERSION='22222222-2222-4222-8222-222222222222',SID='11111111-1111-4111-8111-111111111111';
const settings={start:0,end:10,layout:'fit',crop_x:.5,watermark:'MyChannel',captions_on:false,font_size:56,caption_y:.78,platform:'youtube'};
async function readyShort(patch:object={}) {
  const directory=await mkdtemp(path.join(tmpdir(),'sf-r2-short-')),video=Buffer.from('approved render bytes'),hash=createHash('sha256').update(video).digest('hex');
  await mkdir(path.join(directory,SID));await writeFile(path.join(directory,SID,VERSION+'.mp4'),video);
  const db=new DatabaseSync(path.join(directory,'shorts.sqlite'));db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  db.prepare('INSERT INTO projects VALUES (?,?)').run(SID,JSON.stringify({id:SID,source:{kind:'clip',id:SID},title:'Title',description:'Description',tags:['a'],created_at:'2026-11-15T00:00:00Z',updated_at:'2026-11-15T00:00:00Z',duration:20,source_url:'x',settings,captions:[],revision:3,status:'ready',message:'',render_version:VERSION,render_revision:3,render_url:'x',render_hash:hash,approved_revision:3,approved_hash:hash,...patch}));db.close();
  return {directory,open:()=>new ShortsService({directory,tools:tools(directory),changed(){},source:async()=>{throw new Error('unused');}})};
}
const hour=(n:number)=>new Date(Date.now()+n*3600_000).toISOString();

test('R1: once the last part may have arrived, no later sign-in, quota or expired answer makes a different upload possible',async()=>{
  for(const failure of ['auth','quota','expired','ready-auth'] as const) {
    const {directory,open}=await readyShort();let service=open();
    try {
      let mode:'accept-then-lose'|'fail'|'find'='accept-then-lose',inits=0;const sessions:(string|undefined)[]=[];
      const up:Uploader={
        ready:async()=>{if(mode==='fail'&&failure==='ready-auth')throw new UploadError('YouTube sign-in expired. Connect again.','auth');},
        send:async job=>{sessions.push(job.session);if(!job.session)inits++;
          if(mode==='accept-then-lose'){job.onSession('https://saved-session.invalid/1');job.onProgress(job.bytes,true);throw new UploadError('Upload cancelled.','cancelled');}
          if(mode==='fail')throw new UploadError('refused',failure==='ready-auth'?'auth':failure);
          return 'vid_123456';},
        confirm:async(_id,visibility)=>({privacy:visibility,processing:false})};
      await assert.rejects(service.upload(SID,'unlisted',up));
      service.close();service=open();mode='fail';
      await assert.rejects(service.upload(SID,'unlisted',up),/may have arrived|Check YouTube Studio/,failure);
      const u=service.snapshot().projects[0].upload!;assert.deepEqual([u.state,u.final_sent],['unknown',true],`${failure}: still unknown after a failed re-check`);
      // A different job stays blocked, whatever the failure was.
      const before=inits;await assert.rejects(service.upload(SID,'private',up),/Check YouTube Studio first/,failure);await assert.rejects(service.upload(SID,'private',up,hour(2)),/Check YouTube Studio first/);
      assert.equal(inits,before,'no new upload was started');
      // Access is back: the same upload is found on its own session, without a second one being started.
      mode='find';
      if(failure==='expired'){assert.equal(u.resumable,true,'the session is kept so the owner can still ask');}
      await service.upload(SID,'unlisted',up);const done=service.snapshot().projects[0].upload!;
      assert.deepEqual([done.state,done.video_id,sessions.at(-1),inits],['done','vid_123456','https://saved-session.invalid/1',1]);
    }finally{service.close();await rm(directory,{recursive:true,force:true});}
  }
});
test('R1: cancelling the re-check itself keeps the upload unknown',async()=>{
  const {directory,open}=await readyShort();const service=open();
  try {
    let first=true;const up:Uploader={ready:async()=>{},send:async job=>{if(first){first=false;job.onSession('https://saved-session.invalid/1');job.onProgress(job.bytes,true);throw new Error('no answer');}throw new UploadError('Upload cancelled.','cancelled');},confirm:async(_i,v)=>({privacy:v,processing:false})};
    await assert.rejects(service.upload(SID,'unlisted',up));await assert.rejects(service.upload(SID,'unlisted',up));
    assert.equal(service.snapshot().projects[0].upload!.state,'unknown');await assert.rejects(service.upload(SID,'private',up),/Check YouTube Studio first/);
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});

test('R5: an unknown scheduled upload can still be re-checked near and after its publish time, with its own schedule',async()=>{
  for(const later of [2,11,45]) { // minutes after the first attempt, for a schedule 11 minutes ahead
    const {directory,open}=await readyShort();let service=open();const realNow=Date.now;
    try {
      const at=new Date(realNow()+11*60_000).toISOString(),sent:{session?:string;publish_at?:string}[]=[];let first=true;
      const up:Uploader={ready:async()=>{},send:async job=>{sent.push({session:job.session,publish_at:job.publish_at});if(first){first=false;job.onSession('https://saved-session.invalid/1');job.onProgress(job.bytes,true);throw new Error('no answer');}return 'vid_123456';},
        confirm:async(_i,v,publishAt)=>{assert.equal(publishAt,at,'confirmed against the original schedule');return {privacy:(Date.parse(at)<=Date.now()?'public':v) as never,processing:false};}};
      await assert.rejects(service.upload(SID,'private',up,at));
      service.close();service=open();
      Date.now=()=>realNow()+later*60_000;
      // A new schedule that close is still refused; the re-check of the existing job is not.
      await assert.rejects(service.upload(SID,'private',up,new Date(Date.now()+5*60_000).toISOString()),/Check YouTube Studio first|publish time/);
      await service.upload(SID,'private',up,at);
      const u=service.snapshot().projects[0].upload!;
      assert.deepEqual([u.state,u.video_id,u.publish_at,sent.length,sent[1].session,sent[1].publish_at],['done','vid_123456',at,2,'https://saved-session.invalid/1',at],`+${later} min`);
      if(later>=11){assert.ok(u.public_at,'shown as public once its time has passed');assert.match(u.message,/Public/);}else assert.match(u.message,/Scheduled/);
    }finally{Date.now=realNow;service.close();await rm(directory,{recursive:true,force:true});}
  }
});

test('R8: after a title change the thumbnail counts as out of date: flagged, not approvable, not sendable',async()=>{
  const THUMB='33333333-3333-4333-8333-333333333333',jpeg=Buffer.concat([Buffer.from([0xff,0xd8,0xff,0xe0]),Buffer.alloc(300,7)]),thash=createHash('sha256').update(jpeg).digest('hex');
  const {directory,open}=await readyShort({thumbnail:{time:2,title:true,version:THUMB,hash:thash,url:'x',made_for:'made-for-another-title'}});await writeFile(path.join(directory,SID,`thumb-${THUMB}.jpg`),jpeg);
  const service=open();
  try {
    assert.equal(service.snapshot().projects[0].thumbnail!.stale,true);
    const sent:Buffer[]=[],up:Uploader={ready:async()=>{},send:async()=>'vid_123456',confirm:async(_i,v)=>({privacy:v,processing:false}),thumbnail:async(_id,image)=>{sent.push(image);}};
    await service.upload(SID,'unlisted',up);await new Promise(r=>setTimeout(r,60));
    assert.equal(sent.length,0,'an out-of-date thumbnail is not sent after the upload');
    await assert.rejects(service.sendThumbnail(SID,up),/old title/);
    service.save(SID,{title:'New title',description:'Description',tags:['a'],settings,captions:[]});
    assert.throws(()=>service.approve(SID),/old title/,'cannot be approved until the thumbnail matches');
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});
test('R8: the thumbnail fingerprint follows the title and look, not the description or tags',async()=>{
  const {directory,open}=await readyShort();const service=open() as any;
  try {
    const p=service.snapshot().projects[0],key=(patch:object,title=true)=>service.thumbKey({...p,...patch},title);
    assert.notEqual(key({}),key({title:'Other'}));assert.equal(key({}),key({description:'x',tags:['z']}));
    assert.notEqual(key({}),key({settings:{...settings,font:'marcellus'}}));assert.notEqual(key({}),key({settings:{...settings,layout:'stack'}}));
    assert.equal(key({},false),key({title:'Other'},false),'without title text on it, a new title does not matter');
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});

// ---- storage
const ids=['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','cccccccc-cccc-4ccc-8ccc-ccccccccccc2','dddddddd-dddd-4ddd-8ddd-ddddddddddd3'];
const clip=(id:string,extra:object={})=>({id,source_id:id,streamer:'sodapoppin',game:'',created_at:'2026-11-15T10:05:00Z',status:'ready',message:'',duration:30,event_offset:5,trim_start:0,trim_end:30,reason:'test',width:1920,height:1080,fps:60,transcript:[],original_url:`studio-capture://candidate/${id}/original`,...extra});
async function clips() {
  const base=await mkdtemp(path.join(tmpdir(),'sf-r2-clips-')),directory=path.join(base,'appdata','captures');await mkdir(directory,{recursive:true});
  const db=new DatabaseSync(path.join(directory,'captures.sqlite'));db.exec('CREATE TABLE candidates (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  for(const id of ids){await mkdir(path.join(directory,id));await writeFile(path.join(directory,id,'original.mp4'),`video ${id}`);db.prepare('INSERT INTO candidates VALUES (?,?)').run(id,JSON.stringify(clip(id)));}
  db.close();let fault:(stage:string)=>void=()=>{};
  const open=()=>new CaptureService({directory,python:'unused',tools:tools(directory),changed(){},fault:s=>fault(s)});
  return {base,directory,open,setFault:(f:(stage:string)=>void)=>{fault=f;}};
}
const settle=(ms=250)=>new Promise(r=>setTimeout(r,ms));
const crash=()=>Object.assign(new Error('simulated crash'),{crash:true});

test('R2: a crash while a clip moves to its game folder never leaves it unreachable',async()=>{
  for(const stage of ['refolder:journal','refolder:renamed','refolder:db']) {
    const {base,directory,open,setFault}=await clips(),target=path.join(base,'chosen');
    try {
      let service=open();await service.moveTo(target);
      setFault(s=>{if(s===stage)throw crash();});
      service.annotate(ids[0],{game:'World of Warcraft'});await settle();
      service.close();setFault(()=>{});service=open();
      try {
        for(const id of ids)assert.equal(await readFile((await service.media(id,'original')).file,'utf8'),`video ${id}`,`${stage}: ${id} plays after restart`);
        assert.equal(existsSync(path.join(directory,'storage-move.json')),false,`${stage}: journal settled`);
        assert.equal(service.snapshot().candidates.find(c=>c.id===ids[0])!.game,'World of Warcraft','the game answer itself was kept');
        // And the app still works: another game change and a move both succeed.
        service.annotate(ids[0],{game:'Grand Theft Auto VI'});await settle();
        assert.ok((await service.media(ids[0],'original')).file.includes(`${path.sep}Grand Theft Auto VI${path.sep}`));
        assert.equal((await service.moveTo(path.join(base,'second'))).moved,ids.length);
      }finally{service.close();}
    }finally{await rm(base,{recursive:true,force:true});}
  }
});
test('R2: many game changes at once, repeated changes and a delete in between all end with every clip in place',async()=>{
  const {base,directory,open}=await clips(),target=path.join(base,'chosen');
  try {
    const service=open();
    try {
      await service.moveTo(target);
      for(const id of ids)service.annotate(id,{game:'World of Warcraft',spread:false});
      service.annotate(ids[0],{game:'Elden Ring',spread:false});service.annotate(ids[0],{game:'World of Warcraft',spread:false});
      const removal=service.remove(ids[2]);
      await removal;await settle(400);
      for(const id of ids.slice(0,2)){const file=(await service.media(id,'original')).file;assert.ok(file.includes(`${path.sep}World of Warcraft${path.sep}`),file);assert.equal(await readFile(file,'utf8'),`video ${id}`);}
      assert.equal(service.snapshot().candidates.some(c=>c.id===ids[2]),false);assert.equal(existsSync(path.join(directory,'storage-move.json')),false);
      assert.equal(existsSync(path.join(target,'sodapoppin','Elden Ring')),false,'empty game folders are removed');
      assert.equal(existsSync(path.join(target,'sodapoppin','No game yet')),false);
    }finally{service.close();}
  }finally{await rm(base,{recursive:true,force:true});}
});

test('R4: copies are compared by content, and a same-size different file is never treated as a copy',async()=>{
  const base=await mkdtemp(path.join(tmpdir(),'sf-r2-hash-'));
  try {
    const a=path.join(base,'a'),b=path.join(base,'b'),c=path.join(base,'c');
    for(const [dir,text] of [[a,'good bytes 12345'],[b,'good bytes 12345'],[c,'BAD! bytes 12345']] as const){await mkdir(dir);await writeFile(path.join(dir,'original.mp4'),text);await writeFile(path.join(dir,'poster.jpg'),'poster');}
    assert.equal(await sameContent(a,b),true);assert.equal(await sameContent(a,c),false,'same sizes, different content');assert.equal(holdsAll(a,b),true);assert.equal(holdsAll(c,a),false);
    await writeFile(path.join(b,'extra.txt'),'x');assert.equal(await sameContent(a,b),false,'an extra file');assert.equal(holdsAll(b,a),true,'a folder with more files still holds everything of the smaller one');assert.equal(holdsAll(a,b),false);
    // A folder containing a link is never a copy.
    const linked=path.join(base,'linked');await mkdir(linked);await writeFile(path.join(linked,'original.mp4'),'good bytes 12345');await writeFile(path.join(linked,'poster.jpg'),'poster');
    await symlink(a,path.join(linked,'link'),'junction');assert.equal(holdsAll(linked,a),false);assert.equal(await sameContent(a,linked),false);
    await copyVerified(a,path.join(base,'copy'));assert.equal(await sameContent(a,path.join(base,'copy')),true);
  }finally{await rm(base,{recursive:true,force:true});}
});
test('R4: recovery keeps both folders when the second one is not an identical copy (the review reproduction)',async()=>{
  const {base,directory,open}=await clips(),target=path.join(base,'chosen');
  try {
    // The clip list uses the old folder, whose video was damaged (same length); the correct bytes are at the target.
    await writeFile(path.join(directory,ids[0],'original.mp4'),`VIDEO ${ids[0]}`);
    const other=clipFolder(target,clip(ids[0]));await mkdir(other,{recursive:true});await writeFile(path.join(other,'original.mp4'),`video ${ids[0]}`);
    await writeFile(path.join(directory,'storage-move.json'),JSON.stringify({version:2,mode:'copy',items:[{id:ids[0],from:path.join(directory,ids[0]),to:other}]}));
    const service=open();
    try{assert.equal(await readFile(path.join(other,'original.mp4'),'utf8'),`video ${ids[0]}`,'the differing copy is kept');assert.equal(existsSync(path.join(directory,ids[0],'original.mp4')),true);}finally{service.close();}
  }finally{await rm(base,{recursive:true,force:true});}
});

test('R6: a clips folder that disappears or comes back is noticed without restarting',async()=>{
  const {base,open}=await clips(),target=path.join(base,'chosen'),away=path.join(base,'unplugged');
  try {
    const service=open();
    try {
      await service.moveTo(target);assert.equal(service.storage().missing,false);
      // Windows may still hold the freshly copied files for a moment (virus scan): retry like the app does.
      for(let i=0;;i++){try{await rename(target,away);break;}catch(e){if(i>=20)throw e;await new Promise(r=>setTimeout(r,250));}}
      assert.equal(service.storage().missing,true,'noticed while running');
      await assert.rejects(service.start('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee5','sodapoppin'),/not available/);
      assert.equal(existsSync(target),false,'the missing folder is not recreated');
      for(let i=0;;i++){try{await rename(away,target);break;}catch(e){if(i>=20)throw e;await new Promise(r=>setTimeout(r,250));}}
      assert.equal(service.storage().missing,false,'noticed when it is back');
      await service.start('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee5','sodapoppin');assert.equal(service.wants('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee5'),true);
      for(const id of ids)assert.equal(await readFile((await service.media(id,'original')).file,'utf8'),`video ${id}`);
    }finally{service.close();}
  }finally{await rm(base,{recursive:true,force:true});}
});

test('R7: capture settings tuned for a stream are used again when capture is started without settings, also after a restart',async()=>{
  const {base,open}=await clips(),id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee5';
  try {
    let service=open();const buffer=()=>service.snapshot().buffers.find(b=>b.source_id===id)!;
    await service.start(id,'sodapoppin',{pre_seconds:25,length_seconds:45,offset_seconds:0,automatic:false});service.stop(id);
    await service.start(id,'sodapoppin');assert.deepEqual([buffer().settings.pre_seconds,buffer().settings.length_seconds,buffer().settings.automatic],[25,45,false]);
    service.close();service=open();
    try{await service.start(id,'sodapoppin');assert.equal(buffer().settings.pre_seconds,25);await service.start('ffffffff-ffff-4fff-8fff-fffffffffff6','other');assert.equal(service.snapshot().buffers.find(b=>b.source_id==='ffffffff-ffff-4fff-8fff-fffffffffff6')!.settings.pre_seconds,30,'a stream never tuned gets the defaults');}finally{service.close();}
  }finally{await rm(base,{recursive:true,force:true});}
});
