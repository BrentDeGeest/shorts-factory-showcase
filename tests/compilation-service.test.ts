// Compilations from posted Shorts: suggestions, editing, approval and the YouTube upload rules. Synthetic Shorts and a
// stand-in uploader only; nothing is rendered and nothing leaves the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { CompilationService, eligibleItems, suggest, defaultTitle, describe, gameName } from '../desktop/compilation-service.js';
import { checkPlan } from '../desktop/compilation.js';
import type { ShortProject } from '../packages/contracts/src/shorts.js';

// Relative to today: the service's "week" uses the real clock, so a fixed date stops working a week later.
const day=24*3600*1000,now=Date.now();
const short=(n:number,o:{streamer?:string;game?:string;len?:number;at?:number;status?:ShortProject['status']}={}):ShortProject=>({id:randomUUID(),source:{kind:'clip',id:randomUUID()},title:`Clip ${n}`,description:'',created_at:'',updated_at:new Date(o.at??now-day).toISOString(),
  duration:90,source_url:'',settings:{start:10,end:10+(o.len??40),layout:'stack',crop_x:0,watermark:'',captions_on:true,font_size:60,caption_y:.7,platform:'youtube',cam_x:.02,cam_y:.6,cam_w:.2,cam_h:.3},captions:[],revision:1,
  status:o.status??'uploaded',message:'',uploaded_at:new Date(o.at??now-day).toISOString(),context:{streamer:o.streamer??'zackrawrr',game:o.game??'Grand Theft Auto VI'}});
const name=(l:string)=>l==='zackrawrr'?'Asmongold':l;

test('only posted or approved Shorts made from clips can go in, with display names and short game names', () => {
  const list=[short(1),short(2,{status:'review'}),{...short(3),source:{kind:'video' as const,id:randomUUID()}},short(4,{status:'ready'})];
  const items=eligibleItems(list,name,()=>undefined);
  assert.deepEqual(items.map(i=>i.title).sort(),['Clip 1','Clip 4']);
  assert.equal(items[0].streamer,'Asmongold');assert.equal(items[0].game,'GTA 6');assert.deepEqual(items[0].cam,{x:.02,y:.6,w:.2,h:.3});
  assert.equal(gameName('World of Warcraft: Midnight'),'World of Warcraft');assert.equal(gameName('Minecraft'),'Minecraft');
});

test('suggestions follow the kind, skip clips already used and stay under the target length', () => {
  const list=[...Array.from({length:30},(_,i)=>short(i,{at:now-day*(i%10),len:60,streamer:i%2?'kaicenat':'zackrawrr',game:i%3?'Grand Theft Auto VI':'World of Warcraft'}))];
  const items=eligibleItems(list,name,()=>undefined);
  const week=suggest('week',undefined,items,new Set(),now);
  assert.ok(week.every(i=>Date.parse(i.posted_at)>=now-7*day));
  assert.ok(week.reduce((n,i)=>n+i.end-i.start,0)+23.5<=11*60);
  const asmon=suggest('streamer','Asmongold',items,new Set(),now);assert.ok(asmon.length>0&&asmon.every(i=>i.streamer==='Asmongold'));
  const wow=suggest('game','World of Warcraft',items,new Set(),now);assert.ok(wow.length>0&&wow.every(i=>i.game==='World of Warcraft'));
  const again=suggest('week',undefined,items,new Set(week.map(i=>i.clip_id)),now);
  assert.ok(again.every(i=>!week.some(w=>w.clip_id===i.clip_id)));
});

