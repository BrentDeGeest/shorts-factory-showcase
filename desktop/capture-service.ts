import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, readFile, writeFile, readdir, stat, statfs, rm, copyFile, rename } from 'node:fs/promises';
import { mkdirSync, readdirSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CaptureSnapshot, CaptureBuffer, ClipCandidate, CaptureSettings, SpeechSegment } from '../packages/contracts/src/capture.js';
import { CaptureTools } from './capture-tools.js';
import { killMedia, mediaEnvironment, runMedia } from './capture-process.js';
import { cutFor } from './av-sync.js';
import { activity } from './activity-log.js';
import { damagedMessage, decodeCheck, isDamaged, joinClip } from './clip-join.js';
import { captureSettings, defaultCaptureSettings, oldDefaultCapture, eventWindow, coveringSegments, speechTrim, type VideoSegment } from './capture-planner.js';
import { scanVideo } from './visual-scan.js';
import { ClipStories } from './clip-stories.js';
import { clipInsight, insightVersion, triage, priorityGame } from './clip-quality.js';
import { nameOf } from '../packages/contracts/src/titles.js';
import { renameIn } from './streamer-names.js';
import { savedChat, type SavedChat } from './chat-render.js';
import { checkTarget, clipFolder, copyVerified, holdsAll, partialOf, renameRetry, renameRetrySync, folderBytes, inside, listingSync, ownsFolder, pruneEmpty, readStorage, sameDevice, writeJournal, writeStorage } from './clip-storage.js';

