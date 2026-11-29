// Every Short gets its game's font without anyone picking it, and subtitles are bigger. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ShortsService } from '../desktop/shorts-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import { captionAss, shortSettings } from '../desktop/shorts-format.js';
import { captionChars } from '../packages/contracts/src/captions.js';
import { fitSize, defaultFontSize, suggestedFont, isNotAGame } from '../packages/contracts/src/fonts.js';
import type { ShortSettings, ShortContext } from '../packages/contracts/src/shorts.js';

const settings:ShortSettings={start:0,end:10,layout:'fit',crop_x:.5,watermark:'MyChannel',captions_on:true,font_size:76,caption_y:.78,platform:'youtube'};
const row=(context:ShortContext|undefined,patch:object={})=>({id:randomUUID(),source:{kind:'clip',id:randomUUID()},title:'t',description:'',created_at:'2026-11-15T00:00:00Z',updated_at:'2026-11-15T00:00:00Z',duration:20,source_url:'x',settings,captions:[],revision:1,status:'editing',message:'',context,...patch});
async function service(rows:object[],source:(id:string)=>object={}=()=>({})) {
  const directory=await mkdtemp(path.join(tmpdir(),'sf-fonts-')),db=new DatabaseSync(path.join(directory,'shorts.sqlite'));
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');for(const r of rows)db.prepare('INSERT INTO projects VALUES (?,?)').run((r as {id:string}).id,JSON.stringify(r));db.close();
  const s=new ShortsService({directory,tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){},source:async(src)=>source(src.id) as never});
  return {s,done:async()=>{s.close();await rm(directory,{recursive:true,force:true});}};
}

test('the font follows the game the owner chose; no game means no guess; a picked font wins',async()=>{
  const wow=row({streamer:'Sodapoppin',game:'World of Warcraft'}),gta=row({streamer:'Someone',game:'Grand Theft Auto V'}),noGame=row({streamer:'sodapoppin'}),
    chatting=row({streamer:'Sodapoppin',game:'Just Chatting'}),picked=row({streamer:'Sodapoppin',game:'World of Warcraft'},{settings:{...settings,font:'arial'}}),stranger=row({streamer:'nobody'});
  const {s,done}=await service([wow,gta,noGame,chatting,picked,stranger]);
  try {
    const auto=Object.fromEntries(s.snapshot().projects.map(p=>[p.id,p.font_auto]));
    assert.equal(auto[wow.id],'marcellus');assert.equal(auto[gta.id],'bowlby');
    assert.equal(auto[noGame.id],undefined,'no guessing from the streamer: the game is asked for');
    assert.equal(auto[chatting.id],'anton','not a game: the non-game font');
    assert.equal(auto[stranger.id],undefined);
    assert.equal(auto[picked.id],undefined,'nothing automatic when the owner picked a font');assert.equal(s.fontFor(picked),'arial');
  } finally { await done(); }
});

test('a game found after rendering changes the font: the old render is no longer approved',async()=>{
  const ready=row({streamer:'jokerdtv'},{status:'ready',render_version:randomUUID(),render_revision:1,render_hash:'h',approved_hash:'h',approved_revision:1});
  const uploaded=row({streamer:'jokerdtv'},{status:'uploaded',render_version:randomUUID(),upload:{state:'done',video_id:'v'}});
  const {s,done}=await service([ready,uploaded],()=>({context:{streamer:'jokerdtv',game:'World of Warcraft'}}));
  try {
    await s.open(ready.id);await s.open(uploaded.id);
    const [a,b]=[ready.id,uploaded.id].map(id=>s.snapshot().projects.find(p=>p.id===id)!);
    assert.deepEqual([a.status,a.approved_hash,a.font_auto],['editing',undefined,'marcellus']);assert.match(a.message,/Render again/);
    assert.equal(b.status,'uploaded','videos already on YouTube are left alone');
  } finally { await done(); }
});

test('bigger default text; wide fonts get shorter lines so they still fit',()=>{
  assert.ok(defaultFontSize>=72);
  assert.doesNotThrow(()=>shortSettings({...settings,font_size:110},20));assert.throws(()=>shortSettings({...settings,font_size:111},20));
  assert.ok(captionChars(fitSize(76,'bowlby'))<captionChars(fitSize(76,'arial')));assert.ok(captionChars(fitSize(76,'anton'))>captionChars(fitSize(76)));
  const words='this is a fairly long sentence that has to be split into more than one card on screen';
  const cards=(font?:string)=>captionAss(settings,[{start:0,end:8,text:words}],'X',font).split('\n').filter(l=>l.startsWith('Dialogue: 0')).length;
  assert.ok(cards('bowlby')>cards('anton'),'a wide font needs more cards for the same sentence');
  assert.match(captionAss(settings,[],'Marcellus','marcellus'),/Style: Caption,Marcellus,76,/);
});

test('non-game categories share one font; games are not mistaken for them',()=>{
  for(const g of ['Just Chatting','IRL','Music','Talk Shows & Podcasts','ASMR','Art'])assert.equal(suggestedFont(g),'anton',g);
  for(const g of ['EA Sports FC 25','Artifact','World of Warcraft'])assert.equal(isNotAGame(g),false,g);
  assert.equal(suggestedFont('League of Legends'),undefined);
});

test('a clip\'s Short is not rendered until its game is chosen',async()=>{
  const missing=row({streamer:'sodapoppin'},{captions:[{start:0,end:3,text:'hello'}]}),imported={...row(undefined,{captions:[{start:0,end:3,text:'hello'}]}),source:{kind:'library',id:randomUUID()}};
  const {s,done}=await service([missing,imported],()=>{throw new Error('no media in this test');});
  try {
    await assert.rejects(s.render(missing.id),/Which game is this\?/);
    const failure=await s.render(imported.id).then(()=>'',(e:Error)=>e.message);
    assert.doesNotMatch(failure+s.snapshot().projects.find(p=>p.id===imported.id)!.message,/Which game/,'imported videos have no game to ask for');
  } finally { await done(); }
});
