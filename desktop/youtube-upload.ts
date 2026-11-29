import { createServer, type Server } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { UploadVisibility, YouTubeStatus } from '../packages/contracts/src/shorts.js';

// Uploads go to one fixed channel and are never public: only 'unlisted' (anyone with
// the link) or 'private' is ever sent, and the result is read back before it counts.
export const YOUTUBE_CHANNEL_ID='UCZ-j8uwrG0yG8YiElPkhJSQ';
// force-ssl is only used to change an uploaded video to Public when the owner asks for it.
export const YOUTUBE_SCOPES='https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.force-ssl';
export type Endpoints={auth:string;token:string;api:string;upload:string};
export const googleEndpoints:Endpoints={auth:'https://accounts.google.com/o/oauth2/v2/auth',token:'https://oauth2.googleapis.com/token',api:'https://www.googleapis.com/youtube/v3',upload:'https://www.googleapis.com/upload/youtube/v3/videos'};
type Encryption={isEncryptionAvailable():boolean;encryptString(value:string):Buffer;decryptString(value:Buffer):string};
type Stored={client_id:string;client_secret:string;refresh_token:string;scopes?:string};
export class UploadError extends Error {constructor(message:string,public kind:'auth'|'expired'|'quota'|'cancelled'|'failed'|'refused'='failed'){super(message);}}
const visibilities=['unlisted','private'];
export function publishTime(value:unknown,visibility:UploadVisibility):string {
  const at=typeof value==='string'?Date.parse(value):NaN;
  if(visibility!=='private'||!Number.isFinite(at)||at<Date.now()+10*60*1000||at>Date.now()+366*24*3600*1000)throw new UploadError('Choose a publish time at least 10 minutes from now and within a year.');
  return new Date(at).toISOString();
}
export function uploadVisibility(value:unknown):UploadVisibility {if(typeof value!=='string'||!visibilities.includes(value))throw new Error('Choose Unlisted or Private.');return value as UploadVisibility;}
const text=(value:string,max:number)=>value.replace(/[<>]/g,'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').trim().slice(0,max);

