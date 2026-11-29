// Talks to the running Shorts Factory app for the /weekly-shorts skill, through the app's own window bridge
// (window.shortsFactory, the same calls the buttons use). Needs the app started with a local debug port: `restart`.
//
//   node scripts/weekly/app.mjs restart              close the app normally (it saves), start it again with a debug port
//   node scripts/weekly/app.mjs status               platforms connected, posting schedule, upcoming slots, render line
//   node scripts/weekly/app.mjs call "<js>"         run one expression in the app window, e.g. "window.shortsFactory.getShorts()"
//   node scripts/weekly/app.mjs wait-rendered <ids>  wait until these Shorts finished rendering in the app
//   node scripts/weekly/app.mjs use <plan.json>      APP KEEPS RUNNING: each styled video becomes its Short's newest render
//                                                    (useShortRender, 0.67.0+), title/description/tags from the plan; status review
//   node scripts/weekly/app.mjs put <plan.json>      FALLBACK for apps older than 0.67.0 only. APP MUST BE CLOSED: same as use,
//                                                    by editing shorts.sqlite directly (backup first)
//   node scripts/weekly/app.mjs stop                 close the app normally and wait until it is gone
//   node scripts/weekly/app.mjs log [n] [word…]      the app's activity log (0.72+), newest last: what ran, how long, why it failed.
//                                                    Words filter (all must match), e.g. "log 50 fail", "log render aed49cd2",
//                                                    "log warn" (warnings and errors). Works while the app is closed.
//
// Never writes shorts.sqlite while the app runs (the app keeps Shorts in memory and would overwrite the change).
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {copyFileSync,readFileSync,existsSync,statSync} from 'node:fs';
import {execFileSync,spawn} from 'node:child_process';
import path from 'node:path';
import {addCampaignTags} from './campaign.mjs';

const APP=path.join(process.env.APPDATA,'Shorts Factory'),SH=path.join(APP,'shorts');
const EXE=path.join(process.env.LOCALAPPDATA,'Programs','shorts-factory','Shorts Factory.exe');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const running=()=>execFileSync('tasklist',['/FI','IMAGENAME eq Shorts Factory.exe','/NH'],{encoding:'utf8'}).includes('Shorts Factory.exe');

