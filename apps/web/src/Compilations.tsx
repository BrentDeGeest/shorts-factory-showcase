import { useEffect,useMemo,useState } from 'react';
import type { Compilation,CompilationItem,CompilationKind,CompilationsSnapshot } from '@shorts-factory/contracts/compilations';
import { kindLabel } from '@shorts-factory/contracts/compilations';
import './compilations.css';
type Result={ok:boolean;message?:string;value?:unknown};
const INTRO=3.5,OUTRO=20;
const clock=(s:number)=>{const t=Math.round(s);return `${Math.floor(t/60)}:${String(t%60).padStart(2,'0')}`;};
const length=(items:CompilationItem[])=>INTRO+items.reduce((n,i)=>n+i.end-i.start,0)+OUTRO;
const statusLabel:Record<Compilation['status'],string>={draft:'Draft',rendering:'Rendering',review:'Watch and approve',ready:'Approved',uploaded:'On YouTube',error:'Needs attention'};

export function CompilationsWorkspace({onContextChange}:{onContextChange?:(where:string)=>void}){
  // Only when the app provides compilations (a browser preview or an older bridge does not): the rest of the app stays usable.
  const bridge=typeof window!=='undefined'&&typeof window.shortsFactory?.getCompilations==='function'?window.shortsFactory:undefined;
  const [snap,setSnap]=useState<CompilationsSnapshot>();const [error,setError]=useState('');const [selected,setSelected]=useState<string>();
  const [kind,setKind]=useState<CompilationKind>('week');const [key,setKey]=useState('');const [busy,setBusy]=useState(false);
  const load=async()=>{const r=await bridge?.getCompilations();if(r?.ok&&r.value)setSnap(r.value);else if(r)setError(r.message??'Compilations could not load.');};
  useEffect(()=>{void load();return bridge?.onCompilationsChanged(()=>void load());},[]);
  const act=async(fn:()=>Promise<Result>)=>{setError('');setBusy(true);try{const r=await fn();if(!r.ok)setError(r.message??'That did not finish.');return r;}finally{setBusy(false);}};
  const current=snap?.compilations.find(c=>c.id===selected)??snap?.compilations[0];
  useEffect(()=>{onContextChange?.(current?`Compilations → ${current.title}`:'Compilations');},[current?.id,current?.title]);
  const keys=kind==='streamer'?snap?.streamers??[]:kind==='game'?snap?.games??[]:[];
  useEffect(()=>{if(keys.length&&!keys.includes(key))setKey(keys[0]);},[kind,keys.join('|')]);
  if(!bridge)return <p className="short-hint">Compilations work in the desktop app.</p>;
  return <div className="compilations">
    <section className="comp-new" aria-label="New compilation">
      <label>Make<select value={kind} onChange={e=>setKind(e.target.value as CompilationKind)}>{(Object.keys(kindLabel) as CompilationKind[]).map(k=><option key={k} value={k}>{kindLabel[k]}</option>)}</select></label>
      {(kind==='streamer'||kind==='game')&&<label>{kind==='streamer'?'Streamer':'Game'}<select value={key} onChange={e=>setKey(e.target.value)}>{keys.map(k=><option key={k}>{k}</option>)}</select></label>}
      <button className="primary-button" disabled={busy||((kind==='streamer'||kind==='game')&&!key)} onClick={async()=>{const r=await act(()=>bridge.createCompilation(kind,key||undefined));if(r.ok&&typeof r.value==='string')setSelected(r.value);}}>Suggest clips</button>
      <span className="short-hint">{snap?`${snap.eligible.length} posted Shorts to pick from`:'Loading…'}</span>
    </section>
    {error&&<p role="alert" className="comp-error">{error}</p>}
    {snap&&snap.compilations.length===0&&<p className="short-hint">No compilations yet. Pick a kind above and press Suggest clips.</p>}
    {snap&&snap.compilations.length>0&&<div className="comp-layout">
      <nav className="comp-list" aria-label="Compilations">{snap.compilations.map(c=><button key={c.id} aria-current={current?.id===c.id?'true':undefined} onClick={()=>setSelected(c.id)}>
        <strong>{c.title}</strong><span>{c.subtitle}</span><small>{statusLabel[c.status]} · {c.items.length} clips · {clock(length(c.items))}</small></button>)}</nav>
      {current&&<Editor key={current.id+':'+current.revision} c={current} eligible={snap.eligible} busy={busy||snap.busy} act={act}/>}
    </div>}
  </div>;
}

