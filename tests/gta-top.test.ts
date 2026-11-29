// Auto-clip the top 6 GTA streams: who is picked, who is added, which captures start and stop. Fake Twitch, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { rankTop, planTop, TopClipper, gtaCategories } from '../desktop/gta-top.js';

const st=(login:string,viewers:number)=>({login,name:login.toUpperCase(),viewers,title:'gta'});

test('GTA VI and GTA V are merged, most watched first, one row per streamer, junk logins dropped',()=>{
  const ranked=rankTop([{game:'Grand Theft Auto VI',streams:[st('kai',90000),st('xqc',70000),st('Bad Login!',99999)]},{game:'Grand Theft Auto V',streams:[st('summit',80000),st('xqc',20000),st('zack',5000)]}]);
  assert.deepEqual(ranked.map(s=>[s.login,s.viewers,s.game]),[['kai',90000,'Grand Theft Auto VI'],['summit',80000,'Grand Theft Auto V'],['xqc',70000,'Grand Theft Auto VI'],['zack',5000,'Grand Theft Auto V']]);
  assert.deepEqual(gtaCategories,['Grand Theft Auto VI','Grand Theft Auto V']);
});

const ranked=rankTop([{game:'Grand Theft Auto VI',streams:['a','b','c','d','e','f','g','h'].map((l,i)=>st(l,1000*(10-i)))}]);
const entries=(...logins:string[])=>logins.map(l=>({id:`id-${l}`,provider:'twitch',identity:l}));

test('the top 6 take every capture place: other captures are stopped, missing streamers added, the list itself kept',()=>{
  // zz was captured by hand and is not in the GTA top: it is stopped for f. Nothing leaves the watchlist.
  const plan=planTop({ranked,entries:entries('a','c','zz'),wanted:['id-zz','id-c'],declined:[],limit:6});
  assert.deepEqual(plan.top.map(s=>s.login),['a','b','c','d','e','f']);
  assert.deepEqual(plan.stop,['id-zz']);
  assert.deepEqual(plan.start.map(s=>s.login),['a','b','d','e','f']);
  assert.deepEqual(plan.add.map(s=>s.login),['b','d','e','f']);
});

test('a lower-viewed streamer is kicked off for a clearly higher one; a near tie keeps the running capture',()=>{
  // g (7th, 4000) is being captured; f (6th, 5000) has 25% more viewers: g goes, f comes.
  const swap=planTop({ranked,entries:entries('a','b','c','d','e','f','g'),wanted:['id-a','id-b','id-c','id-d','id-e','id-g'],declined:[],limit:6});
  assert.deepEqual(swap.stop,['id-g']);assert.deepEqual(swap.start.map(s=>s.login),['f']);
  // Within 10%: g keeps its place, no restart.
  const close=rankTop([{game:'Grand Theft Auto VI',streams:[st('a',900),st('b',800),st('c',700),st('d',600),st('e',500),st('f',440),st('g',420)]}]);
  const keep=planTop({ranked:close,entries:entries('a','b','c','d','e','f','g'),wanted:['id-a','id-b','id-c','id-d','id-e','id-g'],declined:[],limit:6});
  assert.deepEqual(keep.stop,[]);assert.deepEqual(keep.start,[]);
});

test('a top streamer whose capture was stopped by hand is skipped and the next one down takes the place',()=>{
  const plan=planTop({ranked,entries:entries('a','b'),wanted:[],declined:['a'],limit:6});
  assert.deepEqual(plan.top.map(s=>s.login),['b','c','d','e','f','g']);
});

test('a locked streamer is never kicked and keeps a place; the top GTA streams fill the rest',()=>{
  // zz (not GTA) is locked: only five places are left for GTA, so f waits; zz is not stopped.
  const plan=planTop({ranked,entries:entries('a','zz'),wanted:['id-zz'],declined:[],locked:['id-zz'],limit:6});
  assert.deepEqual(plan.stop,[]);
  assert.deepEqual(plan.top.map(s=>s.login),['a','b','c','d','e']);
  // A locked GTA streamer far down the list stays too.
  const low=planTop({ranked,entries:entries('a','b','c','d','e','f','h'),wanted:['id-a','id-b','id-c','id-d','id-e','id-h'],declined:[],locked:['id-h'],limit:6});
  assert.deepEqual(low.stop,[]);assert.deepEqual(low.start,[]);
  // A lock on a streamer not being captured takes no place.
  assert.equal(planTop({ranked,entries:entries('zz'),wanted:[],declined:[],locked:['id-zz'],limit:6}).top.length,6);
});

