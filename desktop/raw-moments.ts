// Finding clip-worthy moments in a long finished video (a streamer's "raw" YouTube upload), where there is no live chat
// to say what was exciting. Only local signals: the speech text (the same reading as live clips, clip-quality.ts) and
// how loud each second is compared with the rest of the video (shouting, laughing, a big reaction).
// Also the gambling filter for clip campaigns: OhnePixel's campaign forbids gambling or casino content anywhere.
import type { SpeechSegment } from '../packages/contracts/src/capture.js';
import { clipInsight, priorityGame } from './clip-quality.js';

// Case openings, unboxings, casinos and gamble sites. CS2 market and skin-price talk is fine (owner, 27 Nov 2026).
export const gamblingWords=/\b(case(?:s)? open(?:ing|ings|ed)?|open(?:ing|ed)? (?:\w+ ){0,2}(?:cases?|capsules?)|rip(?:ping|ped)? (?:\w+ ){0,2}(?:cases|capsules)|case battles?|capsules? open\w*|unbox(?:ing|ed)?|stake\.(?:com|us)|on stake\b|stake code|gamba|gambl\w*|casino\w*|slot machines?|roulette|jackpot|blackjack|poker|crash game|coin ?flip|csgo ?roll|csgoempire|hellcase|skin ?club|gamdom|clash\.gg|keydrop|key-drop|daddyskins|farmskins|csgo ?luck|sportsbook|parlay)\b/i;
export const gamblingGame=/slots|casino|gambl|poker|blackjack|roulette/i;
export const isGamblingText=(text:string)=>gamblingWords.test(text);

// The game a raw upload is about, from its title (YouTube has no Twitch category). Unknown stays empty.
const games:[RegExp,string][]=[
  [/\bgta ?(?:6|vi)\b|grand theft auto (?:6|vi)\b|\bgta\b/i,'Grand Theft Auto VI'],
  [/\bkrillion\b/i,'Krillion'],
  [/\bcs ?2\b|counter[- ]?strike|\bcsgo\b|\bcs:go\b/i,'Counter-Strike'],
  [/\broblox\b/i,'Roblox'],
  [/\bminecraft\b/i,'Minecraft'],
  [/\bgeoguessr\b/i,'GeoGuessr'],
  [/\b(?:react(?:s|ing)?|reaction|tiktok|youtube|internet|exposed|snacks|tries|guessing|price|art)\b/i,'Just Chatting'],
];
export function gameFromTitle(title:string){for(const [pattern,game] of games)if(pattern.test(title))return game;return '';}

