import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { closeSync, createReadStream, existsSync, openSync, readFileSync, readSync, readdirSync, renameSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, rename, rm, rmdir, stat, statfs, writeFile } from 'node:fs/promises';

// Where clip files live. The clip list (captures.sqlite) and sign-ins stay in the app's data folder;
// only the video files go to the clips folder, organised as <streamer>/<game>/<date> <id>.
export type StorageSettings={version:1;root:string};
export const noGame='No game yet';
const reserved=/^(con|prn|aux|nul|com\d|lpt\d)$/i;
// A name that is safe as one Windows folder name: no separators, no reserved names, no trailing dots.
export function folderName(input:string|undefined,fallback:string) {
  const name=String(input??'').replace(/[<>:"/\\|?*\x00-\x1f]/g,' ').replace(/\s+/g,' ').trim().replace(/[. ]+$/,'').slice(0,60).trim();
  return !name||reserved.test(name)||/^\.+$/.test(name)?fallback:name;
}
// Where a clip belongs under a root: streamer, then the confirmed game, then one folder per clip.
export function clipFolder(root:string,c:{id:string;streamer:string;game?:string;created_at:string}) {
  const at=new Date(c.created_at),pad=(n:number)=>String(n).padStart(2,'0');
  const stamp=Number.isFinite(at.getTime())?`${at.getFullYear()}-${pad(at.getMonth()+1)}-${pad(at.getDate())} ${pad(at.getHours())}.${pad(at.getMinutes())}`:'clip';
  return path.join(root,folderName(c.streamer,'Unknown streamer'),folderName(c.game,noGame),`${stamp} ${c.id.slice(0,8)}`);
}
// A clip folder recorded in the database is only trusted if it is absolute and named after that clip.
export const ownsFolder=(dir:string,id:string)=>path.isAbsolute(dir)&&path.basename(dir).endsWith(` ${id.slice(0,8)}`);
export const inside=(child:string,parent:string)=>{const r=path.relative(path.resolve(parent),path.resolve(child));return !!r&&!r.startsWith('..')&&!path.isAbsolute(r);};
const same=(a:string,b:string)=>path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();
export function readStorage(file:string,fallback:string):StorageSettings {
  try{const v=JSON.parse(readFileSync(file,'utf8'));if(v?.version===1&&typeof v.root==='string'&&path.isAbsolute(v.root))return {version:1,root:path.resolve(v.root)};}catch{}
  return {version:1,root:fallback};
}
// Written to a temporary file first, then renamed, so a crash never leaves half a setting.
export async function writeStorage(file:string,root:string){const temp=`${file}.${randomUUID()}.tmp`;await writeFile(temp,JSON.stringify({version:1,root}));await rename(temp,file);}
// Every file under a folder with its size, for comparing a copy with its source.
export async function listing(dir:string,base=dir):Promise<Map<string,number>> {
  const out=new Map<string,number>();
  for(const entry of await readdir(dir,{withFileTypes:true})){const full=path.join(dir,entry.name);if(entry.isDirectory())for(const [k,v] of await listing(full,base))out.set(k,v);else if(entry.isFile())out.set(path.relative(base,full),(await stat(full)).size);}
  return out;
}
export async function folderBytes(dir:string){let n=0;try{for(const v of (await listing(dir)).values())n+=v;}catch{}return n;}
// Copy one clip folder and check every file arrived with the same size. The copy is built in "<name>.partial" and
// only renamed to its final name once verified, so a folder with the final name is always a complete copy and a
// ".partial" folder is always an unfinished one of ours. A failed copy is removed again.
export const partialOf=(dir:string)=>`${dir}.partial`;
export async function copyVerified(from:string,to:string,signal?:AbortSignal) {
  if(existsSync(to))throw new Error('A folder with this clip’s name already exists there.');
  await mkdir(path.dirname(to),{recursive:true});const partial=partialOf(to);
  try {
    await rm(partial,{recursive:true,force:true});
    await cp(from,partial,{recursive:true,errorOnExist:true,force:false});
    if(signal?.aborted)throw new Error('cancelled');
    // Every file is read back and compared by content (SHA-256), not only by size.
    if(!await sameContent(from,partial))throw new Error('The copy does not match the original.');
    await renameRetry(partial,to);
  }catch(error){await rm(partial,{recursive:true,force:true}).catch(()=>{});throw error;}
}
// Remove folders that became empty after a clip left them, walking up to (not including) the root. Never recursive.
export async function pruneEmpty(dir:string,root:string){let current=path.dirname(dir);while(inside(current,root)){try{await rmdir(current);}catch{return;}current=path.dirname(current);}}
// Checks a folder before clips are moved there: absolute, reachable, writable, not inside the app's own data.
export async function checkTarget(target:string,appData:string,defaultRoot:string) {
  if(!path.isAbsolute(target))throw new Error('Choose a folder on this computer.');
  if(!same(target,defaultRoot)&&(same(target,appData)||inside(target,appData)))throw new Error('Choose a folder outside the app’s own data folder.');
  await mkdir(target,{recursive:true});
  const probe=path.join(target,`.shorts-factory-${randomUUID()}.tmp`);
  try{await writeFile(probe,'ok');}catch{throw new Error('The app cannot write to that folder. Choose another one.');}finally{await rm(probe,{force:true}).catch(()=>{});}
  const s=await statfs(target);return s.bavail*s.bsize;
}
export const sameDevice=async(a:string,b:string)=>{try{return (await stat(a)).dev===(await stat(b)).dev;}catch{return false;}};

// Synchronous listing for start-up recovery, which must finish before the app does anything else.
export function listingSync(dir:string,base=dir):Map<string,number> {
  const out=new Map<string,number>();
  for(const entry of readdirSync(dir,{withFileTypes:true})){const full=path.join(dir,entry.name);if(entry.isDirectory())for(const [k,v] of listingSync(full,base))out.set(k,v);else if(entry.isFile())out.set(path.relative(base,full),statSync(full).size);}
  return out;
}
// True when `kept` holds every file of `other` with the same size, so deleting `other` loses nothing.
export const covers=(kept:Map<string,number>,other:Map<string,number>)=>kept.size>0&&[...other].every(([name,size])=>kept.get(name)===size);
export async function writeJournal(file:string,data:object){const temp=`${file}.${randomUUID()}.tmp`;await writeFile(temp,JSON.stringify(data));await rename(temp,file);}

// On Windows a folder that was just written can be locked for a moment (antivirus, indexing). A rename that fails
// for that reason is tried again a few times before it counts as failed.
const locked=(error:unknown)=>['EPERM','EBUSY','EACCES','ENOTEMPTY'].includes((error as {code?:string})?.code??'');
export async function renameRetry(from:string,to:string){for(let attempt=0;;attempt++){try{await rename(from,to);return;}catch(error){if(attempt>=5||!locked(error))throw error;await new Promise(resolve=>setTimeout(resolve,150*(attempt+1)));}}}
export function renameRetrySync(from:string,to:string){for(let attempt=0;;attempt++){try{renameSync(from,to);return;}catch(error){if(attempt>=3||!locked(error))throw error;Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,150*(attempt+1));}}}

// Content comparison. A folder holding anything that is not a plain file or folder (a link or junction) is never
// treated as a copy. Used before a duplicate is deleted and after a copy is made.
const special=(dir:string):boolean=>readdirSync(dir,{withFileTypes:true}).some(e=>e.isDirectory()?special(path.join(dir,e.name)):!e.isFile());
const hashFile=(file:string)=>new Promise<string>((resolve,reject)=>{const hash=createHash('sha256');createReadStream(file).on('data',d=>hash.update(d)).on('end',()=>resolve(hash.digest('hex'))).on('error',reject);});
export function hashFileSync(file:string){const hash=createHash('sha256'),fd=openSync(file,'r'),buffer=Buffer.allocUnsafe(1<<20);try{for(let n;(n=readSync(fd,buffer,0,buffer.length,null))>0;)hash.update(buffer.subarray(0,n));}finally{closeSync(fd);}return hash.digest('hex');}
// True when both folders hold exactly the same files with the same content.
export async function sameContent(a:string,b:string){if(special(a)||special(b))return false;const x=await listing(a),y=await listing(b);if(x.size!==y.size)return false;for(const [name,size] of x){if(y.get(name)!==size||await hashFile(path.join(a,name))!==await hashFile(path.join(b,name)))return false;}return true;}
// True when `kept` holds every file of `other` with the same content, so deleting `other` loses nothing.
export function holdsAll(kept:string,other:string){if(special(kept)||special(other))return false;const x=listingSync(kept),y=listingSync(other);if(!x.size)return false;for(const [name,size] of y){if(x.get(name)!==size||hashFileSync(path.join(kept,name))!==hashFileSync(path.join(other,name)))return false;}return true;}