const settle=async(c:TopClipper)=>{while(c.status().checking)await new Promise(r=>setTimeout(r,5));};

function fakeApp(answers:Record<string,unknown[]|Error>,limit=6) {
  const list:{id:string;provider:string;identity:string;name:string}[]=[{id:'id-a',provider:'twitch',identity:'a',name:'A'},{id:'id-solo',provider:'twitch',identity:'solo',name:'Solo'}];
  const wanted=new Set<string>(),log:string[]=[],live=new Set<string>();
  const dir=mkdtempSync(path.join(tmpdir(),'gta-top-')),file=path.join(dir,'gta-top.json');
  const deps={file,limit,
    lookup:async(game:string)=>{const a=answers[game];if(a instanceof Error)throw a;return a??[];},
    live:async(login:string)=>live.has(login),
    entries:()=>list,
    add:(login:string,name:string)=>{list.push({id:`id-${login}`,provider:'twitch',identity:login,name});log.push(`add ${login}`);},
    start:async(id:string)=>{if(wanted.size>=limit)throw new Error('full');wanted.add(id);log.push(`start ${id}`);},
    stop:(id:string)=>{wanted.delete(id);log.push(`stop ${id}`);},
    wanted:()=>[...wanted],changed:()=>{}};
  return {deps,list,wanted,log,file,live};
}

test('switching on adds the missing top streamers and captures the top 6, then remembers it',async()=>{
  const app=fakeApp({'Grand Theft Auto VI':['a','b','c','d'].map((l,i)=>st(l,900-i)),'Grand Theft Auto V':['e','f','g'].map((l,i)=>st(l,500-i))});
  const c=new TopClipper(app.deps);
  const status=await c.set(true);
  assert.deepEqual(status.picks.map(p=>[p.login,p.state]),[['a','clipping'],['b','clipping'],['c','clipping'],['d','clipping'],['e','clipping'],['f','clipping']]);
  assert.deepEqual(app.log.filter(l=>l.startsWith('add')),['add b','add c','add d','add e','add f']);
  // Already on the list and outside the top 6: untouched. g is not added.
  assert.ok(app.list.some(e=>e.identity==='solo'));assert.ok(!app.list.some(e=>e.identity==='g'));
  assert.equal(app.wanted.size,6);
  assert.deepEqual(JSON.parse(readFileSync(app.file,'utf8')).on,true);
  // After a restart the toggle is still on.
  assert.equal(new TopClipper(app.deps).status().on,true);
});

test('switching on stops a hand-started capture outside the top; the next check follows the new top 6; a capture stopped by hand stays stopped',async()=>{
  const answers:Record<string,unknown[]|Error>={'Grand Theft Auto VI':['a','b','c','d','e','f'].map((l,i)=>st(l,900-i)),'Grand Theft Auto V':[]};
  const app=fakeApp(answers);
  app.wanted.add('id-solo');// captured by hand, not playing GTA
  const c=new TopClipper(app.deps);await c.set(true);
  assert.ok(!app.wanted.has('id-solo'));assert.equal(app.wanted.size,6);
  assert.ok(app.list.some(e=>e.identity==='solo'),'still on the watchlist');
  app.deps.stop('id-b');// the owner stops b
  answers['Grand Theft Auto VI']=['a','b','c','d','e','n','m'].map((l,i)=>st(l,900-i));// f went offline, n and m are new
  await c.check();
  assert.ok(!app.wanted.has('id-f'));assert.ok(app.wanted.has('id-n'));assert.ok(!app.wanted.has('id-b'));
  // b is skipped, so m (7th) fills the sixth place.
  assert.deepEqual(c.status().picks.map(p=>p.login),['a','c','d','e','n','m']);assert.equal(app.wanted.size,6);
  await c.set(false);
  assert.deepEqual([...app.wanted],[]);
});

