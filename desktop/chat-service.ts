import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { defaultDetection, detectionSettings, type DetectionSettings } from '../packages/contracts/src/chat.js';
import { randomUUID } from 'node:crypto';
import { ChatAnalyser, parseIrc } from './chat-analysis.js';
import { strongMoment } from './chat-analysis.js';
import type { ChatSession, ChatMoment, ChatReading } from '../packages/contracts/src/chat.js';

type Running = {data:ChatSession;analyser:ChatAnalyser;socket?:WebSocket;retry?:ReturnType<typeof setTimeout>;failures:number;generation:number;stopped:boolean;lastNetwork:number;seen:Map<string,true>;candidate?:{state:string;since:number;emitted?:boolean};lastMoment:number;recent?:import('../packages/contracts/src/chat.js').ChatMessage[]};
const unknown=(reason:string):ChatReading=>({state:'unknown',score:null,reasons:[reason],messages_per_minute:0,active_chatters:0,baseline_per_minute:0,reaction_percent:0,lull_mentions:0,filtered_messages:0});
export class ChatService {
  onMoment?:(sourceId:string,moment:ChatMoment)=>void;
  private settings=new Map<string,DetectionSettings>();
  private sessions=new Map<string,Running>();
  private timer:ReturnType<typeof setInterval>;
  constructor(private changed:()=>void,private socketFactory:(url:string)=>WebSocket=url=>new WebSocket(url),private settingsFile?:string) {
    if(settingsFile)try{for(const [id,value] of Object.entries(JSON.parse(readFileSync(settingsFile,'utf8'))))this.settings.set(id,detectionSettings(value));}catch{}
    this.timer=setInterval(()=>{this.tick();this.changed();},2000);
  }
  start(id:string,channel:string) {
    if(!/^[a-z0-9_]{1,25}$/.test(channel)) throw new Error('Invalid channel');
    const old=this.sessions.get(id);
    if(old && !old.stopped)return;
    if([...this.sessions.values()].filter(session=>!session.stopped).length >= 8)throw new Error('Eight chats are already running. Stop one before adding another.');
    // Stopped sessions need not accumulate across an arbitrarily large watchlist.
    if(this.sessions.size >= 20)for(const [key,value]of this.sessions)if(value.stopped){this.sessions.delete(key);break;}
    const now=Date.now();
    const running:Running={data:{source_id:id,channel,status:'connecting',message:'Connecting chat…',received:0,started_at:now,connected_at:null,last_message_at:null,reconnects:0,excited_moments:0,quiet_moments:0,reading:unknown('Waiting for the chat connection.'),messages:[],moments:[]},analyser:new ChatAnalyser(now),failures:0,generation:0,stopped:false,lastNetwork:now,seen:new Map(),lastMoment:0};
    this.sessions.set(id,running);this.connect(running);this.changed();
  }
  private connect(session:Running) {
    if(session.stopped)return;
    const generation=++session.generation;
    session.data.status=session.failures?'reconnecting':'connecting';
    session.data.message=session.failures?'Chat disconnected. Reconnecting…':'Connecting chat…';
    session.data.reading=unknown('Waiting for a healthy chat connection.');
    const socket=this.socketFactory('wss://irc-ws.chat.twitch.tv:443');session.socket=socket;
    const current=()=>!session.stopped && generation === session.generation;
    let buffer='';
    socket.onopen=()=>{
      if(!current()){socket.close();return;}
      session.lastNetwork=Date.now();
      socket.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      socket.send(`NICK justinfan${Math.floor(100000000+Math.random()*899999999)}`);
      socket.send(`JOIN #${session.data.channel}`);
    };
    socket.onmessage=event=>{
      if(!current())return;
      session.lastNetwork=Date.now();
      const text=typeof event.data === 'string'?event.data:'';
      if(text.length > 262144 || buffer.length+text.length > 262144){socket.close();return;}
      buffer+=text;const lines=buffer.split('\r\n');buffer=lines.pop() ?? '';
      for(const line of lines.slice(0,1000)) {
        if(line.startsWith('PING ')){socket.send('PONG :tmi.twitch.tv');continue;}
        const parsed=parseIrc(line);if(!parsed)continue;
        if(parsed.command === 'RECONNECT'){socket.close();break;}
        if(parsed.command === 'NOTICE' && /authentication|login unsuccessful|improperly formatted auth/i.test(line)) {
          this.fail(session,'Twitch did not accept the public chat connection. Stop and try again later.');break;
        }
        if(parsed.channel !== session.data.channel)continue;
        if(parsed.command === 'ROOMSTATE' && session.data.status !== 'connected') {
          session.data.status='connected';session.data.message='Chat connected';
          session.analyser=new ChatAnalyser(Date.now());session.data.connected_at=Date.now();
          session.candidate=undefined;
        }
        if(parsed.command === 'CLEARCHAT') {
          const author=parsed.tags['target-user-id'];
          session.data.messages=author?session.data.messages.filter(message=>message.author_id !== author):[];session.recent=author?(session.recent??[]).filter(message=>message.author_id !== author):[];
          session.analyser.clear(author);
        }
        if(parsed.command === 'CLEARMSG' && parsed.tags['target-msg-id']) {
          const id=parsed.tags['target-msg-id'];session.data.messages=session.data.messages.filter(message=>message.id !== id);session.recent=(session.recent??[]).filter(message=>message.id !== id);session.analyser.remove(id);
        }
        if(parsed.message && session.data.status === 'connected') {
          if(session.seen.has(parsed.message.id))continue;
          session.seen.set(parsed.message.id,true);
          if(session.seen.size > 5000)session.seen.delete(session.seen.keys().next().value!);
          session.data.received++;session.data.last_message_at=Date.now();session.analyser.add(parsed.message);
          session.data.messages.push(parsed.message);
          // Four minutes of chat for the clips' saved chat, also in the busiest chats; old messages are dropped in batches.
          const recent=session.recent??=[];recent.push(parsed.message);if(recent.length%500===0||recent.length>120000){const cutoff=Date.now()-240000;let drop=0;while(drop<recent.length&&(recent[drop].at<cutoff||recent.length-drop>120000))drop++;if(drop)recent.splice(0,drop);}
          if(session.data.messages.length > 80)session.data.messages.shift();
        }
      }
    };
    socket.onerror=()=>{if(current())socket.close();};
    socket.onclose=()=>{
      if(!current())return;
      session.failures++;session.data.reconnects++;
      if(session.failures > 6){this.fail(session,'Chat could not reconnect. Try Start analysis again.');return;}
      session.data.status='reconnecting';session.data.message='Chat disconnected. Reconnecting…';
      session.data.reading=unknown('Connection interrupted; quiet-period detection is paused.');session.candidate=undefined;
      session.retry=setTimeout(()=>this.connect(session),Math.min(30000,1000*2**(session.failures-1))+Math.random()*500);
      this.changed();
    };
  }
  private fail(session:Running,message:string) {
    session.stopped=true;session.generation++;clearTimeout(session.retry);session.socket?.close();
    session.data.status='error';session.data.message=message;session.data.reading=unknown(message);this.changed();
  }
  private tick() {
    const now=Date.now();
    for(const session of this.sessions.values()) {
      if(session.stopped)continue;
      if(session.data.status !== 'connected') {
        if(now-session.lastNetwork > 20000 && session.socket && session.socket.readyState < WebSocket.CLOSING) session.socket.close();
        continue;
      }
      if(now-session.lastNetwork > 360000){session.socket?.close();continue;}
      if(session.data.connected_at && now-session.data.connected_at > 60000)session.failures=0;
      session.data.reading=session.analyser.reading(now,this.getSettings(session.data.source_id));
      const state=session.data.reading.state;
      if(state !== 'excited' && state !== 'quiet'){session.candidate=undefined;continue;}
      if(session.candidate?.state !== state)session.candidate={state,since:now};
      const stable=now-session.candidate.since >= (state === 'excited'?this.getSettings(session.data.source_id).sustain_seconds*1000:15000);
      if(stable && !session.candidate.emitted && now-session.lastMoment >= this.getSettings(session.data.source_id).cooldown_seconds*1000) {
        const moment:ChatMoment={id:randomUUID(),at:now,event_at:session.candidate.since,state,reason:session.data.reading.reasons[0],score:session.data.reading.score,strong:strongMoment(session.data.reading)};
        if(state === 'excited')session.data.excited_moments++;else session.data.quiet_moments++;
        session.data.moments.push(moment);if(session.data.moments.length>30)session.data.moments.shift();
        session.lastMoment=now;session.candidate.emitted=true;
        this.onMoment?.(session.data.source_id,moment);
      }
    }
  }
  getSettings(id:string):DetectionSettings {return {...(this.settings.get(id) ?? defaultDetection)};}
  setSettings(id:string,value:unknown) {
    const next=detectionSettings(value),all=new Map(this.settings);all.set(id,next);
    if(this.settingsFile){writeFileSync(this.settingsFile+'.tmp',JSON.stringify(Object.fromEntries(all)));renameSync(this.settingsFile+'.tmp',this.settingsFile);}
    this.settings=all;const session=this.sessions.get(id);if(session)session.candidate=undefined;this.changed();return next;
  }
  // The chat around a captured moment (moderator deletions already removed), for saving with the clip.
  window(id:string,from:number,to:number){return (this.sessions.get(id)?.recent??[]).filter(m=>m.at>=from&&m.at<=to).map(m=>({...m}));}
  list():ChatSession[] {return [...this.sessions.values()].map(session=>({...session.data,messages:[...session.data.messages],moments:[...session.data.moments]}));}
  stop(id:string) {
    const session=this.sessions.get(id);if(!session)return;
    session.stopped=true;session.generation++;clearTimeout(session.retry);session.socket?.close();
    session.data.status='stopped';session.data.message='Chat paused.';session.data.messages=[];
    session.data.reading=unknown('Analysis is stopped.');session.analyser.clear();this.changed();
  }
  remove(id:string) {this.stop(id);this.sessions.delete(id);this.changed();}
  close() {clearInterval(this.timer);for(const id of this.sessions.keys())this.stop(id);this.sessions.clear();}
}
