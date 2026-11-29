// Packaged check for useShortRender (0.67.0): a finished video becomes a Short's newest render while the app runs.
// Isolated profile with one Short in Review that was approved before; synthetic videos made with the app's own ffmpeg.
// Checks: a 1080x1920 video with sound is taken (hash, review, approval cleared), a wrong-size video and a file outside
// the allowed folders are refused, it approves afterwards, and everything is still there after a restart.
import {_electron} from '@playwright/test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdir,mkdtemp,cp,readFile,readdir} from 'node:fs/promises';
await mkdir('test-results',{recursive:true});
const profile=await mkdtemp(path.resolve('test-results/use-render-'));
await cp('.vendor/tools/capture-v1',path.join(profile,'tools/capture-v1'),{recursive:true});
const ffmpeg=path.join(profile,'tools/capture-v1/video/ffmpeg-9.0.2-essentials_build/bin/ffmpeg.exe');
const make=(file,size)=>execFileSync(ffmpeg,['-v','error','-y','-f','lavfi','-i',`testsrc2=size=${size}:rate=30:duration=5`,'-f','lavfi','-i','sine=frequency=440:duration=5','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',file]);
await mkdir(path.join(profile,'weekly'),{recursive:true});
const good=path.join(profile,'weekly','styled.mp4'),wide=path.join(profile,'weekly','wide.mp4'),outside=path.resolve('test-results',`outside-${randomUUID().slice(0,8)}.mp4`);
make(good,'1080x1920');make(wide,'640x360');make(outside,'1080x1920');
// One Short, rendered and approved earlier.
const id=randomUUID(),old=randomUUID(),shorts=path.join(profile,'shorts');await mkdir(path.join(shorts,id),{recursive:true});
const settings={start:0,end:5,layout:'fit',crop_x:.5,watermark:'',captions_on:false,font_size:76,caption_y:.78,platform:'youtube'};
const db=new DatabaseSync(path.join(shorts,'shorts.sqlite'));db.exec('CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
db.prepare('INSERT INTO projects VALUES (?,?)').run(id,JSON.stringify({id,source:{kind:'video',id:randomUUID()},title:'Before',description:'Old',created_at:new Date().toISOString(),updated_at:new Date().toISOString(),duration:5,source_url:'x',settings,captions:[],revision:1,status:'ready',message:'',render_version:old,render_hash:'old',render_revision:1,render_url:`studio-shorts://render/${id}/${old}`,approved_hash:'old',approved_revision:1,approved_at:new Date().toISOString(),sync_version:1,cam_version:2,talk_layout:3,caption_version:2}));db.close();
execFileSync(ffmpeg,['-v','error','-y','-f','lavfi','-i','color=size=16x16:duration=1','-pix_fmt','yuv420p',path.join(shorts,id,`${old}.mp4`)]);
const launch=()=>_electron.launch({executablePath:path.resolve('.desktop-build/Shorts Factory/Shorts Factory.exe'),env:{...process.env,SHORTS_FACTORY_PROFILE:profile}});
const ready=async page=>{await page.getByRole('button',{name:'Watch streams',exact:true}).first().waitFor({timeout:180000});for(let i=0;i<240;i++){try{await page.evaluate(()=>window.shortsFactory.getShorts());return;}catch{}await page.waitForTimeout(500);}throw new Error('The Shorts service did not start.');};
const short=page=>page.evaluate(id=>window.shortsFactory.getShorts().then(s=>s.projects.find(p=>p.id===id)),id);
let app=await launch();
try{
  const page=await app.firstWindow();await page.waitForFunction(()=>!!window.shortsFactory);await ready(page);
  assert.equal(typeof await page.evaluate(()=>typeof window.shortsFactory.useShortRender),'string');
  // The media tools must be loaded for the size check; wait until the app says they are ready.
  for(let i=0;i<60&&!(await page.evaluate(()=>window.shortsFactory.getShorts())).tools?.ready;i++)await page.waitForTimeout(500);
  assert.ok((await page.evaluate(()=>window.shortsFactory.getShorts())).tools.ready,'media tools ready in the test profile');
  const refusedWide=await page.evaluate(([id,f])=>window.shortsFactory.useShortRender(id,f),[id,wide]);
  assert.equal(refusedWide.ok,false);assert.match(refusedWide.message,/1080×1920/);
  const refusedOutside=await page.evaluate(([id,f])=>window.shortsFactory.useShortRender(id,f),[id,outside]);
  assert.equal(refusedOutside.ok,false);assert.match(refusedOutside.message,/Videos folder/);
  assert.equal((await short(page)).status,'ready','refusals change nothing');
  const r=await page.evaluate(([id,f])=>window.shortsFactory.useShortRender(id,f,{title:'Weekly title',description:'Weekly description',tags:['GTA 6']}),[id,good]);
  assert.ok(r.ok,r.message);console.log('taken:',r.value.version);
  const hash=createHash('sha256').update(await readFile(good)).digest('hex'),p=await short(page);
  assert.equal(r.value.hash,hash);assert.equal(p.render_hash,hash);assert.equal(p.status,'review');assert.equal(p.approved_hash,undefined);assert.equal(p.title,'Weekly title');
  assert.deepEqual(await readdir(path.join(shorts,id)),[`${r.value.version}.mp4`],'old render replaced');
  const approved=await page.evaluate(id=>window.shortsFactory.approveShort(id),id);assert.ok(approved.ok,approved.message);
  assert.equal((await short(page)).approved_hash,hash);
  await page.screenshot({path:'test-results/use-render.png'});
}finally{await app.close();}
// Still there after a restart.
app=await launch();
try{const page=await app.firstWindow();await page.waitForFunction(()=>!!window.shortsFactory);await ready(page);const p=await short(page);assert.equal(p.status,'ready');assert.equal(p.title,'Weekly title');console.log('After restart:',p.status,p.render_hash.slice(0,12),p.title);}
finally{await app.close();}
console.log('useShortRender packaged check passed. Profile:',profile);