test('default titles and the description with chapters and credits', () => {
  const items=eligibleItems([short(1,{at:Date.parse('2026-11-13T10:00:00Z')}),short(2,{streamer:'kaicenat',at:Date.parse('2026-11-19T10:00:00Z')})],name,()=>undefined);
  assert.deepEqual(defaultTitle('week',undefined,items),{title:'Clips of the Week',subtitle:'GTA 6 · 13 Nov – 19 Nov'});
  assert.equal(defaultTitle('streamer','Asmongold',items).title,'Best of Asmongold');
  assert.equal(defaultTitle('game','GTA 6',items).title,'Best GTA 6 Moments');
  const plan=checkPlan({title:'Clips of the Week',clips:items.map(i=>({file:'x',start:i.start,end:i.end,title:i.title,streamer:i.streamer}))});
  const d=describe({about:'The best of the week.',title:'Clips of the Week',items},plan,s=>`https://www.twitch.tv/${s.toLowerCase()}`);
  assert.match(d,/^The best of the week\.\n\n0:00 Clip 1 \(Asmongold\)\n0:43 Clip 2 \(kaicenat\)/);
  assert.match(d,/Asmongold: https:\/\/www\.twitch\.tv\/asmongold/);assert.match(d,/#ClipsoftheWeek/);
});

async function service(projects:ShortProject[]){
  const dir=await mkdtemp(path.join(tmpdir(),'sf-comp-'));
  const make=()=>new CompilationService({directory:dir,projects:()=>projects,name,login:n=>n.toLowerCase(),clip:async()=>({file:'x'}),poster:()=>undefined,media:async()=>({ffmpeg:'',ffprobe:''}),fonts:{title:'',text:''},logo:'',changed(){}});
  return {dir,make,s:make()};
}
// A finished render, as the real render would leave it (the engine itself is tested in compilation.test.ts).
async function rendered(s:CompilationService,dir:string,id:string){
  const c=(s as any).items.get(id),version=randomUUID(),bytes=Buffer.from('video '+id);
  await mkdir(path.join(dir,id),{recursive:true});await writeFile(path.join(dir,id,`${version}.mp4`),bytes);
  Object.assign(c,{render_version:version,render_revision:c.revision,render_hash:createHash('sha256').update(bytes).digest('hex'),description:'desc',status:'review'});
}

test('editing: needs a title and 2–40 known clips, and a change after approval needs a new render', async () => {
  const projects=Array.from({length:6},(_,i)=>short(i));const {dir,s}=await service(projects);
  try{
    const id=s.create('week',undefined) as string;const c=s.snapshot().compilations[0];
    assert.equal(c.items.length,6);assert.equal(c.title,'Clips of the Week');
    assert.throws(()=>s.save(id,{title:'',shorts:c.items.map(i=>i.short_id)}),/title/);
    assert.throws(()=>s.save(id,{title:'W',shorts:[c.items[0].short_id]}),/between 2 and 40/);
    assert.throws(()=>s.save(id,{title:'W',shorts:[c.items[0].short_id,'nope']}),/no longer available/);
    assert.throws(()=>s.save(id,{title:'W',shorts:[c.items[0].short_id,c.items[0].short_id]}),/twice/);
    assert.throws(()=>s.approve(id),/Render/);
    await rendered(s,dir,id);s.approve(id);assert.equal(s.snapshot().compilations[0].status,'ready');
    const ids=c.items.map(i=>i.short_id);
    s.save(id,{title:'Week 47',about:'x',shorts:ids.slice(0,3).reverse()});
    const after=s.snapshot().compilations[0];assert.equal(after.status,'draft');assert.equal(after.approved_hash,undefined);assert.deepEqual(after.items.map(i=>i.short_id),ids.slice(0,3).reverse());
    assert.throws(()=>s.create('streamer',''),/streamer/);
    // The three clips taken out are free again for the next weekly one; after that none are left.
    s.create('week',undefined);assert.equal(s.snapshot().compilations[0].items.length,3);
    assert.throws(()=>s.create('week',undefined),/Not enough/);
  }finally{s.close();await rm(dir,{recursive:true,force:true});}
});

test('upload: only the approved render, a schedule at least 10 minutes ahead, and an unclear outcome blocks a resend', async () => {
  const projects=Array.from({length:4},(_,i)=>short(i));const {dir,s,make}=await service(projects);
  try{
    const id=s.create('week',undefined) as string;
    const sent:any[]=[];let fail=false;
    const uploader={ready:async()=>{},send:async(job:any)=>{sent.push(job);job.onSession('https://upload/session');job.onProgress(job.bytes,true);if(fail)throw new Error('network');return 'vid123';},confirm:async()=>({processing:true,privacy:'private'})};
    await assert.rejects(s.upload(id,'unlisted',null,uploader),/Approve/);
    await rendered(s,dir,id);s.approve(id);
    await assert.rejects(s.upload(id,'unlisted',new Date(Date.now()+60*60*1000).toISOString(),uploader),/publish time/);
    await assert.rejects(s.upload(id,'private',new Date(Date.now()+60*1000).toISOString(),uploader),/publish time/);
    fail=true;await s.upload(id,'private',null,uploader);
    assert.equal(s.snapshot().compilations[0].upload?.state,'unknown');
    await assert.rejects(s.upload(id,'unlisted',null,uploader),/Check YouTube Studio/);
    // The same job may ask YouTube again on its saved session; that finds the finished upload instead of a duplicate.
    fail=false;await s.upload(id,'private',null,uploader);
    assert.equal(sent.at(-1).session,'https://upload/session');
    const c=s.snapshot().compilations[0];assert.equal(c.status,'uploaded');assert.equal(c.upload?.url,'https://youtu.be/vid123');
    await assert.rejects(s.upload(id,'private',null,uploader),/already on YouTube/);
    assert.throws(()=>s.save(id,{title:'x',shorts:c.items.map(i=>i.short_id)}),/already on YouTube/);
    // After a restart, an upload that was running counts as unknown and a render starts again from the list.
    const d=(s as any).items.get(id);d.upload.state='uploading';d.status='rendering';(s as any).persist(d);s.close();
    const t=make();const back=t.snapshot().compilations[0];assert.equal(back.upload?.state,'unknown');assert.equal(back.status,'draft');t.close();
  }finally{s.close();await rm(dir,{recursive:true,force:true});}
});
