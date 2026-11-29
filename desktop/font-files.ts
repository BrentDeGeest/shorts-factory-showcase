import path from 'node:path';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { copyFile, readFile, writeFile, rename, stat } from 'node:fs/promises';
import { builtInFonts, fontId, type CaptionFont } from '../packages/contracts/src/fonts.js';

// The family name stored inside a TrueType/OpenType file (name table: typographic family 16, else family 1).
// Only Windows (UTF-16) and Mac Roman entries are read. Returns '' for anything that is not a font.
export function fontFamily(data:Buffer):string {
  if(data.length<12)return '';const tag=data.readUInt32BE(0);if(tag!==0x00010000&&tag!==0x4f54544f&&tag!==0x74727565)return '';
  const tables=data.readUInt16BE(4);let name=-1;
  for(let i=0;i<tables&&12+i*16+16<=data.length;i++){const at=12+i*16;if(data.toString('latin1',at,at+4)==='name'){name=data.readUInt32BE(at+8);break;}}
  if(name<0||name+6>data.length)return '';
  const count=data.readUInt16BE(name+2),strings=name+data.readUInt16BE(name+4),found:Record<number,string>={};
  for(let i=0;i<count&&name+6+i*12+12<=data.length;i++){
    const r=name+6+i*12,platform=data.readUInt16BE(r),id=data.readUInt16BE(r+6),length=data.readUInt16BE(r+8),offset=data.readUInt16BE(r+10);
    if((id!==1&&id!==16)||found[id]||strings+offset+length>data.length)continue;
    const raw=data.subarray(strings+offset,strings+offset+length);
    if(platform===3||platform===0){let s='';for(let j=0;j+1<raw.length;j+=2)s+=String.fromCharCode(raw.readUInt16BE(j));found[id]=s;}else if(platform===1)found[id]=raw.toString('latin1');
  }
  return (found[16]||found[1]||'').replace(/[\x00-\x1f,{}\\]/g,'').trim().slice(0,60);
}
type Own={id:string;label:string;family:string;file:string};
// Bundled fonts plus the owner's own font files (kept in the app's data folder with a small index).
export class FontLibrary {
  private index:string;
  constructor(private options:{bundled:string;directory:string}) {mkdirSync(options.directory,{recursive:true});this.index=path.join(options.directory,'fonts.json');}
  private async own():Promise<Own[]>{try{const v=JSON.parse(await readFile(this.index,'utf8'));return Array.isArray(v)?v.filter(f=>fontId.test(f?.id)&&typeof f.family==='string'&&typeof f.file==='string'&&!f.file.includes('/')&&!f.file.includes('\\')):[];}catch{return [];}}
  async list():Promise<CaptionFont[]>{return [...builtInFonts.map(({id,label,family})=>({id,label,family})),...(await this.own()).map(({id,label,family})=>({id,label,family,own:true}))];}
  // The file and family name for a font id; undefined for Arial (always available) or unknown ids.
  async resolve(id:string|undefined):Promise<{family:string;file?:string}|undefined>{
    if(!id||!fontId.test(id))return undefined;const built=builtInFonts.find(f=>f.id===id);
    if(built)return {family:built.family,file:built.file?path.join(this.options.bundled,built.file):undefined};
    const own=(await this.own()).find(f=>f.id===id);return own?{family:own.family,file:path.join(this.options.directory,own.file)}:undefined;
  }
  async data(id:string){const r=await this.resolve(id);if(!r?.file)throw new Error('No font file.');return {family:r.family,bytes:await readFile(r.file)};}
  // Adds a font file the owner picked. Checked: real TrueType/OpenType data, at most 15 MB, has a family name.
  async add(file:string):Promise<CaptionFont>{
    if(!/\.(ttf|otf)$/i.test(file))throw new Error('Choose a .ttf or .otf font file.');
    if((await stat(file)).size>15*1024**2)throw new Error('That font file is too large.');
    const data=await readFile(file),family=fontFamily(data);if(!family)throw new Error('That file is not a font the app can use.');
    const id=`own-${createHash('sha256').update(data).digest('hex').slice(0,16)}`,stored=`${id}${path.extname(file).toLowerCase()}`,list=await this.own();
    const existing=list.find(f=>f.id===id);if(existing)return {id,label:existing.label,family,own:true};
    await copyFile(file,path.join(this.options.directory,stored));
    const entry={id,label:`${family} · your font`,family,file:stored};const temp=`${this.index}.tmp`;await writeFile(temp,JSON.stringify([...list,entry]));await rename(temp,this.index);
    return {id,label:entry.label,family,own:true};
  }
}