export class YouTubeAccount {
  private file:string;private stored?:Stored|null;private access?:{token:string;until:number};private pending?:{server:Server;cancel():void};
  private message='';private request:typeof fetch;private endpoints:Endpoints;private channel:string;
  constructor(private options:{directory:string;encryption:Encryption;openExternal(url:string):Promise<unknown>|unknown;changed?():void;fetch?:typeof fetch;endpoints?:Endpoints;channelId?:string;timeoutMs?:number}) {
    this.file=path.join(options.directory,'youtube-access.bin');this.request=options.fetch??fetch;this.endpoints=options.endpoints??googleEndpoints;this.channel=options.channelId??YOUTUBE_CHANNEL_ID;
  }
  private async load() {
    if(this.stored!==undefined)return this.stored;
    try{const v=JSON.parse(this.options.encryption.decryptString(await readFile(this.file)));this.stored=typeof v?.client_id==='string'&&typeof v?.client_secret==='string'&&typeof v?.refresh_token==='string'?v:null;}catch{this.stored=null;}
    return this.stored;
  }
  async status():Promise<YouTubeStatus> {const s=await this.load();return {connected:!!s,connecting:!!this.pending,can_publish:!!s?.scopes?.split(' ').includes('https://www.googleapis.com/auth/youtube.force-ssl'),message:this.message||(s?'Connected to MyChannel.':'')};}
  private async save(value:Stored) {
    if(!this.options.encryption.isEncryptionAvailable())throw new Error('Secure storage is unavailable on this PC.');
    await mkdir(this.options.directory,{recursive:true});await writeFile(this.file+'.new',this.options.encryption.encryptString(JSON.stringify(value)),{mode:0o600});await rename(this.file+'.new',this.file);this.stored=value;
  }
  async disconnect(message='') {this.pending?.cancel();this.stored=null;this.access=undefined;this.message=message;await Promise.all([rm(this.file,{force:true}),rm(this.file+'.new',{force:true})]);this.options.changed?.();}
  cancel() {this.pending?.cancel();}
  private async tokens(body:Record<string,string>) {
    const response=await this.request(this.endpoints.token,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(body).toString(),signal:AbortSignal.timeout(20000),redirect:'error'});
    const data=await response.json().catch(()=>null) as {access_token?:unknown;refresh_token?:unknown;expires_in?:unknown;error?:unknown;scope?:unknown}|null;
    if(!response.ok||typeof data?.access_token!=='string')throw new UploadError(data?.error==='invalid_grant'&&body.grant_type==='refresh_token'?'YouTube sign-in expired. Connect again.':'Google did not accept the sign-in. Check the client ID and secret.','auth');
    return {access:data.access_token,refresh:typeof data.refresh_token==='string'?data.refresh_token:undefined,seconds:Number(data.expires_in)||3000,scopes:typeof data.scope==='string'?data.scope.slice(0,1000):''};
  }
  // The sign-in must own exactly the expected channel; anything else is refused.
  private async checkChannel(token:string) {
    const response=await this.request(`${this.endpoints.api}/channels?part=id&mine=true`,{headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(20000),redirect:'error'});
    const data=await response.json().catch(()=>null) as {items?:{id?:unknown}[]}|null;
    if(!response.ok)throw new UploadError('YouTube could not confirm the channel. Try again.','auth');
    const ids=(data?.items??[]).map(item=>item.id);
    if(ids.length!==1||ids[0]!==this.channel)throw new UploadError('That sign-in is not the MyChannel channel. Connect again and pick MyChannel.','auth');
  }
  async connect(input:unknown) {
    const v=input as {client_id?:unknown;client_secret?:unknown};
    if(this.pending)throw new Error('Finish the sign-in that is already open in your browser, or cancel it.');
    if(typeof v?.client_id!=='string'||!/^[0-9]{6,20}-[a-z0-9]{10,60}\.apps\.googleusercontent\.com$/.test(v.client_id.trim())||typeof v.client_secret!=='string'||!/^[A-Za-z0-9_-]{10,200}$/.test(v.client_secret.trim()))throw new Error('Paste the Desktop app client ID and client secret from Google Cloud.');
    if(!this.options.encryption.isEncryptionAvailable())throw new Error('Secure storage is unavailable on this PC.');
    const client_id=v.client_id.trim(),client_secret=v.client_secret.trim(),verifier=randomBytes(48).toString('base64url'),state=randomBytes(24).toString('base64url');
    const server=createServer();let cancel=()=>{};
    try {
      const code=await new Promise<{code:string;redirect:string}>((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new UploadError('Sign-in timed out. Try Connect again.','cancelled')),this.options.timeoutMs??300000);
        cancel=()=>{clearTimeout(timer);reject(new UploadError('Sign-in cancelled.','cancelled'));};
        server.on('request',(request,response)=>{
          const url=new URL(request.url??'/','http://127.0.0.1');
          if(request.method!=='GET'||url.pathname!=='/'||url.searchParams.get('state')!==state){response.writeHead(400,{'Content-Type':'text/plain'}).end('Not a Shorts Factory sign-in.');return;}
          const value=url.searchParams.get('code');
          response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}).end(`<!doctype html><title>Shorts Factory</title><p style="font:16px sans-serif;margin:40px">${value?'Sign-in received. You can close this tab and go back to Shorts Factory.':'Sign-in was not completed. Go back to Shorts Factory and try again.'}</p>`);
          clearTimeout(timer);
          if(value&&value.length<2000)resolve({code:value,redirect:`http://127.0.0.1:${(server.address() as {port:number}).port}`});else reject(new UploadError('Google sign-in was not completed.','cancelled'));
        });
        server.once('error',()=>reject(new UploadError('The sign-in could not start on this PC.')));
        server.listen(0,'127.0.0.1',()=>{
          const redirect=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
          const query=new URLSearchParams({client_id,redirect_uri:redirect,response_type:'code',scope:YOUTUBE_SCOPES,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',state,access_type:'offline',prompt:'consent'});
          this.pending={server,cancel:()=>cancel()};this.message='';this.options.changed?.();
          Promise.resolve(this.options.openExternal(`${this.endpoints.auth}?${query}`)).catch(()=>reject(new UploadError('Your browser could not be opened.')));
        });
      });
      const tokens=await this.tokens({client_id,client_secret,code:code.code,code_verifier:verifier,grant_type:'authorization_code',redirect_uri:code.redirect});
      if(!tokens.refresh)throw new UploadError('Google did not return long-term access. Connect again and allow access.','auth');
      await this.checkChannel(tokens.access);
      await this.save({client_id,client_secret,refresh_token:tokens.refresh,scopes:tokens.scopes});this.access={token:tokens.access,until:Date.now()+(tokens.seconds-60)*1000};this.message='';
    }catch(error){this.message=error instanceof UploadError?error.message:'YouTube could not be connected. Try again.';throw new Error(this.message);}
    finally{this.pending=undefined;server.close();server.closeAllConnections?.();this.options.changed?.();}
  }
  async token(force=false):Promise<string> {
    const s=await this.load();if(!s)throw new UploadError('Connect YouTube first.','auth');
    if(!force&&this.access&&this.access.until>Date.now())return this.access.token;
    try{const t=await this.tokens({client_id:s.client_id,client_secret:s.client_secret,refresh_token:s.refresh_token,grant_type:'refresh_token'});this.access={token:t.access,until:Date.now()+(t.seconds-60)*1000};return t.access;}
    catch(error){if(error instanceof UploadError&&/expired/.test(error.message))await this.disconnect(error.message);throw error;}
  }
  // Called before every upload: the channel is confirmed again, not assumed from last time.
  async ready() {const token=await this.token();try{await this.checkChannel(token);}catch(error){if(error instanceof UploadError&&/not the MyChannel/.test(error.message))await this.disconnect(error.message);throw error;}}
  get api(){return {fetch:this.request,endpoints:this.endpoints,channel:this.channel};}
}

