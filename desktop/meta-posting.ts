import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { MetaStatus } from '../packages/contracts/src/shorts.js';

// Facebook page Reels and Instagram Reels through Meta's Graph API (docs read 19 November 2026, v27.0):
// - Facebook: POST /{page}/video_reels upload_phase=start → upload the bytes to rupload → upload_phase=finish with
//   video_state=SCHEDULED and scheduled_publish_time (10 minutes to 29 days ahead) or PUBLISHED.
// - Instagram: POST /{ig}/media media_type=REELS upload_type=resumable → upload to rupload → wait for status_code
//   FINISHED → POST /{ig}/media_publish. Instagram has no scheduling and no private option: the app publishes at the
//   slot itself, and the post is public at once.
// The sign-in is the owner's own Meta app (Facebook Login for Business, a configuration with a token that does not
// expire). Only the My Channel page with @mychannel is accepted.
export const META_INSTAGRAM='mychannel';
export type MetaEndpoints={graph:string;rupload:string;dialog:string};
export const metaEndpoints:MetaEndpoints={graph:'https://graph.facebook.com/v27.0',rupload:'https://rupload.facebook.com',dialog:'https://www.facebook.com/v27.0/dialog/oauth'};
export const META_REDIRECT='https://www.facebook.com/connect/login_success.html';
type Encryption={isEncryptionAvailable():boolean;encryptString(value:string):Buffer;decryptString(value:Buffer):string};
type Stored={app_id:string;page_id:string;page_name:string;page_token:string;ig_id:string;ig_username:string;expires_at?:string};
// noAnswer: the request left this PC but no answer came back, so Meta may have acted on it.
export class MetaError extends Error {constructor(message:string,public kind:'auth'|'limit'|'failed'|'cancelled'='failed',public noAnswer=false){super(message);}}

