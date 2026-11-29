// Windows package only. Synthetic profile, no sign-in, no uploads; closes only the app it launches.
import {_electron} from '@playwright/test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {ID,clip,seedCapture,seedShort} from './fixtures.js';
await mkdir('artifacts',{recursive:true});const profile=await mkdtemp(path.resolve('artifacts/review-0231-ui-'));
const caps=path.join(profile,'captures'),shortDir=path.join(profile,'shorts');await seedCapture(caps);await seedShort(shortDir,{status:'editing'});
const second='33333333-3333-4333-8333-333333333333';
let db=new DatabaseSync(path.join(shortDir,'shorts.sqlite'));const p=JSON.parse(String(db.prepare('SELECT data FROM projects').get()!.data));db.prepare('INSERT INTO projects VALUES(?,?)').run(second,JSON.stringify({...p,id:second,title:'Second'}));db.close();
db=new DatabaseSync(path.join(caps,'captures.sqlite'));
for(let n=0;n<500;n++){const id=`${n.toString(16).padStart(8,'0')}-4444-4444-8444-444444444444`;db.prepare('INSERT INTO candidates VALUES(?,?)').run(id,JSON.stringify({...clip,id,title:`Synthetic ${n}`,original_url:undefined,insight:{version:1,speech_score:20,kind:'discussion'}}));}db.close();
const launch=()=>_electron.launch({executablePath:path.resolve('.desktop-build/Shorts Factory/Shorts Factory.exe'),env:{...process.env,SHORTS_FACTORY_PROFILE:profile,SHORTS_FACTORY_YOUTUBE_TEST:'',NODE_OPTIONS:'',NODE_PATH:''}});
let app=await launch();
try{
 let page=await app.firstWindow();await page.getByRole('button',{name:'Open library',exact:true}).click();await page.getByRole('button',{name:'Clips',exact:true}).click();
 const list=page.getByRole('region',{name:'Clip list',exact:true});await list.waitFor();assert.equal(await list.getByRole('button').count(),501);console.log('PASS packaged list renders 501 synthetic rows');
 await page.getByLabel('Search clips',{exact:true}).fill('Synthetic 49');assert.equal(await list.getByRole('button').count(),11);
 await page.getByRole('button',{name:'Set game for these 11…',exact:true}).click();await page.getByLabel('Game for listed clips',{exact:true}).fill('Synthetic game');await page.getByRole('button',{name:'Set for 11 clips',exact:true}).click();
 const poll=async(fn:()=>Promise<boolean>)=>{for(let n=0;!await fn();n++){assert.ok(n<150,'poll timeout');await page.waitForTimeout(100);}};
 await poll(async()=>await page.evaluate(async()=> (await (window as any).shortsFactory.getCaptures()).candidates.filter((c:any)=>c.game==='Synthetic game').length===11));
 const at=Date.now();await page.getByRole('button',{name:'Archive these 11',exact:true}).click();await poll(async()=>await page.evaluate(async()=> (await (window as any).shortsFactory.getCaptures()).candidates.filter((c:any)=>c.review==='archived').length===11));console.log('PASS packaged filtered game/archive 11 of 501; archive ms',Date.now()-at);
 await page.getByLabel('Clip status',{exact:true}).selectOption('archived');await page.getByRole('button',{name:'Unarchive these 11',exact:true}).click();await poll(async()=>await page.evaluate(async()=> (await (window as any).shortsFactory.getCaptures()).candidates.every((c:any)=>c.review!=='archived')));
 await page.getByLabel('Clip status',{exact:true}).selectOption('all');await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});});await page.getByRole('button',{name:'Delete these 11…',exact:true}).click();await poll(async()=>await page.evaluate(async()=> (await (window as any).shortsFactory.getCaptures()).candidates.length===490));console.log('PASS packaged filtered delete and unarchive');
 await page.getByLabel('Search clips',{exact:true}).fill('');await page.getByRole('button',{name:/^Dismiss \d+ low-rated$/}).click();await page.getByRole('button',{name:'Dismiss them',exact:true}).click();await poll(async()=>await page.evaluate(async()=> (await (window as any).shortsFactory.getCaptures()).candidates.filter((c:any)=>c.review==='dismissed').length===489));console.log('PASS packaged dismiss low-rated 489');
 await page.getByRole('button',{name:'Shorts',exact:true}).click();await page.getByRole('button',{name:'All',exact:true}).click();await page.getByRole('button',{name:'Open Short: Original',exact:true}).click();await page.getByRole('button',{name:'Upload details',exact:true}).click();
 await page.getByLabel('Short title',{exact:true}).fill('Quick switch saved');await page.getByRole('button',{name:'Open Short: Second',exact:true}).click();await poll(async()=>await page.evaluate(async(id)=> (await (window as any).shortsFactory.getShorts()).projects.find((p:any)=>p.id===id).title==='Quick switch saved',ID));console.log('PASS quick switch saves first project');
 await page.getByRole('button',{name:'Open Short: Quick switch saved',exact:true}).click();await page.getByRole('button',{name:'Upload details',exact:true}).click();
 await page.getByLabel('Short title',{exact:true}).fill('Lost on native close');const closeStart=Date.now();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());await app.close();
 db=new DatabaseSync(path.join(shortDir,'shorts.sqlite'));const saved=JSON.parse(String(db.prepare('SELECT data FROM projects WHERE id=?').get(ID)!.data)).title;db.close();assert.equal(saved,'Quick switch saved');console.log('BUG native close before debounce loses title; elapsed ms',Date.now()-closeStart);
 app=await launch();page=await app.firstWindow();await page.getByRole('button',{name:'Shorts',exact:true}).click();await page.getByRole('button',{name:'All',exact:true}).click();await page.getByRole('button',{name:'Open Short: Quick switch saved',exact:true}).waitFor();console.log('CONFIRMED lost edit after packaged restart');
 const rejected=await page.evaluate(async()=>{let n=0;for(const url of ['studio-capture://candidate/../../Windows/win.ini','studio-shorts://render/../../Windows/win.ini','studio-media://library/../../Windows/win.ini']){try{const r=await fetch(url);if(!r.ok)n++;}catch{n++;}}return n;});assert.equal(rejected,3);console.log('PASS three protocol traversal requests rejected');
 await writeFile(path.join(profile,'review-result.json'),JSON.stringify({platform:process.platform,rows:501,quickSwitch:true,nativeCloseLostEdit:true,protocolTraversalRejected:3}));
}finally{await app.close().catch(()=>{});}
