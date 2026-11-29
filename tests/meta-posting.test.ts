// Facebook page and Instagram Reels. A stand-in for Meta's API answers every request; nothing leaves the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { MetaAccount, metaCaption, facebookReel, instagramPrepare, instagramState, instagramPublish } from '../desktop/meta-posting.js';
import { ShortsService, type MetaPoster } from '../desktop/shorts-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import type { ShortSettings } from '../packages/contracts/src/shorts.js';

const plain={isEncryptionAvailable:()=>true,encryptString:(v:string)=>Buffer.from(v),decryptString:(b:Buffer)=>b.toString()};
const endpoints={graph:'https://graph.test/v27.0',rupload:'https://rupload.test',dialog:'https://www.test/dialog'};
type Call={method:string;url:URL;body:URLSearchParams;headers:Record<string,string>};
function standIn(answer:(c:Call)=>unknown){
  const calls:Call[]=[];
  const fetch=(async(input:URL|string,init?:RequestInit)=>{const c={method:init?.method??'GET',url:new URL(String(input)),body:new URLSearchParams(typeof init?.body==='string'?init.body:''),headers:(init?.headers??{}) as Record<string,string>};calls.push(c);const v=answer(c);if(v instanceof Response)return v;return new Response(JSON.stringify(v),{status:200,headers:{'Content-Type':'application/json'}});}) as typeof globalThis.fetch;
  return {calls,fetch};
}
const pages={data:[{id:'111',name:'Other page',access_token:'PX',instagram_business_account:{id:'900',username:'someoneelse'}},{id:'222',name:'My Channel',access_token:'PAGE',instagram_business_account:{id:'333',username:'mychannel'}}]};

test('connect: only the page linked to @mychannel is kept, with its page key; a sign-in without it is refused',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'sf-meta-'));
  try{
    const {calls,fetch}=standIn(c=>c.url.pathname.endsWith('/me/accounts')?pages:c.url.pathname.endsWith('/222')?{id:'222',name:'My Channel'}:c.url.pathname.endsWith('/debug_token')?{data:{expires_at:0}}:{});
    const a=new MetaAccount({directory,encryption:plain,fetch,endpoints});
    assert.throws(()=>a.loginUrl({app_id:'abc',config_id:'1'}),/App ID/);
    let opened='';
    await a.connect({app_id:'123456',config_id:'987654'},async url=>{opened=url;return 'https://www.facebook.com/connect/login_success.html#access_token=USER&expires_in=0';});
    assert.match(opened,/client_id=123456/);assert.match(opened,/config_id=987654/);assert.match(opened,/response_type=token/);
    assert.equal(calls[0].url.searchParams.get('access_token'),'USER');
    const st=await a.status();assert.equal(st.connected,true);assert.equal(st.page,'My Channel');assert.equal(st.instagram,'mychannel');
    const s=await a.account();assert.equal(s.page_token,'PAGE');assert.equal(s.ig_id,'333');
    // A sign-in that did not tick the page is refused, and nothing is kept.
    const b=new MetaAccount({directory:path.join(directory,'b'),encryption:plain,fetch:standIn(()=>({data:[pages.data[0]]})).fetch,endpoints});
    await assert.rejects(b.connect({app_id:'123456',config_id:'987654'},async()=>'https://www.facebook.com/connect/login_success.html#access_token=USER'),/mychannel/);
    assert.equal((await b.status()).connected,false);
    await assert.rejects(b.connect({app_id:'123456',config_id:'987654'},async()=>'https://www.facebook.com/connect/login_success.html#error=access_denied&error_reason=user_denied'),/cancelled/);
    // An ended key disconnects, so the owner sees it.
    const ended=new MetaAccount({directory,encryption:plain,fetch:standIn(()=>new Response(JSON.stringify({error:{code:190,message:'expired'}}),{status:400})).fetch,endpoints});
    await assert.rejects(instagramState(ended,'555'),/ended/);assert.equal((await ended.status()).connected,false);
  }finally{await rm(directory,{recursive:true,force:true});}
});

