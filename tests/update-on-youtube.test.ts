// Changing a video that is already on YouTube, and replacing it with a corrected version. Fakes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ShortsService, type Uploader } from '../desktop/shorts-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import { updateDetails, makePrivate } from '../desktop/youtube-upload.js';

const VERSION='22222222-2222-4222-8222-222222222222',ID='11111111-1111-4111-8111-111111111111';
const settings={start:0,end:10,layout:'fit',crop_x:.5,watermark:'MyChannel',captions_on:false,font_size:56,caption_y:.78,platform:'youtube'};
async function ready(patch:object={}) {
  const directory=await mkdtemp(path.join(tmpdir(),'sf-update-')),video=Buffer.from('approved render bytes'),hash=createHash('sha256').update(video).digest('hex');
  await mkdir(path.join(directory,ID));await writeFile(path.join(directory,ID,VERSION+'.mp4'),video);
  const db=new DatabaseSync(path.join(directory,'shorts.sqlite'));db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  db.prepare('INSERT INTO projects VALUES (?,?)').run(ID,JSON.stringify({id:ID,source:{kind:'clip',id:ID},title:'Old title',description:'Old description',tags:['a'],created_at:'2026-11-15T00:00:00Z',updated_at:'2026-11-15T00:00:00Z',duration:20,source_url:'x',settings,captions:[],revision:3,status:'ready',message:'',render_version:VERSION,render_revision:3,render_url:'x',render_hash:hash,approved_revision:3,approved_hash:hash,...patch}));db.close();
  return {directory,hash,open:()=>new ShortsService({directory,tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){},source:async()=>{throw new Error('unused');}})};
}
const fakeUploader=()=>{const log={sends:0,updates:[] as {id:string;title:string;description:string;tags?:string[]}[],retired:[] as string[]};const up:Uploader={ready:async()=>{},send:async()=>{log.sends++;return 'vid_new';},confirm:async(_i,v)=>({privacy:v,processing:false}),update:async(id,d)=>{log.updates.push({id,...d});},retire:async id=>{log.retired.push(id);}};return {up,log};};