type Pending={id:string;start:number;end:number;event:number};
type BufferRun={data:CaptureBuffer;directory:string;child?:ChildProcess;controller:AbortController;segments:VideoSegment[];base?:number;pending:Pending[];generation:string;lastSegment:number};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// 0.72.2: 2000 (was 1000, reached on 19 Nov: every moment after that was refused without a word for 8 days).
export const clipLimit=2000;
// Raw channel imports (raw-import.ts) stop here, so live captures always have the last 500 places.
export const rawLimit=1500;
// Each capture keeps a live copy of one stream (about 6–8 Mbit/s at 1080p), so the number is bounded.
export const captureLimit=6;
export class CaptureService {
  readonly stories:ClipStories;
  private db:DatabaseSync;
  private runs=new Map<string,BufferRun>();
  private candidates=new Map<string,ClipCandidate>();
  private timer:ReturnType<typeof setInterval>;
  private ticking=false;
  private jobs=new Set<AbortController>();
  private queue=Promise.resolve();
  private closed=false;
  // Captures the owner switched on. They stay on until switched off: a lost feed or an offline stream is retried.
  private wanted=new Map<string,{channel:string;settings:CaptureSettings;attempts:number;timer?:ReturnType<typeof setTimeout>}>();
  private idle=0;
  // The clips folder. The default lives inside the app data; a chosen folder on another drive may be missing.
  private root:string;private defaultRoot:string;private moving?:{done:number;total:number;message:string;controller:AbortController};
  constructor(private options:{chatFor?(sourceId:string,from:number,to:number):import('../packages/contracts/src/chat.js').ChatMessage[];inUse?(id:string):boolean;directory:string;python:string;tools:CaptureTools;scanScript?:string;changed():void;game?(channel:string):Promise<string>;beforeMove?(id:string):void;fault?(stage:string):void;ready?(clip:ClipCandidate):void;dropShorts?(ids:string[]):Promise<boolean>}) {
    mkdirSync(options.directory,{recursive:true});
    this.defaultRoot=path.join(options.directory,'clips');this.root=readStorage(path.join(options.directory,'storage.json'),this.defaultRoot).root;
    // A chosen folder that is not there (unplugged drive) is reported, never silently replaced by another folder.
    if(this.root===this.defaultRoot)mkdirSync(this.root,{recursive:true});
    // Only UUID-named, app-managed buffers from a previous process are disposable.
    // Buffers live next to the clips (0.39.0); older ones were in the app data folder. Both places are tidied.
    for(const buffers of [path.join(options.directory,'buffers'),path.join(this.root,'.buffers')])
      try{for(const name of readdirSync(buffers))if(uuid.test(name))void rm(path.join(buffers,name),{recursive:true,force:true}).catch(()=>{});}catch{}
    this.db=new DatabaseSync(path.join(options.directory,'captures.sqlite'));
    this.db.exec('CREATE TABLE IF NOT EXISTS candidates (id TEXT PRIMARY KEY, data TEXT NOT NULL)');
    for(const row of this.db.prepare('SELECT id,data FROM candidates LIMIT 6000').all()) {
      try {const c=JSON.parse(String(row.data)) as ClipCandidate;if(!uuid.test(String(row.id)) || c.id!==row.id)continue;
        if(c.status!=='ready' && c.status!=='error'){
          const original=existsSync(path.join(this.dirOf(c),'original.mp4'))&&Number.isFinite(c.duration)&&c.duration>=5;
          c.status=original?'ready':'error';c.message=original?'Processing was interrupted. The original is ready to trim manually.':'Capture was interrupted. Start the buffer again for new moments.';
          if(original){c.original_url=`studio-capture://candidate/${c.id}/original`;c.trim_start=0;c.trim_end=c.duration;}
        }
        // Older clips get the same text reading; their saved cut is left alone.
        // A saved title that was one of the old suggestions follows the new suggestion; a title typed by hand stays.
        if(c.bin)this.binned.add(c.id);
        if(c.status==='ready'&&Array.isArray(c.transcript)&&c.transcript.length&&c.insight?.version!==insightVersion){const old=[c.insight?.title,...(c.insight?.titles??[])].filter(Boolean);c.insight=clipInsight(c.transcript,c.event_offset,c.duration,{streamer:c.streamer,game:c.game});if(c.title&&c.insight.title&&old.includes(c.title.trim()))c.title=c.insight.title.slice(0,120);
          // A clip the owner never saved an edit for takes the newest confident cut, so it is close to done.
          if(!c.edited_version&&c.insight.cut?.confident){c.trim_start=c.insight.cut.start;c.trim_end=c.insight.cut.end;}}
        this.candidates.set(c.id,c);if(Number.isFinite(c.capture_end))this.coveredUntil.set(c.source_id,Math.max(this.coveredUntil.get(c.source_id) ?? 0,c.capture_end!));this.persist(c);
      }catch{}
    }
    this.recoverMove();
    this.stories=new ClipStories({directory:path.join(options.directory,'stories'),clips:()=>[...this.candidates.values()],original:id=>{const c=this.candidates.get(id);return c?path.join(this.dirOf(c),'original.mp4'):'';},tools:options.tools,changed:()=>this.changed()});
    this.timer=setInterval(()=>{if(!this.ticking){this.ticking=true;void this.tick().catch(()=>{}).finally(()=>this.ticking=false);}if(++this.idle%15===0)void this.checkOlder();if(this.idle%5===0&&this.missing)for(const r of this.runs.values())if(['warming','armed','starting'].includes(r.data.status))this.fail(r,'The clips folder is not available.');},1000);
  }
  private persist(c:ClipCandidate){if(!this.closed)this.db.prepare('INSERT OR REPLACE INTO candidates VALUES (?,?)').run(c.id,JSON.stringify(c));}
  private changed(){if(!this.closed)this.options.changed();}
  // Looked up each time, so unplugging or reconnecting the drive is noticed without a restart. A chosen folder
  // that is gone is reported and never recreated or replaced by another folder.
  // The rolling lead-in recording goes on the same drive as the clips (a hidden-ish ".buffers" folder in the clips
  // folder), so a clips folder on an external drive keeps the C: drive free while capturing.
  private bufferRoot(){return this.root===this.defaultRoot?path.join(this.options.directory,'buffers'):path.join(this.root,'.buffers');}
  private get missing(){return this.root!==this.defaultRoot&&!existsSync(this.root);}
  // Clips from before 0.20.0 have no recorded folder and stay in the app data until they are moved.
  private dirOf(c:ClipCandidate){return c.dir&&ownsFolder(c.dir,c.id)?c.dir:path.join(this.options.directory,c.id);}
  private journal(){return path.join(this.options.directory,'storage-move.json');}
  // Test-only fault injection at each step of a move. A thrown error with crash:true stops the move at once,
  // leaving disk and database exactly as they are (as if the app had been killed); any other error is a failure.
  private fault(stage:string){this.options.fault?.(stage);}
  private setDirs(pairs:{c:ClipCandidate;dir:string|undefined}[]){
    // One database transaction: either every clip points to its new folder or none does.
    const before=pairs.map(p=>p.c.dir);
    try{this.db.exec('BEGIN IMMEDIATE');for(const p of pairs){p.c.dir=p.dir;this.db.prepare('INSERT OR REPLACE INTO candidates VALUES (?,?)').run(p.c.id,JSON.stringify(p.c));}this.db.exec('COMMIT');}
    catch(error){try{this.db.exec('ROLLBACK');}catch{}pairs.forEach((p,i)=>{p.c.dir=before[i];});throw error;}
  }
  // After an interrupted move. The clip list (database) decides which folder a clip uses. Rules:
  // - nothing is deleted unless the folder the clip list uses holds every file of the other copy, compared by
  //   content (SHA-256), and neither folder contains links
  //   (an unfinished "<name>.partial" copy of ours is the exception: it is never the only copy);
  // - a folder at the other end that is not such a copy is left alone;
  // - when the clip list points at a folder that is gone and the files are at the other end of the move
  //   (a rename that was not yet recorded), the files are moved back, or else the clip list is pointed at them;
  // - the journal is only removed once every clip is readable and no leftover copy remains.
  private recoverMove(){
    let journal:{items?:{id:string;from:string;to:string}[];root_after?:string};try{journal=JSON.parse(readFileSync(this.journal(),'utf8'));}catch{if(existsSync(this.journal()))try{rmSync(this.journal(),{force:true});}catch{}return;}
    const legacy=(id:string)=>path.join(this.options.directory,id),known=(dir:string,id:string)=>typeof dir==='string'&&(ownsFolder(dir,id)||path.resolve(dir)===path.resolve(legacy(id)));
    let unresolved=0,atTarget=0,total=0;
    for(const item of Array.isArray(journal.items)?journal.items:[]) {
      const c=this.candidates.get(item?.id);if(!c||!uuid.test(item.id)||!known(item.from,c.id)||!known(item.to,c.id)||item.from===item.to)continue;
      total++;
      try {
        let current=this.dirOf(c),other=path.resolve(current)===path.resolve(item.to)?item.from:item.to;
        // Moved somewhere else since (for example into another game's folder): nothing of this move is left to settle.
        if(path.resolve(current)!==path.resolve(item.from)&&path.resolve(current)!==path.resolve(item.to)){if(!existsSync(current))unresolved++;continue;}
        if(!existsSync(current)&&existsSync(other)) {
          // The files are at the other end. Prefer the state before the move; if they cannot go back, use them where they are.
          try{mkdirSync(path.dirname(current),{recursive:true});renameRetrySync(other,current);}
          catch{this.setDirs([{c,dir:path.resolve(other)===path.resolve(legacy(c.id))?undefined:other}]);current=other;other=path.resolve(current)===path.resolve(item.to)?item.from:item.to;}
        }
        if(!existsSync(current)){unresolved++;continue;}
        for(const end of [item.from,item.to])if(existsSync(partialOf(end)))rmSync(partialOf(end),{recursive:true,force:true});
        // A complete second copy is removed; anything else there is not ours to delete and stays.
        if(existsSync(other)&&holdsAll(current,other))rmSync(other,{recursive:true,force:true});
        if(path.resolve(current)===path.resolve(item.to))atTarget++;
      }catch{unresolved++;}
    }
    // Every clip reached the new folder before the crash: finish by remembering that folder for new clips.
    if(!unresolved&&total>0&&atTarget===total&&typeof journal.root_after==='string'&&path.isAbsolute(journal.root_after)&&path.resolve(journal.root_after)!==this.root){
      try{writeFileSync(path.join(this.options.directory,'storage.json'),JSON.stringify({version:1,root:path.resolve(journal.root_after)}));this.root=path.resolve(journal.root_after);}catch{unresolved++;}
    }
    if(!unresolved)try{rmSync(this.journal(),{force:true});}catch{}
  }
  storage(){return {root:this.root,missing:this.missing,...(this.moving?{moving:{done:this.moving.done,total:this.moving.total,message:this.moving.message}}:{})};}
  async storageInfo(){let free=0;try{const s=await statfs(this.root);free=s.bavail*s.bsize;}catch{}const all=[...this.candidates.values()];return {...this.storage(),free,clips:all.length,elsewhere:all.filter(c=>!inside(this.dirOf(c),this.root)).length,is_default:this.root===this.defaultRoot};}
  fileOf(id:string){const c=this.candidates.get(id);if(!c)throw new Error('Choose a clip.');return path.join(this.dirOf(c),c.edited_version&&uuid.test(c.edited_version)?`edit-${c.edited_version}.mp4`:'original.mp4');}
  cancelMove(){this.moving?.controller.abort();}
  busy(){return this.jobs.size>0||this.importing.size>0||this.stories.busy||!!this.moving||this.refoldering>0||[...this.runs.values()].some(r=>!['stopped','error'].includes(r.data.status));}
  // Moves every clip into <target>/<streamer>/<game>/<clip>.
  // Order: journal → move or copy-and-check files → clip list switched in one database transaction → folder setting
  // → old copies removed → journal removed. A failure before the end puts files and clip list back together; the
  // clip list never points at a folder without its files, and "undone" is only reported when it really was.
  // Set from the first moment of a move, so a raw clip can't start saving while the move is still being prepared.
  private moveStarting=false;
  async moveTo(target:string,options:{copy?:boolean}={}){if(this.moving||this.moveStarting)throw new Error('A move is already running.');this.moveStarting=true;try{return await this.moveNow(target,options);}finally{this.moveStarting=false;}}
  private async moveNow(target:string,options:{copy?:boolean}={}){
    if(this.moving)throw new Error('A move is already running.');
    await this.folderQueue;
    if(this.busy())throw new Error('Stop capture and wait for clips to finish processing first.');
    if(existsSync(this.journal()))this.recoverMove();
    if(existsSync(this.journal()))throw new Error('An earlier move was interrupted and could not be tidied up yet. Make sure both folders are available, restart the app and try again.');
    const root=path.resolve(target),free=await checkTarget(root,this.options.directory,this.defaultRoot);
    const plan=[...this.candidates.values()].filter(c=>['ready','error'].includes(c.status)).map(c=>({c,from:this.dirOf(c),to:clipFolder(root,c),before:c.dir})).filter(p=>p.from!==p.to&&existsSync(p.from));
    for(const p of plan)if(inside(p.to,p.from)||inside(p.from,p.to))throw new Error('Choose a folder that is not inside a clip folder.');
    const sizes=await Promise.all(plan.map(p=>folderBytes(p.from))),total=sizes.reduce((a,b)=>a+b,0);
    const quick=!options.copy&&plan.length>0&&await sameDevice(plan[0].from,root);
    if(!quick&&total+1024**3>free)throw new Error(`Not enough free space there: the clips need ${(total/1024**3).toFixed(1)} GB plus 1 GB to spare.`);
    const controller=new AbortController(),moving=this.moving={done:0,total,message:`Moving ${plan.length} clips…`,controller};this.changed();
    const moved:typeof plan=[];let committed=false,settled=false;
    try {
      await writeJournal(this.journal(),{version:2,mode:quick?'rename':'copy',root_before:this.root,root_after:root,items:plan.map(p=>({id:p.c.id,from:p.from,to:p.to}))});this.fault('journal');
      for(const [i,p] of plan.entries()){
        if(controller.signal.aborted)throw new Error('cancelled');
        this.options.beforeMove?.(p.c.id);
        if(quick){await mkdir(path.dirname(p.to),{recursive:true});await renameRetry(p.from,p.to);}else await copyVerified(p.from,p.to,controller.signal);
        moved.push(p);moving.done+=sizes[i];moving.message=`Moved ${moved.length} of ${plan.length} clips…`;this.changed();this.fault(`item:${i}`);
      }
      this.fault('before-db');
      this.setDirs(plan.map(p=>({c:p.c,dir:p.to})));committed=true;this.fault('after-db');
      await writeStorage(path.join(this.options.directory,'storage.json'),root);this.root=root;settled=true;this.fault('after-settings');
      if(!quick)for(const [i,p] of plan.entries()){await rm(p.from,{recursive:true,force:true}).catch(()=>{});this.fault(`cleanup:${i}`);}
      for(const p of plan)await pruneEmpty(p.from,path.dirname(path.dirname(path.dirname(p.from)))).catch(()=>{});
      this.fault('before-journal-remove');await rm(this.journal(),{force:true}).catch(()=>{});
      return {moved:plan.length};
    }catch(error){
      if((error as {crash?:boolean}).crash)throw error;
      // The folder setting was saved: the move is complete as far as the clips are concerned. Leftover old copies
      // are removed by the next start (journal kept), and nothing is rolled back.
      if(settled)return {moved:plan.length};
      let undone=true;
      try {
        this.fault('rollback-db');
        // Clip list first: files only go back once the clip list points at the old folders again.
        if(committed)this.setDirs(plan.map(p=>({c:p.c,dir:p.before})));
        for(const [i,p] of [...moved].reverse().entries()){
          try{this.fault(`rollback-item:${i}`);if(quick)await renameRetry(p.to,p.from);else await rm(p.to,{recursive:true,force:true});await pruneEmpty(p.to,root).catch(()=>{});}
          catch{undone=false;if(quick&&existsSync(p.to)&&!existsSync(p.from))try{this.setDirs([{c:p.c,dir:p.to}]);}catch{}}
        }
      }catch{undone=false;}
      // A complete undo needs no journal. Otherwise it stays, so the next start can finish tidying up.
      if(undone)await rm(this.journal(),{force:true}).catch(()=>{});
      const reason=controller.signal.aborted?'':` (${error instanceof Error?error.message:'unknown error'})`;
      throw new Error(undone?(controller.signal.aborted?'Move cancelled. Every clip is where it was.':`The move stopped and was undone${reason}.`):`The move stopped${reason}. Some clips stayed in the new folder; they still open, and the app will finish tidying up when it next starts.`);
    }finally{this.moving=undefined;this.changed();}
  }
  // After the game is confirmed or changed, a clip in the clips folder moves to that game's folder (same drive: a rename).
  // Game folder changes run one after another and use the same journal as a move: the journal is written before the
  // folder is renamed, so a crash between the rename and the clip-list update is repaired on the next start.
  private folderQueue:Promise<void>=Promise.resolve();private refoldering=0;
  private refolder(c:ClipCandidate){this.refoldering++;this.folderQueue=this.folderQueue.then(()=>this.refolderNow(c)).catch(()=>{}).finally(()=>{this.refoldering--;});return this.folderQueue;}
  private async refolderNow(c:ClipCandidate){
    const from=this.dirOf(c);if(this.closed||this.moving||this.missing||!c.dir||!inside(from,this.root)||!['ready','error'].includes(c.status)||this.candidates.get(c.id)!==c)return;
    const to=clipFolder(this.root,c);if(to===from||existsSync(to)||existsSync(this.journal()))return;
    try {
      await writeJournal(this.journal(),{version:2,mode:'rename',root_before:this.root,items:[{id:c.id,from,to}]});this.fault('refolder:journal');
      this.options.beforeMove?.(c.id);await mkdir(path.dirname(to),{recursive:true});await renameRetry(from,to);this.fault('refolder:renamed');
      this.setDirs([{c,dir:to}]);this.fault('refolder:db');
      await rm(this.journal(),{force:true});await pruneEmpty(from,this.root).catch(()=>{});
    }catch(error){
      if((error as {crash?:boolean}).crash)throw error;
      // Open file or locked folder: put things back so the clip list and the files agree, then drop the journal.
      try{if(!existsSync(from)&&existsSync(to)&&this.dirOf(c)===from)await renameRetry(to,from);if(existsSync(this.dirOf(c)))await rm(this.journal(),{force:true});}catch{}
    }
  }
  // Clips that still count against the limit: not archived, not in the bin and not dismissed by the owner.
  active(){let n=0;for(const c of this.candidates.values())if(c.review!=='archived'&&c.review!=='dismissed'&&!c.bin)n++;return n;}
  private fullNoted=0;
  // The Twitch category at capture time becomes the clip's game by itself (the owner can still change it); looked up at
  // most every five minutes per channel.
  private guesses=new Map<string,{at:number;value:Promise<string>}>();
  private guessGame(c:ClipCandidate) {
    if(!this.options.game)return;
    let entry=this.guesses.get(c.streamer);
    if(!entry||Date.now()-entry.at>5*60*1000){entry={at:Date.now(),value:this.options.game(c.streamer).then(v=>typeof v==='string'?v.replace(/[\x00-\x1f]/g,'').trim().slice(0,80):'').catch(()=>'')};this.guesses.set(c.streamer,entry);}
    void entry.value.then(value=>{if(value&&!this.closed&&this.candidates.get(c.id)===c&&!c.game){c.game_guess=value;this.adopt(c);this.changed();}});
  }
  private adopt(c:ClipCandidate){if(c.game||!c.game_guess)return false;c.game=c.game_guess;if(c.status==='ready'&&c.transcript?.length)c.insight=clipInsight(c.transcript,c.event_offset,c.duration,{streamer:c.streamer,game:c.game});this.persist(c);void this.refolder(c);return true;}
  // Start-up, once (0.60.0): GTA 6 clips with a strong chat reaction (70+) that were dismissed come back to New clips.
  // The low-rated clean-up used to judge them on speech alone, and gameplay moments have little talking.
  restoreDismissedPriority(){const mark=path.join(this.options.directory,'restored-priority-v1.json');if(existsSync(mark))return 0;let n=0;
    for(const c of this.candidates.values())if(c.review==='dismissed'&&!c.bin&&(c.chat_score??0)>=70&&priorityGame(c.game||c.game_guess)){c.review='new';this.persist(c);n++;}
    try{writeFileSync(mark,JSON.stringify({at:new Date().toISOString(),restored:n}));}catch{}if(n)this.changed();return n;}
  // Start-up: titles written with the login capitalised ("Kaicenat") get the streamer's name.
  renameStreamers(){let n=0;for(const c of this.candidates.values()){const name=nameOf(c.streamer),title=c.title?renameIn(c.title,c.streamer,name):c.title,titles=c.ai_titles?.titles.map(t=>renameIn(t,c.streamer,name));if(title!==c.title||JSON.stringify(titles)!==JSON.stringify(c.ai_titles?.titles)){c.title=title;if(c.ai_titles&&titles)c.ai_titles={...c.ai_titles,titles};this.persist(c);n++;}}if(n)this.changed();return n;}
  // Start-up: older clips that only had Twitch's suggestion get it as their game.
  // Also brings priority-game clips (GTA 6) back from the bin: they are never binned by themselves now.
  adoptGames(){let n=0;for(const c of this.candidates.values()){if(this.adopt(c))n++;if(c.bin&&priorityGame(c.game||c.game_guess)){delete c.bin;this.binned.delete(c.id);this.persist(c);n++;}}if(n)this.changed();return n;
  }
  // Games the owner has confirmed, newest first, offered as quick choices.
  private games(){const seen:string[]=[];for(const c of [...this.candidates.values()].reverse())if(c.game&&!seen.includes(c.game))seen.push(c.game);return seen.slice(0,8);}
  snapshot():CaptureSnapshot {return {storage:this.storage(),games:this.games(),tools:{...this.options.tools.state},buffers:[...this.runs.values()].map(r=>({...r.data,settings:{...r.data.settings}})),candidates:[...this.candidates.values()].reverse().map(({dir:_,...c})=>c),stories:this.stories.list()};}
  annotate(id:string,input:unknown) {
    const c=this.candidates.get(id),v=input as Record<string,unknown>;if(!c||!v||typeof v!=='object')throw new Error('Choose a clip.');
    if(Object.keys(v).some(key=>!['title','notes','favorite','review','ad_override','game','spread'].includes(key)))throw new Error('Unknown clip setting.');
    const patch:Partial<ClipCandidate>={};
    for(const key of ['title','notes'] as const)if(key in v){if(typeof v[key]!=='string'||v[key].length>(key==='title'?120:2000))throw new Error('Keep titles under 120 characters and notes under 2,000.');patch[key]=(v[key] as string).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'');}
    if('favorite' in v){if(typeof v.favorite!=='boolean')throw new Error('Invalid favorite.');patch.favorite=v.favorite;}
    if('review' in v){if(!['new','kept','dismissed','archived'].includes(String(v.review)))throw new Error('Invalid review state.');patch.review=v.review as typeof c.review;}
    if('ad_override' in v){if(v.ad_override!==null&&v.ad_override!=='ad'&&v.ad_override!=='content')throw new Error('Invalid ad setting.');patch.ad_override=v.ad_override as typeof c.ad_override;}
    Object.assign(c,patch);
    if('game' in v) {
      if(typeof v.game!=='string'||v.game.length>80)throw new Error('Keep the game name under 80 characters.');
      const game=v.game.replace(/[\x00-\x1f]/g,'').replace(/\s+/g,' ').trim();
      // The answer also fills this streamer's other unanswered clips only when Twitch suggested the very same
      // category for them. Without a suggestion nothing is assumed: a streamer watching a video about another
      // game must not relabel the whole evening. An empty answer clears just this clip.
      const same=v.spread===false||!game||!c.game_guess?[]:[...this.candidates.values()].filter(o=>o!==c&&!o.game&&o.streamer===c.streamer&&o.game_guess===c.game_guess);
      for(const o of [c,...same]){o.game=game;if(o.status==='ready'&&o.transcript?.length)o.insight=clipInsight(o.transcript,o.event_offset,o.duration,{streamer:o.streamer,game:o.game});if(o!==c)this.persist(o);}
      // Files follow the game into its folder (after the clip list is saved, so a failed move changes nothing).
      this.persist(c);for(const o of [c,...same])void this.refolder(o);
    }
    this.persist(c);this.changed();
  }
  // Start-up upkeep: everything older clips still need so they match the newest version, done before the studio
  // opens. Nothing is captured yet at that point. Files that are not in <clips folder>/<streamer>/<game>/<clip> are
  // moved there with the same journalled, checked move as "Choose another folder"; clips never checked for
  // commercial breaks are checked. Re-reading speech and titles already happened when the clip list was loaded.
  private misplaced(){return this.missing?[]:[...this.candidates.values()].filter(c=>['ready','error'].includes(c.status)&&existsSync(this.dirOf(c))&&path.resolve(this.dirOf(c))!==path.resolve(clipFolder(this.root,c)));}
  private unscanned(){return this.options.tools.state.ready?[...this.candidates.values()].filter(c=>c.status==='ready'&&c.original_url&&!c.visual_scan&&c.review!=='archived'&&existsSync(path.join(this.dirOf(c),'original.mp4'))):[];}
  upkeepNeeded(){return {folders:this.misplaced().length,scans:this.unscanned().length};}
  private upkeepStop?:AbortController;
  stopUpkeep(){this.upkeepStop?.abort();this.cancelMove();for(const job of this.jobs)job.abort();}
  async upkeep(progress:(step:{message:string;done:number;total:number})=>void) {
    const stop=this.upkeepStop=new AbortController();const errors:string[]=[];
    try {
      const folders=this.misplaced().length;
      if(folders&&!stop.signal.aborted) {
        const tick=setInterval(()=>{const m=this.moving;if(m)progress({message:`Sorting clips into streamer / game folders · ${m.message}`,done:m.done,total:Math.max(1,m.total)});},300);
        try{progress({message:`Sorting ${folders} clip${folders===1?'':'s'} into streamer / game folders…`,done:0,total:1});if(!stop.signal.aborted)await this.moveTo(this.root);}
        catch(error){if(!stop.signal.aborted)errors.push(error instanceof Error?error.message:'The folder sort did not finish.');}
        finally{clearInterval(tick);}
      }
      const scans=this.unscanned();
      for(const [i,c] of scans.entries()){
        if(stop.signal.aborted)break;
        progress({message:`Checking clip ${i+1} of ${scans.length} for commercial breaks…`,done:i,total:scans.length});
        await this.scan(c.id).catch(()=>{});
      }
    }finally{this.upkeepStop=undefined;}
    return {stopped:stop.signal.aborted,errors};
  }
  // AI titles, written in the background by the main process one clip at a time. Highest-scoring new clips first;
  // clips the owner archived or dismissed, typed a title for, or that have too little speech are skipped. A clip is
  // asked again only when its cut changed. "processing" keeps the writer away while clips are saved or analysed.
  processing(){return this.jobs.size>0||this.stories.busy||!!this.moving;}
  // Live clips being saved, waiting in line to be processed or being processed: raw imports wait for these.
  liveWork(){if(this.jobs.size||this.stories.busy||this.moving)return true;for(const c of this.candidates.values())if(!c.origin&&(c.status==='saving'||c.status==='analysing'))return true;return false;}
  async chatOf(id:string):Promise<SavedChat|undefined>{const c=this.candidates.get(id);if(!c?.chat_count)return undefined;try{const v=JSON.parse(await readFile(path.join(this.dirOf(c),'chat.json'),'utf8'));return v?.version===1&&Array.isArray(v.messages)?v:undefined;}catch{return undefined;}}
  // Sorting by the owner's rules. A clip in a Short or a sequence is never binned (options.inUse).
  private binned=new Set<string>();
  private sortOne(c:ClipCandidate){if(c.bin)return false;const t=triage(c);if(t.verdict!=='bin'||this.options.inUse?.(c.id)||this.stories.references(c.id))return false;c.bin={at:new Date().toISOString(),reason:t.reason};this.binned.add(c.id);this.persist(c);return true;}
  sortAll(){let n=0;for(const c of this.candidates.values())if(this.sortOne(c))n++;if(n)this.changed();return n;}
  // The daily clean-up (clip-cleanup.ts): clips that go are put in the bin with the reason and their Shorts; clips with
  // 100+ views are marked proven. Returns what changed.
  applyCleanup(steps:import('./clip-cleanup.js').CleanupStep[]){let binned=0,proven=0;const at=new Date().toISOString();
    for(const s of steps){const c=this.candidates.get(s.clip);if(!c||c.bin||c.status!=='ready')continue;
      if(s.action==='proven'){c.proven={views:s.views??0,at};proven++;}
      else{c.bin={at,reason:s.reason.slice(0,200),...(s.shorts.length?{shorts:s.shorts.slice(0,20)}:{})};this.binned.add(c.id);binned++;}
      this.persist(c);}
    if(binned||proven)this.changed();return {binned,proven};}
  restore(id:string){const c=this.candidates.get(id);if(!c?.bin)throw new Error('That clip is not in the bin.');delete c.bin;c.keep=true;this.binned.delete(id);this.persist(c);this.changed();}
  // Clips in the bin for 7 days are deleted (files and all). One that is in use is restored instead.
  async emptyBin(now=Date.now()){let removed=0;for(const id of [...this.binned]){const c=this.candidates.get(id);if(!c?.bin){this.binned.delete(id);continue;}if(now-Date.parse(c.bin.at)<7*24*3600e3)continue;
    // A clip the clean-up binned takes its Short projects with it (their YouTube videos stay). One that can't go yet
    // (being rendered or uploaded) keeps the clip in the bin until the next day.
    if(c.bin.shorts?.length){try{if(!await this.options.dropShorts?.(c.bin.shorts))continue;}catch{continue;}}if(this.options.inUse?.(id)||this.stories.references(id)){delete c.bin;c.keep=true;this.binned.delete(id);this.persist(c);continue;}try{await this.remove(id);this.binned.delete(id);removed++;}catch{}}return removed;}
  // 70–85 clips the AI writer should judge: speech in the cut, strongest first.
  nextForVerdict():{id:string;input:{text:string;streamer:string;game:string;kind?:string}}|undefined{
    for(const c of [...this.candidates.values()].filter(c=>!c.bin&&triage(c).verdict==='ask'&&!this.verdictFailed.has(c.id)).sort((a,b)=>b.insight!.speech_score-a.insight!.speech_score)){
      const text=c.transcript.filter(l=>l.end>c.trim_start&&l.start<c.trim_end).map(l=>l.text.trim()).join(' ').trim();if(text.split(/\s+/).length<6){this.verdictFailed.add(c.id);continue;}
      return {id:c.id,input:{text,streamer:nameOf(c.streamer),game:c.game,kind:c.insight?.kind}};}
    return undefined;}
  private verdictFailed=new Set<string>();
  setVerdict(id:string,verdict:{interesting:boolean;reason:string}|undefined){const c=this.candidates.get(id);if(!c)return;if(!verdict){this.verdictFailed.add(id);return;}c.ai_verdict={interesting:verdict.interesting,reason:verdict.reason.slice(0,200),at:new Date().toISOString()};this.persist(c);this.sortOne(c);this.changed();}
  nextForTitles():{id:string;input:{text:string;streamer:string;game:string;kind?:string};cut:string}|undefined {
    const cutKey=(c:ClipCandidate)=>`${c.trim_start.toFixed(1)}-${c.trim_end.toFixed(1)}`;
    const wanted=[...this.candidates.values()].filter(c=>c.status==='ready'&&!c.title?.trim()&&['new','kept',undefined].includes(c.review)&&c.insight&&!['no_speech','unclear'].includes(c.insight.kind)&&c.ai_titles?.cut!==cutKey(c)&&!this.titleFailed.has(c.id+cutKey(c)))
      .sort((a,b)=>(b.insight!.speech_score-a.insight!.speech_score)||Date.parse(b.created_at)-Date.parse(a.created_at));
    for(const c of wanted){const text=c.transcript.filter(l=>l.end>c.trim_start&&l.start<c.trim_end).map(l=>l.text.trim()).join(' ').trim();if(text.split(/\s+/).length<6){this.titleFailed.add(c.id+cutKey(c));continue;}return {id:c.id,cut:cutKey(c),input:{text,streamer:nameOf(c.streamer),game:c.game,kind:c.insight?.kind}};}
    return undefined;
  }
  private titleFailed=new Set<string>();
  setAiTitles(id:string,cut:string,titles:string[]|undefined){const c=this.candidates.get(id);if(!c)return;if(!titles?.length){this.titleFailed.add(id+cut);return;}c.ai_titles={titles:titles.slice(0,6).map(t=>t.slice(0,100)),at:new Date().toISOString(),cut};this.persist(c);this.changed();}
  // Older clips are checked for commercial breaks in the background, one at a time, only while nothing else is running
  // and the video tools are already installed. New clips are checked when they are saved.
  private async checkOlder(){
    if(this.closed||this.jobs.size||this.stories.busy||this.moving||this.missing||!this.options.tools.state.ready)return;
    const c=[...this.candidates.values()].find(c=>c.status==='ready'&&c.original_url&&!c.visual_scan&&c.review!=='archived'&&existsSync(path.join(this.dirOf(c),'original.mp4')));
    if(c)await this.scan(c.id).catch(()=>{});
  }
  async scan(id:string) {
    const c=this.candidates.get(id);if(!c||c.status!=='ready'||!c.original_url||this.jobs.size||this.stories.busy)throw new Error('Wait for processing to finish, then scan a ready clip.');
    const controller=new AbortController();this.jobs.add(controller);c.status='analysing';c.message='Checking video frames…';this.changed();
    try{const tools=await this.options.tools.ensure();await this.scanCore(c,tools,controller.signal);c.message=c.visual_scan?.reason??'Check complete.';}
    finally{this.jobs.delete(controller);c.status='ready';this.persist(c);this.changed();}
  }
  private async scanCore(c:ClipCandidate,tools:Awaited<ReturnType<CaptureTools['ensure']>>,signal:AbortSignal) {
    const result=await scanVideo({directory:this.dirOf(c),duration:c.duration,event:c.event_offset,tools,script:this.options.scanScript??path.resolve('desktop/scan-frames.ps1'),signal});
    c.visual_scan=result.scan;if(result.poster)c.poster_url=`studio-capture://candidate/${c.id}/poster`;
    this.persist(c);this.changed();
  }
  wants(id:string){return this.wanted.has(id);}
  wantedIds(){return [...this.wanted].map(([id,w])=>({id,channel:w.channel}));}
  // Switching capture on returns at once; connecting happens in the background and shows on the stream's card.
  // Capture settings tuned for a stream are remembered, so starting from the list uses them instead of the defaults.
  private savedSettings(id:string):CaptureSettings{try{const all=JSON.parse(readFileSync(path.join(this.options.directory,'capture-settings.json'),'utf8')),s=captureSettings(all[id]);return s.pre_seconds===oldDefaultCapture.pre_seconds&&s.length_seconds===oldDefaultCapture.length_seconds?{...s,pre_seconds:defaultCaptureSettings.pre_seconds,length_seconds:defaultCaptureSettings.length_seconds}:s;}catch{return defaultCaptureSettings;}}
  // Which streams the owner switched capture on for, so they are switched on again after a restart or an update
  // (also streams that are offline and waiting). Closing the app keeps the list; only Stop removes a stream.
  private closing=false;
  private rememberOn(){if(this.closing||this.closed)return;try{writeFileSync(path.join(this.options.directory,'capture-on.json'),JSON.stringify([...this.wanted].map(([id,w])=>({id,channel:w.channel}))));}catch{}}
  rememberedOn():{id:string;channel:string}[]{try{const v=JSON.parse(readFileSync(path.join(this.options.directory,'capture-on.json'),'utf8'));return (Array.isArray(v)?v:[]).filter((x:{id?:unknown;channel?:unknown})=>typeof x?.id==='string'&&uuid.test(x.id)&&typeof x.channel==='string'&&/^[a-z0-9_]{1,25}$/.test(x.channel)).slice(0,captureLimit);}catch{return [];}}
  private saveSettings(id:string,settings:CaptureSettings){try{const file=path.join(this.options.directory,'capture-settings.json');let all:Record<string,CaptureSettings>={};try{all=JSON.parse(readFileSync(file,'utf8'));}catch{}all[id]=settings;const keys=Object.keys(all);if(keys.length>200)delete all[keys[0]];writeFileSync(file,JSON.stringify(all));}catch{}}
  async start(id:string,channel:string,input?:unknown) {
    if(this.closed || !uuid.test(id)|| !/^[a-z0-9_]{1,25}$/.test(channel))throw new Error('Choose a saved Twitch channel.');
    if(this.missing)throw new Error(`The clips folder ${this.root} is not available. Connect that drive, or choose another folder in Library → Clips.`);
    if(this.moving)throw new Error('Wait for the clips to finish moving.');
    const settings=input===undefined||input===null?this.savedSettings(id):captureSettings(input),existing=this.wanted.get(id);if(input!==undefined&&input!==null)this.saveSettings(id,settings);
    if(existing){existing.settings=settings;const run=this.runs.get(id);if(run)run.data.settings=settings;this.changed();return;}
    if(this.wanted.size>=captureLimit)throw new Error(`${captureLimit} streams are already being captured. Stop one first.`);
    this.wanted.set(id,{channel,settings,attempts:0});this.rememberOn();this.begin(id);
  }
  private begin(id:string) {
    const w=this.wanted.get(id);if(!w||this.closed)return;
    const old=this.runs.get(id),channel=w.channel,settings=w.settings;
    if(old){old.controller.abort();if(old.child)killMedia(old.child);}
    if(this.runs.size>=100)for(const [key,value]of this.runs)if(['stopped','error'].includes(value.data.status)){this.runs.delete(key);break;}
    const generation=randomUUID(),directory=path.join(this.bufferRoot(),generation);
    const r:BufferRun={data:{source_id:id,name:channel,status:'starting',message:'Connecting to the stream…',buffer_seconds:0,settings,quality:''},directory,controller:new AbortController(),segments:[],pending:[],generation,lastSegment:Date.now()};
    this.runs.set(id,r);this.changed();void this.connect(r,channel,directory);
  }
  private async connect(r:BufferRun,channel:string,directory:string) {
    if(this.missing){this.fail(r,'The clips folder is not available.');return;}
    try {
      const tools=await this.options.tools.ensure();if(r.controller.signal.aborted)return;
      await mkdir(directory,{recursive:true});await this.disk(directory);
      r.data.message='Connecting to the stream…';this.changed();
      const resolved=await runMedia(this.options.python,['-I','-m','yt_dlp','--ignore-config','--no-plugin-dirs','--no-remote-components','--no-warnings','--no-playlist','--socket-timeout','15','--retries','1','--use-extractors','twitch:stream','--dump-single-json','-f','best[height<=1080][fps<=60]/best[height<=1080]','--',`https://www.twitch.tv/${channel}`],{signal:r.controller.signal,timeout:45000});
      const info=JSON.parse(resolved.stdout),url=new URL(info.url);
      if(!info.is_live || url.protocol!=='https:' || !url.hostname.endsWith('.ttvnw.net') || url.username || url.password || url.port)throw new Error('The stream is offline or its video feed is unavailable.');
      r.data.quality=`${info.width ?? '?'} × ${info.height ?? '?'} · ${info.fps ?? '?'} fps`;
      const child=spawn(tools.ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-rw_timeout','20000000','-protocol_whitelist','https,tls,tcp,crypto','-i',url.href,'-map','0:v:0','-map','0:a:0?','-c','copy','-f','segment','-segment_time','2','-segment_list','segments.csv','-segment_list_type','csv','-segment_list_size','80','-segment_list_flags','+live','-reset_timestamps','1','seg-%08d.ts'],{cwd:directory,windowsHide:true,env:mediaEnvironment(),stdio:'ignore'});
      r.child=child;r.data.status='warming';r.data.message='Filling the lead-in…';r.lastSegment=Date.now();this.changed();
      child.once('error',()=>this.fail(r,'The video connection could not start. Try again.'));
      child.once('close',()=>{if(!r.controller.signal.aborted)this.fail(r,'The video feed stopped. Start capture again when the stream is live.');void rm(r.directory,{recursive:true,force:true}).catch(()=>{});});
    }catch(error){if(!r.controller.signal.aborted)this.fail(r,error instanceof Error && !/Media/.test(error.message)?error.message:'The video feed couldn’t connect. Check the stream and try again.');}
  }
  private fail(r:BufferRun,message:string){if(this.runs.get(r.data.source_id)!==r)return;activity.event('capture','feed-lost',{streamer:r.data.name,message,pending:r.pending.length},'warn');r.data.status='error';r.data.message=message;r.controller.abort();if(r.child)killMedia(r.child);this.retry(r,message);for(const p of r.pending){const c=this.candidates.get(p.id)!;c.status='error';c.message='The video feed stopped before the full moment was collected.';this.persist(c);}r.pending=[];this.changed();}
  // Still wanted: wait and connect again (15 s, 30 s, 1 min, 2 min, then every 5 min), also while the stream is offline.
  private retry(r:BufferRun,message:string){
    const id=r.data.source_id,w=this.wanted.get(id);if(!w||this.closed)return;
    w.attempts++;const seconds=Math.min(300,15*2**Math.min(w.attempts-1,5)),at=new Date(Date.now()+seconds*1000);
    r.data.status='waiting';r.data.message=`${/clips folder/i.test(message)?'The clips folder is not available.':/stalled|stopped/i.test(message)?'The video feed was lost.':'The stream is not live right now, or could not be reached.'} Trying again at ${at.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'})}.`;
    clearTimeout(w.timer);w.timer=setTimeout(()=>{if(this.wanted.get(id)===w&&!this.closed)this.begin(id);},seconds*1000);
  }
  stop(id:string){const w=this.wanted.get(id);if(w){clearTimeout(w.timer);this.wanted.delete(id);this.rememberOn();}const r=this.runs.get(id);if(!r)return;r.controller.abort();if(r.child)killMedia(r.child);else void rm(r.directory,{recursive:true,force:true}).catch(()=>{});r.data.status='stopped';r.data.message='Capture stopped.';for(const p of r.pending){const c=this.candidates.get(p.id)!;c.status='error';c.message='Capture stopped before the full moment was collected.';this.persist(c);}r.pending=[];this.changed();}
  settings(id:string,input:unknown){const r=this.runs.get(id);if(!r)throw new Error('Start capture first.');r.data.settings=captureSettings(input);const w=this.wanted.get(id);if(w)w.settings=r.data.settings;this.saveSettings(id,r.data.settings);this.changed();}
  private coveredUntil=new Map<string,number>();
  trigger(id:string,at=Date.now(),reason='Saved manually',automatic=false,important=false,chatScore?:number|null) {
    const r=this.runs.get(id);if(!r || automatic && !r.data.settings.automatic)return;
    if(this.missing||this.moving){if(automatic)return;throw new Error('The clips folder is not available right now.');}
    if(r.data.status!=='armed' || r.base===undefined) {if(automatic)return;throw new Error('Wait for the capture buffer to fill.');}
    const w=eventWindow(at,r.data.settings),relativeStart=(w.start-r.base)/1000;
    if(!r.segments.length || relativeStart<r.segments[0].start) {if(automatic)return;throw new Error('There isn’t enough lead-in yet. Wait a little longer.');}
    const covered=this.coveredUntil.get(id) ?? 0;
    const first=r.segments.find(s=>s.end>relativeStart);
    if(w.start<covered || first && r.base+first.start*1000<covered){if(automatic)return;throw new Error('This moment overlaps the previous clip. Wait until its footage is past the lead-in.');}
    if(r.pending.length>=2)throw new Error('Two clips are still being saved. Wait a moment.');
    // Archived, binned and dismissed clips do not count. The cap only guards against filling the disk unnoticed. A refused
    // moment is never silent: the stream's card says so and the activity log has it (once per 10 minutes).
    if(this.active()>=clipLimit||this.candidates.size>=5000){const message=`The library has ${clipLimit} active clips, so new moments are not saved. Archive, dismiss or delete some clips.`;
      r.data.message=message;if(Date.now()-this.fullNoted>600e3){this.fullNoted=Date.now();activity.event('capture','library-full',{streamer:r.data.name,active:this.active(),total:this.candidates.size},'warn');}this.changed();throw new Error(message);}
    const candidateId=randomUUID(),c:ClipCandidate={id:candidateId,source_id:id,capture_start:w.start,capture_end:w.end,...(important?{important:true}:{}),...(typeof chatScore==='number'&&Number.isFinite(chatScore)?{chat_score:Math.max(0,Math.min(100,Math.round(chatScore)))}:{}),streamer:r.data.name,game:'',created_at:new Date().toISOString(),status:'collecting',message:'Collecting the rest of the moment…',duration:0,event_offset:0,trim_start:0,trim_end:0,reason:reason.slice(0,200),width:0,height:0,fps:0,transcript:[]};
    this.coveredUntil.set(id,w.end);this.candidates.set(c.id,c);r.pending.push({id:c.id,...w});this.persist(c);this.changed();this.guessGame(c);return c.id;
  }
  private async disk(directory:string){const s=await statfs(directory);if(s.bavail*s.bsize<2*1024**3)throw new Error('Capture needs at least 2 GB of free space.');}
  private async tick() {
    for(const r of this.runs.values()) {
      if(!['warming','armed'].includes(r.data.status))continue;
      try {
        await this.disk(r.directory);
        const csv=await readFile(path.join(r.directory,'segments.csv'),'utf8').catch(()=>'');
        if(csv.length>64000)throw new Error('The video buffer needs restarting.');
        const segments:VideoSegment[]=csv.trim().split(/\r?\n/).flatMap(line=>{const m=/^(seg-\d{8}\.ts),([\d.]+),([\d.]+)$/.exec(line);return m && Number(m[3])>Number(m[2])?[{name:m[1],start:Number(m[2]),end:Number(m[3])}]:[];});
        if(segments.length) {
          if(r.base===undefined)r.base=Date.now()-segments.at(-1)!.end*1000;
          if(segments.at(-1)!.name!==r.segments.at(-1)?.name)r.lastSegment=Date.now();
          r.segments=segments;r.data.buffer_seconds=Math.floor(segments.at(-1)!.end-segments[0].start);
          r.data.status=r.data.buffer_seconds>=r.data.settings.pre_seconds+Math.max(0,-r.data.settings.offset_seconds)+3?'armed':'warming';
          r.data.message=r.data.status==='armed'?(this.active()>=clipLimit?`Library full (${clipLimit} active clips): new moments are not saved.`:'Ready to save moments.'):'Filling the lead-in…';if(r.data.status==='armed'){const w=this.wanted.get(r.data.source_id);if(w)w.attempts=0;}
          for(const pending of [...r.pending])if(r.base+segments.at(-1)!.end*1000>=pending.end) {
            r.pending=r.pending.filter(p=>p!==pending);
            const c=this.candidates.get(pending.id)!;
            try {
              const chosen=coveringSegments(segments,(pending.start-r.base)/1000,(pending.end-r.base)/1000);
              c.capture_start=r.base+chosen[0].start*1000;c.capture_end=r.base+chosen.at(-1)!.end*1000;
              this.coveredUntil.set(r.data.source_id,Math.max(this.coveredUntil.get(r.data.source_id) ?? 0,r.base+chosen.at(-1)!.end*1000));
              if(this.missing)throw new Error('clips folder');
              const dir=clipFolder(this.root,c);await mkdir(dir,{recursive:true});await this.disk(dir);c.dir=dir;
              for(const s of chosen)await copyFile(path.join(r.directory,s.name),path.join(dir,s.name));
              if(this.closed)return;
              // Each piece's exact length from the list: joined by the length of their files, every join left a small hole.
              await writeFile(path.join(dir,'parts.txt'),chosen.map(s=>`file '${s.name}'\nduration ${(s.end-s.start).toFixed(6)}`).join('\n'));
              c.event_offset=(pending.event-r.base)/1000-chosen[0].start;c.status='saving';c.message='Saving original…';this.persist(c);
              this.queue=this.queue.then(()=>this.process(c,dir)).catch(()=>{});
            }catch(error){activity.event('clip','not-saved',{clip:c.id.slice(0,8),streamer:c.streamer,error},'warn');c.status='error';c.message=error instanceof Error&&error.message==='clips folder'?`The clips folder ${this.root} was not available, so this moment could not be saved.`:'The feed had a gap. The full candidate could not be saved.';this.persist(c);}
          }
          const keep=new Set(segments.filter(s=>s.end>=segments.at(-1)!.end-Math.max(125,r.data.settings.pre_seconds+Math.abs(r.data.settings.offset_seconds)+65)).map(s=>s.name));
          let bytes=0;
          for(const name of await readdir(r.directory))if(/^seg-\d{8}\.ts$/.test(name)) {
            const file=path.join(r.directory,name),size=(await stat(file)).size;bytes+=size;
            // The final file is still being written and has no CSV row yet.
            if((!keep.has(name) && segments.some(s=>s.name===name)) || name<segments[0].name)await rm(file,{force:true});
          }
          if(bytes>512*1024**2)throw new Error('The video buffer reached its storage limit. Restart capture.');
        }
        if(Date.now()-r.lastSegment>45000)throw new Error('The video feed stalled. Start capture again.');
      }catch(error){if(!r.controller.signal.aborted)this.fail(r,error instanceof Error?error.message:'The video buffer stopped.');}
    }
    this.changed();
  }
  private async process(c:ClipCandidate,dir:string) {
    while(this.stories.busy&&!this.closed)await new Promise(resolve=>setTimeout(resolve,1000));
    if(this.closed)return;
    const controller=new AbortController();this.jobs.add(controller);
    try {
      const tools=await this.options.tools.ensure(),signal=controller.signal;
      // Copied, then decoded once: a feed that broke up during the capture marks the clip damaged (clip-join.ts).
      c.message='Checking the video…';c.video_check=await joinClip(tools.ffmpeg,dir,signal);
      const probe=JSON.parse((await runMedia(tools.ffprobe,['-v','error','-show_format','-show_streams','-of','json','original.mp4'],{cwd:dir,signal})).stdout),video=probe.streams.find((s:any)=>s.codec_type==='video');
      c.duration=Number(probe.format.duration);if(!Number.isFinite(c.duration)||c.duration<5||c.duration>140)throw new Error();
      c.width=Number(video.width)||0;c.height=Number(video.height)||0;const rate=String(video.avg_frame_rate).split('/').map(Number);c.fps=rate[1]?Math.round(rate[0]/rate[1]*100)/100:0;
      activity.event('clip','saved',{clip:c.id.slice(0,8),streamer:c.streamer,seconds:c.duration,fps:c.fps,decoder_errors:c.video_check?.errors},isDamaged(c)?'warn':'info');
      c.original_url=`studio-capture://candidate/${c.id}/original`;c.trim_start=0;c.trim_end=c.duration;c.status='analysing';c.message='Checking video frames…';this.persist(c);this.changed();
      await this.scanCore(c,tools,signal);
      if(c.visual_scan?.status==='possible_ad'&&!priorityGame(c.game||c.game_guess)){c.status='ready';c.message='Possible commercial break. Kept separately for review.';return;}
      await this.speech(c,dir,tools,signal);
      c.status='ready';
    }catch(error){activity.event('clip','processing-failed',{clip:c.id.slice(0,8),streamer:c.streamer,at_step:c.message,error},'warn');c.status=c.original_url?'ready':'error';c.message=c.original_url?'The original is ready. Adjust the cut manually.':'The candidate couldn’t be saved. Try another moment.';}
    finally {
      this.jobs.delete(controller);
      // The real chat around the moment, saved with the clip so a Short can show it the way viewers saw it.
      if(c.status==='ready'&&this.options.chatFor&&Number.isFinite(c.capture_start)){try{const msgs=this.options.chatFor(c.source_id,c.capture_start!,c.capture_end??c.capture_start!+c.duration*1000);if(msgs.length){await writeFile(path.join(dir,'chat.json'),JSON.stringify(savedChat(c.streamer.toLowerCase(),c.capture_start!,msgs)));c.chat_count=msgs.length;}}catch{}}
      if(isDamaged(c)&&c.status==='ready')c.message=damagedMessage;
      if(!this.closed){this.sortOne(c);this.persist(c);this.changed();if(c.status==='ready'&&c.original_url&&!c.bin)try{this.options.ready?.(c);}catch{}}
      for(const name of await readdir(dir).catch(()=>[]))if(/^seg-\d{8}\.ts$/.test(name)||['parts.txt','audio.wav','speech.json'].includes(name))await rm(path.join(dir,name),{force:true}).catch(()=>{});
    }
  }
  // A piece cut from a finished video (raw-import.ts) becomes a clip like a live one: same folder layout, video check,
  // commercial-break check and speech reading (the speech text comes with it, already read from the whole video).
  // Resolves once the clip is ready, so the importer can go on with the next piece.
  rawRoot(){if(this.missing)throw new Error(`The clips folder ${this.root} is not available.`);return path.join(this.root,'.raw-import');}
  // Raw clips stop at rawLimit active clips, so live clips always keep room up to clipLimit (live wins).
  canImport(){if(this.missing)return 'The clips folder is not available.';if(this.moving||this.moveStarting)return 'Clips are being moved.';if(this.active()>=rawLimit||this.candidates.size>=4500)return `The library has ${this.active()} active clips; raw clips stop at ${rawLimit} so live clips keep room. Archive, dismiss or delete some clips.`;return '';}
  // Raw clips being saved. Not part of this.jobs: they never make removing a clip, a sequence render or a scan wait.
  private importing=new Set<AbortController>();
  // ok: a ready clip (new, or the same piece imported before). Otherwise the piece was cancelled or failed.
  async importClip(input:{file:string;source_id:string;streamer:string;game:string;reason:string;event:number;transcript:SpeechSegment[];origin:NonNullable<ClipCandidate['origin']>},signal?:AbortSignal):Promise<{id:string;ok:boolean}>{
    if(signal?.aborted)throw new Error('cancelled');
    const refused=this.canImport();if(refused||this.closed)throw new Error(refused||'The app is closing.');
    if(!uuid.test(input.source_id)||!/^[a-z0-9_]{1,25}$/.test(input.streamer))throw new Error('Choose a streamer.');
    // The same piece again (an import that stopped halfway and started over): the clip already there is kept.
    const same=[...this.candidates.values()].find(x=>x.origin?.video===input.origin.video&&x.origin.at===input.origin.at&&x.streamer===input.streamer);
    // A clip that is ready, or that the owner touched (title, cut, favourite, review, used in a Short or a sequence), is
    // always kept as it is; only a failed try nobody touched is replaced.
    const touched=(x:ClipCandidate)=>x.status==='ready'||!!x.origin?.complete||!!x.edited_version||!!x.title?.trim()||!!x.notes?.trim()||(x.ad_override!==undefined&&x.ad_override!==null)||!!x.favorite||!!x.keep||(x.review??'new')!=='new'||!!this.options.inUse?.(x.id)||this.stories.references(x.id);
    // It counts as imported only when it really is a ready clip; a kept failed one is reported, so the video is retried.
    if(same&&touched(same)){await rm(input.file,{force:true}).catch(()=>{});return {id:same.id,ok:same.status==='ready'&&!!same.original_url};}
    // An earlier try of this piece that failed or was stopped halfway is replaced.
    if(same){await this.drop(same);if(signal?.aborted)throw new Error('cancelled');if(this.canImport())throw new Error(this.canImport());}
    const text=(v:string,n:number)=>v.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,n);
    const c:ClipCandidate={id:randomUUID(),source_id:input.source_id,streamer:input.streamer,game:text(input.game,80),created_at:new Date().toISOString(),status:'saving',message:'Saving original…',duration:0,event_offset:Math.max(0,input.event),trim_start:0,trim_end:0,reason:text(input.reason,200),width:0,height:0,fps:0,transcript:[],origin:{...input.origin,title:text(input.origin.title,200)}};
    const controller=new AbortController(),stop=()=>controller.abort();signal?.addEventListener('abort',stop,{once:true});this.importing.add(controller);
    try{
      const dir=clipFolder(this.root,c);await mkdir(dir,{recursive:true});await this.disk(dir);c.dir=dir;
      await rename(input.file,path.join(dir,'original.mp4')).catch(()=>copyFile(input.file,path.join(dir,'original.mp4')));
      if(controller.signal.aborted){await rm(dir,{recursive:true,force:true}).catch(()=>{});throw new Error('cancelled');}
      this.candidates.set(c.id,c);this.persist(c);this.changed();
    }catch(error){this.importing.delete(controller);signal?.removeEventListener('abort',stop);throw error;}
    let ok=false;
    try{
      const tools=await this.options.tools.ensure(),s=controller.signal;
      c.message='Checking the video…';const errors=await decodeCheck(tools.ffmpeg,path.join(this.dirOf(c),'original.mp4'),s);if(errors!==undefined)c.video_check={at:new Date().toISOString(),errors};
      const probe=JSON.parse((await runMedia(tools.ffprobe,['-v','error','-show_format','-show_streams','-of','json','original.mp4'],{cwd:this.dirOf(c),signal:s})).stdout),video=probe.streams.find((x:any)=>x.codec_type==='video');
      c.duration=Number(probe.format.duration);if(!Number.isFinite(c.duration)||c.duration<5||c.duration>140)throw new Error('length');
      c.width=Number(video?.width)||0;c.height=Number(video?.height)||0;const rate=String(video?.avg_frame_rate).split('/').map(Number);c.fps=rate[1]?Math.round(rate[0]/rate[1]*100)/100:0;
      c.original_url=`studio-capture://candidate/${c.id}/original`;c.trim_start=0;c.trim_end=c.duration;c.event_offset=Math.min(c.event_offset,c.duration);c.status='analysing';c.message='Checking video frames…';this.persist(c);this.changed();
      try{await this.scanCore(c,tools,s);}catch{if(s.aborted)throw new Error('cancelled');}
      // Same rule as live clips: a possible commercial break is kept separately for review, without a suggested cut.
      if(c.visual_scan?.status==='possible_ad'&&!priorityGame(c.game))c.message='Possible commercial break. Kept separately for review.';
      else this.applySpeech(c,input.transcript.filter(x=>x.end>0&&x.start<c.duration).slice(0,200));
      activity.event('clip','saved',{clip:c.id.slice(0,8),streamer:c.streamer,from:'raw',video:c.origin!.video,seconds:c.duration,score:c.insight?.speech_score,decoder_errors:c.video_check?.errors},isDamaged(c)?'warn':'info');
      c.status='ready';c.origin!.complete=true;ok=true;
    }catch(error){
      // Stopped (Pause, low space, closing): nothing half-done stays behind; the piece is cut and imported again later.
      if(controller.signal.aborted){this.importing.delete(controller);signal?.removeEventListener('abort',stop);await this.drop(c);throw new Error('cancelled');}
      activity.event('clip','processing-failed',{clip:c.id.slice(0,8),streamer:c.streamer,from:'raw',at_step:c.message,error},'warn');
      c.status=c.original_url?'ready':'error';c.message=c.original_url?'The original is ready. Adjust the cut manually.':'This piece of the video couldn’t be saved.';
    }finally{
      this.importing.delete(controller);signal?.removeEventListener('abort',stop);
      if(isDamaged(c)&&c.status==='ready')c.message=damagedMessage;
      if(!this.closed&&this.candidates.get(c.id)===c){this.sortOne(c);this.persist(c);this.changed();if(ok&&c.original_url&&!c.bin)try{this.options.ready?.(c);}catch{}}
    }
    return {id:c.id,ok};
  }
  // Removes a raw clip that never finished importing (files and row).
  private async drop(c:ClipCandidate){const dir=this.dirOf(c);await rm(dir,{recursive:true,force:true}).catch(()=>{});if(inside(dir,this.root))await pruneEmpty(dir,this.root).catch(()=>{});this.candidates.delete(c.id);if(!this.closed){this.db.prepare('DELETE FROM candidates WHERE id=?').run(c.id);this.changed();}}
  // The cut and score from a speech text: a passage with a point or a story sets the cut, otherwise stay around the moment.
  private applySpeech(c:ClipCandidate,transcript:SpeechSegment[]){
    c.transcript=transcript;
    const trim=speechTrim(c.transcript,c.event_offset,c.duration);c.insight=clipInsight(c.transcript,c.event_offset,c.duration,{streamer:c.streamer,game:c.game});
    if(c.insight.cut?.confident){c.trim_start=c.insight.cut.start;c.trim_end=c.insight.cut.end;c.message='Cut suggested around the most meaningful speech. Check it before saving.';}
    else{c.trim_start=trim.start;c.trim_end=trim.end;c.message=trim.confident?'Speech-based cut suggested. Check the action before saving.':'No clear speech boundary. Adjust the full candidate below.';}
  }
  // Start-up: recent clips whose processing was cut off (or that the ad check stopped, for the priority game) get their
  // speech read now, one after another in the background, so they get a score and a cut like the others.
  async reanalyse(){
    const since=Date.now()-3*24*3600e3;
    const todo=[...this.candidates.values()].filter(c=>c.status==='ready'&&!!c.original_url&&!c.bin&&!c.insight&&!c.transcript?.length&&Date.parse(c.created_at)>=since&&(/interrupted/i.test(c.message??'')||(c.visual_scan?.status==='possible_ad'&&priorityGame(c.game||c.game_guess))));
    for(const c of todo){
      if(this.closed)return;
      while((this.jobs.size||this.stories.busy)&&!this.closed)await new Promise(resolve=>setTimeout(resolve,2000));
      const controller=new AbortController();this.jobs.add(controller);const dir=this.dirOf(c);
      try{const tools=await this.options.tools.ensure();c.status='analysing';this.changed();await this.speech(c,dir,tools,controller.signal);}catch{}
      finally{this.jobs.delete(controller);if(c.status==='analysing')c.status='ready';if(!this.closed){this.sortOne(c);this.persist(c);this.changed();}for(const name of ['audio.wav','speech.json'])await rm(path.join(dir,name),{force:true}).catch(()=>{});}
    }
  }
  // Start-up: clips saved before the video check (0.71) are decoded once, newest first, one at a time while nothing else
  // runs, so a clip whose feed broke up is marked damaged instead of turning into a frozen Short.
  // It is background work: it has its own stop switch (not one of this.jobs, so removing a clip or rendering a sequence
  // is never refused because of it), waits while clips are processed, edited or moved and while `foreground()` says a
  // Short is rendering, and stops for this start when the tools are not available. A check that could not finish
  // (file locked, tool missing, time-out) saves nothing, so the clip is tried again at the next start.
  // `running` settles only once ffmpeg has closed, so removing that clip can wait for its file to be let go.
  private checking?:{id:string;controller:AbortController;running:Promise<unknown>};
  private removing=new Set<string>();
  async checkVideos(foreground:()=>boolean=()=>false){
    const todo=[...this.candidates.values()].filter(c=>c.status==='ready'&&!!c.original_url&&!c.bin&&!c.video_check&&c.review!=='dismissed').sort((a,b)=>b.created_at.localeCompare(a.created_at));
    if(!todo.length)return;
    let tools:{ffmpeg:string};
    try{tools=await this.options.tools.ensure();}catch(error){activity.event('clip-check','tools-missing',{left:todo.length,error},'warn');return;}
    const busy=()=>this.jobs.size>0||this.stories.busy||!!this.moving||this.editing||foreground();
    let checked=0,damaged=0,unclear=0;
    for(let i=0;i<todo.length;i++){const c=todo[i];
      while(!this.closed&&busy())await new Promise(resolve=>setTimeout(resolve,2000));
      if(this.closed)break;
      if(c.video_check||!this.candidates.has(c.id)||this.removing.has(c.id)||c.status!=='ready')continue;
      const file=path.join(this.dirOf(c),'original.mp4');if(!existsSync(file))continue;
      // Other work that starts mid-check goes first: the check stops and this clip is checked again afterwards.
      const controller=new AbortController();let yielded=false;
      const watch=setInterval(()=>{if(busy()){yielded=true;controller.abort();}},1000);
      const running=decodeCheck(tools.ffmpeg,file,controller.signal);this.checking={id:c.id,controller,running:running.catch(()=>{})};
      try{
        const errors=await running;
        if(errors===undefined){unclear++;activity.event('clip-check','unclear',{clip:c.id.slice(0,8),streamer:c.streamer},'warn');continue;}
        if(!this.candidates.has(c.id))continue;
        c.video_check={at:new Date().toISOString(),errors};checked++;
        activity.event('clip-check','checked',{clip:c.id.slice(0,8),streamer:c.streamer,decoder_errors:errors},isDamaged(c)?'warn':'info');
        if(isDamaged(c)){damaged++;c.message=damagedMessage;this.changed();}
        this.persist(c);
      }catch{if(yielded&&!this.closed&&!this.removing.has(c.id))i--;/* otherwise stopped: the app is closing or the clip is being removed */}
      finally{clearInterval(watch);if(this.checking?.controller===controller)this.checking=undefined;}
    }
    activity.event('clip-check','done',{checked,damaged,unclear,left:todo.length-checked-unclear});
  }
  // Reads the speech of a saved clip and suggests the cut around it.
  private async speech(c:ClipCandidate,dir:string,tools:{ffmpeg:string;whisper:string;model:string},signal:AbortSignal){
      c.message='Finding speech boundaries…';this.changed();
      try {
        await runMedia(tools.ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-y','-i','original.mp4','-vn','-ar','16000','-ac','1','-c:a','pcm_s16le','audio.wav'],{cwd:dir,signal,timeout:60000});
        await runMedia(tools.whisper,['-m',tools.model,'-f','audio.wav','-l','en','-t','4','-ng','-oj','-of','speech','-np','-ml','100'],{cwd:dir,signal,timeout:180000});
        const json=JSON.parse(await readFile(path.join(dir,'speech.json'),'utf8'));
        this.applySpeech(c,(json.transcription ?? []).slice(0,200).flatMap((s:any):SpeechSegment[]=>{const start=Number(s.offsets?.from)/1000,end=Number(s.offsets?.to)/1000;return Number.isFinite(start)&&Number.isFinite(end)&&typeof s.text==='string'?[{start,end,text:s.text.trim().slice(0,500)}]:[];}));
      }catch {if(signal.aborted)throw new Error();c.message='Speech analysis didn’t finish. The original is ready to trim manually.';}
  }
  async render(id:string,start:unknown,end:unknown) {
    const c=this.candidates.get(id);if(!c||c.status!=='ready'||!c.original_url || typeof start!=='number'||typeof end!=='number'||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end>c.duration||end-start<3)throw new Error('Choose a cut of at least 3 seconds within the original.');
    // The owner's edit goes ahead while new clips are processed (with many streams one almost always is); only one
    // edit at a time, and a second press while it runs is ignored.
    if(this.editing)return;if(this.stories.busy)throw new Error('Wait for the joined video to finish.');
    this.editing=true;const controller=new AbortController();this.jobs.add(controller);c.status='saving';c.message='Saving edited version…';this.changed();
    const version=randomUUID(),dir=this.dirOf(c);
    try {const tools=await this.options.tools.ensure();await this.disk(dir);
      const cut=await cutFor(tools.ffprobe,path.join(dir,'original.mp4'),start,end-start,controller.signal);
      // Seeking before the input jumps to the start instead of decoding everything before it (exact with re-encoding).
      await runMedia(tools.ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-y','-ss',String(start),'-i','original.mp4','-t',String(end-start),'-map','0:v:0','-map','0:a:0?',...(cut.expr?['-vf',cut.expr]:[]),'-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-movflags','+faststart',`edit-${version}.mp4`],{cwd:dir,signal:controller.signal,timeout:600000});
      const previous=c.edited_version;
      c.edited_version=version;c.edited_url=`studio-capture://candidate/${id}/${version}`;c.trim_start=start;c.trim_end=end;c.message='Edited version saved. The original is kept.';
      if(previous&&uuid.test(previous))await rm(path.join(dir,`edit-${previous}.mp4`),{force:true}).catch(()=>{});
    }catch{c.message='The edit didn’t finish. Your original is still available.';}
    finally{this.editing=false;this.jobs.delete(controller);c.status='ready';if(!this.closed){this.persist(c);this.changed();}}
  }
  private editing=false;
  async media(id:string,version:string) {
    if(!uuid.test(id) || !['original','poster'].includes(version)&&!uuid.test(version))throw new Error();const c=this.candidates.get(id);
    if(!c || !(version==='original'?c.original_url:version==='poster'?c.poster_url:c.edited_version===version))throw new Error();
    const file=path.join(this.dirOf(c),version==='original'?'original.mp4':version==='poster'?'poster.jpg':`edit-${version}.mp4`),s=await stat(file);
    return {file,bytes:s.size,mime:version==='poster'?'image/jpeg':'video/mp4'};
  }
  async renderStory(id:string){if(this.jobs.size)throw new Error('Wait for clip processing to finish.');await this.stories.render(id);}
  async remove(id:string){await this.folderQueue;this.removing.add(id);try{if(this.checking?.id===id){const r=this.checking.running;this.checking.controller.abort();await r;}const c=this.candidates.get(id);if(!c||!['ready','error'].includes(c.status)||this.jobs.size)throw new Error('Wait for processing to finish.');if(this.stories.references(id))throw new Error('This clip belongs to a saved sequence. Remove it from that sequence first.');const dir=this.dirOf(c);await rm(dir,{recursive:true,force:true});if(inside(dir,this.root))await pruneEmpty(dir,this.root).catch(()=>{});this.candidates.delete(id);this.db.prepare('DELETE FROM candidates WHERE id=?').run(id);this.changed();}finally{this.removing.delete(id);}}
  close(){if(this.closed)return;this.closing=true;for(const job of this.importing)job.abort();clearInterval(this.timer);for(const w of this.wanted.values())clearTimeout(w.timer);this.wanted.clear();for(const id of this.runs.keys())this.stop(id);for(const job of this.jobs)job.abort();this.checking?.controller.abort();this.stories.close();this.options.tools.cancel();this.closed=true;this.db.close();}
}