// publish_at: go public at this time (the upload is Private until then). Checked: 10 minutes to one year ahead.
export type UploadJob={publish_at?:string;file:string;bytes:number;title:string;description:string;tags?:string[];visibility:UploadVisibility;session?:string;signal:AbortSignal;onSession(uri:string):void;onProgress(sent:number,finalSent:boolean):void;chunkBytes?:number;retryMs?:number};
const videoId=/^[A-Za-z0-9_-]{6,20}$/;
export async function uploadVideo(account:Pick<YouTubeAccount,'token'|'api'>,job:UploadJob):Promise<string> {
  const {fetch:request,endpoints}=account.api,total=job.bytes,chunk=job.chunkBytes??8*1024*1024;
  if(chunk%262144!==0||total<=0)throw new UploadError('The video file is not ready to upload.');
  const cancelled=()=>{if(job.signal.aborted)throw new UploadError('Upload cancelled.','cancelled');};
  const call=async(url:string,init:RequestInit,retried=false):Promise<Response>=>{
    cancelled();
    const response=await request(url,{...init,headers:{...(init.headers as Record<string,string>),Authorization:`Bearer ${await account.token(retried)}`},signal:job.signal,redirect:'manual'});
    if(response.status===401&&!retried)return call(url,init,true);
    return response;
  };
  const done=async(response:Response)=>{const data=await response.json().catch(()=>null) as {id?:unknown}|null;if(typeof data?.id!=='string'||!videoId.test(data.id))throw new UploadError('YouTube finished the upload without a video link. Check YouTube Studio before uploading again.');return data.id;};
  const offsetOf=(response:Response)=>{const m=/^bytes=0-(\d+)$/.exec(response.headers.get('range')??'');return m?Number(m[1])+1:0;};
  const refuse=async(response:Response):Promise<never>=>{
    const body=await response.text().catch(()=>'');
    if(response.status===404)throw new UploadError('The upload expired. Start it again.','expired');
    if(response.status===403&&/quota/i.test(body))throw new UploadError('YouTube’s daily upload limit was reached. Try again tomorrow.','quota');
    if(response.status===401||response.status===403)throw new UploadError('YouTube refused the upload. Connect YouTube again.','auth');
    throw new UploadError('YouTube did not accept the upload. Try again.');
  };
  let session=job.session,offset=0;
  const status=async()=>{const r=await call(session!,{method:'PUT',headers:{'Content-Range':`bytes */${total}`}});if(r.status===308){offset=offsetOf(r);return undefined;}if(r.status===200||r.status===201)return done(r);return refuse(r);};
  if(session) {
    if(new URL(session).origin!==new URL(endpoints.upload).origin)throw new UploadError('The saved upload is not valid. Start it again.','expired');
    const finished=await status();if(finished)return finished;
  }else {
    const tags=(job.tags??[]).map(tag=>text(tag,30)).filter(Boolean).slice(0,15);
    const body=JSON.stringify({snippet:{title:text(job.title,100)||'MyChannel',description:text(job.description,5000),categoryId:'20',...(tags.length?{tags}:{})},status:{privacyStatus:uploadVisibility(job.visibility),...(job.publish_at?{publishAt:publishTime(job.publish_at,job.visibility)}:{}),selfDeclaredMadeForKids:false}});
    const r=await call(`${endpoints.upload}?uploadType=resumable&part=snippet,status`,{method:'POST',headers:{'Content-Type':'application/json; charset=UTF-8','X-Upload-Content-Length':String(total),'X-Upload-Content-Type':'video/mp4'},body});
    if(!r.ok)await refuse(r);
    const location=r.headers.get('location');
    if(!location||new URL(location).origin!==new URL(endpoints.upload).origin)throw new UploadError('YouTube did not start the upload. Try again.');
    session=location;job.onSession(location);
  }
  const handle=await open(job.file,'r');let failures=0;
  try {
    while(true) {
      cancelled();
      const size=Math.min(chunk,total-offset),buffer=Buffer.alloc(size);
      const {bytesRead}=await handle.read(buffer,0,size,offset);if(bytesRead!==size)throw new UploadError('The video file changed during upload.');
      const last=offset+size===total;
      if(last)job.onProgress(offset,true);
      let response:Response;
      try{response=await call(session,{method:'PUT',headers:{'Content-Type':'video/mp4','Content-Range':`bytes ${offset}-${offset+size-1}/${total}`},body:buffer});}
      catch(error){if(error instanceof UploadError)throw error;cancelled();response=new Response(null,{status:503});}
      if(response.status===200||response.status===201)return await done(response);
      if(response.status===308){failures=0;offset=offsetOf(response);job.onProgress(offset,false);continue;}
      if([500,502,503,504].includes(response.status)) {
        // Unknown outcome: wait, then ask YouTube how much it has instead of resending blindly.
        if(++failures>5)throw new UploadError(last?'The connection dropped at the very end. Check YouTube Studio before uploading again.':'The connection kept dropping. Upload again to continue.');
        const wait=Number(response.headers.get('retry-after'))*1000||Math.min(30000,(job.retryMs??1000)*2**(failures-1));
        await new Promise(resolve=>setTimeout(resolve,wait));
        let finished:string|undefined;try{finished=await status();}catch(error){if(error instanceof UploadError)throw error;continue;}
        if(finished)return finished;job.onProgress(offset,false);continue;
      }
      await refuse(response);
    }
  }finally{await handle.close();}
}
// Read the video back: only the requested visibility on the expected channel counts as success.
export async function confirmVideo(account:Pick<YouTubeAccount,'token'|'api'>,id:string,visibility:UploadVisibility,signal?:AbortSignal,publishAt?:string) {
  const {fetch:request,endpoints,channel}=account.api;
  const response=await request(`${endpoints.api}/videos?part=status,snippet&id=${encodeURIComponent(id)}`,{headers:{Authorization:`Bearer ${await account.token()}`},signal:signal??AbortSignal.timeout(20000),redirect:'error'});
  const data=await response.json().catch(()=>null) as {items?:{id?:string;status?:{privacyStatus?:string;uploadStatus?:string;publishAt?:string};snippet?:{channelId?:string}}[]}|null,item=data?.items?.[0];
  if(!response.ok||!item||item.id!==id)throw new UploadError('The upload finished but YouTube could not confirm it. Check YouTube Studio.');
  if(item.snippet?.channelId!==channel)throw new UploadError('The video is not on the MyChannel channel. Check YouTube Studio.');
  // A scheduled video whose time has come is Public, as asked.
  if(publishAt&&item.status?.privacyStatus==='public'&&Date.parse(publishAt)<=Date.now()+60000)return {privacy:'public' as unknown as UploadVisibility,processing:item.status?.uploadStatus==='uploaded'};
  if(item.status?.privacyStatus!==visibility)throw new UploadError(`YouTube shows this video as ${item.status?.privacyStatus??'unknown'}, not ${visibility}. Check YouTube Studio now.`);
  // The schedule must be there and match. A missing or unreadable time is not a match (NaN compares false).
  if(publishAt){const wanted=Date.parse(publishAt),shown=typeof item.status?.publishAt==='string'?Date.parse(item.status.publishAt):NaN;if(!Number.isFinite(wanted)||!Number.isFinite(shown)||Math.abs(shown-wanted)>60000)throw new UploadError('YouTube does not show the scheduled publish time for this video. Check YouTube Studio now.');}
  // And an upload without a schedule must not carry one.
  else if(item.status?.publishAt!==undefined&&item.status.publishAt!==null&&item.status.publishAt!=='')throw new UploadError('YouTube shows a publish time on this video although none was asked for. Check YouTube Studio now.');
  if(['failed','rejected','deleted'].includes(item.status?.uploadStatus??''))throw new UploadError('YouTube could not process this video. Check YouTube Studio.');
  return {privacy:item.status.privacyStatus as UploadVisibility,processing:item.status?.uploadStatus==='uploaded'};
}