// A YouTube channel link, made into its Videos tab. Only YouTube channels (an @handle, /channel/UC…, /c/ or /user/).
export function rawChannelUrl(value:unknown){
  if(typeof value!=='string'||value.length>300)throw new Error('Paste a YouTube channel link, like youtube.com/@ohnepixelraw.');
  const typed=value.trim().replace(/^@/,'https://www.youtube.com/@');
  let url:URL;try{url=new URL(/^https?:\/\//i.test(typed)?typed:`https://${typed}`);}catch{throw new Error('Paste a YouTube channel link, like youtube.com/@ohnepixelraw.');}
  // A Twitch channel: its past broadcasts (twitch.tv/<name> or twitch.tv/<name>/videos).
  if(['www.twitch.tv','twitch.tv','m.twitch.tv'].includes(url.hostname.toLowerCase())&&!url.username&&!url.password&&!url.port){
    const t=/^\/([A-Za-z0-9_]{1,25})(?:\/videos)?\/?$/.exec(url.pathname);if(!t)throw new Error('Use the channel’s own link, like twitch.tv/ohnepixel.');
    return `https://www.twitch.tv/${t[1].toLowerCase()}/videos?filter=archives&sort=time`;
  }
  if(!['www.youtube.com','youtube.com','m.youtube.com'].includes(url.hostname.toLowerCase())||url.username||url.password||url.port)throw new Error('Only YouTube and Twitch channels can be imported.');
  const m=/^\/(@[A-Za-z0-9._-]{3,30}|channel\/UC[A-Za-z0-9_-]{22}|c\/[A-Za-z0-9._-]{1,100}|user\/[A-Za-z0-9._-]{1,100})(?:\/(?:videos|featured|streams)?)?\/?$/.exec(url.pathname);
  if(!m)throw new Error('Use the channel’s own link, like youtube.com/@ohnepixelraw.');
  return `https://www.youtube.com/${m[1]}/videos`;
}

// Per-second loudness (RMS dB, from ffmpeg's astats with one-second frames). Silent seconds come out as -inf.
export function loudnessFrom(text:string){return text.split(/\r?\n/).flatMap(l=>{const m=/RMS_level=(-?[\d.]+|-inf)/.exec(l);return m?[m[1]==='-inf'?-90:Math.max(-90,Number(m[1]))]:[];});}

export type Moment={start:number;end:number;event:number;score:number;speech:number;loud:number;kind:string;reason:string};
export type MomentOptions={length?:number;step?:number;min?:number;minPriority?:number;perMinutes?:number;max?:number;game?:string};
const median=(v:number[])=>{const s=[...v].sort((a,b)=>a-b);return s.length?s[Math.floor(s.length/2)]:-90;};

// Every 20 seconds a 2-minute window is read like a live clip; louder-than-usual moments count extra. Only strong windows
// that don't overlap are kept (85+, or 75+ for the priority game): about one per 10 minutes of video, at most 3, and
// none at all when nothing stands out (the library holds the best of each video, not everything). Windows whose speech mentions gambling
// are left out (and counted), so a case opening mid-video never becomes a clip.
export function findMoments(transcript:SpeechSegment[],loud:number[],duration:number,options:MomentOptions={}):{moments:Moment[];gambling:number}{
  const length=options.length??120,step=options.step??20,priority=priorityGame(options.game);
  const min=priority?(options.minPriority??75):(options.min??85);
  const cap=Math.min(options.max??3,Math.max(1,Math.ceil(duration/60/(options.perMinutes??10))));
  if(!Number.isFinite(duration)||duration<30)return {moments:[],gambling:0};
  const base=median(loud.filter(v=>v>-90));
  const segments=transcript.filter(s=>Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.end>s.start).sort((a,b)=>a.start-b.start);
  type Window=Moment&{gamble:boolean;cut?:{start:number;end:number}};
  const read=(from:number):Window=>{
    const start=Math.max(0,Math.min(from,duration-Math.min(length,duration))),end=Math.min(duration,start+length);
    const inside=segments.filter(s=>s.end>start&&s.start<end).map(s=>({start:Math.max(0,s.start-start),end:Math.min(end,s.end)-start,text:s.text}));
    const peakAt=(()=>{let at=-1,top=-91;for(let i=Math.floor(start);i<Math.min(loud.length,Math.ceil(end));i++)if(loud[i]>top){top=loud[i];at=i;}return {at,top};})();
    const lift=peakAt.at>=0?peakAt.top-base:0,loudBonus=lift>=14?18:lift>=10?10:lift>=7?5:0;
    const insight=clipInsight(inside,length/2,end-start);
    const score=Math.min(100,insight.speech_score+loudBonus);
    const event=insight.cut?start+insight.cut.start:peakAt.at>=0&&loudBonus?peakAt.at:start+length/2;
    return {start,end,event,score,speech:insight.speech_score,loud:Math.round(lift*10)/10,kind:insight.kind,reason:insight.reasons[0]??'',gamble:isGamblingText(inside.map(s=>s.text).join(' ')),...(insight.cut?{cut:{start:start+insight.cut.start,end:start+insight.cut.end}}:{})};
  };
  const windows:Window[]=[];
  for(let start=0;start<Math.max(1,duration-30);start+=step)windows.push(read(start));
  const chosen:Moment[]=[];let gambling=0;
  for(const first of [...windows].sort((a,b)=>b.score-a.score||a.start-b.start)){
    if(chosen.length>=cap||first.score<min)break;
    // Centred again on the passage (25 s before it starts), so a story near the window's edge keeps its ending.
    const again=first.cut?read(first.cut.start-25):first.event!==first.start+length/2?read(first.event-length/2):first;
    const w=again.score>=first.score-5?again:first;
    if(chosen.some(c=>w.start<c.end+10&&w.end>c.start-10))continue;
    if(w.gamble||first.gamble){gambling++;continue;}
    const {gamble:_,cut:__,...moment}=w;chosen.push(moment);
  }
  return {moments:chosen.sort((a,b)=>a.start-b.start),gambling};
}
