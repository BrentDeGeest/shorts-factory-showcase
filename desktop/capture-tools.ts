import path from 'node:path';
import { readFile, realpath, stat, mkdir } from 'node:fs/promises';
import { runMedia } from './capture-process.js';

export type CaptureToolPaths={ffmpeg:string;ffprobe:string;whisper:string;model:string};
export class CaptureTools {
  state:{phase:string;percent:number;ready:boolean}={phase:'Not set up',percent:0,ready:false};
  private paths?:CaptureToolPaths;
  private installing?:Promise<CaptureToolPaths>;
  private controller?:AbortController;
  constructor(private options:{directory:string;python:string;script:string;changed():void}) {}
  async load() {
    try {
      const data=JSON.parse(await readFile(path.join(this.options.directory,'ready.json'),'utf8'));
      if(data.version !== 1)throw new Error();
      const root=await realpath(this.options.directory),paths={} as CaptureToolPaths;
      for(const key of ['ffmpeg','ffprobe','whisper','model'] as const) {
        if(typeof data[key] !== 'string' || path.isAbsolute(data[key]))throw new Error();
        const file=await realpath(path.resolve(root,data[key]));
        if(!file.startsWith(root+path.sep) || !(await stat(file)).isFile())throw new Error();
        paths[key]=file;
      }
      this.paths=paths;this.state={phase:'Ready',percent:100,ready:true};return paths;
    }catch {return undefined;}
  }
  ensure() {
    if(this.paths)return Promise.resolve(this.paths);
    if(this.installing)return this.installing;
    this.controller=new AbortController();
    this.installing=(async()=>{
      const existing=await this.load();if(existing)return existing;
      await mkdir(path.dirname(this.options.directory),{recursive:true});
      this.state={phase:'Setting up capture',percent:0,ready:false};this.options.changed();
      await runMedia(this.options.python,['-I','-X','utf8',this.options.script,this.options.directory],{signal:this.controller!.signal,timeout:20*60*1000,line:line=>{
        try {const data=JSON.parse(line);if(['Downloading video','Downloading speech','Downloading model','Ready'].includes(data.phase) && Number.isFinite(data.percent)){this.state={phase:data.phase,percent:Math.min(100,Math.max(0,data.percent)),ready:false};this.options.changed();}}catch{}
      }});
      const paths=await this.load();if(!paths)throw new Error('Capture setup failed');this.options.changed();return paths;
    })().catch(error=>{this.state={phase:'Setup didn’t finish. Try again.',percent:0,ready:false};this.options.changed();throw error;}).finally(()=>{this.installing=undefined;this.controller=undefined;});
    return this.installing;
  }
  get busy(){return !!this.installing;}
  cancel(){this.controller?.abort();}
}