// Sets the custom thumbnail once YouTube has finished processing the video (earlier, it may not stick on a Short).
// YouTube refuses custom thumbnails for channels without that permission (usually: not phone-verified yet).
export async function setThumbnail(account:Pick<YouTubeAccount,'token'|'api'>,id:string,image:Buffer,options:{tries?:number;waitMs?:number;signal?:AbortSignal}={}) {
  const {fetch:request,endpoints}=account.api,tries=options.tries??18,wait=options.waitMs??10000;
  if(image.length<100||image.length>2*1024**2||image[0]!==0xff||image[1]!==0xd8)throw new UploadError('The thumbnail must be a JPEG under 2 MB.');
  for(let i=0;;i++){
    const r=await request(`${endpoints.api}/videos?part=processingDetails,status&id=${encodeURIComponent(id)}`,{headers:{Authorization:`Bearer ${await account.token()}`},signal:options.signal??AbortSignal.timeout(20000),redirect:'error'});
    const item=(await r.json().catch(()=>null) as {items?:{processingDetails?:{processingStatus?:string};status?:{uploadStatus?:string}}[]}|null)?.items?.[0];
    if(!r.ok||!item)throw new UploadError('YouTube could not find the video to add the thumbnail to.');
    const state=item.processingDetails?.processingStatus??(item.status?.uploadStatus==='processed'?'succeeded':'processing');
    if(state==='succeeded')break;
    if(['failed','terminated'].includes(state))throw new UploadError('YouTube could not process the video, so the thumbnail was not set.');
    if(i+1>=tries)throw new UploadError('YouTube is still processing the video. Send the thumbnail again in a few minutes.');
    await new Promise(resolve=>setTimeout(resolve,wait));
  }
  const url=`${endpoints.upload.replace(/\/videos$/,'/thumbnails/set')}?videoId=${encodeURIComponent(id)}&uploadType=media`;
  const r=await request(url,{method:'POST',headers:{Authorization:`Bearer ${await account.token()}`,'Content-Type':'image/jpeg'},body:new Uint8Array(image),signal:options.signal??AbortSignal.timeout(60000),redirect:'error'});
  if(r.ok)return;
  if(r.status===403)throw new UploadError('YouTube did not allow a custom thumbnail for this channel yet. Check YouTube Studio → Settings → Channel → Feature eligibility (usually phone verification).','refused');
  if(r.status===429)throw new UploadError('YouTube says too many thumbnails were sent recently. Try again later.','quota');
  throw new UploadError(`YouTube did not accept the thumbnail (${r.status}).`);
}

