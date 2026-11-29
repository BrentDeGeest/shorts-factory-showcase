// Music remover: keeps the voices of a Short's sound and leaves out the music (copyright safety), on this PC.
// MDX-Net vocal model run by music-separate.py with the bundled Python; installed once from Home (about 100 MB).
import path from 'node:path';
import { readFile, realpath, stat, mkdir } from 'node:fs/promises';
import { runMedia } from './capture-process.js';

export type MusicToolState={phase:string;percent:number;ready:boolean};
export class MusicRemover {
  state:MusicToolState={phase:'Not set up',percent:0,ready:false};private installing?:Promise<void>;private controller?:AbortController;
  constructor(private options:{directory:string;python:string;setup:string;separate:string;changed():void}) {}
  async load(){try{const data=JSON.parse(await readFile(path.join(this.options.directory,'ready.json'),'utf8'));if(data.version!==1)throw new Error();const root=await realpath(this.options.directory);for(const f of ['model.onnx','site/onnxruntime/__init__.py','site/numpy/__init__.py']){const file=await realpath(path.join(root,f));if(!file.startsWith(root+path.sep)||!(await stat(file)).isFile())throw new Error();}this.state={phase:'Ready',percent:100,ready:true};return true;}catch{return false;}}
  install(){
    if(this.state.ready)return Promise.resolve();if(this.installing)return this.installing;this.controller=new AbortController();
    this.installing=(async()=>{await mkdir(path.dirname(this.options.directory),{recursive:true});this.state={phase:'Downloading the music remover',percent:0,ready:false};this.options.changed();
      await runMedia(this.options.python,['-I','-X','utf8',this.options.setup,this.options.directory],{signal:this.controller!.signal,timeout:30*60*1000,line:line=>{try{const d=JSON.parse(line);if(typeof d.phase==='string'&&Number.isFinite(d.percent)){this.state={phase:d.phase,percent:d.percent,ready:false};this.options.changed();}}catch{}}});
      if(!(await this.load()))throw new Error('Music remover setup failed');this.options.changed();
    })().catch(error=>{this.state={phase:'Setup didn’t finish. Try again.',percent:0,ready:false};this.options.changed();throw error;}).finally(()=>{this.installing=undefined;this.controller=undefined;});
    return this.installing;
  }
  cancel(){this.controller?.abort();}
  // input: 44.1 kHz stereo 16-bit WAV of the cut; output: the same with only the voices.
  async separate(input:string,output:string,signal?:AbortSignal,progress?:(percent:number)=>void){if(!this.state.ready)throw new Error('Install the music remover first.');await runMedia(this.options.python,['-I','-X','utf8',this.options.separate,this.options.directory,input,output],{signal,timeout:900000,line:line=>{try{const d=JSON.parse(line);if(Number.isFinite(d.percent))progress?.(d.percent);}catch{}}});}
}
