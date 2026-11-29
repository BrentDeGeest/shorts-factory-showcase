import { defaultDetection, type DetectionSettings } from '../packages/contracts/src/chat.js';
import type { ChatMessage, ChatReading } from '../packages/contracts/src/chat.js';

// Big chats react with emotes and one-letter spam (W, 💀, ICANT, OMEGALUL) more than with words.
const excitement = /\b(pog(?:champ|gers|u)?|hype|wow|omg|holy|insane|clutch|lets?\s*go|let'?s\s*go|no\s*way|crazy|unreal|goat|gg|ace|pentakill|penta|lmf?ao+|rofl|lol|kekw|kekl|lulw?|omegalul|icant|monkas|pepehands|sheesh|wtf|ayo+|wide(?:peepo)?happy|clap)\b|^\s*w+\s*$|[🔥🤯😱😂🤣💀😭]|!{2,}/iu;
const lull = /\b(boring|bored|sleepy|snoozefest|nothing happening|dead chat|resident\s*sleeper|residentsleeper)\b|[😴🥱]/iu;
export class ChatAnalyser {
  private messages:ChatMessage[]=[];
  private truncatedAt=0;
  constructor(private started:number) {}
  add(message:ChatMessage) {
    if(!message.text || message.text.length > 500) return;
    this.messages.push(message);
    // Room for the busiest chats (hundreds of messages a second): trimmed in batches, not one by one.
    if(this.messages.length > 65000) {const removed=this.messages.splice(0,this.messages.length-60000);this.truncatedAt=removed.at(-1)!.at;}
  }
  remove(id:string) {this.messages=this.messages.filter(message=>message.id !== id);}
  clear(author?:string) {this.messages=author ? this.messages.filter(message=>message.author_id !== author) : [];}
  reading(now:number,settings:DetectionSettings=defaultDetection):ChatReading {
    const limits=settings.sensitivity==='sensitive'?{messages:6,users:3,ratio:1.7,reactions:.35}:settings.sensitivity==='selective'?{messages:12,users:6,ratio:3,reactions:.6}:{messages:8,users:4,ratio:2.2,reactions:.45};
    this.messages=this.messages.filter(message=>message.at >= now-135000 && message.at <= now);
    // Each author contributes at most three different messages per 15 seconds.
    // Repeated spam from one account cannot create a burst on its own.
    const dedup=new Set<string>(),counts=new Map<string,number>();
    const effective=this.messages.filter(message=> {
      const bucket=Math.floor(message.at/15000),key=`${message.author_id}:${bucket}`;
      const text=message.text.toLowerCase().replace(/\s+/g,' ').trim();
      const unique=`${key}:${text}`;
      if(dedup.has(unique) || (counts.get(key) ?? 0) >= 3) return false;
      dedup.add(unique);counts.set(key,(counts.get(key) ?? 0)+1);return true;
    });
    const current=effective.filter(message=>message.at > now-15000);
    const previous=effective.filter(message=>message.at <= now-15000 && message.at > now-105000);
    const users=new Set(current.map(message=>message.author_id)).size;
    const age=Math.max(0,(now-this.started)/1000);
    const observedBaseline=Math.max(1,(now-15000-Math.max(this.started,now-105000,this.truncatedAt))/1000);
    const baseline=previous.length*60/observedBaseline;
    const rate=current.length*4;
    const ratio=rate/Math.max(4,baseline);
    const positive=current.filter(message=>excitement.test(message.text)).length;
    const bored=current.filter(message=>lull.test(message.text)).length;
    const fraction=positive/Math.max(1,current.length);
    // In a huge chat a share of messages always reacts (W, emotes); a reaction burst is a clear rise above that usual share.
    const usual=previous.length>=200?previous.filter(message=>excitement.test(message.text)).length/previous.length:0,reacting=fraction>=limits.reactions&&fraction>=usual+.15;
    const base={messages_per_minute:rate,active_chatters:users,baseline_per_minute:Math.round(baseline),reaction_percent:Math.round(fraction*100),lull_mentions:bored,filtered_messages:Math.max(0,this.messages.filter(message=>message.at>now-15000).length-current.length)};
    if(!effective.length) return {...base,state:age<30?'learning':'unknown',score:null,reasons:[age<30?'Learning this chat’s normal pace.':'No chat messages yet. The stream may be quiet or offline; there is not enough evidence to judge.']};
    if(current.length >= limits.messages && users >= limits.users && ((age >= 30 && previous.length >= 8 && ratio >= limits.ratio) || reacting)) {
      const reasons=[reacting?'Several chatters are posting strong reactions.':'Chat activity rose sharply above its recent pace.'];
      if(previous.length >= 8 && ratio >= 1.4) reasons.push(`About ${Math.min(99,ratio).toFixed(1)}× the recent chat pace.`);
      if(age < 30) reasons.push('Still learning the channel baseline.');
      return {...base,state:'excited',score:Math.min(100,Math.round(55+Math.min(25,ratio*7)+fraction*20)),reasons};
    }
    if(age < 30 || previous.length < 8) return {...base,state:'learning',score:null,reasons:['Learning this channel’s normal chat pace. Sparse chat takes longer to assess.']};
    if((age >= 60 && previous.length >= 20 && ratio < .2) || (bored >= 3 && users >= 3 && bored/current.length >= .3))
      return {...base,state:'quiet',score:Math.round(Math.min(25,ratio*20)),reasons:[bored >= 3?'Several chatters mention boredom or sleepiness.':'Chat has slowed down compared with its recent pace.','This suggests a possible lull, not proof that the gameplay is boring.']};
    if(ratio >= 1.4 && users >= 3) return {...base,state:'active',score:Math.min(69,Math.round(35+ratio*8+fraction*15)),reasons:['More chat activity than the recent baseline, without a strong excitement signal.']};
    return {...base,state:'steady',score:Math.round(Math.min(55,20+ratio*15+fraction*20)),reasons:['Chat is close to its recent pace. No strong excitement or lull signal.']};
  }
}

function unescapeTag(value:string) {return value.replace(/\\([s:nr\\])/g,(_match,key:string)=>({s:' ',':':';',n:' ',r:' ','\\':'\\'}[key] ?? key));}
export function parseIrc(line:string): {command:string;channel?:string;tags:Record<string,string>;message?:ChatMessage} | null {
  if(line.length > 16000) return null;
  const tags:Record<string,string>=Object.create(null);
  if(line.startsWith('@')) {
    const end=line.indexOf(' ');if(end<0)return null;
    for(const part of line.slice(1,end).split(';')) {const split=part.indexOf('=');if(split>0)tags[part.slice(0,split)]=unescapeTag(part.slice(split+1));}
    line=line.slice(end+1);
  }
  const match=/^(?::([^ ]+) )?([A-Z0-9]+)(?: #([a-z0-9_]+))?(?: (.*))?$/.exec(line);
  if(!match) return null;
  const [,prefix,command,channel,tail]=match;
  if(command !== 'PRIVMSG' || !prefix || !channel || !tail?.startsWith(':')) return {command,channel,tags};
  const nick=prefix.split('!')[0];if(!/^[a-z0-9_]{1,25}$/i.test(nick))return null;
  const text=tail.slice(1).replace(/^\u0001ACTION /,'').replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,500);
  const color=/^#[0-9A-Fa-f]{6}$/.test(tags.color??'')?tags.color:undefined,badges=/^[a-z0-9_-]{1,40}\/[A-Za-z0-9_-]{1,40}(,[a-z0-9_-]{1,40}\/[A-Za-z0-9_-]{1,40}){0,9}$/.test(tags.badges??'')?tags.badges:undefined,emotes=/^[0-9A-Za-z_]{1,60}:[0-9,-]{1,400}(\/[0-9A-Za-z_]{1,60}:[0-9,-]{1,400}){0,40}$/.test(tags.emotes??'')?tags.emotes:undefined,room=/^\d{1,20}$/.test(tags['room-id']??'')?tags['room-id']:undefined;
  return {command,channel,tags,message:{id:(tags.id || `${Date.now()}-${Math.random()}`).slice(0,100),author:(tags['display-name'] || nick).replace(/[\x00-\x1f]/g,'').slice(0,50),author_id:(tags['user-id'] || nick).slice(0,50),text,at:Date.now(),login:nick.toLowerCase(),...(color?{color}:{}),...(badges?{badges}:{}),...(emotes?{emotes}:{}),...(room?{room_id:room}:{})}};
}

// "Important" is reserved for the strongest chat reactions: a score of 90 or more (several times the stream's own
// pace and at least half the chat reacting), ten or more people chatting, and a learned baseline. It says chat
// exploded; it cannot see what happened on screen.
export const strongMoment=(reading:{state:string;score:number|null;active_chatters:number;reasons:string[]})=>reading.state==='excited'&&(reading.score??0)>=90&&reading.active_chatters>=10&&!reading.reasons.some(r=>/learning/i.test(r));