test('a changed title, description or tags are sent to the video already on YouTube: approved first, once, never as a new upload',async()=>{
  const {directory,open}=await ready();let service=open();
  try {
    const {up,log}=fakeUploader();await service.upload(ID,'unlisted',up);
    assert.equal(service.snapshot().projects[0].upload!.details_current,true);
    await assert.rejects(service.updateDetails(ID,up),/approve the changed details|already has/i);
    service.save(ID,{title:'Corrected title',description:'New description',tags:['wow','sodapoppin'],settings,captions:[]});
    let p=service.snapshot().projects[0];assert.deepEqual([p.status,p.upload!.details_current],['review',false]);
    await assert.rejects(service.updateDetails(ID,up),/approve the changed details/i,'not before the owner approved the new details');
    await assert.rejects(service.upload(ID,'unlisted',up),/approve|Update on YouTube/);
    service.approve(ID);
    await assert.rejects(service.upload(ID,'unlisted',up),/Update on YouTube/,'the same video is never uploaded twice');
    service.close();service=open();
    await service.updateDetails(ID,up);
    p=service.snapshot().projects[0];
    assert.deepEqual(log.updates,[{id:'vid_new',title:'Corrected title',description:'New description',tags:['wow','sodapoppin']}]);
    assert.deepEqual([p.status,p.upload!.details_current,p.upload!.video_id,log.sends],['uploaded',true,'vid_new',1]);
    assert.equal('details_sent' in p.upload!&&p.upload!.details_sent!==undefined,false,'the fingerprint stays in the main process');
    service.save(ID,{title:'Corrected title',description:'New description',tags:['wow','sodapoppin'],settings,captions:[]});
    await assert.rejects(service.updateDetails(ID,up),/approve|already has/i);assert.equal(log.updates.length,1);
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});
test('a corrected video is a new upload; the earlier one is remembered and can be made Private once',async()=>{
  const {directory,open}=await ready({upload:{state:'done',hash:'hash-of-the-earlier-render',revision:2,visibility:'unlisted',sent:10,total:10,video_id:'vid_old',url:'https://youtu.be/vid_old',message:'',started_at:'2026-11-15T00:00:00Z',finished_at:'2026-11-15T00:05:00Z'}});
  const service=open();
  try {
    const {up,log}=fakeUploader();
    await assert.rejects(service.updateDetails(ID,up),/video itself changed/,'details cannot be patched onto a different video');
    await service.upload(ID,'unlisted',up);
    let p=service.snapshot().projects[0];assert.equal(p.upload!.video_id,'vid_new');
    assert.deepEqual(p.earlier_uploads,[{video_id:'vid_old',url:'https://youtu.be/vid_old',uploaded_at:'2026-11-15T00:05:00Z',visibility:'unlisted'}]);
    await assert.rejects(service.retireEarlier(ID,'vid_new',up),/not known|current version/);await assert.rejects(service.retireEarlier(ID,'someone-elses-video',up),/not known/);
    await service.retireEarlier(ID,'vid_old',up);assert.deepEqual(log.retired,['vid_old']);
    p=service.snapshot().projects[0];assert.ok(p.earlier_uploads![0].made_private_at);assert.equal(p.earlier_uploads![0].visibility,'private');
    await assert.rejects(service.retireEarlier(ID,'vid_old',up),/already Private/);assert.equal(log.retired.length,1);
    service.forgetEarlier(ID,'vid_old');assert.deepEqual(service.snapshot().projects[0].earlier_uploads,[]);
  }finally{service.close();await rm(directory,{recursive:true,force:true});}
});
test('updateDetails keeps the fields YouTube would otherwise delete, reads the result back, and reports a missing permission',async()=>{
  let snippet:Record<string,unknown>={channelId:'c',title:'Old',description:'Old d',tags:['x'],categoryId:'20',defaultLanguage:'en',defaultAudioLanguage:'en',thumbnails:{},localized:{title:'Old'}},status:Record<string,unknown>={privacyStatus:'unlisted',license:'youtube',embeddable:true},put=200,apply=true;const sent:any[]=[];
  const account={token:async()=>'t',api:{channel:'c',endpoints:{auth:'',token:'',api:'https://api.test/youtube/v3',upload:''},fetch:(async(url:string,init?:RequestInit)=>{if(init?.method==='PUT'){const body=JSON.parse(String(init.body));sent.push({url,body});if(put===200&&apply){if(body.snippet)snippet={...snippet,...body.snippet};if(body.status)status={...status,...body.status};}return new Response('{}',{status:put});}return new Response(JSON.stringify({items:[{id:'v1',snippet,status}]}),{status:200});}) as typeof fetch}} as any;
  await updateDetails(account,'v1',{title:'New <b>title</b>',description:'New d',tags:['wow','a'.repeat(50)]});
  assert.equal(sent[0].url,'https://api.test/youtube/v3/videos?part=snippet');
  assert.deepEqual(sent[0].body,{id:'v1',snippet:{categoryId:'20',title:'New btitle/b',description:'New d',tags:['wow','a'.repeat(30)],defaultLanguage:'en',defaultAudioLanguage:'en'}});
  apply=false;await assert.rejects(updateDetails(account,'v1',{title:'Another',description:'d'}),/does not show the new title/);
  put=403;await assert.rejects(updateDetails(account,'v1',{title:'Another',description:'d'}),(e:any)=>e.kind==='refused'&&/Reconnect YouTube/.test(e.message));
  put=200;apply=true;await makePrivate(account,'v1');
  assert.deepEqual(sent.at(-1).body,{id:'v1',status:{license:'youtube',embeddable:true,privacyStatus:'private'}});
  const before=sent.length;await makePrivate(account,'v1');assert.equal(sent.length,before,'already Private: nothing sent');
  snippet={...snippet,channelId:'other'};await assert.rejects(updateDetails(account,'v1',{title:'x',description:'y'}),/not on the MyChannel/);await assert.rejects(makePrivate(account,'v1'),/not on the MyChannel/);
});