function Editor({c,eligible,busy,act}:{c:Compilation;eligible:CompilationItem[];busy:boolean;act:(fn:()=>Promise<Result>)=>Promise<Result>}){
  const bridge=window.shortsFactory!;
  const [title,setTitle]=useState(c.title),[subtitle,setSubtitle]=useState(c.subtitle??''),[about,setAbout]=useState(c.about),[items,setItems]=useState(c.items),[add,setAdd]=useState('');
  const locked=!!c.upload?.video_id||c.upload?.state==='unknown'||c.status==='rendering';
  const dirty=title!==c.title||subtitle!==(c.subtitle??'')||about!==c.about||items.map(i=>i.short_id).join()!==c.items.map(i=>i.short_id).join();
  const seconds=length(items),others=useMemo(()=>eligible.filter(e=>!items.some(i=>i.short_id===e.short_id)).reverse(),[eligible,items]);
  const move=(i:number,d:number)=>setItems(list=>{const n=[...list],j=i+d;if(j<0||j>=n.length)return list;[n[i],n[j]]=[n[j],n[i]];return n;});
  const save=()=>act(()=>bridge.saveCompilation(c.id,{title,subtitle,about,shorts:items.map(i=>i.short_id)}));
  const [visibility,setVisibility]=useState<'schedule'|'unlisted'|'private'>('schedule');
  const [when,setWhen]=useState(()=>{const d=new Date();d.setDate(d.getDate()+((7-d.getDay())%7||7));d.setHours(18,0,0,0);const z=(n:number)=>String(n).padStart(2,'0');return `${d.getFullYear()}-${z(d.getMonth()+1)}-${z(d.getDate())}T18:00`;});
  const u=c.upload,uploading=u?.state==='uploading'||u?.state==='checking';
  return <section className="comp-editor" aria-label="Compilation">
    <div className="comp-fields">
      <label>Title<input value={title} maxLength={80} disabled={locked} onChange={e=>setTitle(e.target.value)}/></label>
      <label>Line under the title<input value={subtitle} maxLength={80} disabled={locked} onChange={e=>setSubtitle(e.target.value)}/></label>
      <label>Description opening<textarea rows={2} value={about} maxLength={1500} disabled={locked} onChange={e=>setAbout(e.target.value)}/></label>
    </div>
    <div className="comp-length"><strong>{items.length} clips · {clock(seconds)}</strong>{seconds>15*60&&<span className="comp-warn"> Over 15 minutes: YouTube needs a phone-verified channel for this.</span>}</div>
    <ol className="comp-items">{items.map((i,n)=><li key={i.short_id}>
      {i.poster?<img src={i.poster} alt=""/>:<span className="comp-noposter"/>}
      <span className="comp-item-text"><strong>{i.title}</strong><small>{[i.streamer,i.game,clock(i.end-i.start)].filter(Boolean).join(' · ')}</small></span>
      {!locked&&<span className="comp-item-buttons"><button className="text-button" aria-label="Move up" disabled={n===0} onClick={()=>move(n,-1)}>↑</button><button className="text-button" aria-label="Move down" disabled={n===items.length-1} onClick={()=>move(n,1)}>↓</button><button className="text-button" aria-label="Remove from compilation" onClick={()=>setItems(l=>l.filter(x=>x.short_id!==i.short_id))}>✕</button></span>}
    </li>)}</ol>
    {!locked&&others.length>0&&<div className="capture-buttons"><select aria-label="Add a clip" value={add} onChange={e=>setAdd(e.target.value)}><option value="">Add a clip…</option>{others.map(o=><option key={o.short_id} value={o.short_id}>{o.title} ({o.streamer}, {clock(o.end-o.start)})</option>)}</select>
      <button className="text-button" disabled={!add} onClick={()=>{const o=others.find(x=>x.short_id===add);if(o)setItems(l=>[...l,o]);setAdd('');}}>Add</button></div>}
    <div className="capture-buttons comp-actions">
      {!locked&&dirty&&<button className="primary-button" disabled={busy||items.length<2||!title.trim()} onClick={()=>void save()}>Save changes</button>}
      {!locked&&!dirty&&c.status!=='review'&&c.status!=='ready'&&<button className="primary-button" disabled={busy} onClick={()=>void act(()=>bridge.renderCompilation(c.id))}>Render</button>}
      {!locked&&!dirty&&(c.status==='review'||c.status==='ready')&&<button className="text-button" disabled={busy} onClick={()=>void act(()=>bridge.renderCompilation(c.id))}>Render again</button>}
      {c.status==='rendering'&&<><progress value={c.progress?.done??0} max={c.progress?.of??1} aria-label="Render progress"/><span role="status">Rendering… {c.progress?`${c.progress.done} of ${c.progress.of} parts`:''}</span><button className="text-button" onClick={()=>void act(()=>bridge.cancelCompilationRender())}>Stop</button></>}
      {!uploading&&!u?.video_id&&<button className="text-button" disabled={busy||c.status==='rendering'} onClick={()=>void act(()=>bridge.removeCompilation(c.id))}>Remove</button>}
    </div>
    <p role="status" className="short-hint">{c.message}</p>
    {c.render_url&&c.status!=='rendering'&&<video className="comp-video" controls preload="metadata" src={c.render_url}/>}
    {c.status==='review'&&!dirty&&<button className="primary-button" disabled={busy} onClick={()=>void act(()=>bridge.approveCompilation(c.id))}>I watched it: approve</button>}
    {c.description&&(c.status==='review'||c.status==='ready'||c.status==='uploaded')&&<details><summary>YouTube description (with chapters)</summary><textarea readOnly rows={12} value={c.description} className="comp-description"/></details>}
    {c.status==='ready'&&!uploading&&!u?.video_id&&u?.state!=='unknown'&&<div className="capture-buttons comp-upload">
      <label>On YouTube<select value={visibility} onChange={e=>setVisibility(e.target.value as typeof visibility)}><option value="schedule">Scheduled (Private, then Public)</option><option value="unlisted">Unlisted</option><option value="private">Private</option></select></label>
      {visibility==='schedule'&&<label>Goes public<input type="datetime-local" value={when} onChange={e=>setWhen(e.target.value)}/></label>}
      <button className="primary-button" disabled={busy} onClick={()=>void act(()=>bridge.uploadCompilation(c.id,visibility==='schedule'?'private':visibility,visibility==='schedule'?new Date(when).toISOString():null))}>Upload to YouTube</button>
    </div>}
    {u&&<p role="status" className={`upload-state upload-${u.state}`}>{uploading&&<progress value={u.sent} max={u.total} aria-label="Upload progress"/>} {u.message} {u.url&&<a href={u.url} target="_blank" rel="noreferrer">{u.url}</a>}</p>}
    {(u?.state==='unknown'||u?.state==='failed')&&<div className="capture-buttons">{u.state==='unknown'&&<button className="text-button" onClick={()=>void act(()=>bridge.resolveCompilationUpload(c.id,true))}>It is on YouTube</button>}<button className="text-button" onClick={()=>void act(()=>bridge.resolveCompilationUpload(c.id,false))}>{u.state==='unknown'?'It is not there: upload again':'Try again'}</button></div>}
  </section>;
}
