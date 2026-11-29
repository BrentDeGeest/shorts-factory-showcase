// Real uploader + loopback fake provider. No account sign-in, no external provider requests.
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fakeYouTube} from '../fake-youtube.mjs';
import {uploadVideo,confirmVideo,UploadError,setThumbnail,makePublic} from '../../desktop/youtube-upload.js';
import {ID,settings,seedShort,shorts} from './fixtures.js';
const base=await mkdtemp(path.join(tmpdir(),'sf0231-upload-')),fake=await fakeYouTube('synthetic-channel');
let mode='normal',once=true;
const account:any={token:async()=> 'access-1',api:{channel:'synthetic-channel',endpoints:{api:fake.base+'/youtube/v3',upload:fake.base+'/upload/youtube/v3/videos'},fetch:async(url:string,init:RequestInit)=>{
 assert.equal(new URL(url).origin,fake.base,'never contact a real provider');
 if(mode==='thumbnail-refused'&&url.includes('/thumbnails/set'))return new Response('{}',{status:403});
 if(mode==='publish-refused'&&init.method==='PUT'&&url.includes('/youtube/v3/videos?part=status'))return new Response('{}',{status:403});
 const response=await fetch(url,init);
 if(mode==='lost-final'&&init.method==='PUT'&&response.status===201&&once){once=false;throw new UploadError('response lost after fake accepted video','cancelled');}
 if(mode==='auth-status'&&init.method==='PUT')return new Response('{}',{status:401});
 return response;
}}};
const up={ready:async()=>{},send:(job:any)=>uploadVideo(account,job),confirm:(id:string,v:any,t?:string)=>confirmVideo(account,id,v,undefined,t)};
const open=async(name:string)=>{const d=path.join(base,name);await seedShort(d);return shorts(d);};
try{
 let s=await open('race');let results=await Promise.allSettled(Array.from({length:50},()=>s.upload(ID,'unlisted',up)));assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(fake.state.inits.length,1);s.close();console.log('PASS SF-03: 50 simultaneous real-uploader requests, one fake init');
 s=await open('schedule');await assert.rejects(s.upload(ID,'private',up,new Date(Date.now()+3600000).toISOString()),/scheduled publish time/);assert.equal(s.snapshot().projects[0].upload?.state,'unknown');s.close();console.log('PASS SF-04: HTTP fake omits schedule; unknown with video ID');
 s=await open('metadata');let jobs:any[]=[];const interrupted={...up,send:async(job:any)=>{jobs.push(job);job.onSession(fake.base+'/upload/youtube/v3/videos?upload_id=1');throw Error('before bytes');}};
 await assert.rejects(s.upload(ID,'unlisted',interrupted));s.save(ID,{title:'Changed',description:'Synthetic',tags:[],settings,captions:[]});s.approve(ID);await assert.rejects(s.upload(ID,'unlisted',interrupted));assert.equal(jobs[1].session,undefined);s.close();console.log('PASS SF-05: changed title cannot reuse partial session');
 s=await open('uncertain');mode='lost-final';once=true;await assert.rejects(s.upload(ID,'unlisted',up),/may have arrived/);assert.equal(s.snapshot().projects[0].upload?.state,'unknown');const accepted=fake.state.received.length,starts=fake.state.inits.length;
 // A recheck receives auth failure AFTER the fake provider accepted the earlier transfer.
 mode='auth-status';await assert.rejects(s.upload(ID,'unlisted',up));assert.equal(s.snapshot().projects[0].upload?.state,'failed');assert.equal(s.snapshot().projects[0].upload?.final_sent,false);
 mode='normal';await s.upload(ID,'private',up);assert.equal(fake.state.inits.length,starts+1);s.close();console.log('BUG SF-06: accepted bytes',accepted,'then failed auth recheck permits a new init with different visibility');
 // Same unknown scheduled job becomes impossible to reconcile once its time is <10 minutes away.
 s=await open('late-schedule');const when=new Date(Date.now()+11*60000).toISOString();mode='lost-final';once=true;await assert.rejects(s.upload(ID,'private',up,when));const now=Date.now;Date.now=()=>now()+2*60000;
 try{await assert.rejects(s.upload(ID,'private',up,when),/at least 10 minutes/);}finally{Date.now=now;s.close();}console.log('BUG scheduled unknown job cannot recheck inside 10-minute horizon');
 mode='normal';const jpeg=Buffer.alloc(120,0);jpeg[0]=0xff;jpeg[1]=0xd8;await setThumbnail(account,fake.state.video,jpeg,{tries:1});assert.equal(fake.state.thumbnails.length,1);console.log('PASS thumbnail route to fake provider');
 // Fake does not implement status mutation: it must not be mistaken for a successful publication.
 await assert.rejects(makePublic(account,fake.state.video),/does not show.*Public/);console.log('PASS Make public readback refuses fake without status mutation');
 mode='thumbnail-refused';await assert.rejects(setThumbnail(account,fake.state.video,jpeg,{tries:1}),/did not allow a custom thumbnail/);
 mode='publish-refused';await assert.rejects(makePublic(account,fake.state.video),/Reconnect YouTube/);console.log('PASS thumbnail permission refusal and Make public missing-permission advice');
}finally{await fake.close();assert.equal(path.dirname(base),tmpdir());await rm(base,{recursive:true,force:true});}
