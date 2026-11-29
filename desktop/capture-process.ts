import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { activity } from './activity-log.js';

export function mediaEnvironment() {
  return Object.fromEntries(['SystemRoot','WINDIR','TEMP','TMP','PATH','PATHEXT'].flatMap(key=>process.env[key]?[[key,process.env[key]]]:[]));
}
export function killMedia(child:ChildProcess) {
  if(!child.pid || child.exitCode !== null || child.signalCode !== null)return;
  if(process.platform === 'win32')spawn(path.join(process.env.SystemRoot ?? 'C:\\Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'}).on('error',()=>child.kill());
  else child.kill('SIGTERM');
}
// A failed media run keeps the same message (callers compare it) plus why it stopped: the last error line of the tool
// (paths removed, so it can be shown in the app) and whether it ran out of time.
export class MediaError extends Error {constructor(message:string,public detail='',public timedOut=false,public logged?:string){super(message);}}
export function mediaDetail(stderr:string){
  const line=stderr.split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&!/^(Last message repeated|frame=|size=)/.test(l)).at(-1)??'';
  return line.replace(/\[[^\]\s]+ @ [0-9a-fx]+\]\s*/gi,'').replace(/(?<![A-Za-z])(?:[A-Za-z]:|\\\\)[\\/][^'"]*?(?=: |['"]|$)/g,'…').slice(0,160);
}
// "ffmpeg", "python music-separate.py", "python -m yt_dlp": enough to tell which step it was, no paths.
export function toolName(executable:string,args:string[]){
  const base=path.win32.basename(executable).replace(/\.exe$/i,''),script=args.find(a=>/\.py$/i.test(a)),module=args[args.indexOf('-m')+1];
  return script?`${base} ${path.win32.basename(script)}`:args.includes('-m')&&module?`${base} -m ${module}`:base;
}
// What goes into the log: ffmpeg/ffprobe and the stream downloader (yt-dlp: "channel is not currently live") as they
// are (paths already removed, links cut to their site by the log). Other tools (speech, music) can print what was
// said, so only the error type is kept ("RuntimeError", "could not start"), never their text.
export function logDetail(executable:string,args:string[],detail:string){
  if(/^(ff(mpeg|probe)|\S+ -m yt_dlp)$/i.test(toolName(executable,args))||/^the tool could not start/.test(detail))return detail;
  return /^[\w.]*(Error|Exception|Interrupt)\b/.exec(detail)?.[0]??(detail?'(the reason is shown in the app only)':'');
}
export function runMedia(executable:string,args:string[],options:{signal?:AbortSignal;timeout?:number;cwd?:string;line?:(line:string)=>void;errorLine?:(line:string)=>void;maxOutput?:number}={}) {
  return new Promise<{stdout:string;stderr:string}>((resolve,reject)=>{
    if(options.signal?.aborted){reject(new Error('cancelled'));return;}
    const child=spawn(executable,args,{windowsHide:true,env:mediaEnvironment(),cwd:options.cwd,stdio:['ignore','pipe','pipe']});
    let stdout='',stderr='',buffer='',errBuffer='',failure=false,timedOut=false,done=false;const started=Date.now();
    const abort=()=>{failure=true;killMedia(child);};
    const timer=setTimeout(()=>{timedOut=true;abort();},options.timeout ?? 60000);
    options.signal?.addEventListener('abort',abort,{once:true});
    child.stdout.on('data',chunk=>{
      const text=chunk.toString('utf8');stdout+=text;buffer+=text;
      const lines=buffer.split(/\r?\n/);buffer=lines.pop() ?? '';
      for(const line of lines)options.line?.(line);
      if(stdout.length>(options.maxOutput ?? 2_000_000))abort();
    });
    // Only the end of stderr is kept for the reason, but errorLine sees every line (counting decoder errors needs all).
    child.stderr.on('data',chunk=>{const text=chunk.toString('utf8');stderr=(stderr+text).slice(-16000);
      if(options.errorLine){errBuffer+=text;const lines=errBuffer.split(/\r?\n/);errBuffer=lines.pop() ?? '';for(const line of lines)options.errorLine(line);}});
    const finish=(error?:Error)=>{if(done)return;done=true;clearTimeout(timer);options.signal?.removeEventListener('abort',abort);if(error)reject(error);else resolve({stdout,stderr});};
    // Every failed media run is written to the activity log once: which tool, exit code, time-out, its last error line.
    const failed=(code:number|null,detail:string,message='Media operation failed')=>{
      if(done)return;
      if(options.signal?.aborted){finish(new Error('cancelled'));return;}
      activity.event('media','fail',{tool:toolName(executable,args),code,timed_out:timedOut,ms:Date.now()-started,detail:logDetail(executable,args,detail)},'warn');
      finish(new MediaError(message,timedOut?'':detail,timedOut,logDetail(executable,args,detail)));
    };
    // Keeps its old message (callers may compare it).
    child.once('error',(error:NodeJS.ErrnoException)=>failed(null,`the tool could not start${error.code?` (${error.code})`:''}`,'Media tool could not start'));
    child.once('close',code=>{
      if(errBuffer&&options.errorLine)options.errorLine(errBuffer);
      if(code===0&&!failure)finish();else failed(code,mediaDetail(stderr));
    });
  });
}
