// Posting schedule and automatic Shorts settings. Synthetic data only; no upload leaves the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ShortsService } from '../desktop/shorts-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import { nextSlot, checkPlan, checkAuto } from '../desktop/posting-plan.js';
import type { ShortSettings } from '../packages/contracts/src/shorts.js';

test('slots: N a day spread over what is left of the posting hours, then the next days; an old interval setting still loads',()=>{
  const plan={on:true,per_day:10,from:'10:00',to:'02:00'},fmt=(t:number)=>{const d=new Date(t);return `${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;};
  const late=new Date(2026,10,18,23,30).getTime(),taken:number[]=[];
  const times=Array.from({length:4},()=>{const t=nextSlot(plan,taken,late)!;taken.push(t);return fmt(t);});
  assert.deepEqual(times,['19 00:53','19 10:48','19 12:24','19 14:00'],'late at night: one more tonight, then the next day evenly (16 hours / 10)');
  const after=new Date(2026,10,18,14,0).getTime(),t2:number[]=[];for(let i=0;i<7;i++)t2.push(nextSlot(plan,t2,after)!);
  assert.equal(new Date(t2[6]).getDate(),19,'seven fit in the rest of the day from 14:00');assert.ok(t2.every((t,i)=>i===0||t-t2[i-1]>=90*60000),'about 1h40 apart');
  assert.equal(new Date(nextSlot(plan,t2,after)!).getHours(),10,'the eighth goes to the next morning');
  assert.equal(checkPlan({on:true,every:90,from:'10:00',to:'02:00'}).per_day,11,'every 90 minutes over a 16-hour day');
  assert.throws(()=>checkPlan({on:true,per_day:50,from:'10:00',to:'02:00'}),/a day/);assert.throws(()=>checkAuto({on:true,min:50,per_day:20}),/score/);
});

test('the schedule uploads approved Shorts one at a time, oldest approval first, Private with a publish time; off does nothing',async()=>{
  const settings:ShortSettings={start:0,end:10,layout:'fit',crop_x:.5,watermark:'',captions_on:true,font_size:76,caption_y:.78,platform:'youtube'};
  const approved=(title:string,at:string)=>({id:randomUUID(),source:{kind:'video',id:randomUUID()},title,description:'',created_at:at,updated_at:at,duration:20,source_url:'x',settings,captions:[],revision:2,status:'ready',message:'',render_version:randomUUID(),render_hash:'h',render_revision:2,approved_hash:'h',approved_revision:2,approved_at:at});
  const later=approved('Later','2026-11-18T12:00:00Z'),first=approved('First','2026-11-18T10:00:00Z'),changed={...approved('Changed after approval','2026-11-18T09:00:00Z'),revision:3};
  const directory=await mkdtemp(path.join(tmpdir(),'sf-post-')),db=new DatabaseSync(path.join(directory,'shorts.sqlite'));
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');for(const r of [later,first,changed])db.prepare('INSERT INTO projects VALUES (?,?)').run(r.id,JSON.stringify(r));db.close();
  const s=new ShortsService({directory,tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){},source:async()=>({}) as never});
  const calls:{id:string;visibility:unknown;at:unknown}[]=[];
  (s as unknown as {upload:(id:string,v:unknown,u:unknown,at:unknown)=>Promise<void>}).upload=async(id,visibility,_u,at)=>{calls.push({id,visibility,at});};
  try {
    await s.postTick({} as never);assert.equal(calls.length,0,'off: nothing is uploaded');
    s.setPostingPlan({on:true,per_day:10,from:'00:00',to:'23:59'});
    const upcoming=s.posting().upcoming;
    assert.deepEqual(upcoming.map(u=>u.title),['First','Later'],'a Short changed after approval is not scheduled');
    assert.ok(upcoming.every(u=>u.state==='waiting'));
    await s.postTick({} as never);
    assert.equal(calls.length,1);assert.equal(calls[0].id,first.id,'oldest approval first');assert.equal(calls[0].visibility,'private');
    const at=Date.parse(String(calls[0].at));assert.ok(at>=Date.now()+15*60*1000-1000,'at least 15 minutes ahead');
    assert.deepEqual(s.autoShorts(),{on:false,min:80,per_day:20});s.setAutoShorts({on:true,min:85,per_day:10});assert.equal(s.autoShorts().min,85);
  } finally { s.close();await rm(directory,{recursive:true,force:true}); }
});

test('generic titles and descriptions are thrown away; without a good description, the streamer’s best line is quoted',async()=>{
  const { genericLine, cleanDescription, cleanWritten }=await import('../desktop/title-writer.js');
  const { quoteLine }=await import('../desktop/shorts-service.js');
  for(const t of ['Kaicenat discusses the poetic come queens of true crime in Grand Theft Auto VI.','Kaicenat tests out different car colors','Streamer talks about his day','A hilarious moment in GTA 6'])assert.ok(genericLine.test(t),t);
  for(const t of ['Black paint, and she looks like she just rolled off the line.','The mechanic wants money from now on'])assert.ok(!genericLine.test(t),t);
  assert.equal(cleanDescription({description:'Kaicenat discusses the poetic come queens of true crime.'}),'');
  assert.deepEqual(cleanWritten({titles:['Kaicenat discusses car colors','Black, she looks fresh']}),['Black, she looks fresh']);
  const q=quoteLine({settings:{start:17.9,end:55.2},captions:[{start:34,end:35,text:"She'll look"},{start:35,end:35.5,text:'like she just rolled'},{start:35.5,end:37.2,text:'off the line man.'},{start:46,end:50,text:'You got to pay from now on though, every single time you come in here.',speaker:2}]});
  assert.equal(q,'“She\'ll look like she just rolled off the line man.”','the streamer’s line, not the guest’s');
});

test('the word-timing preset follows the speech model (a mismatch made subtitles come late, then rush)',async()=>{
  const { speechArguments }=await import('../desktop/speech-words.js');
  const at=(a:string[])=>a[a.indexOf('-dtw')+1];
  assert.equal(at(speechArguments('model.bin')),'tiny.en');assert.equal(at(speechArguments('better.bin','small.en')),'small.en');
  const { genericLine }=await import('../desktop/title-writer.js');
  for(const t of ['The streamer is discussing being let out of Hamlet Correctional Facility.','IShowSpeed suggests different weapons during a gameplay discussion.'])assert.ok(genericLine.test(t),t);
  assert.ok(!genericLine.test('Lucía calls from prison while Jason lies in bed.'));
});
