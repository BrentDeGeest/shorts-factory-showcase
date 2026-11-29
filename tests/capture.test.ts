import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureSettings, defaultCaptureSettings, eventWindow, mergeWindow, coveringSegments, speechTrim } from '../desktop/capture-planner.js';
import { mkdtemp, mkdir, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CaptureService, clipLimit } from '../desktop/capture-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
const short15={pre_seconds:15,length_seconds:60,offset_seconds:0,automatic:true};
test('capture keeps 15 seconds before event and 45 after; delay shifts whole window',()=>{
  assert.deepEqual([defaultCaptureSettings.pre_seconds,defaultCaptureSettings.length_seconds],[30,120],'longer clips by default since 0.42.0');
  assert.deepEqual(eventWindow(100000,short15),{start:85000,end:145000,event:100000});
  assert.deepEqual(eventWindow(100000,{...short15,offset_seconds:-8}),{start:77000,end:137000,event:92000});
  for(const value of [{...defaultCaptureSettings,pre_seconds:NaN},{...defaultCaptureSettings,length_seconds:1000},{...defaultCaptureSettings,automatic:'yes'},null])assert.throws(()=>captureSettings(value));
});
test('overlapping events merge within two-minute cap and gaps fail closed',()=>{
  assert.deepEqual(mergeWindow({start:0,end:60000},{start:45000,end:105000}),{start:0,end:105000});
  assert.equal(mergeWindow({start:0,end:60000},{start:59000,end:130000}),null);
  assert.equal(mergeWindow({start:0,end:60000},{start:61000,end:121000}),null);
  const segments=[{name:'a',start:0,end:2},{name:'b',start:2,end:4},{name:'c',start:4,end:6}];
  assert.equal(coveringSegments(segments,.5,5.5).length,3);
  assert.throws(()=>coveringSegments([segments[0],segments[2]],0,6));
  assert.throws(()=>coveringSegments(segments,-1,5));
  assert.throws(()=>coveringSegments(segments,1,8));
});
test('speech timing retains setup and aftermath; missing evidence keeps full original',()=>{
  const speech=[{start:5,end:17,text:'Here comes the big play.'},{start:20,end:32,text:'What an incredible finish.'}];
  assert.deepEqual(speechTrim(speech,15,60),{start:4,end:32.7,confident:true});
  assert.deepEqual(speechTrim([],15,60),{start:0,end:60,confident:false});
  assert.equal(speechTrim([{start:NaN,end:30,text:'bad'}],15,60).confident,false);
});
test('interrupted speech analysis recovers original; media lookup rejects paths and removal stays managed',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'sf-capture-')),id='11111111-1111-4111-8111-111111111111';
  await mkdir(path.join(directory,id));await writeFile(path.join(directory,id,'original.mp4'),'test');
  const db=new DatabaseSync(path.join(directory,'captures.sqlite'));db.exec('CREATE TABLE candidates (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  db.prepare('INSERT INTO candidates VALUES (?,?)').run(id,JSON.stringify({id,source_id:id,status:'analysing',streamer:'test',duration:60,transcript:[],trim_start:0,trim_end:0}));db.close();
  const tools=new CaptureTools({directory:path.join(directory,'tools/capture-v1'),python:'unused',script:'unused',changed(){}});
  const service=new CaptureService({directory,python:'unused',tools,changed(){}});
  try {
    assert.equal(service.snapshot().candidates[0].status,'ready');
    assert.equal(service.snapshot().candidates[0].trim_end,60);
    assert.equal((await service.media(id,'original')).bytes,4);
    service.annotate(id,{title:'Healing setup',notes:'Save the payoff.',favorite:true,review:'kept'});
    assert.throws(()=>service.annotate(id,{title:'Must not change',notes:'x'.repeat(2001)}));
    assert.equal(service.snapshot().candidates[0].title,'Healing setup');
    assert.equal(service.snapshot().candidates[0].favorite,true);
    const story=service.stories.save(null,'Healing story',[{clip_id:id,start:1,end:5}]);
    await assert.rejects(service.remove(id),/sequence/);
    await service.stories.remove(story);
    await assert.rejects(service.media(id,'../../secret'));
    await assert.rejects(service.media('../'+id,'original'));
    await service.remove(id);await assert.rejects(stat(path.join(directory,id)));
    assert.equal(service.snapshot().candidates.length,0);
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});