export class MetaAccount {
  private file:string;private stored?:Stored|null;private message='';private connecting=false;private request:typeof fetch;readonly endpoints:MetaEndpoints;
  constructor(private options:{directory:string;encryption:Encryption;changed?():void;fetch?:typeof fetch;endpoints?:MetaEndpoints;instagram?:string}) {
    this.file=path.join(options.directory,'meta-access.bin');this.request=options.fetch??fetch;this.endpoints=options.endpoints??metaEndpoints;
  }
  private get instagram(){return this.options.instagram??META_INSTAGRAM;}
  private async load(){
    if(this.stored!==undefined)return this.stored;
    try{const v=JSON.parse(this.options.encryption.decryptString(await readFile(this.file)));this.stored=['app_id','page_id','page_token','ig_id'].every(k=>typeof v?.[k]==='string')?v:null;}catch{this.stored=null;}
    return this.stored;
  }
  async status():Promise<MetaStatus>{const s=await this.load();return {connected:!!s,connecting:this.connecting,page:s?.page_name,instagram:s?.ig_username,expires_at:s?.expires_at,message:this.message};}
  private async save(value:Stored){
    if(!this.options.encryption.isEncryptionAvailable())throw new Error('Secure storage is unavailable on this PC.');
    await mkdir(this.options.directory,{recursive:true});await writeFile(this.file+'.new',this.options.encryption.encryptString(JSON.stringify(value)),{mode:0o600});await rename(this.file+'.new',this.file);this.stored=value;
  }
  async disconnect(message=''){this.stored=null;this.message=message;await Promise.all([rm(this.file,{force:true}),rm(this.file+'.new',{force:true})]);this.options.changed?.();}
  // The sign-in page for the owner's Meta app. Returned so main can open it in a sign-in window.
  loginUrl(input:unknown){
    const v=input as {app_id?:unknown;config_id?:unknown};
    const app=typeof v?.app_id==='string'?v.app_id.trim():'',config=typeof v?.config_id==='string'?v.config_id.trim():'';
    if(!/^\d{5,25}$/.test(app)||!/^\d{5,25}$/.test(config))throw new Error('Paste the App ID and the Configuration ID from your Meta app (both are numbers).');
    return {app,url:`${this.endpoints.dialog}?${new URLSearchParams({client_id:app,config_id:config,redirect_uri:META_REDIRECT,response_type:'token',display:'popup'})}`};
  }
  // signIn opens the page and resolves with the address Meta sent the window back to.
  async connect(input:unknown,signIn:(url:string)=>Promise<string>){
    if(this.connecting)throw new Error('Finish the Facebook sign-in window that is already open.');
    const {app,url}=this.loginUrl(input);
    if(!this.options.encryption.isEncryptionAvailable())throw new Error('Secure storage is unavailable on this PC.');
    this.connecting=true;this.message='';this.options.changed?.();
    try{
      const back=await signIn(url);
      const params=new URLSearchParams(new URL(back).hash.replace(/^#/,''));const user=params.get('access_token');
      if(!user){throw new MetaError(params.get('error_reason')==='user_denied'||/denied/.test(params.get('error')??'')?'Sign-in cancelled.':'Facebook did not finish the sign-in. Try again.','cancelled');}
      const pages=await this.get('/me/accounts',user,{fields:'id,name,access_token,instagram_business_account{id,username}',limit:'100'}) as {data?:{id?:string;name?:string;access_token?:string;instagram_business_account?:{id?:string;username?:string}}[]};
      const page=(pages.data??[]).find(p=>p.instagram_business_account?.username?.toLowerCase()===this.instagram);
      if(!page?.id||!page.access_token||!page.instagram_business_account?.id)throw new MetaError(`That sign-in did not give access to a Facebook page linked to @${this.instagram}. Sign in again and tick the My Channel page and @${this.instagram}.`,'auth');
      // The page key is checked by itself before it is kept.
      const me=await this.get(`/${page.id}`,page.access_token,{fields:'id,name'}) as {id?:string};if(me.id!==page.id)throw new MetaError('Facebook did not confirm the page. Try again.','auth');
      const debug=await this.get('/debug_token',page.access_token,{input_token:page.access_token}).catch(()=>null) as {data?:{expires_at?:number}}|null;
      const ends=Number(debug?.data?.expires_at)||0;
      await this.save({app_id:app,page_id:page.id,page_name:page.name??'Facebook page',page_token:page.access_token,ig_id:page.instagram_business_account.id,ig_username:this.instagram,...(ends>0?{expires_at:new Date(ends*1000).toISOString()}:{})});
      this.message='';
    }catch(error){this.message=error instanceof MetaError?error.message:'Facebook and Instagram could not be connected. Try again.';throw new Error(this.message);}
    finally{this.connecting=false;this.options.changed?.();}
  }
  async account(){const s=await this.load();if(!s)throw new MetaError('Connect Facebook and Instagram first.','auth');if(s.expires_at&&Date.parse(s.expires_at)<Date.now()+60000){await this.disconnect('The Facebook sign-in has ended. Connect again.');throw new MetaError('The Facebook sign-in has ended. Connect again.','auth');}return s;}
  // Graph calls. A refused key (code 190) disconnects, so the owner sees it and signs in again.
  async get(route:string,token:string,query:Record<string,string>={}){return this.call('GET',route,token,query);}
  async post(route:string,token:string,body:Record<string,string>){return this.call('POST',route,token,body);}
  private async call(method:'GET'|'POST',route:string,token:string,fields:Record<string,string>){
    const url=new URL(this.endpoints.graph+route);let body:string|undefined;
    if(method==='GET')for(const [k,v] of Object.entries({...fields,access_token:token}))url.searchParams.set(k,v);else body=new URLSearchParams({...fields,access_token:token}).toString();
    let response:Response;
    try{response=await this.request(url,{method,headers:method==='POST'?{'Content-Type':'application/x-www-form-urlencoded'}:{},body,signal:AbortSignal.timeout(60000),redirect:'error'});}catch{throw new MetaError('Facebook did not answer. Check the internet connection.','failed',true);}
    const data=await response.json().catch(()=>null) as {error?:{code?:number;message?:string;error_subcode?:number}}&Record<string,unknown>|null;
    // A server error says nothing about whether the request was carried out.
    if(response.status>=500&&!data?.error)throw new MetaError('Facebook did not answer clearly.','failed',true);
    if(!response.ok||data?.error){
      const code=data?.error?.code;
      if(code===190||code===102){if(this.stored)await this.disconnect('The Facebook sign-in has ended. Connect again.');throw new MetaError('The Facebook sign-in has ended. Connect again.','auth');}
      if(code===10||code===200||(code??0)>=200&&(code??0)<300)throw new MetaError('Facebook did not allow this. Check that the Meta app has the posting permissions, then connect again.','auth');
      if(code===4||code===9||code===17||code===32||code===613||code===368)throw new MetaError('Facebook says too many posts were sent. It is tried again later.','limit');
      throw new MetaError(`Facebook did not accept it${data?.error?.message?`: ${String(data.error.message).slice(0,160)}`:'.'}`);
    }
    return data??{};
  }
  // Sends the whole file to Meta's upload host (local file, one request; Shorts are small).
  async rupload(route:string,token:string,file:string,bytes:number){
    const url=this.endpoints.rupload+route;const handle=await open(file,'r');let buffer:Buffer;
    try{buffer=Buffer.alloc(bytes);const {bytesRead}=await handle.read(buffer,0,bytes,0);if(bytesRead!==bytes)throw new MetaError('The video file changed while it was being sent.');}finally{await handle.close();}
    let response:Response;
    try{response=await this.request(url,{method:'POST',headers:{Authorization:`OAuth ${token}`,offset:'0',file_size:String(bytes),'Content-Type':'application/octet-stream'},body:new Uint8Array(buffer),signal:AbortSignal.timeout(15*60000),redirect:'error'});}catch{throw new MetaError('The video did not reach Facebook. It is tried again later.');}
    const data=await response.json().catch(()=>null) as {success?:boolean}|null;
    if(!response.ok||data?.success!==true)throw new MetaError(response.status===401||response.status===403?'Facebook refused the video upload. Connect again.':'Facebook did not accept the video upload.',response.status===401||response.status===403?'auth':'failed');
  }
}

// A Reel's text: the title, the story line and the Twitch link, with YouTube words swapped for Meta ones.
export function metaCaption(title:string,description:string){
  const parts=description.split(/\n{2,}/).map(s=>s.trim()).filter(Boolean).map(s=>s.replace(/^Subscribe for more clips\.?$/i,'Follow for more clips.').replace(/#Shorts\b/g,'#Reels'));
  const text=[title.trim(),...parts].filter(Boolean).join('\n\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'');
  // Instagram allows 2,200 characters and 30 hashtags.
  let tags=0;return text.replace(/#[\p{L}\p{N}_]+/gu,t=>++tags>30?'':t).slice(0,2200).trim();
}
export type ReelJob={file:string;bytes:number;caption:string;title:string};
// Facebook: start, upload, then schedule (or publish now when `at` is missing). `started` keeps the video id as soon
// as there is one; `finishing` is called right before the request that makes the Reel go out.
export async function facebookReel(account:MetaAccount,job:ReelJob&{at?:string},hooks:{started(id:string):void;finishing():void}){
  const s=await account.account();
  const start=await account.post(`/${s.page_id}/video_reels`,s.page_token,{upload_phase:'start'}) as {video_id?:string};
  if(!start.video_id||!/^\d{5,30}$/.test(start.video_id))throw new MetaError('Facebook did not start the Reel upload.');
  hooks.started(start.video_id);
  await account.rupload(`/video-upload/v27.0/${start.video_id}`,s.page_token,job.file,job.bytes);
  const at=job.at?Math.floor(Date.parse(job.at)/1000):0;
  if(job.at&&!(at*1000>Date.now()+10*60000&&at*1000<Date.now()+28*24*3600e3))throw new MetaError('Facebook can only schedule from 10 minutes to 28 days ahead.');
  hooks.finishing();
  const done=await account.post(`/${s.page_id}/video_reels`,s.page_token,{video_id:start.video_id,upload_phase:'finish',video_state:at?'SCHEDULED':'PUBLISHED',...(at?{scheduled_publish_time:String(at)}:{}),description:job.caption,title:job.title.slice(0,100)}) as {success?:boolean};
  if(done.success!==true)throw new MetaError('Facebook did not confirm the Reel.');
  return start.video_id;
}
// Instagram, step 1 (before the slot): a container with the video, which Instagram then processes.
export async function instagramPrepare(account:MetaAccount,job:ReelJob,started:(id:string)=>void){
  const s=await account.account();
  const made=await account.post(`/${s.ig_id}/media`,s.page_token,{media_type:'REELS',upload_type:'resumable',caption:job.caption,share_to_feed:'true'}) as {id?:string};
  if(!made.id||!/^\d{5,30}$/.test(made.id))throw new MetaError('Instagram did not start the Reel.');
  started(made.id);
  await account.rupload(`/ig-api-upload/v27.0/${made.id}`,s.page_token,job.file,job.bytes);
  return made.id;
}
export async function instagramState(account:MetaAccount,container:string){
  const s=await account.account();const r=await account.get(`/${container}`,s.page_token,{fields:'status_code'}) as {status_code?:string};
  return (r.status_code??'IN_PROGRESS') as 'EXPIRED'|'ERROR'|'FINISHED'|'IN_PROGRESS'|'PUBLISHED';
}
// Instagram, step 2 (at the slot): publish. Public at once.
export async function instagramPublish(account:MetaAccount,container:string){
  const s=await account.account();const r=await account.post(`/${s.ig_id}/media_publish`,s.page_token,{creation_id:container}) as {id?:string};
  if(!r.id)throw new MetaError('Instagram did not confirm the Reel.');return r.id;
}
