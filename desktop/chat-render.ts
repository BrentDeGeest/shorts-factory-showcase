// Twitch chat in a Short. The messages are the real ones the app read from the stream's chat (names, colours, badges,
// Twitch emotes), saved with the clip as chat.json. TwitchDownloader (MIT, an optional one-time download) draws them
// exactly like Twitch's chat panel, fetching emote images (Twitch, 7TV, BTTV, FFZ) itself. Nothing is sent anywhere else.
import path from 'node:path';
import { readFile, writeFile, stat, realpath, mkdir } from 'node:fs/promises';
import { runMedia } from './capture-process.js';
import type { ChatMessage } from '../packages/contracts/src/chat.js';

// What a clip keeps: offsets in seconds from the start of the clip's original video.
export type SavedChat={version:1;room_id?:string;channel:string;messages:{t:number;id:string;name:string;login?:string;user_id:string;color?:string;badges?:string;emotes?:string;text:string}[]};
export function savedChat(channel:string,captureStart:number,messages:ChatMessage[]):SavedChat {
  const room=messages.find(m=>m.room_id)?.room_id;
  return {version:1,channel,...(room?{room_id:room}:{}),messages:messages.slice(0,5000).map(m=>({t:Math.round((m.at-captureStart)/10)/100,id:m.id,name:m.author,...(m.login?{login:m.login}:{}),user_id:m.author_id,...(m.color?{color:m.color}:{}),...(m.badges?{badges:m.badges}:{}),...(m.emotes?{emotes:m.emotes}:{}),text:m.text}))};
}
// Twitch's emote tag ("25:0-4,12-16/1902:6-10") gives character positions in the message (UTF-16 code points).
function fragments(text:string,emotes?:string) {
  const spans:{id:string;begin:number;end:number}[]=[];
  for(const part of (emotes??'').split('/'))if(part){const [id,ranges]=part.split(':');if(!/^[0-9A-Za-z_]{1,60}$/.test(id??''))continue;for(const r of (ranges??'').split(',')){const m=/^(\d{1,4})-(\d{1,4})$/.exec(r);if(m)spans.push({id,begin:+m[1],end:+m[2]});}}
  spans.sort((a,b)=>a.begin-b.begin);
  const chars=[...text],out:{text:string;emoticon:{emoticon_id:string}|null}[]=[];let at=0;
  for(const s of spans){if(s.begin<at||s.end>=chars.length||s.end<s.begin)continue;if(s.begin>at)out.push({text:chars.slice(at,s.begin).join(''),emoticon:null});out.push({text:chars.slice(s.begin,s.end+1).join(''),emoticon:{emoticon_id:s.id}});at=s.end+1;}
  if(at<chars.length)out.push({text:chars.slice(at).join(''),emoticon:null});
  return {fragments:out.length?out:[{text,emoticon:null}],emoticons:spans.map(s=>({_id:s.id,begin:s.begin,end:s.end}))};
}
// TwitchDownloader's chat file. Messages the owner switched off are left out.
export function twitchDownloaderJson(chat:SavedChat,streamer:string,hidden:string[]=[]) {
  const now=new Date().toISOString(),skip=new Set(hidden);
  const comments=chat.messages.filter(m=>!skip.has(m.id)&&m.t>=0).map(m=>{const f=fragments(m.text,m.emotes);return {_id:m.id,created_at:now,channel_id:chat.room_id??'0',content_type:'video',content_id:'0',content_offset_seconds:m.t,
    commenter:{display_name:m.name,_id:m.user_id,name:(m.login??m.name).toLowerCase(),bio:null,created_at:now,updated_at:now,logo:null},
    message:{body:m.text,bits_spent:0,fragments:f.fragments,user_badges:(m.badges??'').split(',').filter(Boolean).map(b=>{const [id,version]=b.split('/');return {_id:id,version:version??'1'};}),user_color:m.color??null,user_notice_params:null,emoticons:f.emoticons}};});
  return {FileInfo:{Version:{Major:1,Minor:4,Patch:0},CreatedAt:now,UpdatedAt:now},streamer:{name:streamer,login:chat.channel,id:Number(chat.room_id??0)},video:{title:'',description:'',id:'0',created_at:now,start:0,end:Math.max(1,...chat.messages.map(m=>m.t))+5,length:-1,viewCount:0,game:'',chapters:[]},comments,embeddedData:null};
}
export type ChatToolState={phase:string;percent:number;ready:boolean};
export class ChatRenderer {
  state:ChatToolState={phase:'Not set up',percent:0,ready:false};private exe?:string;private installing?:Promise<void>;private controller?:AbortController;
  constructor(private options:{directory:string;python:string;script:string;changed():void}) {}
  async load(){try{const data=JSON.parse(await readFile(path.join(this.options.directory,'ready.json'),'utf8'));if(data.version!==1||typeof data.exe!=='string'||path.isAbsolute(data.exe))throw new Error();const root=await realpath(this.options.directory),file=await realpath(path.resolve(root,data.exe));if(!file.startsWith(root+path.sep)||!(await stat(file)).isFile())throw new Error();this.exe=file;this.state={phase:'Ready',percent:100,ready:true};return true;}catch{return false;}}
  install(){
    if(this.state.ready)return Promise.resolve();if(this.installing)return this.installing;this.controller=new AbortController();
    this.installing=(async()=>{await mkdir(path.dirname(this.options.directory),{recursive:true});this.state={phase:'Downloading the chat renderer',percent:0,ready:false};this.options.changed();
      await runMedia(this.options.python,['-I','-X','utf8',this.options.script,this.options.directory],{signal:this.controller!.signal,timeout:30*60*1000,line:line=>{try{const d=JSON.parse(line);if(typeof d.phase==='string'&&Number.isFinite(d.percent)){this.state={phase:d.phase,percent:d.percent,ready:false};this.options.changed();}}catch{}}});
      if(!(await this.load()))throw new Error('Chat renderer setup failed');this.options.changed();
    })().catch(error=>{this.state={phase:'Setup didn’t finish. Try again.',percent:0,ready:false};this.options.changed();throw error;}).finally(()=>{this.installing=undefined;this.controller=undefined;});
    return this.installing;
  }
  cancel(){this.controller?.abort();}
  // A chat strip for the cut (start–end in seconds of the clip), Twitch's dark panel at phone size.
  async render(o:{chat:SavedChat;streamer:string;hidden?:string[];start:number;end:number;width:number;height:number;dir:string;ffmpeg:string;signal:AbortSignal}){
    if(!this.exe&&!(await this.load()))throw new Error('Install the chat renderer first (Home → Finish setting up).');
    const input=path.join(o.dir,'chat-td.json'),output=path.join(o.dir,'chat.mp4');
    await writeFile(input,JSON.stringify(twitchDownloaderJson(o.chat,o.streamer,o.hidden)));
    await runMedia(this.exe!,['chatrender','-i',input,'-o',output,'-w',String(o.width),'-h',String(o.height),'--font-size','26','--framerate','30','--update-rate','0.2','-b',String(Math.max(0,o.start)),'-e',String(o.end),'--background-color','#18181B','--ffmpeg-path',o.ffmpeg,'--temp-path',path.join(this.options.directory,'cache'),'--collision','Overwrite'],{cwd:o.dir,signal:o.signal,timeout:600000});
    return output;
  }
}
