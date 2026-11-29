// Auto-clip the top GTA streams: while switched on, every few minutes the most watched live English Twitch streams in
// Grand Theft Auto VI and V are looked up, missing streamers are added to the watchlist and the top 6 take every capture
// place (other captures are stopped for them). Watchlist entries are never removed. A top streamer whose capture was
// stopped by hand stays off until this is switched on again; switching off stops the captures this started.
// Priority streamers (★ on the watchlist; Asmongold's two channels and OhnePixel to start with) come before all of that, button on or
// off: whenever one is live it is captured, whatever the game, and the top GTA picks get the places that are left.
import { readFileSync, writeFileSync } from 'node:fs';

export const gtaCategories=['Grand Theft Auto VI','Grand Theft Auto V'];
export const topCount=6,lookCount=10,checkEvery=3*60*1000;
export const firstPriority=['asmongold','zackrawrr','ohnepixel'];
export type TopStream={login:string;name:string;viewers:number;game:string};
type Entry={id:string;provider:string;identity:string};

const login=/^[a-z0-9_]{1,25}$/;
// Both categories merged, one row per streamer (the higher count), most watched first.
export function rankTop(lists:{game:string;streams:unknown}[],count=lookCount):TopStream[] {
  const best=new Map<string,TopStream>();
  for(const {game,streams} of lists)for(const s of Array.isArray(streams)?streams:[]){
    const l=typeof s?.login==='string'?s.login.toLowerCase():'';if(!login.test(l))continue;
    const viewers=Number.isInteger(s.viewers)&&s.viewers>0?s.viewers:0,name=typeof s.name==='string'&&s.name.trim()?s.name.trim().slice(0,40):l;
    if(!best.has(l)||best.get(l)!.viewers<viewers)best.set(l,{login:l,name,viewers,game});
  }
  return [...best.values()].sort((a,b)=>b.viewers-a.viewers||a.login.localeCompare(b.login)).slice(0,count);
}

// While on, the button owns every capture place: the 6 most watched GTA streams are captured and anything else being
// captured (started by hand or earlier by the button) is stopped to make room. Live priority streamers and locked ones are
// never stopped: they keep their places and the top GTA streams fill the rest. A streamer you stopped yourself is skipped
// and the next one down takes the place. To avoid restarting captures over small changes, a streamer already being
// captured just below the top keeps its place unless the newcomer has at least 10% more viewers.
// With the button off (auto false) only priority streamers are started, and only as many other captures stop as needed to
// make room for them. `priorityOff` are captures started for a priority streamer who is offline again: they stop.
export const keepMargin=1.1;
export function planTop(input:{ranked:TopStream[];entries:Entry[];wanted:string[];declined:string[];locked?:string[];priority?:TopStream[];priorityOff?:string[];auto?:boolean;limit:number;count?:number}) {
  const wanted=new Set(input.wanted),declined=new Set(input.declined),locked=new Set((input.locked??[]).filter(id=>wanted.has(id)));
  const idOf=new Map(input.entries.filter(e=>e.provider==='twitch').map(e=>[e.identity.toLowerCase(),e.id]));
  const on=(s:TopStream)=>wanted.has(idOf.get(s.login)??''),isLocked=(s:TopStream)=>locked.has(idOf.get(s.login)??'');
  const off=new Set((input.priorityOff??[]).filter(id=>wanted.has(id)&&!locked.has(id)));
  const priority=[...new Map((input.priority??[]).filter(s=>!declined.has(s.login)).map(s=>[s.login,s])).values()].slice(0,Math.max(0,input.limit-locked.size));
  const isPrio=(s:TopStream)=>priority.some(p=>p.login===s.login);
  const reserved=new Set([...locked,...priority.map(s=>idOf.get(s.login)).filter((id):id is string=>!!id)]);
  const places=Math.max(0,input.limit-locked.size-priority.filter(s=>!isLocked(s)).length),startPrio=priority.filter(s=>!on(s));
  if(input.auto===false){
    // Only make room: stop the most recently listed other captures until the priority ones fit.
    const others=input.wanted.filter(id=>!reserved.has(id)&&!off.has(id)),stop=[...off];
    let over=input.wanted.length-off.size+startPrio.length-input.limit;
    for(const id of [...others].reverse()){if(over<=0)break;stop.push(id);over--;}
    return {top:[] as TopStream[],priority,stop,start:startPrio,add:startPrio.filter(s=>!idOf.has(s.login))};
  }
  const choices=input.ranked.filter(s=>!declined.has(s.login)&&!isLocked(s)&&!isPrio(s));
  const count=Math.max(0,Math.min(input.count??topCount,places)),top=choices.slice(0,count);
  for(const keep of choices.slice(count).filter(on)){
    const weakest=top.filter(s=>!on(s)).at(-1);
    if(weakest&&keep.viewers*keepMargin>=weakest.viewers){top.splice(top.indexOf(weakest),1);top.push(keep);}
  }
  top.sort((a,b)=>b.viewers-a.viewers||a.login.localeCompare(b.login));
  const topIds=new Set(top.map(s=>idOf.get(s.login)).filter(Boolean));
  const stop=input.wanted.filter(id=>(!topIds.has(id)&&!reserved.has(id))||off.has(id)),start=[...startPrio,...top.filter(s=>!on(s))];
  return {top,priority,stop,start,add:start.filter(s=>!idOf.has(s.login))};
}

