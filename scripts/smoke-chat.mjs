// Explicit live UI check: public chat reads and player controls only.
import {_electron} from '@playwright/test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
await mkdir('test-results',{recursive:true});
const profile=await mkdtemp(path.resolve('test-results/chat-live-'));
const app=await _electron.launch({executablePath:path.resolve('.desktop-build/Shorts Factory/Shorts Factory.exe'),env:{...process.env,SHORTS_FACTORY_PROFILE:profile}});
const wait=async(check,message,timeout=45000)=>{const end=Date.now()+timeout;do{if(await check())return;await new Promise(resolve=>setTimeout(resolve,250));}while(Date.now()<end);throw new Error(message);};
try{
 const page=await app.firstWindow();await page.getByRole('button',{name:'Open watch streams',exact:true}).click();
 for(const channel of ['riotgames','sodapoppin']){
  await page.getByRole('button',{name:'Add stream',exact:true}).click();
  await page.getByLabel('Twitch username or link',{exact:true}).fill('https://www.twitch.tv/'+channel);
  await page.getByLabel('Display name (optional)',{exact:true}).fill(channel);
  await page.getByRole('button',{name:'Save stream',exact:true}).click();
  await page.getByRole('article',{name:channel,exact:true}).waitFor();
 }
 for(const channel of ['riotgames','sodapoppin']){
  await page.getByRole('article',{name:channel,exact:true}).getByRole('button',{name:'Watch',exact:true}).click();
  await wait(async()=>{const sessions=await page.evaluate(()=>window.shortsFactory.getChatSessions());return sessions.some(session=>session.channel===channel && session.status==='connected' && session.received>0);},'Watch must start chat without a separate analysis action');
  await page.getByRole('region',{name:'Chat messages for '+channel,exact:true}).locator('.chat-message').first().waitFor();
  if(channel === 'riotgames')await page.getByRole('button',{name:'← All streams',exact:true}).click();
 }
 const first=await page.evaluate(()=>window.shortsFactory.getChatSessions());
 await new Promise(resolve=>setTimeout(resolve,6000));
 const sessions=await page.evaluate(()=>window.shortsFactory.getChatSessions());
 assert.equal(sessions.length,2);assert.ok(sessions.every(session=>session.status==='connected' && session.received>0));
 assert.ok(sessions.some(session=>session.received>(first.find(old=>old.channel===session.channel)?.received ?? 0)),'Chat must continue updating after the first message');
 console.log('Two updating chats:',JSON.stringify(sessions.map(session=>({channel:session.channel,received:session.received,rate:session.reading.messages_per_minute}))));
 const childState=()=>app.evaluate(({BrowserWindow})=>{const main=BrowserWindow.getAllWindows()[0],view=main.contentView.children.find(view=>view.webContents && view.webContents!==main.webContents);return view?{bounds:view.getBounds(),visible:view.getVisible(),fullscreen:main.isFullScreen(),size:main.getContentSize(),node:view.webContents.getLastWebPreferences().nodeIntegration,preload:!!view.webContents.getLastWebPreferences().preload}:null;});
 const inPlayer=async code=>app.evaluate(async({BrowserWindow},code)=>{const main=BrowserWindow.getAllWindows()[0],view=main.contentView.children.find(view=>view.webContents && view.webContents!==main.webContents),frame=view?.webContents.mainFrame.frames.find(frame=>frame.url.startsWith('https://player.twitch.tv'));return frame?frame.executeJavaScript(code):null;},code);
 await wait(async()=>await inPlayer('!!document.querySelector("video")'),'Official player must load');
 const state=await childState();assert.equal(state.visible,true);assert.equal(state.node,false);assert.equal(state.preload,false);
 await app.evaluate(({shell})=>{globalThis.__playerLinks=[];shell.openExternal=async url=>{globalThis.__playerLinks.push(url);};});
 const clickPlayer=async selector=>{
  const viewerPage=app.context().pages().find(candidate=>candidate.url().startsWith('http://localhost:'));
  assert.ok(viewerPage,'The embedded player needs a browser input target');
  const frame=viewerPage.frames().find(candidate=>candidate.url().startsWith('https://player.twitch.tv'));
  assert.ok(frame,'The Twitch frame must exist');
  await frame.locator(selector).click({timeout:15000});
 };
 console.log('Input targets:',app.context().pages().map(candidate=>new URL(candidate.url()).hostname));
 console.log('Player controls:',await inPlayer(`Array.from(document.querySelectorAll('button,a')).map(element=>({target:element.getAttribute('data-a-target'),label:element.getAttribute('aria-label')})).filter(item=>/fullscreen|twitch-logo/i.test(item.target || ''))`));
 console.log('Before play:',await inPlayer('(()=>{const v=document.querySelector("video");return {paused:v?.paused,time:v?.currentTime,ready:v?.readyState};})()'));
 if(await inPlayer('document.querySelector("video")?.paused'))await clickPlayer('[data-a-target="player-play-pause-button"]');
 await wait(async()=>await inPlayer('(()=>{const video=document.querySelector("video");return !!video && !video.paused && video.readyState>=2 && video.currentTime>0;})()'),'Playback must start from a real click');
 await page.getByRole('button',{name:'Full screen',exact:true}).click();
 await wait(async()=>{const state=await childState();return state?.fullscreen && state.bounds.width===state.size[0] && state.bounds.height===state.size[1];},'App fullscreen must fill the window',10000);
 const escape=()=>app.evaluate(({BrowserWindow})=>{const main=BrowserWindow.getAllWindows()[0],view=main.contentView.children.find(view=>view.webContents && view.webContents!==main.webContents);view.webContents.focus();view.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});view.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});});
 await escape();await wait(async()=>!(await childState())?.fullscreen,'Escape must exit fullscreen',10000);
 await clickPlayer('[data-a-target="player-fullscreen-button"]');
 await wait(async()=>!!(await childState())?.fullscreen,'Twitch fullscreen control must work',10000);
 await escape();await wait(async()=>!(await childState())?.fullscreen,'Escape must restore the player',10000);
 console.log('Twitch buttons:',await inPlayer(`Array.from(document.querySelectorAll('button')).map(element=>({target:element.getAttribute('data-a-target'),label:element.getAttribute('aria-label'),test:element.getAttribute('data-test-selector'),text:element.innerText})).filter(item=>/twitch|watch/i.test([item.target,item.label,item.test,item.text].join(' ')))`));
 const viewerPage=app.context().pages().find(candidate=>candidate.url().startsWith('http://localhost:'));
 const playerFrame=viewerPage.frames().find(candidate=>candidate.url().startsWith('https://player.twitch.tv'));
 await playerFrame.getByRole('button',{name:/twitch/i}).first().click({timeout:10000});
 await wait(()=>app.evaluate(()=>globalThis.__playerLinks.some(url=>new URL(url).hostname.endsWith('twitch.tv'))),'Twitch logo must open a Twitch URL',10000);
 await page.getByRole('button',{name:'Stop clip detection',exact:true}).click();
 await page.getByRole('button',{name:'Start clip detection',exact:true}).waitFor();
 await page.getByRole('button',{name:'Start clip detection',exact:true}).click();
 await wait(async()=>{const sessions=await page.evaluate(()=>window.shortsFactory.getChatSessions());return sessions.some(session=>session.channel==='sodapoppin' && session.received>0 && session.status==='connected');},'Resume must restore chat');
 await page.getByRole('button',{name:'Feedback',exact:true}).dispatchEvent('click');
 await wait(async()=>!(await childState())?.visible,'Player must not cover dialogs',10000);
 await page.getByRole('button',{name:'Close feedback',exact:true}).dispatchEvent('click');
 await page.getByRole('button',{name:'Home',exact:true}).click();
 await wait(async()=>!(await childState()),'Home must close the video view',10000);
 await page.screenshot({path:'test-results/home-desktop.png'});
 console.log('Live checks passed: watch starts chat, messages update, playback, both fullscreen controls, Escape, Twitch link, pause/resume and navigation.');
}finally{await app.close();}