// Changes an uploaded video to Public, only when the owner asks. The current status is read first and sent back
// unchanged except for privacy, because YouTube clears any status field that is left out of an update.
export async function makePublic(account:Pick<YouTubeAccount,'token'|'api'>,id:string) {
  const {fetch:request,endpoints,channel}=account.api,auth=async()=>({Authorization:`Bearer ${await account.token()}`});
  const read=async()=>{const r=await request(`${endpoints.api}/videos?part=status,snippet&id=${encodeURIComponent(id)}`,{headers:await auth(),signal:AbortSignal.timeout(20000),redirect:'error'});const item=(await r.json().catch(()=>null) as {items?:{id?:string;status?:Record<string,unknown>;snippet?:{channelId?:string}}[]}|null)?.items?.[0];if(!r.ok||!item||item.id!==id)throw new UploadError('YouTube could not find this video. Check YouTube Studio.');if(item.snippet?.channelId!==channel)throw new UploadError('This video is not on the MyChannel channel.');return item.status??{};};
  const current=await read();if(current.privacyStatus==='public')return;
  const keep:Record<string,unknown>={};for(const key of ['license','embeddable','publicStatsViewable','selfDeclaredMadeForKids','containsSyntheticMedia'])if(current[key]!==undefined)keep[key]=current[key];
  const r=await request(`${endpoints.api}/videos?part=status`,{method:'PUT',headers:{...await auth(),'Content-Type':'application/json; charset=UTF-8'},body:JSON.stringify({id,status:{...keep,privacyStatus:'public'}}),signal:AbortSignal.timeout(20000),redirect:'error'});
  if(r.status===403||r.status===401)throw new UploadError('Reconnect YouTube once to allow making videos public: Disconnect, then Connect YouTube again.','refused');
  if(!r.ok)throw new UploadError(`YouTube did not change the video (${r.status}). Check YouTube Studio.`);
  if((await read()).privacyStatus!=='public')throw new UploadError('YouTube does not show the video as Public yet. Check YouTube Studio.');
}

