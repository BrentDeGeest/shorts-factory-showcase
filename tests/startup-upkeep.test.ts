// Start-up upkeep: older clips catch up with the newest version before the studio opens. Synthetic files only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CaptureService } from '../desktop/capture-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import { insightVersion } from '../desktop/clip-quality.js';

const ids=['dddddddd-dddd-4ddd-8ddd-ddddddddddd1','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2'];
const speech=[{start:0,end:6,text:'Holy Wrath is so good, Holy Wrath does a 2 second stun on every mob.'}];
const clip=(id:string,extra:object={})=>({id,source_id:id,streamer:'guzu',game:'World of Warcraft',created_at:'2026-11-15T10:05:00Z',status:'ready',message:'',duration:30,event_offset:2,trim_start:0,trim_end:30,reason:'test',width:1920,height:1080,fps:60,transcript:speech,original_url:`studio-capture://candidate/${id}/original`,visual_scan:{status:'clear',checked_at:'2026-11-15T10:06:00Z',sampled:1,ranges:[],reason:''},...extra});
async function setup(rows:object[]) {
  const base=await mkdtemp(path.join(tmpdir(),'upkeep-')),directory=path.join(base,'appdata','captures');await mkdir(directory,{recursive:true});
  const db=new DatabaseSync(path.join(directory,'captures.sqlite'));db.exec('CREATE TABLE candidates (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  for(const row of rows as {id:string}[]){const dir=path.join(directory,row.id);await mkdir(dir,{recursive:true});await writeFile(path.join(dir,'original.mp4'),`video ${row.id}`);db.prepare('INSERT INTO candidates VALUES (?,?)').run(row.id,JSON.stringify(row));}
  db.close();
  return {base,directory,open:()=>new CaptureService({directory,python:'unused',tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){}})};
}

test('older clips are sorted into streamer / game folders at start, with progress, and nothing is left to do after',async()=>{
  const {base,directory,open}=await setup([clip(ids[0]),clip(ids[1],{game:''})]);let service=open();
  try {
    assert.deepEqual(service.upkeepNeeded(),{folders:2,scans:0});
    const steps:string[]=[];const result=await service.upkeep(s=>steps.push(s.message));
    assert.deepEqual(result,{stopped:false,errors:[]});assert.match(steps[0],/Sorting 2 clips into streamer \/ game folders/);
    const file=(await service.media(ids[0],'original')).file;
    assert.ok(file.startsWith(path.join(directory,'clips','guzu','World of Warcraft')+path.sep),file);assert.equal(await readFile(file,'utf8'),`video ${ids[0]}`);
    assert.equal(existsSync(path.join(directory,ids[0])),false,'old copy removed');
    assert.deepEqual(service.upkeepNeeded(),{folders:0,scans:0});
    service.close();service=open();assert.deepEqual(service.upkeepNeeded(),{folders:0,scans:0},'nothing to do on the next start');
  }finally{service.close();await rm(base,{recursive:true,force:true});}
});

test('stopping the start-up work leaves every clip where it was',async()=>{
  const {base,directory,open}=await setup([clip(ids[0]),clip(ids[1])]);const service=open();
  try {
    service.stopUpkeep();const result=await service.upkeep(()=>{service.stopUpkeep();});
    assert.equal(result.stopped,true);
    for(const id of ids){const file=(await service.media(id,'original')).file;assert.equal(path.dirname(file),path.join(directory,id),'not moved');assert.equal(await readFile(file,'utf8'),`video ${id}`);}
    assert.deepEqual(service.upkeepNeeded(),{folders:2,scans:0},'tried again next start');
    assert.equal(existsSync(path.join(directory,'storage-move.json')),false);
  }finally{service.close();await rm(base,{recursive:true,force:true});}
});

test('a saved title that was an old suggestion follows the new suggestion; a typed title stays',async()=>{
  const old={version:2,kind:'discussion',speech_score:60,confidence:'medium',reasons:[],evidence:'',title:'Guzu on wrath',titles:['Guzu on wrath','Guzu discussion'],cut:null};
  const {base,open}=await setup([clip(ids[0],{insight:old,title:'Guzu on wrath'}),clip(ids[1],{insight:old,title:'My own words'})]);const service=open();
  try {
    const [a,b]=ids.map(id=>service.snapshot().candidates.find(c=>c.id===id)!);
    assert.equal(a.insight!.version,insightVersion);assert.equal(a.title,a.insight!.title);assert.match(a.title!,/Holy Wrath/);
    assert.equal(b.title,'My own words');
  }finally{service.close();await rm(base,{recursive:true,force:true});}
});

