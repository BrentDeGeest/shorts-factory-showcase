// The name a streamer is called by in titles, descriptions, tags and subtitles. Order: the owner's own choice, then a
// known way of writing it (Kai Cenat), then Twitch's display name (KaiCenat, JokerdTV, ohnePixel), then the login with
// a capital. Links always use the Twitch login (twitch.tv/kaicenat).
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setNameResolver, nameCase } from '../packages/contracts/src/titles.js';

const known:Record<string,string>={kaicenat:'Kai Cenat'};
export const loginOf=(value:string)=>value.trim().toLowerCase().replace(/[^a-z0-9_]/g,'').slice(0,25);
export class StreamerNames {
  private own:Record<string,string>={};private twitch:Record<string,string>={};
  constructor(private file:string,private changed:()=>void=()=>{}) {
    try{const v=JSON.parse(readFileSync(file,'utf8'));for(const [k,n] of Object.entries(v.own??{}))if(typeof n==='string')this.own[loginOf(k)]=n;for(const [k,n] of Object.entries(v.twitch??{}))if(typeof n==='string')this.twitch[loginOf(k)]=n;}catch{}
    setNameResolver(login=>this.name(login));
  }
  name(login:string){const l=loginOf(login);return this.own[l]||known[l]||this.twitch[l]||nameCase(login);}
  list(){const all=new Set([...Object.keys(this.own),...Object.keys(this.twitch),...Object.keys(known)]);return Object.fromEntries([...all].map(l=>[l,{name:this.name(l),own:this.own[l]??'',twitch:this.twitch[l]??''}]));}
  // Twitch's display name, as seen when the channel is looked up (only its capitals may differ from the login).
  seen(login:string,display:unknown){const l=loginOf(login);if(typeof display!=='string'||display.toLowerCase()!==l||this.twitch[l]===display)return;this.twitch[l]=display;this.save();}
  // The owner's own name for a streamer ('' goes back to the automatic one).
  set(login:string,value:unknown){const l=loginOf(login);if(!l)throw new Error('Choose a streamer.');if(typeof value!=='string')throw new Error('Type a name.');const n=value.replace(/[\x00-\x1f<>#]/g,'').replace(/\s+/g,' ').trim().slice(0,40);if(n)this.own[l]=n;else delete this.own[l];this.save();return this.name(l);}
  private save(){try{const temp=`${this.file}.${randomUUID()}.tmp`;writeFileSync(temp,JSON.stringify({version:1,own:this.own,twitch:this.twitch}));renameSync(temp,this.file);}catch{}this.changed();}
}
// Older text written with the login capitalised ("Kaicenat") gets the right name; the link (twitch.tv/kaicenat) stays.
export function renameIn(text:string,login:string,name:string){
  const old=nameCase(login);if(!text||old===name)return text;
  return text.replace(new RegExp(`#${old}\\b`,'g'),`#${name.replace(/[^A-Za-z0-9]/g,'')}`).replace(new RegExp(`(?<![/#\\w])${old}(?![\\w])`,'g'),name);
}