// Changes the title, description and tags of a video that is already on YouTube. YouTube deletes any snippet
// field left out of an update, so the current snippet is read first and sent back with only those three changed.
export async function updateDetails(account:Pick<YouTubeAccount,'token'|'api'>,id:string,details:{title:string;description:string;tags?:string[]}) {
  const {fetch:request,endpoints,channel}=account.api,auth=async()=>({Authorization:`Bearer ${await account.token()}`});
  const read=async()=>{const r=await request(`${endpoints.api}/videos?part=snippet&id=${encodeURIComponent(id)}`,{headers:await auth(),signal:AbortSignal.timeout(20000),redirect:'error'});const item=(await r.json().catch(()=>null) as {items?:{id?:string;snippet?:Record<string,unknown>}[]}|null)?.items?.[0];if(!r.ok||!item||item.id!==id||!item.snippet)throw new UploadError('YouTube could not find this video. Check YouTube Studio.');if(item.snippet.channelId!==channel)throw new UploadError('This video is not on the MyChannel channel.');return item.snippet;};
  const current=await read(),title=text(details.title,100)||'MyChannel',description=text(details.description,5000),tags=(details.tags??[]).map(tag=>text(tag,30)).filter(Boolean).slice(0,15);
  const snippet:Record<string,unknown>={categoryId:typeof current.categoryId==='string'?current.categoryId:'20',title,description,tags};
  for(const key of ['defaultLanguage','defaultAudioLanguage'])if(typeof current[key]==='string')snippet[key]=current[key];
  const r=await request(`${endpoints.api}/videos?part=snippet`,{method:'PUT',headers:{...await auth(),'Content-Type':'application/json; charset=UTF-8'},body:JSON.stringify({id,snippet}),signal:AbortSignal.timeout(20000),redirect:'error'});
  if(r.status===403||r.status===401)throw new UploadError('Reconnect YouTube once to allow changing videos: Disconnect, then Connect YouTube again.','refused');
  if(!r.ok)throw new UploadError(`YouTube did not change the video (${r.status}). Check YouTube Studio.`);
  const after=await read();if(after.title!==title||after.description!==description)throw new UploadError('YouTube does not show the new title and description yet. Check YouTube Studio.');
}
// Makes an earlier version Private (reversible in YouTube Studio), used when a corrected version replaces it.
export async function makePrivate(account:Pick<YouTubeAccount,'token'|'api'>,id:string) {
  const {fetch:request,endpoints,channel}=account.api,auth=async()=>({Authorization:`Bearer ${await account.token()}`});
  const read=async()=>{const r=await request(`${endpoints.api}/videos?part=status,snippet&id=${encodeURIComponent(id)}`,{headers:await auth(),signal:AbortSignal.timeout(20000),redirect:'error'});const item=(await r.json().catch(()=>null) as {items?:{id?:string;status?:Record<string,unknown>;snippet?:{channelId?:string}}[]}|null)?.items?.[0];if(!r.ok||!item||item.id!==id)throw new UploadError('YouTube could not find this video. It may already be deleted; check YouTube Studio.');if(item.snippet?.channelId!==channel)throw new UploadError('This video is not on the MyChannel channel.');return item.status??{};};
  const current=await read();if(current.privacyStatus==='private')return;
  const keep:Record<string,unknown>={};for(const key of ['license','embeddable','publicStatsViewable','selfDeclaredMadeForKids','containsSyntheticMedia'])if(current[key]!==undefined)keep[key]=current[key];
  const r=await request(`${endpoints.api}/videos?part=status`,{method:'PUT',headers:{...await auth(),'Content-Type':'application/json; charset=UTF-8'},body:JSON.stringify({id,status:{...keep,privacyStatus:'private'}}),signal:AbortSignal.timeout(20000),redirect:'error'});
  if(r.status===403||r.status===401)throw new UploadError('Reconnect YouTube once to allow changing videos: Disconnect, then Connect YouTube again.','refused');
  if(!r.ok)throw new UploadError(`YouTube did not change the video (${r.status}). Check YouTube Studio.`);
  if((await read()).privacyStatus!=='private')throw new UploadError('YouTube does not show the video as Private yet. Check YouTube Studio.');
}

