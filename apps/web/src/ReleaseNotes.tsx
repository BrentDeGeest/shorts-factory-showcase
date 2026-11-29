// Update notes: what changed in each version. From the private release page when the app has update access,
// otherwise the notes built into this version. The text is shown as plain text with headings, lists and bold.
import { useEffect, useState, type ReactNode } from 'react';
import './release-notes.css';

type Note={version:string;date?:string;notes:string};
// The notes that came with this version (docs/releases), for when the release page cannot be reached.
const bundled:Note[]=Object.entries(import.meta.glob('../../../docs/releases/v*.md',{query:'?raw',import:'default',eager:true}) as Record<string,string>)
  .map(([file,notes])=>({version:/v(\d+\.\d+\.\d+)\.md$/.exec(file)?.[1]??'',notes})).filter(n=>n.version);
export const newer=(a:string,b:string)=>{const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<3;i++)if((x[i]??0)!==(y[i]??0))return (x[i]??0)>(y[i]??0);return false;};

function inline(text:string){const out:ReactNode[]=[];text.split(/(\*\*[^*]+\*\*)/g).forEach((part,i)=>out.push(/^\*\*[^*]+\*\*$/.test(part)?<strong key={i}>{part.slice(2,-2)}</strong>:part));return out;}
export function NoteText({text}:{text:string}){
  const blocks:ReactNode[]=[];let list:string[]=[];
  const flush=()=>{if(list.length){blocks.push(<ul key={blocks.length}>{list.map((l,i)=><li key={i}>{inline(l)}</li>)}</ul>);list=[];}};
  for(const raw of text.split(/\r?\n/)){const line=raw.trim();
    if(/^#\s/.test(line)){flush();continue;}// the version heading is shown separately
    if(/^[-*]\s+/.test(line)){list.push(line.replace(/^[-*]\s+/,''));continue;}
    if(/^\d+\.\s+/.test(line)){list.push(line.replace(/^\d+\.\s+/,''));continue;}
    flush();if(line)blocks.push(<p key={blocks.length}>{inline(line)}</p>);}
  flush();return <>{blocks}</>;
}
export function ReleaseNotes({current,next}:{current?:string;next?:string}) {
  const [notes,setNotes]=useState<Note[]>(bundled),[source,setSource]=useState<'release page'|'this version'>('this version');
  useEffect(()=>{let live=true;void window.shortsFactory?.updateNotes?.().then(r=>{if(live&&r.ok&&r.value?.length){const byVersion=new Map(bundled.map(n=>[n.version,n] as const));for(const n of r.value)byVersion.set(n.version,n);setNotes([...byVersion.values()]);setSource('release page');}}).catch(()=>{});return()=>{live=false;};},[next]);
  const sorted=[...notes].sort((a,b)=>newer(a.version,b.version)?-1:newer(b.version,a.version)?1:0);
  const coming=current&&next?sorted.filter(n=>newer(n.version,current)&&!newer(n.version,next)):[];
  const older=sorted.filter(n=>!coming.includes(n));
  const card=(n:Note)=><article key={n.version} className="release-note"><h4>{n.version}{n.version===current?' · installed':''}{n.date?<small> · {new Date(n.date).toLocaleDateString()}</small>:null}</h4><NoteText text={n.notes}/></article>;
  return <section className="release-notes" aria-label="Update notes">
    {coming.length>0&&<><h3>What’s new in this update ({coming.length} version{coming.length===1?'':'s'})</h3><div className="release-coming">{coming.map(card)}</div></>}
    <h3>Previous updates</h3><div className="release-list">{older.map(card)}</div>
    <small className="release-source">Notes from the {source}.</small>
  </section>;
}