test('Facebook Reel: start, upload the file bytes, then schedule at the slot; Instagram: container, upload, status, publish',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'sf-meta-'));
  try{
    const file=path.join(directory,'v.mp4');await writeFile(file,Buffer.from('synthetic video bytes'));
    const {calls,fetch}=standIn(c=>c.url.host==='rupload.test'?{success:true}:c.url.pathname.endsWith('/video_reels')?(c.body.get('upload_phase')==='start'?{video_id:'44444'}:{success:true}):c.url.pathname.endsWith('/333/media')?{id:'77777'}:c.url.pathname.endsWith('/77777')?{status_code:'FINISHED'}:c.url.pathname.endsWith('/media_publish')?{id:'88888'}:{});
    const a=new MetaAccount({directory,encryption:plain,fetch,endpoints});
    await writeFile(path.join(directory,'meta-access.bin'),JSON.stringify({app_id:'1',page_id:'222',page_name:'My Channel',page_token:'PAGE',ig_id:'333',ig_username:'mychannel'}));
    const at=new Date(Date.now()+60*60000).toISOString(),seen:string[]=[];
    const id=await facebookReel(a,{file,bytes:21,caption:'Hello',title:'T',at},{started:v=>seen.push('started '+v),finishing:()=>seen.push('finishing')});
    assert.equal(id,'44444');assert.deepEqual(seen,['started 44444','finishing']);
    const up=calls.find(c=>c.url.host==='rupload.test')!;assert.equal(up.url.pathname,'/video-upload/v27.0/44444');assert.equal(up.headers.Authorization,'OAuth PAGE');assert.equal(up.headers.file_size,'21');
    const fin=calls.find(c=>c.body.get('upload_phase')==='finish')!;assert.equal(fin.body.get('video_state'),'SCHEDULED');assert.equal(fin.body.get('scheduled_publish_time'),String(Math.floor(Date.parse(at)/1000)));assert.equal(fin.body.get('description'),'Hello');
    await assert.rejects(facebookReel(a,{file,bytes:21,caption:'x',title:'T',at:new Date(Date.now()+5*60000).toISOString()},{started(){},finishing(){}}),/10 minutes/);
    const container=await instagramPrepare(a,{file,bytes:21,caption:'Hi',title:'T'},()=>{});assert.equal(container,'77777');
    const media=calls.find(c=>c.url.pathname.endsWith('/333/media'))!;assert.equal(media.body.get('media_type'),'REELS');assert.equal(media.body.get('upload_type'),'resumable');
    assert.ok(calls.some(c=>c.url.pathname==='/ig-api-upload/v27.0/77777'));
    assert.equal(await instagramState(a,container),'FINISHED');assert.equal(await instagramPublish(a,container),'88888');
  }finally{await rm(directory,{recursive:true,force:true});}
});