test('when Twitch does not answer nothing changes',async()=>{
  const app=fakeApp({'Grand Theft Auto VI':new Error('down'),'Grand Theft Auto V':new Error('down')});
  const c=new TopClipper(app.deps);const status=await c.set(true);
  assert.equal(app.log.length,0);assert.match(status.message,/did not answer/);
});

test('a locked capture survives checks and switching off, and the lock is remembered',async()=>{
  const app=fakeApp({'Grand Theft Auto VI':['a','b','c','d','e','f'].map((l,i)=>st(l,900-i)),'Grand Theft Auto V':[]});
  app.wanted.add('id-solo');
  const c=new TopClipper(app.deps);c.lock('id-solo',true);
  await c.set(true);
  assert.ok(app.wanted.has('id-solo'));assert.equal(app.wanted.size,6);assert.ok(!app.wanted.has('id-f'));
  assert.deepEqual(new TopClipper(app.deps).status().locked,['id-solo']);
  await c.set(false);
  assert.deepEqual([...app.wanted],['id-solo']);
  c.lock('id-solo',false);await c.set(true);
  assert.ok(!app.wanted.has('id-solo'));assert.ok(app.wanted.has('id-f'));
});

test('priority streamers start as Asmongold, zackrawrr and OhnePixel and are added to the watchlist once',async()=>{
  const app=fakeApp({});
  const c=new TopClipper(app.deps);c.begin();c.close();
  assert.deepEqual(c.status().priority,['asmongold','zackrawrr','ohnepixel']);
  assert.deepEqual(app.log.filter(l=>l.startsWith('add')),['add asmongold','add zackrawrr','add ohnepixel']);
  // A star removed by hand stays removed after a restart.
  c.setPriority('zackrawrr',false);
  const again=new TopClipper(app.deps);again.begin();again.close();
  assert.deepEqual(again.status().priority,['asmongold','ohnepixel']);
  assert.equal(app.log.filter(l=>l.startsWith('add')).length,3);
});

test('an older list that already had Asmongold gets OhnePixel added on the update',async()=>{
  const app=fakeApp({});
  writeFileSync(app.file,JSON.stringify({on:false,auto:[],locked:[],priority:['asmongold'],priority_started:[],priority_seeded:true}));
  const c=new TopClipper(app.deps);c.begin();c.close();
  assert.deepEqual(c.status().priority,['asmongold','ohnepixel']);
});

test('a live priority streamer is captured with the button off, and stopped again when offline',async()=>{
  const app=fakeApp({});
  const c=new TopClipper(app.deps);c.begin();c.close();await settle(c);
  app.live.add('ohnepixel');await c.check();
  assert.ok(app.wanted.has('id-ohnepixel'));assert.deepEqual(c.status().priority_live,['ohnepixel']);
  app.live.delete('ohnepixel');await c.check();
  assert.ok(!app.wanted.has('id-ohnepixel'));assert.deepEqual(c.status().priority_live,[]);
});

test('with the button on, a live priority streamer takes a place before the top GTA picks',async()=>{
  const app=fakeApp({'Grand Theft Auto VI':['a','b','c','d','e','f'].map((l,i)=>st(l,900-i)),'Grand Theft Auto V':[]});
  const c=new TopClipper(app.deps);c.begin();c.close();await settle(c);
  app.live.add('ohnepixel');await c.set(true);
  assert.ok(app.wanted.has('id-ohnepixel'));assert.equal(app.wanted.size,6);assert.ok(!app.wanted.has('id-f'));
  await c.set(false);
  assert.deepEqual([...app.wanted],['id-ohnepixel']);
});

test('a test profile can start without priority streamers',()=>{
  const app=fakeApp({});const c=new TopClipper({...app.deps,defaults:[]});c.begin();c.close();
  assert.deepEqual(c.status().priority,[]);assert.equal(app.log.length,0);
});