test('capture rejects overlapping footage including lead-in, keeps streamers independent and restores boundary',async()=>{
 const directory=await mkdtemp(path.join(tmpdir(),'sf-overlap-'));
 const tools=new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}});
 let service=new CaptureService({directory,python:'unused',tools,changed(){}});
 const buffer=(id:string)=>({data:{source_id:id,name:id,status:'armed',settings:short15},base:100000,segments:[{name:'seg-00000001.ts',start:0,end:200}],pending:[]});
 try{
  (service as any).runs.set('one',buffer('one'));(service as any).runs.set('two',buffer('two'));
  assert.ok(service.trigger('one',130000));
  assert.equal(service.trigger('one',175000,'auto',true),undefined);
  assert.throws(()=>service.trigger('one',175000),/overlaps/);
  assert.ok(service.trigger('two',130000));
  (service as any).runs.clear();service.close();
  service=new CaptureService({directory,python:'unused',tools,changed(){}});
  (service as any).runs.set('one',buffer('one'));
  assert.equal(service.trigger('one',175000,'auto',true),undefined);
  (service as any).runs.get('one').segments=[{name:'seg-00000002.ts',start:75,end:200}];
  assert.ok(service.trigger('one',190000));
 }finally{(service as any).runs.clear();service.close();await rm(directory,{recursive:true,force:true});}
});

test('the game is confirmed by the owner; one answer fills the same session and feeds titles',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'capture-game-'));
  const db=new DatabaseSync(path.join(directory,'captures.sqlite'));db.exec('CREATE TABLE candidates (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  const ids=['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4'];
  const clip=(id:string,extra:object)=>({id,source_id:id,streamer:'sodapoppin',game:'',created_at:'2026-11-15T10:00:00Z',status:'ready',message:'',duration:30,event_offset:5,trim_start:0,trim_end:30,reason:'test',width:1920,height:1080,fps:60,transcript:[{start:0,end:8,text:'I think the caster is too strong right now because every caster just kites you.'},{start:8,end:16,text:'The caster players know it, and honestly that is the problem with the patch.'}],...extra});
  // Two clips where Twitch suggested the same category, one with another category, one from another streamer.
  const rows=[clip(ids[0],{game_guess:'World of Warcraft'}),clip(ids[1],{game_guess:'World of Warcraft',created_at:'2026-11-15T10:20:00Z'}),clip(ids[2],{game_guess:'Just Chatting'}),clip(ids[3],{game_guess:'World of Warcraft',streamer:'riotgames'})];
  for(const row of rows){await mkdir(path.join(directory,row.id),{recursive:true});await writeFile(path.join(directory,row.id,'original.mp4'),'data');db.prepare('INSERT INTO candidates VALUES (?,?)').run(row.id,JSON.stringify(row));}
  db.close();
  const tools=new CaptureTools({directory:path.join(directory,'tools/capture-v1'),python:'unused',script:'unused',changed(){}});
  const service=new CaptureService({directory,python:'unused',tools,changed(){}});
  try {
    const find=(id:string)=>service.snapshot().candidates.find(c=>c.id===id)!;
    assert.equal(find(ids[0]).game,'','a suggestion is never treated as the answer');assert.deepEqual(service.snapshot().games,[]);
    assert.ok(!/World of Warcraft/.test(find(ids[0]).insight?.titles?.join(' ')??''));
    service.annotate(ids[0],{game:'  World of   Warcraft '});
    assert.equal(find(ids[0]).game,'World of Warcraft');assert.equal(find(ids[1]).game,'World of Warcraft','same streamer, same suggestion');
    assert.equal(find(ids[2]).game,'','a different suggestion is left for the owner');assert.equal(find(ids[3]).game,'','another streamer is left alone');
    assert.ok(find(ids[0]).insight!.titles!.some(t=>/in World of Warcraft/.test(t)),find(ids[0]).insight!.titles!.join(' | '));
    assert.deepEqual(service.snapshot().games,['World of Warcraft']);
    service.annotate(ids[2],{game:'Grand Theft Auto VI'});assert.deepEqual(new Set(service.snapshot().games),new Set(['Grand Theft Auto VI','World of Warcraft']));
    assert.throws(()=>service.annotate(ids[2],{game:'x'.repeat(81)}));
    // Archived clips stay on disk but leave the active count.
    assert.equal(service.active(),4);service.annotate(ids[1],{review:'archived'});assert.equal(service.active(),3);assert.equal(find(ids[1]).review,'archived');service.annotate(ids[1],{review:'new'});assert.equal(service.active(),4);
    // Without a Twitch suggestion nothing spreads, and an answer can be limited to one clip or cleared.
    service.annotate(ids[3],{game:'League of Legends',spread:false});assert.equal(find(ids[3]).game,'League of Legends');
    service.annotate(ids[3],{game:''});assert.equal(find(ids[3]).game,'');assert.equal(find(ids[0]).game,'World of Warcraft');
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});

