// Packaged-app check for Compilations: suggest from posted Shorts, reorder, render, watch, approve and schedule on a
// stand-in YouTube. Isolated test profile with synthetic clips; nothing leaves this PC.
import {_electron} from '@playwright/test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,mkdtemp,cp,readdir} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {fakeYouTube} from './fake-youtube.mjs';
const youtube=await fakeYouTube('UCZ-j8uwrG0yG8YiElPkhJSQ');
await mkdir('artifacts',{recursive:true});const profile=await mkdtemp(path.resolve('artifacts/compilations-ui-')),runs=(await readdir('artifacts/memory-smoke')).sort();
await cp(path.resolve('artifacts/memory-smoke',runs.at(-1)),path.join(profile,'captures'),{recursive:true});await cp('.vendor/tools/capture-v1',path.join(profile,'tools/capture-v1'),{recursive:true});
// Three Shorts that are already on YouTube, made from the synthetic clips.
{const caps=new DatabaseSync(path.join(profile,'captures/captures.sqlite'),{readOnly:true});await mkdir(path.join(profile,'shorts'),{recursive:true});
 const db=new DatabaseSync(path.join(profile,'shorts/shorts.sqlite'));db.exec('CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
 const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'],titles=['Healing setup','Healing payoff','The long one'];
 ids.forEach((clip,n)=>{const c=JSON.parse(caps.prepare('SELECT data FROM candidates WHERE id=?').get(clip).data),at=new Date(Date.now()-(3-n)*86400000).toISOString(),id=randomUUID();
  db.prepare('INSERT INTO projects VALUES (?,?)').run(id,JSON.stringify({id,source:{kind:'clip',id:clip},title:titles[n],description:'',created_at:at,updated_at:at,duration:c.duration,source_url:'',settings:{start:c.trim_start,end:c.trim_end,layout:'stack',crop_x:0,watermark:'',captions_on:true,font_size:60,caption_y:.7,platform:'youtube',...(n===1?{cam_x:.02,cam_y:.6,cam_w:.2,cam_h:.3}:{})},captions:[],revision:1,status:'uploaded',message:'',uploaded_at:at,context:{streamer:c.streamer,game:'Grand Theft Auto VI'}}));});
 db.close();caps.close();}
const executable=path.resolve('.desktop-build/Shorts Factory/Shorts Factory.exe');
const app=await _electron.launch({executablePath:executable,env:{...process.env,SHORTS_FACTORY_PROFILE:profile,SHORTS_FACTORY_YOUTUBE_TEST:youtube.base}});
const shot=(page,name)=>page.screenshot({path:path.join(profile,`${name}.png`)});
try{
 const page=await app.firstWindow();await page.getByRole('button',{name:'Compilations',exact:true}).click({timeout:240000});
 await page.getByText('3 posted Shorts to pick from').waitFor({timeout:60000});await shot(page,'1-empty');
 await page.getByRole('button',{name:'Suggest clips',exact:true}).click();
 const editor=page.getByRole('region',{name:'Compilation',exact:true});await editor.waitFor();
 assert.equal(await editor.getByLabel('Title',{exact:true}).inputValue(),'Clips of the Week');
 assert.equal(await editor.locator('.comp-items li').count(),3);
 // Reorder: the last clip moves up one; that is a change to save before rendering.
 await editor.getByRole('button',{name:'Move up'}).nth(2).click();
 await editor.getByLabel('Line under the title',{exact:true}).fill('Smoke test week');
 await editor.getByRole('button',{name:'Save changes',exact:true}).click();
 await editor.getByRole('button',{name:'Render',exact:true}).click();
 await editor.getByText('Rendered. Watch it through, then approve it.').waitFor({timeout:600000});await shot(page,'2-rendered');
 const c=await page.evaluate(async()=>(await window.shortsFactory.getCompilations()).value.compilations[0]);
 assert.deepEqual(c.items.map(i=>i.title),['Healing setup','The long one','Healing payoff']);assert.match(c.render_url,/^studio-shorts:\/\/compilation\//);
 assert.match(c.description,/0:00 Healing setup/);
 const duration=await editor.locator('video').evaluate(v=>new Promise(r=>{if(v.readyState>=1)r(v.duration);else v.addEventListener('loadedmetadata',()=>r(v.duration),{once:true});}));
 assert.ok(Math.abs(duration-(3.5+7+12.02+7+20))<1.5,`video length ${duration}`);
 await editor.getByRole('button',{name:'I watched it: approve',exact:true}).click();
 // Schedule on the stand-in YouTube (connected the same way the owner does it, once).
 // The stand-in sign-in page answers straight away; open it inside the app instead of in a real browser.
 await app.evaluate(({shell})=>{shell.openExternal=async url=>{const q=new URL(url).searchParams;await fetch(`${q.get('redirect_uri')}/?code=test-code&state=${encodeURIComponent(q.get('state')??'')}`).catch(()=>{});};});
 {const r=await page.evaluate(()=>window.shortsFactory.connectYouTube({client_id:'123456789012-abcdefghijklmnop.apps.googleusercontent.com',client_secret:'TEST-not-a-real-secret'}));assert.equal(r.ok,true,JSON.stringify(r));}
 for(let i=0;i<120&&!(await page.evaluate(async()=>(await window.shortsFactory.getShorts()).youtube?.connected));i++)await page.waitForTimeout(500);
 const when=new Date(Date.now()+2*86400000);when.setHours(18,0,0,0);const z=n=>String(n).padStart(2,'0');
 await editor.getByLabel('Goes public',{exact:true}).fill(`${when.getFullYear()}-${z(when.getMonth()+1)}-${z(when.getDate())}T18:00`);
 // The schedule confirmation is a native dialog in the main process; here it is answered "Schedule".
 await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});});
 await editor.getByRole('button',{name:'Upload to YouTube',exact:true}).click();
 await editor.getByText(/Scheduled: Private until/).waitFor({timeout:120000}).catch(async e=>{await shot(page,'3-failed');const c=await page.evaluate(async()=>(await window.shortsFactory.getCompilations()).value.compilations[0]);console.log(JSON.stringify({status:c.status,message:c.message,upload:c.upload,alert:await page.getByRole('alert').allTextContents()}));throw e;});await shot(page,'3-scheduled');
 assert.equal(youtube.state.inits.at(-1).status.privacyStatus,'private');assert.ok(youtube.state.inits.at(-1).status.publishAt);
 assert.match(youtube.state.inits.at(-1).snippet.title,/^Clips of the Week · Smoke test week$/);assert.match(youtube.state.inits.at(-1).snippet.description,/0:00 Healing setup/);
 console.log('compilations smoke passed',profile);
}finally{await app.close();youtube.close?.();}
