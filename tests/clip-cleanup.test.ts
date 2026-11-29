import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cleanupPlan } from '../desktop/clip-cleanup.js';
import { CaptureService } from '../desktop/capture-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';

const now=Date.parse('2026-12-10T12:00:00Z'),days=(n:number)=>new Date(now-n*864e5).toISOString();
const clip=(id:string,o:any={})=>({id,source_id:'s',streamer:'x',game:'',created_at:days(20),status:'ready',message:'',duration:60,event_offset:0,trim_start:0,trim_end:60,reason:'',width:0,height:0,fps:0,transcript:[],insight:{speech_score:50},...o}) as any;
const short=(id:string,clipId:string,views?:number,o:any={})=>({id,source:{kind:'clip',id:clipId},title:id,upload:{state:'done',video_id:'abcdefghijk'},...(views===undefined?{}:{views:{count:views,likes:0,comments:0,at:days(0),published_at:days(10),privacy:'public'}}),...o}) as any;

test('posted clips: few views and a low score go with their Short; 100+ views are proven; high scores stay', () => {
  const plan=cleanupPlan([clip('low'),clip('hit'),clip('good',{insight:{speech_score:96}}),clip('chat',{chat_score:97}),clip('nine'),clip('ten')],
    [short('s-low','low',3),short('s-hit','hit',306),short('s-good','good',1),short('s-chat','chat',0),short('s-nine','nine',9),short('s-ten','ten',10)],{now});
  const by=new Map(plan.map(s=>[s.clip,s]));
  assert.equal(by.get('low')?.action,'bin');assert.deepEqual(by.get('low')?.shorts,['s-low']);assert.match(by.get('low')!.reason,/3 views and score 50/);
  assert.equal(by.get('hit')?.action,'proven');assert.equal(by.get('hit')?.views,306);
  assert.ok(!by.has('good')&&!by.has('chat'),'a 95+ speech or chat score stays');
  assert.equal(by.get('nine')?.action,'bin');assert.ok(!by.has('ten'),'10 views is not low');
});

test('a posted clip waits: under 7 days up, not public, views not read yet, or a second Short not uploaded', () => {
  const young=short('a','c1',0,{views:{count:0,likes:0,comments:0,at:days(0),published_at:days(3),privacy:'public'}});
  const hidden=short('b','c2',0,{views:{count:0,likes:0,comments:0,at:days(0),published_at:days(10),privacy:'private'}});
  const unread=short('c','c3');
  const plan=cleanupPlan([clip('c1'),clip('c2'),clip('c3'),clip('c4')],[young,hidden,unread,short('d','c4',0),short('e','c4',undefined,{upload:undefined})],{now});
  assert.deepEqual(plan,[]);
});

test('unposted clips go after 14 days under 85; anything the owner touched stays', () => {
  const clips=[clip('old'),clip('new',{created_at:days(5)}),clip('strong',{insight:{speech_score:88}}),clip('fav',{favorite:true}),clip('kept',{keep:true}),clip('named',{title:'Mine'}),clip('noted',{notes:'x'}),clip('cut',{edited_version:'v'}),clip('reviewed',{review:'kept'}),clip('dismissed',{review:'dismissed'}),clip('story'),clip('binned',{bin:{at:days(1),reason:'x'}}),clip('saving',{status:'saving'})];
  const plan=cleanupPlan(clips,[],{now,inStory:id=>id==='story'});
  assert.deepEqual(plan.map(s=>s.clip).sort(),['dismissed','old']);
  assert.ok(plan.every(s=>s.action==='bin'&&!s.shorts.length));
});

test('a binned posted clip takes its Short with it after 7 days; while the Short can not go, the clip waits in the bin', async () => {
  const directory=await mkdtemp(path.join(os.tmpdir(),'cleanup-'));
  const tools=new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}});
  let allow=false;const dropped:string[]=[];
  const service=new CaptureService({directory,python:'unused',tools,changed(){},inUse:id=>id==='c1'&&!dropped.includes('s1'),dropShorts:async ids=>{if(!allow)return false;dropped.push(...ids);return true;}});
  try{
    (service as any).candidates.set('c1',clip('c1'));(service as any).candidates.set('c2',clip('c2',{insight:{speech_score:99}}));
    const r=service.applyCleanup([{clip:'c1',action:'bin',reason:'Posted: 2 views',shorts:['s1']},{clip:'c2',action:'proven',reason:'306 views',shorts:['s2'],views:306}]);
    assert.deepEqual(r,{binned:1,proven:1});
    const snap=()=>new Map(service.snapshot().candidates.map(c=>[c.id,c]));
    assert.deepEqual(snap().get('c1')!.bin!.shorts,['s1']);assert.equal(snap().get('c2')!.proven!.views,306);
    const later=Date.now()+8*864e5;
    await service.emptyBin(later);assert.ok(snap().get('c1')?.bin,'the Short could not go yet: the clip stays in the bin, not restored');
    allow=true;(service as any).remove=async(id:string)=>{(service as any).candidates.delete(id);};
    await service.emptyBin(later);assert.deepEqual(dropped,['s1']);assert.ok(!snap().has('c1'),'then both are gone');
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});
