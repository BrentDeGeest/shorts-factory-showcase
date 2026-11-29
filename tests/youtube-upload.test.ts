import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { YouTubeAccount, uploadVideo, confirmVideo, uploadVisibility, UploadError, type Endpoints } from '../desktop/youtube-upload.js';
import { ShortsService, videoIdFrom, type Uploader } from '../desktop/shorts-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';

// A local stand-in for Google and YouTube. Nothing in these tests leaves this PC.
const CHANNEL='UCtestchannel000000000000';
type Fake={endpoints:Endpoints;close():Promise<void>;state:{channel:string;inits:any[];received:Buffer;fail503:number;drop:boolean;expire:boolean;privacy?:string;refreshes:number;reject401:number;quota:boolean;tokenError?:string;verifier?:string;challenge?:string}};
async function fake():Promise<Fake> {
  const state:Fake['state']={channel:CHANNEL,inits:[],received:Buffer.alloc(0),fail503:0,drop:false,expire:false,refreshes:0,reject401:0,quota:false};
  let total=0;
  const body=(request:IncomingMessage)=>new Promise<Buffer>(resolve=>{const parts:Buffer[]=[];request.on('data',d=>parts.push(d));request.on('end',()=>resolve(Buffer.concat(parts)));});
  const json=(response:ServerResponse,status:number,value:unknown,headers:Record<string,string>={})=>response.writeHead(status,{'Content-Type':'application/json',...headers}).end(JSON.stringify(value));
  const server=createServer(async(request,response)=>{
    const url=new URL(request.url!,'http://127.0.0.1'),data=await body(request);
    if(url.pathname==='/token') {
      const form=new URLSearchParams(data.toString());
      if(state.tokenError)return json(response,400,{error:state.tokenError});
      if(form.get('grant_type')==='authorization_code'){state.verifier=form.get('code_verifier')??'';if(form.get('code')!=='good-code'||createHash('sha256').update(state.verifier).digest('base64url')!==state.challenge)return json(response,400,{error:'invalid_grant'});return json(response,200,{scope:'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.force-ssl',access_token:'access-1',refresh_token:'refresh-1',expires_in:3600});}
      state.refreshes++;return json(response,200,{access_token:`access-${state.refreshes+1}`,expires_in:3600});
    }
    if(!/^Bearer access-\d+$/.test(request.headers.authorization??''))return json(response,401,{});
    if(state.reject401>0){state.reject401--;return json(response,401,{});}
    if(url.pathname==='/youtube/v3/channels')return json(response,200,{items:state.channel?[{id:state.channel}]:[]});
    if(url.pathname==='/youtube/v3/videos')return json(response,200,{items:[{id:url.searchParams.get('id'),status:{privacyStatus:state.privacy??state.inits.at(-1)?.status.privacyStatus,uploadStatus:'uploaded'},snippet:{channelId:state.channel}}]});
    if(url.pathname==='/upload/youtube/v3/videos'&&request.method==='POST') {
      if(state.quota)return response.writeHead(403).end('quotaExceeded');
      state.inits.push(JSON.parse(data.toString()));total=Number(request.headers['x-upload-content-length']);state.received=Buffer.alloc(0);
      return response.writeHead(200,{Location:`${base}/upload/youtube/v3/videos?upload_id=session-${state.inits.length}`}).end();
    }
    if(url.pathname==='/upload/youtube/v3/videos'&&request.method==='PUT') {
      if(state.expire)return response.writeHead(404).end();
      const range=String(request.headers['content-range']),have=()=>state.received.length?{Range:`bytes=0-${state.received.length-1}`}:{} as Record<string,string>;
      if(range===`bytes */${total}`)return state.received.length===total?json(response,200,{id:'vid_123456'}):response.writeHead(308,have()).end();
      const m=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(range)!;
      if(state.fail503>0){state.fail503--;if(state.drop)state.received=Buffer.concat([state.received.subarray(0,Number(m[1])),data]);return response.writeHead(503).end();}
      assert.equal(Number(m[1]),state.received.length,'chunks continue from the confirmed offset');
      state.received=Buffer.concat([state.received,data]);
      return state.received.length===total?json(response,201,{id:'vid_123456'}):response.writeHead(308,have()).end();
    }
    response.writeHead(404).end();
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
  return {state,endpoints:{auth:base+'/auth',token:base+'/token',api:base+'/youtube/v3',upload:base+'/upload/youtube/v3/videos'},close:()=>new Promise<void>(resolve=>{server.closeAllConnections();server.close(()=>resolve());})};
}
const encryption={isEncryptionAvailable:()=>true,encryptString:(v:string)=>Buffer.from('enc:'+Buffer.from(v).toString('base64')),decryptString:(b:Buffer)=>Buffer.from(b.toString().slice(4),'base64').toString()};
const client={client_id:'123456789012-abcdefghijklmnop.apps.googleusercontent.com',client_secret:'TEST-not-a-real-secret'};
// Plays the browser: follows the sign-in link and returns to the app's loopback address.
const browser=(f:Fake,options:{code?:string;state?:string}={})=>async(link:string)=>{
  const url=new URL(link);assert.equal(url.origin+url.pathname,f.endpoints.auth);assert.equal(url.searchParams.get('code_challenge_method'),'S256');assert.match(url.searchParams.get('redirect_uri')!,/^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(url.searchParams.get('scope'),'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.force-ssl');
  f.state.challenge=url.searchParams.get('code_challenge')!;
  const bad=await fetch(`${url.searchParams.get('redirect_uri')}/?code=stolen&state=wrong`);assert.equal(bad.status,400);
  await fetch(`${url.searchParams.get('redirect_uri')}/?code=${options.code??'good-code'}&state=${options.state??url.searchParams.get('state')}`);
};
async function connected(f:Fake,directory:string) {const account=new YouTubeAccount({directory,encryption,openExternal:browser(f),endpoints:f.endpoints,channelId:CHANNEL});await account.connect(client);return account;}

test('sign-in uses loopback PKCE, rejects a wrong state, stores only encrypted access and survives restart',async()=>{
  const f=await fake(),directory=await mkdtemp(path.join(tmpdir(),'sf-yt-'));
  try {
    const account=await connected(f,directory);assert.deepEqual(await account.status(),{connected:true,connecting:false,can_publish:true,message:'Connected to MyChannel.'},'the granted permissions are remembered');
    assert.ok(f.state.verifier&&f.state.verifier.length>=43);
    const stored=await readFile(path.join(directory,'youtube-access.bin'),'utf8');assert.equal(stored.includes('refresh-1'),false);assert.equal(stored.includes(client.client_secret),false);
    const again=new YouTubeAccount({directory,encryption,openExternal(){throw new Error('no browser');},endpoints:f.endpoints,channelId:CHANNEL});
    assert.equal((await again.status()).connected,true);assert.match(await again.token(),/^access-\d+$/);assert.equal(f.state.refreshes,1);
    await again.disconnect();assert.equal((await again.status()).connected,false);assert.deepEqual((await readdir(directory)),[]);
    for(const input of [null,{client_id:'x',client_secret:'y'},{...client,client_id:'https://evil.example/'}])await assert.rejects(again.connect(input),/Desktop app client ID/);
  }finally{await f.close();await rm(directory,{recursive:true,force:true});}
});
test('a sign-in for any other channel is refused and nothing is stored',async()=>{
  const f=await fake(),directory=await mkdtemp(path.join(tmpdir(),'sf-yt-'));
  try {
    f.state.channel='UCsomeoneelse0000000000000';
    const account=new YouTubeAccount({directory,encryption,openExternal:browser(f),endpoints:f.endpoints,channelId:CHANNEL});
    await assert.rejects(account.connect(client),/not the MyChannel channel/);assert.equal((await account.status()).connected,false);assert.deepEqual(await readdir(directory),[]);
    f.state.channel=CHANNEL;const bad=new YouTubeAccount({directory,encryption,openExternal:browser(f,{code:'wrong-code'}),endpoints:f.endpoints,channelId:CHANNEL});
    await assert.rejects(bad.connect(client),/did not accept/);
    const slow=new YouTubeAccount({directory,encryption,openExternal(){},endpoints:f.endpoints,channelId:CHANNEL,timeoutMs:50});await assert.rejects(slow.connect(client),/timed out/);
    // Later the account is switched to another channel: the pre-upload check disconnects.
    const ok=await connected(f,directory);f.state.channel='UCsomeoneelse0000000000000';await assert.rejects(ok.ready(),/not the MyChannel/);assert.equal((await ok.status()).connected,false);
  }finally{await f.close();await rm(directory,{recursive:true,force:true});}
});
test('resumable upload sends the exact bytes, never public, and recovers from dropped responses',async()=>{
  const f=await fake(),directory=await mkdtemp(path.join(tmpdir(),'sf-yt-'));
  try {
    const account=await connected(f,directory),file=path.join(directory,'video.mp4'),bytes=Buffer.alloc(262144*3+1000);for(let i=0;i<bytes.length;i++)bytes[i]=i%251;await writeFile(file,bytes);
    const sessions:string[]=[],progress:number[]=[];
    const job=(extra:object={})=>({file,bytes:bytes.length,title:'A <b>title</b>',description:'Line\n<script>',visibility:'unlisted' as const,signal:new AbortController().signal,onSession:(s:string)=>sessions.push(s),onProgress:(n:number)=>progress.push(n),chunkBytes:262144,retryMs:1,...extra});
    f.state.reject401=1;
    assert.equal(await uploadVideo(account,job()),'vid_123456');assert.ok(f.state.received.equals(bytes));
    assert.deepEqual(f.state.inits[0],{snippet:{title:'A btitle/b',description:'Line\nscript',categoryId:'20'},status:{privacyStatus:'unlisted',selfDeclaredMadeForKids:false}});
    assert.equal(sessions.length,1);assert.ok(progress.includes(262144*2));
    assert.deepEqual(await confirmVideo(account,'vid_123456','unlisted'),{privacy:'unlisted',processing:true});
    // The server stored a chunk but its answer was lost: ask for the offset, do not resend.
    f.state.fail503=1;f.state.drop=true;assert.equal(await uploadVideo(account,job({visibility:'private'})),'vid_123456');assert.ok(f.state.received.equals(bytes));assert.equal(f.state.inits[1].status.privacyStatus,'private');
    // Final chunk arrived but the answer was lost: the status query reports the finished video.
    f.state.received=bytes;assert.equal(await uploadVideo(account,job({session:sessions.at(-1)})),'vid_123456');assert.equal(f.state.inits.length,2,'no second video was created');
    f.state.expire=true;await assert.rejects(uploadVideo(account,job({session:sessions.at(-1)})),(e:UploadError)=>e.kind==='expired');f.state.expire=false;
    await assert.rejects(uploadVideo(account,job({session:'https://evil.example/upload'})),(e:UploadError)=>e.kind==='expired');
    f.state.quota=true;await assert.rejects(uploadVideo(account,job()),(e:UploadError)=>e.kind==='quota');f.state.quota=false;
    const stop=new AbortController();stop.abort();await assert.rejects(uploadVideo(account,job({signal:stop.signal})),(e:UploadError)=>e.kind==='cancelled');
    for(const value of ['public','PUBLIC',undefined,{}])assert.throws(()=>uploadVisibility(value));
    await assert.rejects(uploadVideo(account,job({visibility:'public'})),/Unlisted or Private/);
    f.state.privacy='public';await assert.rejects(confirmVideo(account,'vid_123456','unlisted'),/shows this video as public/);
    f.state.privacy=undefined;f.state.channel='UCother';await assert.rejects(confirmVideo(account,'vid_123456','private'),/not on the MyChannel channel/);
  }finally{await f.close();await rm(directory,{recursive:true,force:true});}
});

// Shorts service: only the approved render uploads, once.
const ID='11111111-1111-4111-8111-111111111111',VERSION='22222222-2222-4222-8222-222222222222';
async function readyProject(patch:object={}) {
  const directory=await mkdtemp(path.join(tmpdir(),'sf-short-'));await mkdir(path.join(directory,ID));
  const video=Buffer.from('approved render bytes'),hash=createHash('sha256').update(video).digest('hex');await writeFile(path.join(directory,ID,VERSION+'.mp4'),video);
  const settings={start:0,end:10,layout:'fit',crop_x:.5,watermark:'MyChannel',captions_on:false,font_size:56,caption_y:.78,platform:'youtube'};
  const db=new DatabaseSync(path.join(directory,'shorts.sqlite'));db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  db.prepare('INSERT INTO projects VALUES (?,?)').run(ID,JSON.stringify({id:ID,source:{kind:'clip',id:ID},title:'Quoted title',description:'Clip description',created_at:'2026-11-15T00:00:00Z',updated_at:'2026-11-15T00:00:00Z',duration:20,source_url:'x',settings,captions:[],revision:3,status:'ready',message:'',render_version:VERSION,render_revision:3,render_url:'x',render_hash:hash,approved_revision:3,approved_hash:hash,...patch}));db.close();
  const open=()=>new ShortsService({directory,tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){},source:async()=>{throw new Error('unused');}});
  return {directory,open,hash,settings};
}
const uploader=(over:Partial<Uploader>={}):Uploader&{sent:any[]}=>{const sent:any[]=[];return {sent,ready:async()=>{},send:async job=>{sent.push(job);job.onSession('http://session');job.onProgress(job.bytes,true);return 'vid_123456';},confirm:async(_id,visibility)=>({privacy:visibility,processing:false}),...over};};
test('only the approved render uploads, once, with its title and description; the saved link survives restart',async()=>{
  const {directory,open,hash,settings}=await readyProject();let service=open();
  try {
    await assert.rejects(service.upload(ID,'public',uploader()),/Unlisted or Private/);
    const up=uploader();await service.upload(ID,'unlisted',up);
    assert.equal(up.sent.length,1);assert.equal(up.sent[0].title,'Quoted title');assert.equal(up.sent[0].description,'Clip description');assert.equal(up.sent[0].visibility,'unlisted');
    let p=service.snapshot().projects[0];assert.equal(p.status,'uploaded');assert.deepEqual([p.upload?.state,p.upload?.url,p.upload?.hash,p.upload?.session],['done','https://youtu.be/vid_123456',hash,undefined]);
    await assert.rejects(service.upload(ID,'unlisted',up),/approve the current/);
    service.close();service=open();p=service.snapshot().projects[0];assert.equal(p.upload?.url,'https://youtu.be/vid_123456');
    // Editing afterwards needs a new render and approval; the old upload stays recorded as an earlier version.
    // A new title, description or tags keeps the same video: no new render, but it must be approved again,
    // and the same video is never sent to YouTube twice.
    const revision=p.revision;
    service.save(ID,{title:'New title',description:'d',tags:['Soda Poppin','<b>wow</b>','soda poppin'],settings,captions:[]});p=service.snapshot().projects[0];
    assert.equal(p.status,'review');assert.equal(p.revision,revision);assert.equal(p.approved_hash,undefined);assert.equal(p.upload?.hash,hash);assert.deepEqual(p.tags,['Soda Poppin','b wow /b']);
    await assert.rejects(service.upload(ID,'unlisted',up),/approve the current/);
    service.approve(ID);await assert.rejects(service.upload(ID,'unlisted',up),/already on YouTube/);assert.equal(up.sent.length,1);
    // Saving the same details again changes nothing and keeps the approval.
    service.save(ID,{title:'New title',description:'d',tags:['Soda Poppin','b wow /b'],settings,captions:[]});assert.equal(service.snapshot().projects[0].status,'ready');
    // Changing the picture (here: the banner) does need a new render.
    service.save(ID,{title:'New title',description:'d',settings:{...settings,watermark:'Changed'},captions:[]});p=service.snapshot().projects[0];assert.equal(p.status,'editing');assert.equal(p.revision,revision+1);
    await assert.rejects(service.upload(ID,'unlisted',up),/approve the current/);assert.equal(up.sent.length,1);
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});
test('unapproved, changed or uncertain uploads are refused; edits wait for a running upload',async()=>{
  const a=await readyProject({status:'review',approved_hash:undefined,approved_revision:undefined});let service=a.open();
  try{await assert.rejects(service.upload(ID,'unlisted',uploader()),/approve the current/);}finally{service.close();await rm(a.directory,{recursive:true,force:true});}
  const b=await readyProject();service=b.open();
  try {
    await writeFile(path.join(b.directory,ID,VERSION+'.mp4'),'tampered');const up=uploader();
    await assert.rejects(service.upload(ID,'unlisted',up),/no longer matches/);assert.equal(up.sent.length,0);assert.equal(service.snapshot().projects[0].upload?.state,'failed');
  }finally{service.close();await rm(b.directory,{recursive:true,force:true});}
  const c=await readyProject();service=c.open();
  try {
    // Wrong channel at upload time: nothing is sent.
    const wrong=uploader({ready:async()=>{throw new UploadError('That sign-in is not the MyChannel channel.','auth');}});
    await assert.rejects(service.upload(ID,'unlisted',wrong),/not the MyChannel/);assert.equal(wrong.sent.length,0);
    // Cancel mid-upload keeps the session so the next attempt resumes; edits are blocked meanwhile.
    let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve),seen:any[]=[];
    const slow=uploader({send:async job=>{seen.push(job.session);job.onSession('http://session-a');job.onProgress(5,false);await gate;if(job.signal.aborted)throw new UploadError('Upload cancelled.','cancelled');return 'vid_123456';}});
    const running=service.upload(ID,'unlisted',slow);await new Promise(resolve=>setTimeout(resolve,20));
    assert.throws(()=>service.save(ID,{title:'x',description:'',settings:c.settings,captions:[]}),/upload to finish/);await assert.rejects(service.remove(ID),/upload to finish/);await assert.rejects(service.upload(ID,'unlisted',slow),/Another upload/);
    assert.equal(service.snapshot().projects[0].upload?.session,undefined,'session address stays out of the window');
    service.cancelUpload(ID);release();await assert.rejects(running,/cancelled/);assert.equal(service.snapshot().projects[0].upload?.state,'failed');
    release=()=>{};const resume=uploader({send:async job=>{seen.push(job.session);job.onProgress(job.bytes,true);throw new Error('socket closed');}});
    await assert.rejects(service.upload(ID,'unlisted',resume),/Check YouTube Studio/);assert.deepEqual(seen,[undefined,'http://session-a']);
    // Everything was sent but no answer came back: blocked until the owner has looked.
    assert.equal(service.snapshot().projects[0].upload?.state,'unknown');const again=uploader();await assert.rejects(service.upload(ID,'private',again),/Check YouTube Studio first/,'a different upload is refused while the outcome is unknown');assert.equal(again.sent.length,0);
    service.resolveUpload(ID,false);await service.upload(ID,'private',again);assert.equal(again.sent[0].visibility,'private');assert.equal(service.snapshot().projects[0].upload?.state,'done');
  }finally{service.close();await rm(c.directory,{recursive:true,force:true});}
  // YouTube shows a different visibility than requested: never reported as a success.
  const d=await readyProject();service=d.open();
  try{await assert.rejects(service.upload(ID,'unlisted',uploader({confirm:async()=>{throw new UploadError('YouTube shows this video as public, not unlisted. Check YouTube Studio now.');}})),/shows this video as public/);const p=service.snapshot().projects[0];assert.equal(p.status,'ready');assert.equal(p.upload?.state,'unknown');assert.equal(p.upload?.url,'https://youtu.be/vid_123456');assert.throws(()=>service.resolveUpload(ID,false),/returned a video/);}
  finally{service.close();await rm(d.directory,{recursive:true,force:true});}
  // App closed while the last bytes were in flight.
  const e=await readyProject({upload:{state:'uploading',hash:'h',revision:3,visibility:'unlisted',sent:10,total:21,final_sent:true,message:'',started_at:'2026-11-15T00:00:00Z',session:'http://s'}});service=e.open();
  try{assert.equal(service.snapshot().projects[0].upload?.state,'unknown');await assert.rejects(service.upload(ID,'unlisted',uploader()),/Check YouTube Studio first/);}finally{service.close();await rm(e.directory,{recursive:true,force:true});}
});

test('the thumbnail is sent after the upload, once YouTube has processed the video; a refusal is recorded, not hidden',async()=>{
  const THUMB='33333333-3333-4333-8333-333333333333',jpeg=Buffer.concat([Buffer.from([0xff,0xd8,0xff,0xe0]),Buffer.alloc(300,7)]),thash=createHash('sha256').update(jpeg).digest('hex');
  const {directory,open}=await readyProject({thumbnail:{time:2,title:true,version:THUMB,hash:thash,url:'x'}});await writeFile(path.join(directory,ID,`thumb-${THUMB}.jpg`),jpeg);
  const service=open();
  try {
    const images:Buffer[]=[];let refuse=true;
    const up=uploader({thumbnail:async(_id,image)=>{images.push(image);if(refuse)throw Object.assign(new Error('YouTube did not allow a custom thumbnail for this channel yet.'),{kind:'refused'});}});
    await service.upload(ID,'unlisted',up);await new Promise(r=>setTimeout(r,50));
    let p=service.snapshot().projects[0];assert.equal(p.upload?.thumbnail?.state,'refused');assert.match(p.upload!.thumbnail!.message,/did not allow/);assert.ok(images[0].equals(jpeg),'the exact thumbnail file was sent');
    refuse=false;await service.sendThumbnail(ID,up);p=service.snapshot().projects[0];assert.deepEqual([p.upload?.thumbnail?.state,p.upload?.thumbnail?.hash],['set',thash]);
    assert.equal(up.sent.length,1,'sending a thumbnail never re-uploads the video');
    await assert.rejects(service.sendThumbnail(ID,uploader()),/no thumbnail|has no/i,'an uploader without thumbnail support is refused');
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});
test('setThumbnail waits for processing, sends a JPEG and reports a refused channel',async()=>{
  const { setThumbnail }=await import('../desktop/youtube-upload.js');
  const jpeg=Buffer.concat([Buffer.from([0xff,0xd8]),Buffer.alloc(200,1)]),calls:string[]=[];let status=['processing','succeeded'],post=200;
  const account={token:async()=>'t',api:{channel:'c',endpoints:{auth:'',token:'',api:'https://api.test/youtube/v3',upload:'https://api.test/upload/youtube/v3/videos'},fetch:(async(url:string,init?:RequestInit)=>{calls.push(`${init?.method??'GET'} ${url}`);if(url.includes('/videos?'))return new Response(JSON.stringify({items:[{processingDetails:{processingStatus:status.shift()??'succeeded'}}]}),{status:200});return new Response('{}',{status:post});}) as typeof fetch}} as any;
  await setThumbnail(account,'vid1',jpeg,{waitMs:1});
  assert.equal(calls.filter(c=>c.startsWith('GET')).length,2,'waited for processing');assert.equal(calls.at(-1),'POST https://api.test/upload/youtube/v3/thumbnails/set?videoId=vid1&uploadType=media');
  post=403;await assert.rejects(setThumbnail(account,'vid1',jpeg,{waitMs:1}),(e:any)=>e.kind==='refused'&&/Feature eligibility/.test(e.message));
  await assert.rejects(setThumbnail(account,'vid1',Buffer.from('not a jpeg at all, just text'),{waitMs:1}),/JPEG/);
  status=['processing','processing','processing'];post=200;await assert.rejects(setThumbnail(account,'vid1',jpeg,{waitMs:1,tries:2}),/still processing/);
});
test('scheduling sends Private with a publish time; Make public keeps the other status fields and reads back Public',async()=>{
  const { makePublic,publishTime }=await import('../desktop/youtube-upload.js');
  assert.throws(()=>publishTime(new Date(Date.now()+60_000).toISOString(),'private'),/10 minutes/);assert.throws(()=>publishTime(new Date(Date.now()+3600_000).toISOString(),'unlisted'),/10 minutes/);
  const at=new Date(Date.now()+3600_000).toISOString();assert.equal(publishTime(at,'private'),at);
  let status:Record<string,unknown>={privacyStatus:'unlisted',license:'youtube',embeddable:true,publicStatsViewable:false,selfDeclaredMadeForKids:false,uploadStatus:'processed'},put=200,channel='c';const sent:any[]=[];
  const account={token:async()=>'t',api:{channel:'c',endpoints:{auth:'',token:'',api:'https://api.test/youtube/v3',upload:''},fetch:(async(url:string,init?:RequestInit)=>{if(init?.method==='PUT'){sent.push(JSON.parse(String(init.body)));if(put===200)status={...status,...sent.at(-1).status};return new Response('{}',{status:put});}return new Response(JSON.stringify({items:[{id:'vid1',status,snippet:{channelId:channel}}]}),{status:200});}) as typeof fetch}} as any;
  await makePublic(account,'vid1');
  assert.deepEqual(sent[0],{id:'vid1',status:{license:'youtube',embeddable:true,publicStatsViewable:false,selfDeclaredMadeForKids:false,privacyStatus:'public'}},'other settings are sent back unchanged');
  await makePublic(account,'vid1');assert.equal(sent.length,1,'already public: nothing sent');
  status={privacyStatus:'unlisted'};put=403;await assert.rejects(makePublic(account,'vid1'),(e:any)=>e.kind==='refused'&&/Reconnect YouTube/.test(e.message));
  channel='other';put=200;await assert.rejects(makePublic(account,'vid1'),/not on the MyChannel/);
});
test('a Short can be scheduled or made public only after it is uploaded; the time must be ahead',async()=>{
  const {directory,open}=await readyProject();const service=open();
  try {
    const published:string[]=[],up=uploader({publish:async id=>{published.push(id);}});
    await assert.rejects(service.makePublic(ID,up),/Upload the Short first/);
    await assert.rejects(service.upload(ID,'unlisted',up,new Date(Date.now()+3600_000).toISOString()),/publish time/);
    await assert.rejects(service.upload(ID,'private',up,new Date(Date.now()+60_000).toISOString()),/publish time/);
    const at=new Date(Date.now()+2*3600_000).toISOString();await service.upload(ID,'private',up,at);
    assert.equal(up.sent[0].publish_at,at);let p=service.snapshot().projects[0];assert.equal(p.upload?.publish_at,at);assert.match(p.upload!.message,/Scheduled/);
    await service.makePublic(ID,up);p=service.snapshot().projects[0];assert.deepEqual(published,['vid_123456']);assert.ok(p.upload?.public_at);
    await assert.rejects(service.makePublic(ID,up),/already public/);assert.equal(up.sent.length,1,'never re-uploaded');
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});

test('a cancel after the last part left asks YouTube by itself; "It is there" can take the link so a correction can replace it',async()=>{
  const {directory,open}=await readyProject();const service=open();
  try {
    // The last part leaves, then the owner cancels before YouTube answers.
    let release!:()=>void;const gate=new Promise<void>(r=>release=r),sessions:any[]=[];
    const late=uploader({send:async job=>{sessions.push(job.session);if(job.session){job.onProgress(job.bytes,true);return 'vid_ARRIVED1';}job.onSession('http://session-late');job.onProgress(job.bytes,true);await gate;throw new UploadError('Upload cancelled.','cancelled');}});
    const running=service.upload(ID,'unlisted',late);await new Promise(r=>setTimeout(r,20));service.cancelUpload(ID);release();
    await assert.rejects(running,/Asking YouTube whether it arrived/);
    for(let i=0;i<60&&service.snapshot().projects[0].upload?.state!=='done';i++)await new Promise(r=>setTimeout(r,100));
    const p=service.snapshot().projects[0];
    assert.deepEqual([p.upload?.state,p.upload?.video_id,p.status],['done','vid_ARRIVED1','uploaded']);assert.deepEqual(sessions,[undefined,'http://session-late'],'the check reuses the saved session');
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
  // Owner checked YouTube Studio and pastes the link.
  const b=await readyProject({upload:{state:'unknown',hash:'x',revision:3,visibility:'unlisted',sent:10,total:10,final_sent:true,message:'',started_at:'2026-11-18T00:00:00Z'}});const s2=b.open();
  try {
    assert.throws(()=>s2.resolveUpload(ID,true,'https://example.com/watch?v=abcdefghijk'),/not a YouTube video link/);
    s2.resolveUpload(ID,true,'https://youtube.com/shorts/AbCdEfGhIjK?feature=share');
    const u=s2.snapshot().projects[0].upload!;assert.deepEqual([u.state,u.video_id,u.url],['done','AbCdEfGhIjK','https://youtu.be/AbCdEfGhIjK']);
    for(const l of ['https://youtu.be/AbCdEfGhIjK','https://www.youtube.com/watch?v=AbCdEfGhIjK&t=3','https://studio.youtube.com/video/AbCdEfGhIjK/edit'])assert.equal(videoIdFrom(l),'AbCdEfGhIjK',l);
  }finally{s2.close();await rm(b.directory,{recursive:true,force:true});}
});
