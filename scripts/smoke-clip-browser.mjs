import {_electron} from '@playwright/test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,mkdtemp,cp,readdir,stat,rm,readFile,writeFile} from 'node:fs/promises';
const clipsWhen=async(page,test,ms=30000)=>{for(const end=Date.now()+ms;;){const s=await page.evaluate(()=>window.shortsFactory.getCaptures());let ok=false;try{ok=!!test(s);}catch{}if(ok)return s;if(Date.now()>end)throw new Error('Timed out waiting for the clip list to reach the expected state.');await page.waitForTimeout(250);}};
await mkdir('artifacts',{recursive:true});
const profile=await mkdtemp(path.resolve('artifacts/clip-browser-profile-'));
const runs=(await readdir('artifacts/memory-smoke')).sort();
await cp(path.resolve('artifacts/memory-smoke',runs.at(-1)),path.join(profile,'captures'),{recursive:true});
await cp('.vendor/tools/capture-v1',path.join(profile,'tools/capture-v1'),{recursive:true});
let app;
const launch=()=>_electron.launch({executablePath:path.resolve('.desktop-build/Shorts Factory/Shorts Factory.exe'),env:{...process.env,SHORTS_FACTORY_PROFILE:profile,PATH:'',NODE_OPTIONS:'',NODE_PATH:''}});
const open=async()=>{const p=await app.firstWindow();await p.getByRole('button',{name:'Open library',exact:true}).click({timeout:240000});await p.getByRole('button',{name:'Clips',exact:true}).click();return p;};
try {
 app=await launch();let page=await open();
 const list=page.getByRole('region',{name:'Clip list',exact:true});await list.waitFor();
 {const info=await page.evaluate(()=>window.shortsFactory.getClipStorage());assert.equal(info.value.elsewhere,0,'older clips were sorted into streamer / game folders at start');
  const s=await page.evaluate(()=>window.shortsFactory.getCaptures());assert.ok(s.candidates.filter(c=>c.status==='ready').every(c=>c.visual_scan),'checked for commercials at start');
  assert.equal(await page.getByRole('button',{name:/Sort all clips/}).count(),0);
  assert.ok((await page.getByLabel('Clip status',{exact:true}).locator('option').allTextContents()).some(t=>/^Made into a Short \(\d+\)$/.test(t)));}
 assert.equal(await list.getByRole('button').count(),2);assert.equal(await list.getByRole('button',{name:/Commercial test/}).count(),0);
 await page.getByRole('group',{name:'Streamer folders'}).getByRole('button',{name:/sodapoppin/}).click();
 assert.equal(await list.getByRole('button').count(),1);
 await page.getByLabel('Clip status',{exact:true}).selectOption('ads');await list.getByRole('button',{name:'Open clip: Commercial test',exact:true}).click();
 await page.getByRole('button',{name:'It’s not an ad',exact:true}).click();
 await clipsWhen(page,s=>{return s.candidates.find(c=>c.title==='Commercial test').ad_override==='content';});
 {const opt=await page.getByLabel('Clip status',{exact:true}).locator('option').first().textContent();assert.match(opt,/^Must look at · 95\+ \(\d+\)$/);assert.ok((await page.getByLabel('Clip status',{exact:true}).locator('option').allTextContents()).some(t=>/^Bin · deleted after 7 days \(\d+\)$/.test(t)));
  // Every clip in Must look at carries the tag, highest score first.
  await page.getByLabel('Clip status',{exact:true}).selectOption('must');const n=Number(opt.match(/\d+/)[0]);
  if(n){assert.equal(await list.getByRole('button').count(),await list.locator('.must-look-tag').count());}else await page.getByText('No clips in this view.').waitFor();}
 await page.getByLabel('Clip status',{exact:true}).selectOption('all');
 await page.getByRole('group',{name:'Streamer folders'}).getByRole('button',{name:/All streamers/}).click();
 assert.equal(await page.getByLabel('Clip order',{exact:true}).inputValue(),'promising');assert.ok((await list.getByRole('button').first().getAttribute('aria-label')).includes('Match finish'));
 await list.getByRole('button',{name:'Open clip: Match finish',exact:true}).click();const read=page.getByRole('group',{name:'Speech read',exact:true});assert.match(await read.innerText(),/Discussion · speech \d+\/100/);assert.match(await read.innerText(),/Chat: Synthetic test/);
 await read.getByRole('button',{name:'Whole capture',exact:true}).click();assert.equal(await page.getByLabel('Clip end',{exact:true}).inputValue(),'12');await read.getByRole('button',{name:'Use suggested cut',exact:true}).click();assert.ok(Number(await page.getByLabel('Clip end',{exact:true}).inputValue())<=12);
 // The cut is drawn on the clip's own bar, and Preview cut plays exactly from start to end, every time.
 await page.getByLabel('Clip start',{exact:true}).fill('2');await page.getByLabel('Clip end',{exact:true}).fill('5');
 const range=await page.locator('.clip-cut .cut-range').evaluate(e=>({left:parseFloat(e.style.left),width:e.getBoundingClientRect().width,track:e.parentElement.getBoundingClientRect().width}));assert.ok(Math.abs(range.left-100*2/12)<1&&Math.abs(range.width/range.track-3/12)<.02,JSON.stringify(range));
 for(let round=0;round<2;round++){await page.getByRole('button',{name:'Preview cut',exact:true}).click();await page.waitForFunction(()=>{const v=document.querySelector('.clip-review video');return v&&!v.paused&&v.currentTime>=2&&v.currentTime<3;},null,{timeout:10000});await page.waitForFunction(()=>{const v=document.querySelector('.clip-review video');return v.paused&&Math.abs(v.currentTime-5)<.08;},null,{timeout:10000});}
 await page.locator('.rating-check summary').click();await page.getByText(/You kept 1: 0 scored 50 or more/).waitFor();
 await list.getByRole('button',{name:'Open clip: Healing setup',exact:true}).click();
 await page.waitForFunction(()=>{const v=document.querySelector('.clip-review video');return v?.readyState>=1;});
 assert.equal(await page.locator('.clip-review video').count(),1);
 await page.getByRole('button',{name:'Feedback',exact:true}).click();
 assert.ok((await page.getByLabel('Where?',{exact:true}).inputValue()).includes('Healing setup'));
 await page.getByLabel('Bug, idea or change',{exact:true}).fill('Move the Keep button below the player.');
 await page.getByRole('button',{name:'Copy for chat',exact:true}).click();
 await page.getByText('Copied and saved. Paste it into your Codex or Claude chat.',{exact:true}).waitFor();
 const feedback=await app.evaluate(({clipboard})=>clipboard.readText());assert.ok(feedback.includes('Where: Library'));assert.ok(feedback.includes('Healing setup'));assert.ok(feedback.includes('Move the Keep button'));
 await page.screenshot({path:'artifacts/simple-feedback.png'});
 await page.getByRole('button',{name:'Close feedback',exact:true}).click();
 // No scan button any more: older clips are checked for commercial breaks in the background by themselves.
 assert.equal(await page.getByRole('button',{name:'Scan video',exact:true}).count(),0);
 await clipsWhen(page,s=>{return s.candidates.filter(c=>c.status==='ready').every(c=>c.visual_scan);},120000);
 await page.waitForFunction(()=>[...document.querySelectorAll('.clip-thumb img')].every(i=>i.complete&&i.naturalWidth>0));
 await page.locator('.clip-memory summary').click();await page.getByLabel('Clip title',{exact:true}).fill('Healing plan');await page.getByLabel('Remember this',{exact:true}).fill('Setup: save mana for healing. Find the later boss result.');
 await page.getByRole('button',{name:'Save notes',exact:true}).click();
 await clipsWhen(page,s=>{return s.candidates.some(c=>c.title==='Healing plan'&&c.notes.includes('later boss'));});
 await page.getByRole('button',{name:'Add this cut to sequence',exact:true}).click();
 await page.getByRole('region',{name:'Related clips'}).getByRole('button',{name:/Healing payoff/}).click();
 await page.getByRole('button',{name:'Add this cut to sequence',exact:true}).click();
 await page.getByLabel('Sequence name',{exact:true}).fill('My healing story');await page.getByRole('button',{name:'Save sequence',exact:true}).click();
 await page.getByRole('button',{name:'Join clips',exact:true}).click();
 await clipsWhen(page,s=>{return s.stories.some(s=>s.title==='My healing story'&&s.status==='ready');},120000);
 await page.waitForFunction(()=>{const v=document.querySelector('.story-board video');return v?.readyState>=1&&v.duration>=14&&v.duration<14.3;});
 await page.screenshot({path:'artifacts/clip-browser-sequence.png',fullPage:true});
 await page.getByRole('button',{name:'Sequence (2)',exact:true}).click();
 await page.getByLabel('Search clips',{exact:true}).fill('healing');assert.equal(await list.getByRole('button').count(),2);
 await page.screenshot({path:'artifacts/clip-browser.png',fullPage:true});
 // Clips folder: choose another folder (the native picker is stubbed), every clip moves into streamer / game / clip and still plays.
 const target=path.join(profile,'chosen clips folder');await app.evaluate(({dialog},target)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[target]});},target);
 await page.getByRole('region',{name:'Where clips are saved',exact:true}).waitFor();await page.getByRole('button',{name:'Choose another folder…',exact:true}).click();try{await page.getByText(/clips? moved and checked\./).waitFor({timeout:60000});}catch(error){console.log('STORAGE INFO:',JSON.stringify(await page.evaluate(()=>window.shortsFactory.getClipStorage())),'STORAGE PANEL:',await page.locator('.clip-storage').innerText().catch(()=>'none'),'| ALERTS:',await page.getByRole('alert').allInnerTexts().catch(()=>[]));throw error;}
 const streamers=await readdir(target);assert.ok(streamers.length>=1,'streamer folders created');const games=await readdir(path.join(target,streamers[0]));const leaf=await readdir(path.join(target,streamers[0],games[0]));assert.ok((await stat(path.join(target,streamers[0],games[0],leaf[0],'original.mp4'))).size>0);
 assert.equal((await readdir(path.join(profile,'captures'))).filter(n=>/^[0-9a-f-]{36}$/.test(n)).length,0,'old copies removed from the app data');
 await app.close();app=await launch();page=await open();
 await page.getByLabel('Clip status',{exact:true}).selectOption('kept');await page.getByRole('region',{name:'Clip list',exact:true}).getByRole('button',{name:'Open clip: Healing plan',exact:true}).click();
 await page.getByRole('button',{name:'Sequence (0)',exact:true}).click();
 const snapshot=await page.evaluate(()=>window.shortsFactory.getCaptures()),story=snapshot.stories.find(s=>s.title==='My healing story');assert.ok(story.render_url);assert.equal(story.items.length,2);
 await page.getByLabel('Saved sequences',{exact:true}).selectOption(story.id);
 await page.waitForFunction(()=>{const v=document.querySelector('.story-board video');return v?.readyState>=1&&v.duration>=14;});
 assert.ok(snapshot.candidates.find(c=>c.title==='Healing plan').notes.includes('later boss'));assert.equal(snapshot.storage.root,target,'the chosen folder is remembered');
 await page.locator('.clip-review video').first().evaluate(v=>v.load());await page.waitForFunction(()=>document.querySelector('.clip-review video')?.readyState>=1,null,{timeout:20000});
 // A clip made into a Short leaves New clips and Must look at, and shows under "Made into a Short" with a tag.
 {const s=await page.evaluate(()=>window.shortsFactory.getCaptures()),c=s.candidates.find(c=>(c.review??'new')==='new'&&c.status==='ready'&&c.ad_override!=='ad'&&(c.ad_override==='content'||c.visual_scan?.status!=='possible_ad'));
  const list=page.getByRole('region',{name:'Clip list',exact:true});
  if(c){
   await page.getByLabel('Clip status',{exact:true}).selectOption('inbox');await page.getByRole('group',{name:'Streamer folders'}).getByRole('button',{name:/All streamers/}).click();
   const before=await list.getByRole('button').count();
   const r=await page.evaluate(id=>window.shortsFactory.createShort({kind:'clip',id}),c.id);assert.ok(r.ok,r.message);
   await page.waitForFunction(n=>document.querySelectorAll('.clip-inbox .clip-list-item').length===n-1,before,{timeout:30000});
   await page.getByLabel('Clip status',{exact:true}).selectOption('shorts');await page.locator('.clip-inbox .short-made-tag').first().waitFor();
   assert.equal(await list.getByRole('button').count(),1);}}
 // Prepare with AI: the prompt and the clip go to the clipboard and the chat site opens (stubbed here); a pasted
 // answer changes only the Short that was handed over, and an unknown Short is refused.
 {const s=await page.evaluate(()=>window.shortsFactory.getCaptures()),c=s.candidates.find(c=>c.status==='ready');
  await app.evaluate(({shell})=>{globalThis.__opened=[];shell.openExternal=async url=>{globalThis.__opened.push(url);};});
  const r=await page.evaluate(id=>window.shortsFactory.prepareWithAi('claude',[id]),c.id);assert.ok(r.ok,r.message);assert.equal(r.value.count,1);
  // The desktop app opens (not the website); the clipboard holds one line pointing at the work folder.
  assert.deepEqual(await app.evaluate(()=>globalThis.__opened),['claude://']);
  const copied=await app.evaluate(({clipboard})=>clipboard.readText());assert.match(copied,/^Please finish the Shorts in this Shorts Factory work folder:/);assert.ok(copied.includes(r.value.folder));
  const prompt=await readFile(path.join(r.value.folder,'prompt.md'),'utf8');assert.match(prompt,/You are helping me finish YouTube Shorts/);assert.match(await readFile(path.join(r.value.folder,'README.md'),'utf8'),/answer\.json/);
  const sid=JSON.parse(prompt.split('```json\n')[1].split('\n```')[0]).shorts[0].short_id;
  assert.ok((await stat(path.join(r.value.folder,'frames',`${sid}.jpg`))).size>1000,'stills from the video are in the folder');
  // The app writes answer.json; Shorts Factory notices it and applies it.
  assert.equal((await page.evaluate(()=>window.shortsFactory.aiAnswerReady())).value.ready,false);
  await writeFile(path.join(r.value.folder,'answer.json'),JSON.stringify({shorts:[{short_id:sid,title:'Checked by the AI',notes:'title only'},{short_id:'99999999-9999-4999-8999-999999999999',title:'Not mine'}]}));
  assert.equal((await page.evaluate(()=>window.shortsFactory.aiAnswerReady())).value.ready,true);
  const applied=await page.evaluate(()=>window.shortsFactory.applyReadyAnswer());assert.ok(applied.ok,applied.message);
  assert.deepEqual(applied.value.map(v=>v.ok),[true,false]);
  const p=(await page.evaluate(()=>window.shortsFactory.getShorts())).projects.find(p=>p.id===sid);assert.equal(p.title,'Checked by the AI');
  // The changed Short renders by itself and waits in Review renders.
  // (A Short that cannot render, like this test clip without subtitles in its cut, says why instead.)
  let q;for(let i=0;i<480;i++){q=(await page.evaluate(()=>window.shortsFactory.getShorts())).projects.find(p=>p.id===sid);if(q.status==='review'||/^Not rendered yet:/.test(q.message))break;assert.notEqual(q.status,'error',q.message);await page.waitForTimeout(500);}
  assert.ok(q.status==='review'||/^Not rendered yet: /.test(q.message),q.status+' '+q.message);}
 console.log('Packaged browser passed:cut bar and exact Preview cut, speech read, promising-first order, cut shortcuts, rating check, streamer folders, one player, thumbnail protocol, commercial separation/override, notes/search, related moments, ordered joined video, automatic commercial check of older clips, clips folder move into streamer/game folders with old copies removed, and restart persistence.');
}catch(error){await (await app.firstWindow()).screenshot({path:'artifacts/clip-browser-error.png',fullPage:true});throw error;}finally{await app?.close();}
await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:500}).catch(()=>{});
