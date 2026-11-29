// The render line lives in memory: Shorts still waiting, or cut off mid-render, when the app closed render again at start-up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ShortsService } from '../desktop/shorts-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import type { ShortSettings, ShortProject } from '../packages/contracts/src/shorts.js';

const settings:ShortSettings={start:0,end:10,layout:'fit',crop_x:.5,watermark:'',captions_on:true,font_size:76,caption_y:.78,platform:'youtube'};
const short=(extra:Partial<ShortProject>):ShortProject=>({id:randomUUID(),source:{kind:'video',id:randomUUID()},title:'T',description:'',created_at:'2026-11-20T10:00:00Z',updated_at:'2026-11-20T10:00:00Z',duration:20,source_url:'x',settings,captions:[],revision:1,status:'prepared',message:'',...extra});

test('waiting and interrupted renders are handed back once at start-up; others are left alone',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'sf-resume-')),directory=path.join(root,'shorts');await mkdir(directory,{recursive:true});
  const waiting=short({message:'Waiting to render · 2nd in line · about 6 min'}),cut=short({status:'working',message:'Rendering video'});
  const done=short({status:'review',message:'Phone version ready.'}),uploaded=short({status:'uploaded',message:'Waiting to render · next · about 1 min'});
  const db=new DatabaseSync(path.join(directory,'shorts.sqlite'));db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  for(const p of [waiting,cut,done,uploaded])db.prepare('INSERT INTO projects VALUES (?,?)').run(p.id,JSON.stringify(p));db.close();
  const s=new ShortsService({directory,tools:new CaptureTools({directory:path.join(root,'tools'),python:'unused',script:'unused',changed(){}}),changed(){},source:async()=>({}) as never});
  try{
    assert.deepEqual(new Set(s.resumable()),new Set([waiting.id,cut.id]));
    assert.deepEqual(s.resumable(),[],'only once');
    assert.equal(s.snapshot().projects.find(p=>p.id===cut.id)!.status,'editing');
  }finally{s.close();await rm(root,{recursive:true,force:true});}
});