async function port(){
  const file=path.join(APP,'DevToolsActivePort');
  if(!existsSync(file))throw new Error('The app has no debug port. Run: node scripts/weekly/app.mjs restart');
  const p=readFileSync(file,'utf8').split(/\r?\n/)[0];
  try{const list=await (await fetch(`http://127.0.0.1:${p}/json/list`)).json();return {p,list};}
  catch{throw new Error('The app is not reachable on its debug port. Run: node scripts/weekly/app.mjs restart');}
}
export async function call(expr){
  const {list}=await port(),page=list.find(t=>t.type==='page'&&!t.url.startsWith('devtools'));
  if(!page)throw new Error('No app window found.');
  const ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
  ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression:`(async()=>JSON.stringify(await (${expr})))()`,awaitPromise:true,returnByValue:true}}));
  const msg=await new Promise(r=>ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id===1)r(m);});ws.close();
  if(msg.result?.exceptionDetails)throw new Error(msg.result.exceptionDetails.exception?.description??JSON.stringify(msg.result.exceptionDetails).slice(0,600));
  const v=msg.result?.result?.value;return v===undefined?undefined:JSON.parse(v);
}
async function stop(){
  if(!running())return;
  execFileSync('taskkill',['/IM','Shorts Factory.exe'],{stdio:'ignore'});// a normal close: the app saves edits first
  for(let i=0;i<120&&running();i++)await sleep(1000);
  if(running())throw new Error('The app did not close within 2 minutes (maybe a dialog is open). Close it by hand.');
}
async function restart(){
  await stop();
  const before=existsSync(path.join(APP,'DevToolsActivePort'))?statSync(path.join(APP,'DevToolsActivePort')).mtimeMs:0;
  // the fixed local port other Claude chats also use for the app (9229), reachable from this PC only
  spawn(EXE,['--remote-debugging-port=9229','--remote-debugging-address=127.0.0.1'],{detached:true,stdio:'ignore'}).unref();
  for(let i=0;i<90;i++){await sleep(1000);try{if(statSync(path.join(APP,'DevToolsActivePort')).mtimeMs>before){await port();await sleep(3000);console.log('app restarted with a debug port');return;}}catch{}}
  throw new Error('The app started but did not open its debug port.');
}
// The app copies each video in itself, so captures keep running and nothing waits on a close dialog.
async function use(planfile){
  if(!await call("typeof window.shortsFactory.useShortRender==='function'"))throw new Error('This app version has no useShortRender (older than 0.67.0). Update the app, or use: stop, put, restart.');
  for(const plan of JSON.parse(readFileSync(planfile,'utf8'))){
    const file=path.resolve(plan.out,`${plan.short.slice(0,8)}.mp4`);if(!existsSync(file)){console.log('missing',plan.short.slice(0,8));continue;}
    const details={...(plan.title?{title:plan.title}:{}),...(plan.description?{description:addCampaignTags(plan.description)}:{}),...(plan.tags?{tags:plan.tags}:{})};
    const r=await call(`window.shortsFactory.useShortRender(${JSON.stringify(plan.short)},${JSON.stringify(file)},${JSON.stringify(details)})`);
    console.log(r?.ok?'used':'skipped',plan.short.slice(0,8),r?.ok?(plan.title??''):r?.message);
  }
}
function put(planfile){
  if(running())throw new Error('Close the app first (node scripts/weekly/app.mjs stop).');
  const db=new DatabaseSync(path.join(SH,'shorts.sqlite'));
  const backup=path.join(SH,`shorts-backup-${new Date().toISOString().replace(/[:.]/g,'-')}.sqlite`);
  db.exec(`VACUUM INTO '${backup.replace(/'/g,"''")}'`);console.log('backup',backup);
  for(const plan of JSON.parse(readFileSync(planfile,'utf8'))){
    const file=path.resolve(plan.out,`${plan.short.slice(0,8)}.mp4`);if(!existsSync(file)){console.log('missing',plan.short.slice(0,8));continue;}
    const row=db.prepare('SELECT id,data FROM projects WHERE id LIKE ?').get(plan.short.slice(0,8)+'%');const p=JSON.parse(row.data);
    if(p.upload?.video_id||p.uploaded_at||!['review','ready','prepared','editing'].includes(p.status)){console.log('skipped (uploaded or busy)',p.id.slice(0,8),p.status);continue;}
    const version=randomUUID(),dest=path.join(SH,p.id,`${version}.mp4`);copyFileSync(file,dest);
    const hash=createHash('sha256').update(readFileSync(dest)).digest('hex');
    const details={...(plan.title?{title:plan.title}:{}),...(plan.description?{description:addCampaignTags(plan.description)}:{}),...(plan.tags?{tags:plan.tags}:{})};
    Object.assign(p,details,{render_version:version,render_hash:hash,render_url:`studio-shorts://render/${p.id}/${version}`,render_revision:p.revision,
      status:'review',message:'Weekly batch in the approved style. Checked by Claude; approve to schedule.',updated_at:new Date().toISOString()});
    delete p.approved_hash;delete p.approved_revision;delete p.approved_at;
    db.prepare('UPDATE projects SET data=? WHERE id=?').run(JSON.stringify(p),p.id);console.log('put in',p.id.slice(0,8),p.title);
  }
  db.close();
}
// Reads <userData>/logs/activity.jsonl (and the previous file) written by desktop/activity-log.ts.
function showLog(args){
  const n=/^\d+$/.test(args[0]??'')?Number(args.shift()):40,words=args.map(w=>w.toLowerCase());
  const dir=path.join(process.env.APPDATA??'','Shorts Factory','logs');
  const lines=['activity.1.jsonl','activity.jsonl'].flatMap(f=>{try{return readFileSync(path.join(dir,f),'utf8').trim().split('\n');}catch{return [];}}).filter(Boolean);
  if(!lines.length){console.log(`No activity log yet in ${dir} (app 0.72 or newer writes it).`);return;}
  const pick=lines.filter(l=>{const t=l.toLowerCase();return words.every(w=>w==='warn'?/"level":"(warn|error)"/.test(t):t.includes(w));}).slice(-n);
  for(const l of pick){try{const {at,level,area,what,...rest}=JSON.parse(l);console.log(`${new Date(at).toLocaleString('en-GB')} ${level==='info'?'':level.toUpperCase()+' '}${area} ${what} ${JSON.stringify(rest)}`);}catch{console.log(l);}}
}
const [cmd,...args]=process.argv.slice(2);
try{
  if(cmd==='log')showLog(args);
  else if(cmd==='restart')await restart();
  else if(cmd==='stop')await stop();
  else if(cmd==='call')console.log(JSON.stringify(await call(args.join(' ')),null,1));
  else if(cmd==='use')await use(args[0]);
  else if(cmd==='put')put(args[0]);
  else if(cmd==='status'){// which platforms are ready, the schedule, and what is rendering
    const s=await call('window.shortsFactory.getShorts()');
    console.log(JSON.stringify({youtube:{connected:s.youtube?.connected,message:s.youtube?.message},
      facebook_instagram:{connected:s.meta?.connected,page:s.meta?.page,instagram:s.meta?.instagram,posting_on:s.posting?.meta?.on,facebook:s.posting?.meta?.facebook,ig:s.posting?.meta?.instagram},
      tiktok:{connected:false,message:'No TikTok upload in the app: post by hand from TikTok Studio.'},
      schedule:s.posting?.plan,upcoming:(s.posting?.upcoming??[]).map(u=>`${u.at} ${u.state} ${u.id.slice(0,8)} ${u.title}`),
      rendering:s.render_queue?.current?.title,waiting_to_render:s.render_queue?.waiting?.length??0},null,1));
  }
  else if(cmd==='wait-rendered'){
    for(;;){const list=await call('window.shortsFactory.getShorts()'),items=(list.projects??[]).filter(s=>args.some(a=>s.id.startsWith(a)));
      const busy=items.filter(s=>!['review','ready','uploaded','error'].includes(s.status));
      console.log(new Date().toTimeString().slice(0,8),items.map(s=>`${s.id.slice(0,8)} ${s.status}`).join(', '));
      if(items.length&&!busy.length)break;await sleep(20000);}
  }
  else{console.log(readFileSync(new URL(import.meta.url),'utf8').split('\n').filter(l=>l.startsWith('//')).join('\n'));process.exitCode=1;}
}catch(e){console.error(e.message);process.exitCode=1;}
