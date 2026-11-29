// Packaged check for "Auto-clip top 6 GTA" with an isolated profile and the real Twitch lookup.
// Presses the button, waits for the picks, screenshots, compares them with a direct twitch-top.py lookup, then switches off.
import {_electron} from '@playwright/test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,cp,writeFile} from 'node:fs/promises';
const until=async(fn,ms=120000)=>{for(const end=Date.now()+ms;;){let v;try{v=await fn();}catch{}if(v)return v;if(Date.now()>end)throw new Error('Timed out');await new Promise(r=>setTimeout(r,1000));}};
await mkdir('test-results',{recursive:true});
const profile=await mkdtemp(path.resolve('test-results/gta-top-'));
await cp('.vendor/tools/capture-v1',path.join(profile,'tools/capture-v1'),{recursive:true});
const app=await _electron.launch({executablePath:path.resolve('.desktop-build/Shorts Factory/Shorts Factory.exe'),env:{...process.env,SHORTS_FACTORY_PROFILE:profile}});
try {
  const page=await app.firstWindow();
  await page.getByRole('button',{name:'Watch streams',exact:true}).first().click();
  // One streamer already on the list who is not playing GTA: must be left alone.
  // It is being captured by hand first: the button must stop that capture for a GTA streamer but keep the list entry.
  const added=await page.evaluate(()=>window.shortsFactory.addWatchedStream({url:'https://www.twitch.tv/sodapoppin',name:'sodapoppin'}));
  const soda=added.value.find(s=>s.identity==='sodapoppin').id;
  assert.ok((await page.evaluate(id=>window.shortsFactory.startCapture(id),soda)).ok);
  const button=page.getByRole('button',{name:'Auto-clip top 6 GTA',exact:true});await button.waitFor();
  await page.screenshot({path:'test-results/gta-top-off.png'});
  await button.click();
  const status=await until(async()=>{const s=await page.evaluate(()=>window.shortsFactory.getGtaAuto());return s.on&&!s.checking&&s.checked_at?s:null;},180000);
  await page.waitForTimeout(3000);
  await page.screenshot({path:'test-results/gta-top-on.png'});
  const list=await page.evaluate(()=>window.shortsFactory.getWatchlist()),captures=await page.evaluate(()=>window.shortsFactory.getCaptures());
  // Direct lookup with the same helper, for comparison (counts move a little between the two asks).
  const python=path.resolve('.vendor/youtube/python/python.exe'),direct=['Grand Theft Auto VI','Grand Theft Auto V'].flatMap(game=>JSON.parse(execFileSync(python,['-I','desktop/twitch-top.py','streams',game,'10'],{encoding:'utf8'}).trim().split(/\r?\n/).at(-1)).map(s=>({...s,game}))).sort((a,b)=>b.viewers-a.viewers);
  const picks=status.picks.map(p=>p.login);
  assert.equal(picks.length,Math.min(6,new Set(direct.map(s=>s.login)).size));
  const logins=list.value.map(s=>s.identity);
  for(const p of picks)assert.ok(logins.includes(p),`${p} added to the watchlist`);
  assert.ok(logins.includes('sodapoppin'),'existing streamer kept');
  assert.ok(!captures.buffers.some(b=>b.source_id===soda&&!['stopped','error'].includes(b.status))||picks.includes('sodapoppin'),'hand capture outside the top stopped');
  const wanted=captures.buffers.filter(b=>!['stopped','error'].includes(b.status)).map(b=>list.value.find(s=>s.id===b.source_id)?.identity);
  await writeFile(path.join(profile,'result.json'),JSON.stringify({status,direct,watchlist:logins,capturing:wanted},null,2));
  console.log('App picks:',status.picks.map(p=>`${p.login} ${p.viewers} ${p.game} ${p.state}`).join(' | '));
  console.log('Direct top:',direct.slice(0,8).map(s=>`${s.login} ${s.viewers} ${s.game}`).join(' | '));
  console.log('Watchlist:',logins.join(', '),'· capturing:',wanted.join(', '));
  // Lock the first card: it must survive switching off.
  await page.getByRole('button',{name:'🔓 Lock',exact:true}).first().click();
  const locked=await until(async()=>{const s=await page.evaluate(()=>window.shortsFactory.getGtaAuto());return s.locked.length===1?s.locked[0]:null;},10000);
  await page.getByRole('button',{name:'🔒 Locked',exact:true}).first().scrollIntoViewIfNeeded();
  await page.screenshot({path:'test-results/gta-top-lock.png'});
  await page.getByRole('button',{name:'● Auto top 6 GTA on',exact:true}).click();
  await until(async()=>{const c=await page.evaluate(()=>window.shortsFactory.getCaptures()),on=c.buffers.filter(b=>!['stopped','error'].includes(b.status));return on.length===1&&on[0].source_id===locked;},60000);
  console.log('Switched off: its captures stopped except the locked one',list.value.find(s=>s.id===locked)?.identity,'; watchlist entries kept. Result in',path.join(profile,'result.json'));
  await page.evaluate(id=>window.shortsFactory.stopCapture(id),locked);
} finally {await app.close();}