// Views, likes and comments of our own uploads (videos.list, 1 quota unit per 50 videos; read-only). Videos YouTube
// no longer returns (deleted) are simply missing from the result.
export type VideoStats={views:number;likes:number;comments:number;published_at?:string;privacy?:string};
export async function videoStats(account:Pick<YouTubeAccount,'token'|'api'>,ids:string[],signal?:AbortSignal):Promise<Map<string,VideoStats>> {
  const {fetch:request,endpoints,channel}=account.api,out=new Map<string,VideoStats>();
  const wanted=[...new Set(ids.filter(id=>/^[A-Za-z0-9_-]{11}$/.test(id)))];
  for(let i=0;i<wanted.length;i+=50){
    const batch=wanted.slice(i,i+50);
    const response=await request(`${endpoints.api}/videos?part=statistics,snippet,status&id=${batch.map(encodeURIComponent).join(',')}`,{headers:{Authorization:`Bearer ${await account.token()}`},signal:signal??AbortSignal.timeout(20000),redirect:'error'});
    if(!response.ok)throw new UploadError(`YouTube did not give the view counts (${response.status}).`);
    const data=await response.json().catch(()=>null) as {items?:{id?:string;statistics?:{viewCount?:string;likeCount?:string;commentCount?:string};snippet?:{channelId?:string;publishedAt?:string};status?:{privacyStatus?:string}}[]}|null;
    for(const item of data?.items??[]){
      // Only videos on our own channel count.
      if(!item.id||!batch.includes(item.id)||item.snippet?.channelId!==channel)continue;
      const n=(v?:string)=>{const x=Number(v);return Number.isFinite(x)&&x>=0?Math.floor(x):0;};
      out.set(item.id,{views:n(item.statistics?.viewCount),likes:n(item.statistics?.likeCount),comments:n(item.statistics?.commentCount),...(item.snippet?.publishedAt?{published_at:item.snippet.publishedAt}:{}),...(item.status?.privacyStatus?{privacy:item.status.privacyStatus}:{})});
    }
  }
  return out;
}
