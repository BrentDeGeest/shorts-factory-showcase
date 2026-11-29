// The better English speech model (whisper small.en, about 490 MB) for the subtitles of priority Shorts (GTA 6).
// Installed once from Home with one press; until then those Shorts use the regular model.
import path from 'node:path';
import { readFile, realpath, stat, mkdir } from 'node:fs/promises';
import { runMedia } from './capture-process.js';

export type SpeechPlusState={phase:string;percent:number;ready:boolean};
export class SpeechPlus {
  state:SpeechPlusState={phase:'Not set up',percent:0,ready:false};model?:string;private installing?:Promise<void>;private controller?:AbortController;
  constructor(private options:{directory:string;python:string;script:string;changed():void}) {}
  async load(){try{const data=JSON.parse(await readFile(path.join(this.options.directory,'ready.json'),'utf8'));if(data.version!==1||data.model!=='model.bin')throw new Error();const root=await realpath(this.options.directory),file=await realpath(path.join(root,'model.bin'));if(!file.startsWith(root+path.sep)||!(await stat(file)).isFile())throw new Error();this.model=file;this.state={phase:'Ready',percent:100,ready:true};return true;}catch{return false;}}
  install(){
    if(this.state.ready)return Promise.resolve();if(this.installing)return this.installing;this.controller=new AbortController();
    this.installing=(async()=>{await mkdir(path.dirname(this.options.directory),{recursive:true});this.state={phase:'Downloading the better speech model',percent:0,ready:false};this.options.changed();
      await runMedia(this.options.python,['-I','-X','utf8',this.options.script,this.options.directory],{signal:this.controller!.signal,timeout:60*60*1000,line:line=>{try{const d=JSON.parse(line);if(typeof d.phase==='string'&&Number.isFinite(d.percent)){this.state={phase:d.phase,percent:d.percent,ready:false};this.options.changed();}}catch{}}});
      if(!(await this.load()))throw new Error('Speech model setup failed');this.options.changed();
    })().catch(error=>{this.state={phase:'Setup didn’t finish. Try again.',percent:0,ready:false};this.options.changed();throw error;}).finally(()=>{this.installing=undefined;this.controller=undefined;});
    return this.installing;
  }
  cancel(){this.controller?.abort();}
}