test('AI titles are asked for the best untitled clip first, once per cut, and never over a typed title',async()=>{
  const ins=(score:number)=>({version:insightVersion,kind:'discussion',speech_score:score,confidence:'medium',reasons:[],evidence:'',title:'Rule title',titles:['Rule title'],cut:null});
  const long=[{start:0,end:6,text:'Holy Wrath is a stun on every mob around the paladin and it is so good.'}];
  const third='ffffffff-ffff-4fff-8fff-fffffffffff3';
  const {base,open}=await setup([clip(ids[0],{insight:ins(60),transcript:long,trim_end:6}),clip(ids[1],{insight:ins(95),transcript:long,trim_end:6}),clip(third,{insight:ins(99),transcript:long,trim_end:6,title:'Typed by me'})]);
  const service=open();
  try {
    const first=service.nextForTitles()!;assert.equal(first.id,ids[1],'highest score without a typed title');assert.match(first.input.text,/Holy Wrath/);
    service.setAiTitles(first.id,first.cut,['Holy Wrath stuns everything','Is Holy Wrath too strong?']);
    const shown=service.snapshot().candidates.find(c=>c.id===ids[1])!;assert.deepEqual(shown.ai_titles?.titles,['Holy Wrath stuns everything','Is Holy Wrath too strong?']);
    const second=service.nextForTitles()!;assert.equal(second.id,ids[0]);service.setAiTitles(second.id,second.cut,undefined);
    assert.equal(service.nextForTitles(),undefined,'a failed clip is not asked again for the same cut; the typed one never');
  }finally{service.close();await rm(base,{recursive:true,force:true});}
});

test('the capture buffer is kept on the clips drive, and old buffers are tidied at start',async()=>{
  const {base,directory,open}=await setup([clip(ids[0])]);let service=open();
  try {
    assert.equal((service as any).bufferRoot(),path.join(directory,'buffers'),'default clips folder: app data');
    const target=path.join(base,'D drive','Clips');await service.moveTo(target);
    assert.equal((service as any).bufferRoot(),path.join(path.resolve(target),'.buffers'),'chosen folder: next to the clips');
    const stale=path.join(path.resolve(target),'.buffers','12345678-1234-4234-8234-123456789012');await mkdir(stale,{recursive:true});await writeFile(path.join(stale,'seg.ts'),'x');
    service.close();service=open();await new Promise(r=>setTimeout(r,200));
    assert.equal(existsSync(stale),false,'a leftover buffer from a previous run is removed');
  }finally{service.close();await rm(base,{recursive:true,force:true});}
});

test('captures that are switched on are remembered across a restart; Stop forgets them, closing does not',async()=>{
  const {base,open}=await setup([clip(ids[0])]);let service=open();
  const soda='12121212-3434-4565-8787-909090909090',guzu='13131313-3434-4565-8787-909090909090';
  try {
    await service.start(soda,'sodapoppin');await service.start(guzu,'guzu');
    assert.deepEqual(service.rememberedOn().map(w=>w.channel),['sodapoppin','guzu']);
    service.stop(guzu);assert.deepEqual(service.rememberedOn().map(w=>w.channel),['sodapoppin']);
    service.close();service=open();
    assert.deepEqual(service.rememberedOn(),[{id:soda,channel:'sodapoppin'}],'closing the app keeps the list');
  }finally{service.close();await rm(base,{recursive:true,force:true});}
});

test('the bin: low clips go in, a restored clip stays, a clip in a Short is never binned, and after 7 days the files go',async()=>{
  const ins=(score:number)=>({version:insightVersion,kind:'discussion',speech_score:score,confidence:'medium',reasons:[],evidence:'',title:'t',titles:['t'],cut:null});
  const low2='bbbbbbbb-1111-4111-8111-111111111112',inShort='bbbbbbbb-1111-4111-8111-111111111113';
  const {base,directory,open}=await setup([clip(ids[0],{insight:ins(40)}),clip(ids[1],{insight:ins(92)}),clip(low2,{insight:ins(55)}),clip(inShort,{insight:ins(30)})]);
  const service=new CaptureService({inUse:(id:string)=>id===inShort,directory,python:'unused',tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){}}) as any;void open;
  try {
    assert.equal(service.sortAll(),2);
    const get=(id:string)=>service.snapshot().candidates.find((c:any)=>c.id===id);
    assert.match(get(ids[0]).bin.reason,/Speech score 40/);assert.equal(get(ids[1]).bin,undefined);assert.equal(get(inShort).bin,undefined,'in a Short: kept');
    service.restore(low2);assert.equal(get(low2).bin,undefined);assert.equal(service.sortAll(),0,'a restored clip is not binned again');
    assert.equal(await service.emptyBin(Date.now()),0,'nothing before 7 days');
    assert.equal(await service.emptyBin(Date.now()+8*24*3600e3),1);assert.equal(get(ids[0]),undefined);assert.equal(existsSync(path.join(directory,ids[0])),false,'files deleted');
  }finally{service.close();await rm(base,{recursive:true,force:true});}
});