test('capture that was switched on stays on: a failed connection waits and retries; the limit is six; stop ends it',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'capture-on-'));
  // The stream resolver ("python") does not exist here, so every connection attempt fails at once.
  const tools=new CaptureTools({directory:path.join(directory,'tools/capture-v1'),python:'unused',script:'unused',changed(){}});(tools as any).paths={ffmpeg:'x',ffprobe:'x',whisper:'x',model:'x'};
  const service=new CaptureService({directory,python:path.join(directory,'no-such-python.exe'),tools,changed(){}});
  try {
    const id=(n:number)=>`aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${n}`,buffer=(n:number)=>service.snapshot().buffers.find(b=>b.source_id===id(n))!;
    const began=Date.now();await service.start(id(1),'somechannel');assert.ok(Date.now()-began<500,'switching on answers at once');
    assert.equal(buffer(1).status,'starting');assert.equal(service.wants(id(1)),true);
    await new Promise(r=>setTimeout(r,700));
    assert.equal(buffer(1).status,'waiting','a failed connection is retried, not dropped');assert.match(buffer(1).message,/Trying again at/);
    for(let n=2;n<=6;n++)await service.start(id(n),'channel'+n);
    await assert.rejects(service.start(id(7),'channel7'),/6 streams are already being captured/);
    await service.start(id(1),'somechannel',{pre_seconds:20,length_seconds:60,offset_seconds:0,automatic:true});assert.equal(buffer(1).settings.pre_seconds,20,'switching on again only updates settings');
    service.stop(id(1));assert.equal(buffer(1).status,'stopped');assert.equal(service.wants(id(1)),false);
    await service.start(id(7),'channel7');assert.deepEqual(service.wantedIds().map(w=>w.channel).sort(),['channel2','channel3','channel4','channel5','channel6','channel7']);
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});

// 0.72.2: the library reached 1000 active clips on 19 Nov and every moment after that was refused without a word.
test('a full library refuses moments out loud, and dismissed clips do not count', async () => {
  const directory=await mkdtemp(path.join(tmpdir(),'sf-full-'));
  const tools=new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}});
  const service=new CaptureService({directory,python:'unused',tools,changed(){}});
  try{
    const all=(service as any).candidates as Map<string,any>;
    for(let i=0;i<clipLimit;i++)all.set(`c${i}`,{id:`c${i}`,review:'new',status:'ready'});
    (service as any).runs.set('one',{data:{source_id:'one',name:'one',status:'armed',message:'',settings:short15},base:100000,segments:[{name:'seg-00000001.ts',start:0,end:200}],pending:[]});
    assert.throws(()=>service.trigger('one',175000,'auto',true),/library has 2000 active clips/);
    assert.match((service as any).runs.get('one').data.message,/new moments are not saved/);
    all.get('c0').review='dismissed';
    assert.ok(service.trigger('one',175000,'auto',true),'a dismissed clip makes room');
    (service as any).runs.clear();
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});
