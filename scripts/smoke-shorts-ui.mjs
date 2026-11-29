import {_electron} from '@playwright/test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,mkdtemp,cp,readdir,stat,readFile,rm} from 'node:fs/promises';
import {fakeYouTube} from './fake-youtube.mjs';
import http from 'node:http';
const youtube=await fakeYouTube('UCZ-j8uwrG0yG8YiElPkhJSQ');
// Stand-in for the local title writer (llama.cpp's server): answers with three titles and records what it was asked.
const writerAsked=[];const writer=http.createServer((req,res)=>{let d='';req.on('data',c=>d+=c);req.on('end',()=>{if(req.url==='/health'){res.end('{}');return;}const body=JSON.parse(d);writerAsked.push(body);res.setHeader('content-type','application/json');if(/punctuation/.test(body.messages[0].content)){const t=body.messages[1].content.split('\n')[1];res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({text:t.replace(/[.!?]*$/,'!')})}}]}));return;}res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({titles:['Mana decides the boss fight','Why save mana for the boss?','Save mana for the boss']})}}]}));});});
await new Promise(r=>writer.listen(0,'127.0.0.1',r));const writerBase=`http://127.0.0.1:${writer.address().port}`;
await mkdir('artifacts',{recursive:true});const profile=await mkdtemp(path.resolve('artifacts/shorts-ui-')),runs=(await readdir('artifacts/memory-smoke')).sort();
await cp(path.resolve('artifacts/memory-smoke',runs.at(-1)),path.join(profile,'captures'),{recursive:true});await cp('.vendor/tools/capture-v1',path.join(profile,'tools/capture-v1'),{recursive:true});
const until=async(page,test,ms=180000)=>{for(const end=Date.now()+ms;;){const p=await page.evaluate(async()=>(await window.shortsFactory.getShorts()).projects[0]);if(p&&test(p))return p;if(Date.now()>end)throw new Error('Timed out waiting: '+JSON.stringify({status:p?.status,message:p?.message,upload:p?.upload?.state}));await page.waitForTimeout(250);}};
const executable=path.resolve('.desktop-build/Shorts Factory/Shorts Factory.exe'),launch=()=>_electron.launch({executablePath:executable,env:{...process.env,SHORTS_FACTORY_PROFILE:profile,SHORTS_FACTORY_YOUTUBE_TEST:youtube.base,SHORTS_FACTORY_WRITER_TEST:writerBase}});let app=await launch();
try {
 let page=await app.firstWindow();await page.getByRole('button',{name:'Open library',exact:true}).click({timeout:240000});await page.getByRole('button',{name:'Clips',exact:true}).click();await page.getByLabel('Clip status',{exact:true}).selectOption('all');
 await page.getByRole('region',{name:'Clip list',exact:true}).getByRole('button',{name:'Open clip: Healing setup',exact:true}).click();
 await page.getByRole('button',{name:'Prepare Short',exact:true}).click();await page.getByRole('heading',{name:'Shorts',exact:true}).waitFor();
 // Preparing a clip times its subtitles to the speech in the background; wait for that to settle.
 await until(page,p=>p.status!=='working');
 // Step 1 of 5: the editor says where you are, and the cut can be nudged on the timeline.
 const next=name=>page.getByRole('button',{name:`Next: ${name} →`,exact:true}).click(),saved=()=>page.getByRole('status',{name:'Save state',exact:true}).getByText('Saved',{exact:true}).waitFor({timeout:20000});
 await page.getByText('Step 1 of 5 · Cut & layout',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('Channel banner',{exact:true}).inputValue(),'MyChannel');
 await page.getByLabel('Short start',{exact:true}).fill('1');await page.getByLabel('Short end',{exact:true}).fill('7.1');
 const end=page.getByRole('slider',{name:'Cut end',exact:true});await end.focus();await end.press('ArrowLeft');assert.equal(await page.getByLabel('Short end',{exact:true}).inputValue(),'7');
 await saved();await next('Subtitles');await page.getByText('Step 2 of 5 · Subtitles',{exact:true}).waitFor();
 // Words to check: pressing one jumps to it in its line; "the doubtful ones" corrects only the unsure instances.
 {const id=(await page.evaluate(async()=>(await window.shortsFactory.getShorts()).projects[0])).id,before=await page.evaluate(async()=>(await window.shortsFactory.getShorts()).projects[0]);
  const w=(text,start,end,p)=>({text,start,end,p});
  await page.evaluate(([id,b,c])=>window.shortsFactory.saveShort(id,{title:b.title,description:b.description,tags:b.tags,settings:b.settings,captions:c}),[id,before,[{start:1,end:3.5,text:'how do you get the molts',words:[w('how',1,1.2,.9),w('do',1.2,1.3,.9),w('you',1.3,1.4,.9),w('get',1.4,1.6,.9),w('the',1.6,1.7,.9),w('molts',1.7,2.2,.2)]},{start:4,end:6.5,text:'the Molts and the molts',words:[w('the',4,4.1,.9),w('Molts',4.1,4.6,.95),w('and',4.6,4.8,.9),w('the',4.8,4.9,.9),w('molts',4.9,5.4,.3)]}]]);
  const checks=page.getByRole('group',{name:'Words to check',exact:true});await checks.getByRole('button',{name:'molts ×2',exact:true}).click();
  await page.waitForFunction(()=>{const a=document.activeElement;return a?.getAttribute('aria-label')==='Subtitle 1 text'&&a.value.slice(a.selectionStart,a.selectionEnd)==='molts';},null,{timeout:10000});
  await page.getByLabel('Replacement word',{exact:true}).fill('mounts');await page.getByRole('button',{name:'The 2 doubtful ones',exact:true}).click();
  assert.equal(await page.getByLabel('Subtitle 1 text',{exact:true}).inputValue(),'how do you get the mounts');assert.equal(await page.getByLabel('Subtitle 2 text',{exact:true}).inputValue(),'the Molts and the mounts');
  await checks.waitFor({state:'detached'});await saved();
  await page.evaluate(([id,b])=>window.shortsFactory.saveShort(id,{title:b.title,description:b.description,tags:b.tags,settings:b.settings,captions:b.captions}),[id,before]);
  await page.waitForFunction(c=>document.querySelector('[aria-label="Subtitle 1 text"]')?.value===c,before.captions[0]?.text??'',{timeout:10000});}
// A removed line comes back with Undo (button and Ctrl+Z), and Redo removes it again.
{const count=()=>page.locator('.subtitle-line').count(),n=await count(),text=await page.getByLabel('Subtitle 1 text',{exact:true}).inputValue();
 await page.getByRole('button',{name:'Remove subtitle 1',exact:true}).click();assert.equal(await count(),n-1);await page.getByText(/Subtitle 1 removed\. Undo/).waitFor();
 await page.getByRole('button',{name:'Undo',exact:true}).click();assert.equal(await count(),n);assert.equal(await page.getByLabel('Subtitle 1 text',{exact:true}).inputValue(),text);
 await page.getByRole('button',{name:'Redo',exact:true}).click();assert.equal(await count(),n-1);
 await page.getByRole('button',{name:'Undo',exact:true}).focus();await page.keyboard.press('Control+z');assert.equal(await count(),n);
 // Two speakers on one line: split at the cursor, then mark the second part as a guest; Undo joins it again.
 {const box=page.getByLabel('Subtitle 1 text',{exact:true}),t=await box.inputValue(),cut=t.indexOf(' ',Math.floor(t.length/2));
  if(cut>0){await box.focus();await box.evaluate((b,c)=>b.setSelectionRange(c,c),cut);await page.keyboard.press('Enter');
   assert.equal(await count(),n+1);assert.equal(await page.getByLabel('Subtitle 1 text',{exact:true}).inputValue(),t.slice(0,cut).trim());assert.equal(await page.getByLabel('Subtitle 2 text',{exact:true}).inputValue(),t.slice(cut).trim());
   await page.getByRole('button',{name:'Speaker of subtitle 2',exact:true}).click();await page.getByRole('button',{name:'Speaker of subtitle 2',exact:true}).getByText('Guest 1').waitFor();
   for(let k=0;k<3&&(await count()!==n||await page.getByLabel('Subtitle 1 text',{exact:true}).inputValue()!==t);k++)await page.getByRole('button',{name:'Undo',exact:true}).click();assert.equal(await count(),n);assert.equal(await page.getByLabel('Subtitle 1 text',{exact:true}).inputValue(),t);}}
 // A save problem about a subtitle line opens that line.
 await page.getByLabel('Subtitle 1 end',{exact:true}).fill('0');await page.getByRole('button',{name:'Show line 1',exact:true}).waitFor({timeout:10000});
 await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Subtitle 1 text'&&document.querySelector('.subtitle-flagged'));}
await page.getByLabel('Subtitle 1 text',{exact:true}).fill('Save mana for the boss.');await page.getByLabel('Subtitle 1 start',{exact:true}).fill('1');await page.getByLabel('Subtitle 1 end',{exact:true}).fill('4');
 await page.getByText('More subtitle options',{exact:true}).click();await page.getByRole('button',{name:'Add line',exact:true}).click();await page.getByLabel('Subtitle 2 start',{exact:true}).fill('4');await page.getByLabel('Subtitle 2 end',{exact:true}).fill('7');await page.getByLabel('Subtitle 2 text',{exact:true}).fill('That healing strategy worked.');
 // The preview uses the same caption timeline as the render: nothing before a line starts, the line while it is spoken.
 const seek=t=>page.evaluate(t=>{document.querySelector('.phone-frame video:not(.phone-blur)').currentTime=t;},t);
 await seek(2);await page.getByTestId('preview-caption').getByText('Save mana for the boss.',{exact:true}).waitFor();await seek(5);await page.getByTestId('preview-caption').getByText('That healing strategy worked.',{exact:true}).waitFor();
 // Words the recogniser missed: a gap between lines offers "add text here", and the new line is typed in place.
 await page.getByLabel('Subtitle 1 end',{exact:true}).fill('3');await page.getByRole('button',{name:/^\+ No text 0:03\.0–0:04\.0 · add text here$/}).click();
 await page.getByLabel('Subtitle 2 text',{exact:true}).fill('(laughs) No way.');await seek(3.5);await page.getByTestId('preview-caption').getByText('(laughs) No way.',{exact:true}).waitFor();
 // Clicking the caption on the preview jumps to that line for editing.
 await page.getByTestId('preview-caption').click();assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Subtitle 2 text');
 await page.getByRole('button',{name:/^\+ Add text at /}).click();await page.getByText(/There is already a line at this moment/).waitFor();
 // Caption font: pick the WoW-style font; the preview loads that exact font file (not a stand-in).
 {const tidy=page.getByRole('group',{name:'Tidy subtitle text',exact:true});await tidy.getByLabel('Add faces like :) and xD').check();await tidy.getByRole('button',{name:'Tidy text',exact:true}).click();await page.getByText(/^(Tidied \d+ lines?|Nothing to tidy)/).waitFor();assert.ok(writerAsked.some(b=>/punctuation/.test(b.messages[0].content)),'tidy asked the local writer');}
 assert.match(await page.getByLabel('Subtitle font',{exact:true}).locator('option').first().textContent(),/^Automatic/,'the font follows the game unless one is picked');
 assert.ok(Number(await page.getByLabel('Subtitle text size').inputValue())>=72,'new Shorts start with bigger subtitles');
 await page.getByLabel('Subtitle font',{exact:true}).selectOption('marcellus');
 await page.waitForFunction(()=>getComputedStyle(document.querySelector('.phone-frame')).getPropertyValue('--caption-font').includes('sf-marcellus')&&document.fonts.check('20px "sf-marcellus"'),null,{timeout:15000});
 await page.getByRole('button',{name:'Play subtitle 2',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.phone-frame video:not(.phone-blur)').currentTime>=4);await page.locator('.phone-frame video:not(.phone-blur)').evaluate(v=>v.pause());
 // Step 3: title, the game confirmed by hand, description and tags rewritten from it.
 await saved();await next('Upload details');await page.getByRole('group',{name:'Title ideas',exact:true}).getByRole('button').first().waitFor();
 {const ai=page.getByRole('group',{name:'AI title ideas',exact:true});assert.ok(writerAsked.some(b=>!/punctuation/.test(b.messages[0].content)),'titles were written by themselves when the Short opened');await ai.getByRole('button',{name:/^Write (new AI titles|titles with AI)$/}).click();await ai.getByRole('button',{name:'Mana decides the boss fight',exact:true}).click();
  assert.equal(await page.getByLabel('Short title',{exact:true}).inputValue(),'Mana decides the boss fight');const asked=writerAsked.filter(b=>!/punctuation/.test(b.messages[0].content));assert.ok(asked.length>=2);assert.match(asked.at(-1).messages[1].content,/Save mana for the boss/);assert.equal(asked.at(-1).chat_template_kwargs.enable_thinking,false);}
 await page.getByLabel('Short title',{exact:true}).fill('Why saving mana matters');
 const game=page.getByRole('group',{name:'Game',exact:true});await game.waitFor();if(await game.getByRole('button',{name:'Change',exact:true}).count())await game.getByRole('button',{name:'Change',exact:true}).click();await game.getByRole('button',{name:'Not a game · Just Chatting',exact:true}).waitFor();await game.getByLabel('Other game',{exact:true}).fill('World of Warcraft');await game.getByRole('button',{name:'Set',exact:true}).click();await game.getByText('World of Warcraft',{exact:true}).waitFor();
 await page.getByRole('button',{name:/^Rewrite description and tags from this cut and World of Warcraft$/}).click();
 assert.match(await page.getByLabel('Upload description',{exact:true}).inputValue(),/#WorldofWarcraft/);assert.match(await page.getByLabel('Upload tags',{exact:true}).inputValue(),/World of Warcraft/);
 // Step 4: rendering lives here, not on the first screen.
 await saved();await next('Render & review');await page.getByText('Step 4 of 5 · Render & review',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Render phone version',exact:true}).click();
 const thumbCheck=async()=>{await page.getByRole('button',{name:'Upload details',exact:true}).click();await page.waitForFunction(()=>{const i=document.querySelector('.short-thumb img');return i&&i.complete&&i.naturalWidth===1080&&i.naturalHeight===1920;},null,{timeout:30000});await page.getByRole('button',{name:'Render & review',exact:true}).click();};
 await until(page,p=>p.status==='review');
 await page.waitForFunction(()=>{const v=document.querySelector('.phone-frame video:not(.phone-blur)');return v?.readyState>=1&&v.videoWidth===1080&&v.videoHeight===1920;});
 await thumbCheck();
 const p=await page.evaluate(async()=> (await window.shortsFactory.getShorts()).projects[0]);assert.equal(p.title,'Why saving mana matters');assert.equal(p.settings.font,'marcellus');assert.equal(p.captions.length,3);assert.equal(p.captions[1].text,'(Laughs) No way. :O','tidied text with a face is saved');
 await page.getByRole('checkbox',{name:'I checked the picture, cut, subtitles and sound.',exact:true}).check();await page.getByRole('button',{name:'Move to ready to upload',exact:true}).click();await page.getByText('Step 5 of 5 · Upload',{exact:true}).waitFor();
 const destination=path.join(profile,'reviewed-short.mp4');await app.evaluate(({dialog},destination)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:destination});},destination);
 await page.getByText('Step 5 of 5 · Upload',{exact:true}).waitFor();await page.getByRole('group',{name:'Thumbnail',exact:true}).getByRole('img',{name:'Thumbnail'}).waitFor({timeout:60000});await page.getByText('Save or upload it yourself',{exact:true}).click();await page.getByRole('button',{name:'Save Short to computer',exact:true}).click();await page.waitForTimeout(200);assert.ok((await stat(destination)).size>0);
 // Upload against the local stand-in: the stubbed browser completes the sign-in redirect.
 await app.evaluate(({shell},base)=>{shell.openExternal=async link=>{const url=new URL(link);if(!link.startsWith(base+'/auth'))throw new Error('unexpected sign-in address');await fetch(`${url.searchParams.get('redirect_uri')}/?code=test-code&state=${url.searchParams.get('state')}`);};},youtube.base);
 const upload=page.getByRole('group',{name:'YouTube upload',exact:true});await upload.getByText('Connect YouTube (one-time)',{exact:true}).click();
 await upload.getByLabel('Google client ID',{exact:true}).fill('123456789012-abcdefghijklmnop.apps.googleusercontent.com');await upload.getByLabel('Google client secret',{exact:true}).fill('TEST-not-a-real-secret');
 await upload.getByRole('button',{name:'Connect YouTube',exact:true}).click();await upload.getByText('Connected to MyChannel.').waitFor();
 assert.equal(await upload.getByLabel('Who can watch',{exact:true}).inputValue(),'unlisted');await upload.getByRole('button',{name:'Upload to YouTube',exact:true}).dblclick();
 await until(page,p=>p.upload?.state==='done');
 // The thumbnail made at render follows the upload: a JPEG for the same video.
 await until(page,p=>p.upload?.thumbnail?.state==='set',30000);assert.equal(youtube.state.thumbnails.length,1);assert.equal(youtube.state.thumbnails[0].video,'vid_123456');assert.equal(youtube.state.thumbnails[0].type,'image/jpeg');assert.ok(youtube.state.thumbnails[0].bytes[0]===0xff&&youtube.state.thumbnails[0].bytes[1]===0xd8);
 assert.ok(youtube.state.received.equals(await readFile(destination)),'the uploaded bytes are the approved render');assert.equal(youtube.state.inits.length,1);assert.deepEqual(youtube.state.inits[0].status,{privacyStatus:'unlisted',selfDeclaredMadeForKids:false});assert.equal(youtube.state.inits[0].snippet.title,'Why saving mana matters');assert.ok(youtube.state.inits[0].snippet.tags.includes('World of Warcraft'),'tags are sent');assert.match(youtube.state.inits[0].snippet.description,/#WorldofWarcraft/);
 await upload.getByText(/On YouTube as Unlisted/).waitFor();await upload.getByRole('button',{name:'Copy link',exact:true}).click();await page.waitForTimeout(200);assert.equal(await app.evaluate(({clipboard})=>clipboard.readText()),'https://youtu.be/vid_123456');
 assert.equal((await page.evaluate(id=>window.shortsFactory.uploadShort(id,'unlisted'),p.id)).ok,false,'the same version cannot upload twice');assert.equal(youtube.state.inits.length,1);
 await page.screenshot({path:'artifacts/shorts-upload.png',fullPage:true});
 await app.evaluate(({shell})=>{globalThis.__uploadPages=[];shell.openExternal=async url=>{globalThis.__uploadPages.push(url);};});await page.getByRole('button',{name:'Open YouTube Studio ↗',exact:true}).click();assert.ok((await app.evaluate(()=>globalThis.__uploadPages))[0].includes('UCZ-j8uwrG0yG8YiElPkhJSQ'));
 await page.locator('.phone-frame video:not(.phone-blur)').evaluate(v=>v.play());
 await page.waitForFunction(()=>{const v=document.querySelector('.phone-frame video:not(.phone-blur)');return v?.readyState>=3&&v.currentTime>.3;});
 await page.locator('.phone-frame video:not(.phone-blur)').evaluate(v=>v.pause());
 await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'artifacts/shorts-editor.png'});
 // A new title saves by itself, keeps the rendered video (same render, no re-encode) and asks for a fresh check.
 const before=await page.evaluate(async()=>(await window.shortsFactory.getShorts()).projects[0].render_version);
 await page.getByRole('button',{name:'Upload details',exact:true}).click();await page.getByLabel('Short title',{exact:true}).fill('Revised healing title');
 for(let i=0;;i++){const q=await page.evaluate(async()=>(await window.shortsFactory.getShorts()).projects[0]);if(q.title==='Revised healing title'&&q.status==='review'&&q.render_version===before&&!q.approved_hash&&q.upload?.url==='https://youtu.be/vid_123456')break;assert.ok(i<100,`title change did not save: ${q.status} ${q.title}`);await page.waitForTimeout(200);}
 assert.equal((await page.evaluate(id=>window.shortsFactory.exportShort(id),p.id)).ok,false);
 // Type a new title and close the window at once, before the 1.5 s autosave: the edit must be there after reopening.
 await page.getByRole('button',{name:'Upload details',exact:true}).click();await page.getByLabel('Short title',{exact:true}).fill('Typed right before closing');
 await app.close();app=await launch();page=await app.firstWindow();await page.getByRole('button',{name:'Shorts',exact:true}).click();await page.getByRole('button',{name:'Review renders',exact:true}).click();await page.getByRole('button',{name:'Upload details',exact:true}).click();await page.getByLabel('Short title',{exact:true}).waitFor();assert.equal(await page.getByLabel('Short title',{exact:true}).inputValue(),'Typed right before closing','an edit made just before closing is kept');assert.equal((await page.evaluate(()=>window.shortsFactory.getShorts())).youtube.connected,true,'sign-in survives restart');
 // The changed title is approved, then sent to the video that is already on YouTube: no second upload.
 await app.evaluate(({dialog})=>{globalThis.__asked=[];dialog.showMessageBox=async(_window,options)=>{globalThis.__asked.push(options.message);return {response:1};};});
 // Opening the Short remakes the thumbnail for the new title first.
 await until(page,p=>p.thumbnail&&!p.thumbnail.stale&&p.status==='review',60000);
 await page.getByRole('button',{name:'Render & review',exact:true}).click();await page.getByRole('checkbox',{name:'I checked the picture, cut, subtitles and sound.',exact:true}).check();await page.getByRole('button',{name:'Move to ready to upload',exact:true}).click();
 await page.getByRole('button',{name:'Update title, description and tags on YouTube',exact:true}).click();
 await until(page,p=>p.status==='uploaded'&&p.upload?.details_current===true,30000);
 assert.deepEqual(await app.evaluate(()=>globalThis.__asked),['Change this video on YouTube?']);
 const change=youtube.state.updates.find(u=>u.part==='snippet');assert.equal(change.id,'vid_123456');assert.equal(change.snippet.title,'Typed right before closing');assert.equal(change.snippet.categoryId,'20');assert.ok(change.snippet.tags.includes('World of Warcraft'));
 assert.equal(youtube.state.inits.length,1,'still one upload');
 console.log('Packaged Shorts flow passed: an approved title change is sent to the existing YouTube video without a new upload, an edit typed just before closing is saved, double-clicked Upload sends once, word check jumps to the word and fixes only doubtful instances, add text in a gap and by clicking the caption, thumbnail made at render, shown in the editor and sent after upload, five guided steps, caption font picker with preview, cut timeline, subtitle jump, game confirm, tags and description, autosave, title change without re-render, prepare, edit, captions, 1080x1920 render, exact-version approval, local export, sign-in and unlisted upload of the exact approved file to a local stand-in server, no duplicate upload, edit invalidation and restart persistence. No video was sent to YouTube.');
}catch(error){await (await app.firstWindow()).screenshot({path:'artifacts/shorts-editor-error.png',fullPage:true});throw error;}finally{await app.close();await youtube.close();writer.close();}
await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:500}).catch(()=>{});
