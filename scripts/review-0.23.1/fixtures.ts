import {mkdir,writeFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {CaptureTools} from '../../desktop/capture-tools.js';
import {CaptureService} from '../../desktop/capture-service.js';
import {ShortsService} from '../../desktop/shorts-service.js';
export const ID='11111111-1111-4111-8111-111111111111',VERSION='22222222-2222-4222-8222-222222222222';
export const clip={id:ID,source_id:ID,streamer:'synthetic',game:'',created_at:'2026-11-16T12:00:00Z',status:'ready',original_url:'studio-capture://candidate/'+ID+'/original',duration:10,trim_start:0,trim_end:10,event_offset:3,transcript:[],width:1920,height:1080,fps:30,reason:'synthetic'};
export const settings={start:0,end:5,layout:'fit',crop_x:.5,font_size:56,caption_y:.78,watermark:'Test',captions_on:false,platform:'youtube'};
export const tools=()=>new CaptureTools({directory:'unused',python:'unused',script:'unused',changed(){}});
export async function seedCapture(directory:string){await mkdir(path.join(directory,ID),{recursive:true});await writeFile(path.join(directory,ID,'original.mp4'),'synthetic original');const db=new DatabaseSync(path.join(directory,'captures.sqlite'));db.exec('CREATE TABLE candidates(id TEXT PRIMARY KEY,data TEXT NOT NULL)');db.prepare('INSERT INTO candidates VALUES(?,?)').run(ID,JSON.stringify(clip));db.close();}
export const capture=(directory:string,fault?:(s:string)=>void)=>new CaptureService({directory,python:'unused',tools:tools(),changed(){},fault});
export async function seedShort(directory:string,patch:object={}){await mkdir(path.join(directory,ID),{recursive:true});const bytes=Buffer.from('synthetic approved bytes'),hash=createHash('sha256').update(bytes).digest('hex');await writeFile(path.join(directory,ID,VERSION+'.mp4'),bytes);const db=new DatabaseSync(path.join(directory,'shorts.sqlite'));db.exec('CREATE TABLE projects(id TEXT PRIMARY KEY,data TEXT NOT NULL)');db.prepare('INSERT INTO projects VALUES(?,?)').run(ID,JSON.stringify({id:ID,source:{kind:'clip',id:ID},title:'Original',description:'Synthetic',tags:[],duration:10,created_at:'2026-11-16T12:00:00Z',updated_at:'2026-11-16T12:00:00Z',settings,captions:[],caption_version:2,revision:1,status:'ready',render_revision:1,render_version:VERSION,render_url:`studio-shorts://render/${ID}/${VERSION}`,render_hash:hash,approved_hash:hash,approved_revision:1,...patch}));db.close();}
export const shorts=(directory:string)=>new ShortsService({directory,tools:tools(),source:async()=>{throw Error('No real media source');},changed(){}});