test('caption: YouTube words swapped for Reels ones, at most 30 hashtags',()=>{
  const c=metaCaption('Kai wins','“Let’s go.” Kai wins.\n\nClip from Kai Cenat on Twitch: https://www.twitch.tv/kaicenat\n\nSubscribe for more clips.\n\n#Shorts #KaiCenat #GTA6');
  assert.equal(c,'Kai wins\n\n“Let’s go.” Kai wins.\n\nClip from Kai Cenat on Twitch: https://www.twitch.tv/kaicenat\n\nFollow for more clips.\n\n#Reels #KaiCenat #GTA6');
  assert.equal((metaCaption('t',Array.from({length:40},(_,i)=>`#t${i}`).join(' ')).match(/#/g)??[]).length,30);
});

test('the schedule: Facebook is scheduled ahead, Instagram is sent 20 minutes before and posted at the slot; changed, left-out and unanswered posts are not sent',async()=>{
  const settings:ShortSettings={start:0,end:10,layout:'fit',crop_x:.5,watermark:'',captions_on:true,font_size:76,caption_y:.78,platform:'youtube'};
  const directory=await mkdtemp(path.join(tmpdir(),'sf-social-')),bytes=Buffer.from('approved synthetic render'),hash=createHash('sha256').update(bytes).digest('hex');
  const short=(title:string,at:number)=>{const id=randomUUID(),version=randomUUID();return {id,version,row:{id,source:{kind:'video',id:randomUUID()},title,description:'Line.\n\nSubscribe for more clips.\n\n#Shorts #GTA6',created_at:'2026-11-19T00:00:00Z',updated_at:'2026-11-19T00:00:00Z',duration:20,source_url:'x',settings,captions:[],revision:2,status:'uploaded',message:'',render_version:version,render_hash:hash,render_revision:2,approved_hash:hash,approved_revision:2,approved_at:'2026-11-19T00:00:00Z',upload:{state:'done',hash,revision:2,visibility:'private',sent:1,total:1,message:'',started_at:'2026-11-19T00:00:00Z',video_id:'yt1',publish_at:new Date(at).toISOString()}}};};
  const far=short('In two hours',Date.now()+2*3600e3),soon=short('In ten minutes',Date.now()+10*60000),byHand=short('Posted by hand',Date.now()+3*3600e3);
  const db=new DatabaseSync(path.join(directory,'shorts.sqlite'));db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  for(const s of [far,soon,byHand]){db.prepare('INSERT INTO projects VALUES (?,?)').run(s.id,JSON.stringify(s.row));await mkdir(path.join(directory,s.id));await writeFile(path.join(directory,s.id,`${s.version}.mp4`),bytes);}
  db.close();
  const s=new ShortsService({directory,tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){},source:async()=>({}) as never});
  const log:string[]=[];let publishFails=false;
  const poster:MetaPoster={caption:metaCaption,
    facebook:async(job,h)=>{log.push(`fb ${job.at?'scheduled':'now'} ${job.caption.includes('Follow for more')}`);h.started('f1');h.finishing();return 'f1';},
    prepare:async(_job,started)=>{log.push('ig prepare');started('c1');return 'c1';},
    state:async()=>'FINISHED',
    publish:async()=>{log.push('ig publish');if(publishFails)throw Object.assign(new Error('no answer'),{noAnswer:true});return 'i1';}};
  try{
    await s.socialTick(poster);assert.equal(log.length,0,'off: nothing is sent');
    s.setMetaPlan({on:true,facebook:true,instagram:true});
    s.skipSocial(byHand.id);
    for(let i=0;i<6;i++)await s.socialTick(poster);
    const get=(id:string)=>s.snapshot().projects.find(p=>p.id===id)!;
    assert.equal(get(far.id).social?.facebook?.state,'scheduled','two hours ahead: scheduled on Facebook');
    assert.equal(get(far.id).social?.instagram,undefined,'Instagram waits until 20 minutes before');
    assert.equal(get(soon.id).social?.instagram?.state,'preparing','ten minutes ahead: Instagram has the video');
    assert.equal(get(soon.id).social?.facebook,undefined,'too close to schedule on Facebook: it waits for the slot');
    assert.equal(get(byHand.id).social?.facebook?.state,'skipped');assert.ok(!log.includes('ig publish'),'nothing is posted before its time');
    assert.deepEqual(log.filter(l=>l.startsWith('fb')),['fb scheduled true'],'only one Facebook post, with the Reels caption');
    // The slot comes: Instagram posts and Facebook goes up now.
    const p=(s as unknown as {projects:Map<string,{upload:{publish_at:string}}>}).projects.get(soon.id)!;p.upload.publish_at=new Date(Date.now()-1000).toISOString();
    publishFails=true;await s.socialTick(poster);
    assert.equal(get(soon.id).social?.instagram?.state,'unknown','no answer when posting: unknown, and not posted again');
    const before=log.length;for(let i=0;i<4;i++)await s.socialTick(poster);
    assert.ok(!log.slice(before).includes('ig publish'));assert.ok(log.slice(before).includes('fb now true'),'Facebook goes up at the slot');
    // A video changed after approval is never sent.
    const changed=short('Changed',Date.now()+3600e3);changed.row.render_hash='other';
    assert.equal((s as unknown as {socialDue(p:unknown):unknown}).socialDue(changed.row),undefined);
  }finally{s.close();await rm(directory,{recursive:true,force:true});}
});
