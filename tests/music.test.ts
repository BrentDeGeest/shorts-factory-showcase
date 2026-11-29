// Music remover setting, start-up default and handle placement. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ShortsService } from '../desktop/shorts-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import { shortSettings, cornerTop } from '../desktop/shorts-format.js';
import type { ShortSettings } from '../packages/contracts/src/shorts.js';

const settings:ShortSettings={start:0,end:10,layout:'fit',crop_x:.5,watermark:'',captions_on:true,font_size:76,caption_y:.78,platform:'youtube'};

test('the sound choice is checked; in the game-on-top layout the handles sit just under the line',()=>{
  assert.equal(shortSettings({...settings,music:'remove'},20).music,'remove');
  assert.throws(()=>shortSettings({...settings,music:'loud'} as never,20),/remove the music/);
  assert.equal(cornerTop({...settings,layout:'stack',cam_below:true,cam_share:.4}),1920-768+28);
  assert.equal(cornerTop({...settings,layout:'stack',cam_below:false,cam_share:.5}),988);
});

test('start-up: Shorts not rendered yet get the music removed; rendered and uploaded ones keep their sound',async()=>{
  const row=(patch:object)=>({id:randomUUID(),source:{kind:'clip',id:randomUUID()},title:'t',description:'',created_at:'2026-11-18T00:00:00Z',updated_at:'2026-11-18T00:00:00Z',duration:20,source_url:'x',settings,captions:[],revision:1,status:'editing',message:'',...patch});
  const fresh=row({}),rendered=row({status:'review',render_version:randomUUID()}),uploaded=row({status:'uploaded',uploaded_at:'2026-11-18T01:00:00Z'}),chosen=row({settings:{...settings,music:'keep'}});
  const directory=await mkdtemp(path.join(tmpdir(),'sf-music-')),db=new DatabaseSync(path.join(directory,'shorts.sqlite'));
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');for(const r of [fresh,rendered,uploaded,chosen])db.prepare('INSERT INTO projects VALUES (?,?)').run(r.id,JSON.stringify(r));db.close();
  const s=new ShortsService({directory,tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){},source:async()=>({}) as never});
  try {
    assert.equal(s.upgradeMusic(),1);
    const get=(id:string)=>s.snapshot().projects.find(p=>p.id===id)!.settings.music;
    assert.equal(get(fresh.id),'remove');assert.equal(get(rendered.id),undefined);assert.equal(get(uploaded.id),undefined);assert.equal(get(chosen.id),'keep','the owner’s choice stays');
  } finally { s.close();await rm(directory,{recursive:true,force:true}); }
});

test('the music remover downloads only pinned files and checks each one',async()=>{
  const setup=await readFile('desktop/music-setup.py','utf8');
  assert.equal((setup.match(/'[0-9a-f]{64}'/g)??[]).length,3,'three SHA-256 checksums');
  assert.match(setup,/digest\.hexdigest\(\) != checksum/);
  assert.match(setup,/files\.pythonhosted\.org\/packages\/.*numpy-2\.5\.5-cp314-cp314-win_amd64\.whl/);
  assert.match(setup,/onnxruntime-1\.31\.1-cp314-cp314-win_amd64\.whl/);
  assert.match(setup,/is_relative_to\(site\.resolve\(\)\)/,'archive paths stay inside the tool folder');
});

test('render line: pressed renders go first, background ones wait at the back, each with its place and a time estimate',async()=>{
  const row=(title:string)=>({id:randomUUID(),source:{kind:'video',id:randomUUID()},title,description:'',created_at:'2026-11-18T00:00:00Z',updated_at:'2026-11-18T00:00:00Z',duration:60,source_url:'x',settings:{...settings,end:30},captions:[],revision:1,status:'editing',message:'',context:{game:'World of Warcraft'}});
  const a=row('A background'),b=row('B background'),mine=row('Mine');
  const directory=await mkdtemp(path.join(tmpdir(),'sf-line-')),db=new DatabaseSync(path.join(directory,'shorts.sqlite'));
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');for(const r of [a,b,mine])db.prepare('INSERT INTO projects VALUES (?,?)').run(r.id,JSON.stringify(r));db.close();
  const s=new ShortsService({directory,tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){},source:async()=>({}) as never});
  (s as unknown as {controller:AbortController}).controller=new AbortController();// something else is working: nothing starts
  try {
    assert.equal(s.queueRender(a.id),1);assert.equal(s.queueRender(b.id),2);
    assert.equal(s.queueRender(mine.id,true),1,'pressed: first in line');
    const q=s.renderQueue();
    assert.deepEqual(q.waiting.map(w=>w.title),['Mine','A background','B background']);
    assert.ok(q.waiting[0].left>0&&q.waiting[1].left>q.waiting[0].left&&q.waiting[2].left>q.waiting[1].left,'later ones are ready later');
    const msg=(id:string)=>s.snapshot().projects.find(p=>p.id===id)!.message;
    assert.match(msg(mine.id),/^Waiting to render · next · about \d+ min$/);assert.match(msg(b.id),/3rd in line/);
    assert.equal(s.queueRender(b.id,true),1,'Do next moves it to the front');
    assert.deepEqual(s.renderQueue().waiting.map(w=>w.title),['B background','Mine','A background']);
  } finally { s.close();await rm(directory,{recursive:true,force:true}); }
});