export type TopPick=TopStream&{state:'clipping'|'full'|'stopped'|'failed'};
export type TopStatus={on:boolean;checking:boolean;checked_at:string|null;picks:TopPick[];locked:string[];priority:string[];priority_live:string[];message:string};
export type TopDeps={
  file:string;limit:number;
  // Starting priority streamers; test profiles pass [] so a smoke test never captures a real live stream.
  defaults?:string[];
  lookup:(category:string)=>Promise<unknown>;
  live:(login:string)=>Promise<boolean>;
  entries:()=>Entry[];
  add:(login:string,name:string)=>void;
  start:(id:string,channel:string)=>Promise<unknown>;
  stop:(id:string)=>void;
  wanted:()=>string[];
  changed:(status:TopStatus)=>void;
  now?:()=>Date;
};

export class TopClipper {
  private on=false;private auto:string[]=[];private locked=new Set<string>();private declined=new Set<string>();private last=new Set<string>();
  private priority=new Set<string>();private prioStarted=new Set<string>();private prioDeclined=new Set<string>();private prioLive:string[]=[];private lastPrio=new Set<string>();private seeded=new Set<string>();private fresh:string[]=[];
  private checking=false;private checkedAt:string|null=null;private picks:TopPick[]=[];private message='';private timer?:ReturnType<typeof setInterval>;
  constructor(private deps:TopDeps){
    try{
      const v=JSON.parse(readFileSync(deps.file,'utf8'));this.on=v?.on===true;
      this.auto=(Array.isArray(v?.auto)?v.auto:[]).filter((id:unknown)=>typeof id==='string').slice(0,20);
      for(const id of Array.isArray(v?.locked)?v.locked:[])if(typeof id==='string'&&this.locked.size<100)this.locked.add(id);
      for(const l of Array.isArray(v?.priority)?v.priority:[])if(typeof l==='string'&&login.test(l)&&this.priority.size<50)this.priority.add(l);
      for(const id of Array.isArray(v?.priority_started)?v.priority_started:[])if(typeof id==='string')this.prioStarted.add(id);
      for(const l of Array.isArray(v?.priority_seeded)?v.priority_seeded:v?.priority_seeded===true?['asmongold','zackrawrr']:[])if(typeof l==='string')this.seeded.add(l);
    }catch{}
    // Upgrade at startup: each starting priority streamer is made priority once. Removing the star later sticks.
    this.fresh=(deps.defaults??firstPriority).filter(l=>!this.seeded.has(l));for(const l of this.fresh){this.priority.add(l);this.seeded.add(l);}
  }
  status():TopStatus{return {on:this.on,checking:this.checking,checked_at:this.checkedAt,picks:this.picks,locked:[...this.locked],priority:[...this.priority],priority_live:this.prioLive,message:this.message};}
  // A locked streamer is never stopped by this; the lock is kept until removed, also while switched off.
  lock(id:string,locked:boolean){if(locked)this.locked.add(id);else this.locked.delete(id);this.save();this.tell();return this.status();}
  // ★ Priority: captured whenever live, before the top GTA picks, button on or off. Kept until removed.
  setPriority(name:string,priority:boolean){
    const l=name.toLowerCase();if(!login.test(l))throw new Error('Choose a Twitch channel.');
    if(priority)this.priority.add(l);else{this.priority.delete(l);this.prioDeclined.delete(l);}
    this.save();this.tell();if(priority)void this.check();return this.status();
  }
  // Called once at startup, after remembered captures are back on. The first start with priority streamers adds them to
  // the watchlist so they show there with their star.
  begin(){
    if(this.fresh.length){const known=new Set(this.deps.entries().map(e=>e.identity.toLowerCase()));for(const l of this.fresh)if(!known.has(l))try{this.deps.add(l,l);}catch{}this.fresh=[];this.save();this.tell();}
    if(this.timer)return;this.timer=setInterval(()=>void this.check(),checkEvery);this.timer.unref?.();
    if(this.on||this.priority.size)void this.check();
  }
  async set(on:boolean){
    if(on===this.on)return this.status();
    this.on=on;this.declined.clear();
    if(!on){const wanted=new Set(this.deps.wanted());for(const id of this.auto)if(wanted.has(id)&&!this.locked.has(id)&&!this.prioStarted.has(id))try{this.deps.stop(id);}catch{}this.auto=[];this.picks=[];this.message='';this.save();this.tell();return this.status();}
    this.save();await this.check();return this.status();
  }
  async check(){
    if((!this.on&&!this.priority.size)||this.checking)return;
    this.checking=true;this.tell();
    try{
      const prio=[...this.priority];
      const [answers,live]=await Promise.all([
        this.on?Promise.allSettled(gtaCategories.map(game=>this.deps.lookup(game).then(streams=>({game,streams})))):Promise.resolve([] as PromiseSettledResult<{game:string;streams:unknown}>[]),
        Promise.allSettled(prio.map(l=>this.deps.live(l)))]);
      const lists=answers.flatMap(a=>a.status==='fulfilled'?[a.value]:[]),auto=this.on&&lists.length>0;
      const answer=(i:number)=>live[i].status==='fulfilled'?(live[i] as PromiseFulfilledResult<boolean>).value:undefined;
      const isLive=new Set(prio.filter((_,i)=>answer(i)===true)),isOff=new Set(prio.filter((_,i)=>answer(i)===false));
      const wanted=new Set(this.deps.wanted());
      const entries=this.deps.entries(),idOfLogin=new Map(entries.filter(e=>e.provider==='twitch').map(e=>[e.identity.toLowerCase(),e.id]));
      // A top streamer captured at the last check and no longer on was stopped by hand (or removed): leave it off.
      if(auto)for(const p of this.picks){const id=idOfLogin.get(p.login);if(!id||(this.last.has(id)&&!wanted.has(id)))this.declined.add(p.login);}
      // The same for a priority streamer, until they go offline.
      for(const l of prio){const id=idOfLogin.get(l);if(id&&this.lastPrio.has(id)&&!wanted.has(id))this.prioDeclined.add(l);if(isOff.has(l))this.prioDeclined.delete(l);}
      this.auto=this.auto.filter(id=>wanted.has(id));for(const id of [...this.prioStarted])if(!wanted.has(id))this.prioStarted.delete(id);
      const priority=prio.filter(l=>isLive.has(l)&&!this.prioDeclined.has(l)).map(l=>({login:l,name:l,viewers:0,game:''}));
      const priorityOff=prio.filter(l=>isOff.has(l)).map(l=>idOfLogin.get(l)).filter((id):id is string=>!!id&&this.prioStarted.has(id));
      const plan=planTop({ranked:auto?rankTop(lists):[],entries,wanted:[...wanted],declined:[...this.declined],locked:[...this.locked],priority,priorityOff,auto,limit:this.deps.limit});
      for(const id of plan.stop){try{this.deps.stop(id);}catch{}this.auto=this.auto.filter(a=>a!==id);this.prioStarted.delete(id);}
      const failed=new Set<string>();
      for(const s of plan.add)try{this.deps.add(s.login,s.name);}catch{failed.add(s.login);}
      const idOf=new Map(this.deps.entries().filter(e=>e.provider==='twitch').map(e=>[e.identity.toLowerCase(),e.id]));
      for(const s of plan.start){const id=idOf.get(s.login);if(!id||failed.has(s.login)){failed.add(s.login);continue;}
        try{await this.deps.start(id,s.login);if(plan.priority.includes(s))this.prioStarted.add(id);else if(!this.auto.includes(id))this.auto.push(id);}catch{failed.add(s.login);}}
      const now=new Set(this.deps.wanted());
      this.prioLive=prio.filter(l=>now.has(idOf.get(l)??''));
      if(this.on&&!lists.length)this.message='Twitch did not answer. Trying again in a few minutes.';
      else if(auto){
        this.picks=plan.top.map(s=>({...s,state:now.has(idOf.get(s.login)??'')?'clipping':this.declined.has(s.login)?'stopped':'failed'}));
        this.message=!plan.top.length&&!plan.priority.length?'Nobody English is live in GTA right now.':'';
        this.checkedAt=(this.deps.now?.()??new Date()).toISOString();
      }
    }catch{this.message='Could not update the top GTA streams. Trying again in a few minutes.';}
    finally{
      const w=new Set(this.deps.wanted()),prioIds=new Set(this.deps.entries().filter(e=>this.priority.has(e.identity.toLowerCase())).map(e=>e.id));
      this.last=w;this.lastPrio=new Set([...w].filter(id=>prioIds.has(id)));this.checking=false;this.save();this.tell();
    }
  }
  close(){clearInterval(this.timer);this.timer=undefined;}
  private save(){try{writeFileSync(this.deps.file,JSON.stringify({on:this.on,auto:this.auto,locked:[...this.locked],priority:[...this.priority],priority_started:[...this.prioStarted],priority_seeded:[...this.seeded]}));}catch{}}
  private tell(){try{this.deps.changed(this.status());}catch{}}
}
