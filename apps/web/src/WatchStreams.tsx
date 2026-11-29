import { useEffect, useRef, useState } from 'react';
// Top 5 live English streams per category, to add with one press. Categories: games from your clips first, then Twitch's most watched.
function StreamerFinder({known,busy,onAdd}:{known:{provider:string;identity:string}[];busy:boolean;onAdd:(login:string,name:string)=>Promise<boolean>}) {
  const bridge=window.shortsFactory,[open,setOpen]=useState(false),[categories,setCategories]=useState<string[]>([]),[category,setCategory]=useState(''),[list,setList]=useState<{login:string;name:string;viewers:number;title:string}[]|null>(null),[note,setNote]=useState('');
  useEffect(()=>{if(!open||!bridge?.twitchCategories)return;let live=true;void Promise.all([bridge.getCaptures?.().catch(()=>undefined),bridge.twitchCategories()]).then(([c,t])=>{if(!live)return;const mine=(c?.games??[]).filter(g=>g&&!/^not a game/i.test(g)),all=[...mine,...(t.ok?t.value??[]:[])];setCategories([...new Map(all.map(g=>[g.toLowerCase(),g])).values()].slice(0,14));if(!t.ok)setNote(t.message??'');});return()=>{live=false;};},[open]);
  const pick=async(name:string)=>{setCategory(name);setList(null);setNote('');const r=await bridge!.twitchTopStreams(name);if(r.ok)setList(r.value??[]);else setNote(r.message??'Twitch did not answer.');};
  const added=(login:string)=>known.some(s=>s.provider==='twitch'&&s.identity.toLowerCase()===login);
  return <details className="streamer-finder" open={open} onToggle={e=>setOpen(e.currentTarget.open)}><summary>Find streamers: top 5 live per category</summary>
    <div className="finder-categories" role="group" aria-label="Categories">{categories.map(c=><button type="button" key={c} aria-pressed={category===c} onClick={()=>void pick(c)}>{c}</button>)}</div>
    {category&&(list===null?<p role="status">Asking Twitch…</p>:!list.length?<p>Nobody English is live in {category} right now.</p>:<ol className="finder-list" aria-label={`Top streams in ${category}`}>{list.map(s=><li key={s.login}><span><strong>{s.name}</strong> <small>{s.viewers.toLocaleString()} watching</small><small>{s.title}</small></span>{added(s.login)?<span className="finder-added">Added</span>:<button type="button" className="secondary-button" disabled={busy} aria-label={`Add ${s.name}`} onClick={()=>void onAdd(s.login,s.name)}>Add</button>}</li>)}</ol>)}
    {note&&<p role="status">{note}</p>}</details>;
}
// One press: the 6 most watched live English GTA streams on Twitch get captured (added to the list if new), checked again every 3 minutes.
type GtaStatus=Awaited<ReturnType<NonNullable<NonNullable<Window['shortsFactory']>['getGtaAuto']>>>;
const short=(n:number)=>n>=1000?`${(n/1000).toFixed(n>=10000?0:1)}k`:String(n);
const pickNote={clipping:'Capturing',full:'No free capture place',stopped:'You stopped this one',failed:'Could not start'};
function useGtaStatus(onChange:()=>void){
  const bridge=window.shortsFactory,[status,setStatus]=useState<GtaStatus|null>(null);
  useEffect(()=>{if(!bridge?.getGtaAuto)return;void bridge.getGtaAuto().then(setStatus).catch(()=>{});return bridge.onGtaChanged?.(value=>{setStatus(value);onChange();});},[bridge]);
  return [status,setStatus] as const;
}
function GtaAuto({status,setStatus,onChange}:{status:GtaStatus|null;setStatus:(s:GtaStatus)=>void;onChange:()=>void}) {
  const bridge=window.shortsFactory,[busy,setBusy]=useState(false);
  if(!bridge?.setGtaAuto||!status)return null;
  const toggle=async()=>{setBusy(true);try{setStatus(await bridge.setGtaAuto!(!status.on));onChange();}catch{}finally{setBusy(false);}};
  return <div className="gta-auto"><button type="button" className={status.on?'primary-button':'secondary-button'} aria-pressed={status.on} disabled={busy} onClick={()=>void toggle()}>{status.on?'● Auto top 6 GTA on':'Auto-clip top 6 GTA'}</button>
    {status.priority_live.length>0&&<span className="gta-picks" aria-label="Priority streamers live">{status.priority_live.map(l=><span key={l} className="gta-pick gta-clipping gta-priority" title="Priority: captured while live">★ {l}</span>)}</span>}
    {status.on&&<span className="gta-picks" role="status" aria-label="Top GTA streams">{!status.picks.length&&status.checking?'Asking Twitch…':status.picks.map(p=><span key={p.login} className={`gta-pick gta-${p.state}`} title={`${p.game} · ${p.viewers.toLocaleString()} watching · ${pickNote[p.state]}`}>{p.name} <small>{short(p.viewers)}</small></span>)}{status.message&&<small className="gta-note">{status.message}</small>}</span>}</div>;
}
// Raw videos: every upload of a streamer's raw YouTube channel becomes clips in the Library, in the background.
type RawStatus=Awaited<ReturnType<NonNullable<NonNullable<Window['shortsFactory']>['getRawImport']>>>;
function RawVideos() {
  const bridge=window.shortsFactory,[status,setStatus]=useState<RawStatus|null>(null),[url,setUrl]=useState(''),[streamer,setStreamer]=useState(''),[note,setNote]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{if(!bridge?.getRawImport)return;void bridge.getRawImport().then(setStatus).catch(()=>{});return bridge.onRawChanged?.(setStatus);},[bridge]);
  if(!bridge?.getRawImport||!status)return null;
  const add=async()=>{setBusy(true);setNote('');try{const r=await bridge.addRawChannel!(url,streamer);if(r.ok&&r.value){setStatus(r.value);setUrl('');setStreamer('');}else setNote(r.message??'Not added.');}catch{setNote('Not added.');}finally{setBusy(false);}};
  return <div className="raw-videos" aria-label="Raw videos">
    {status.channels.map(c=><p key={c.id} className="raw-channel"><strong>{c.name}</strong> <span>{c.done.toLocaleString()} of {c.total.toLocaleString()} videos · {c.clips.toLocaleString()} clips{c.gambling?` · ${c.gambling} skipped (gambling)`:''}</span>
      <button type="button" className="text-button" aria-pressed={c.on} onClick={()=>void bridge.setRawChannel!(c.id,!c.on).then(setStatus)}>{c.on?'Pause':'Resume'}</button>
      <small role="status">{c.on?(c.current?`${c.current.step}: ${c.current.title}`:c.message):c.message||'Paused.'}</small></p>)}
    <details className="raw-add"><summary>{status.channels.length?'Add another raw channel':'Make clips from past streams (Twitch or a raw YouTube channel)'}</summary>
      <form onSubmit={e=>{e.preventDefault();void add();}}><label>Twitch or YouTube channel<input value={url} onChange={e=>setUrl(e.target.value)} placeholder="twitch.tv/ohnepixel" maxLength={300} required/></label><label>Twitch name<input value={streamer} onChange={e=>setStreamer(e.target.value)} placeholder="ohnepixel" maxLength={25} required/></label><button className="secondary-button" disabled={busy||!url.trim()||!streamer.trim()}>Start</button></form>
      <small>Newest first, one video at a time; only the clips are kept. Gambling parts are left out.</small>{note&&<p role="alert">{note}</p>}</details>
  </div>;
}
import type { WatchedStream, WatchResult } from '@shorts-factory/contracts/watchlist';
import './watch-streams.css';
import type { ChatSession } from '@shorts-factory/contracts/chat';
import { StreamAnalysis } from './StreamAnalysis.js';
import { useCaptures, defaults as captureDefaults } from './Capture.js';

// The name used for this streamer in titles, descriptions, tags and subtitles (Twitch's spelling unless you change it).
function StreamerName({login}:{login:string}){
  const bridge=window.shortsFactory,[value,setValue]=useState(''),[auto,setAuto]=useState(''),[note,setNote]=useState('');
  useEffect(()=>{void bridge?.getStreamerNames?.().then(r=>{const n=r.value?.[login.toLowerCase()];setValue(n?.own||n?.name||'');setAuto(n?.twitch||'');}).catch(()=>{});},[login]);
  const save=()=>{if(!bridge?.setStreamerName)return;void bridge.setStreamerName(login,value).then(r=>setNote(r.ok?`Titles and descriptions now say “${r.value}”.`:r.message??'Not saved.'));};
  return <label className="streamer-name">Name in titles<input aria-label={`Name in titles for ${login}`} value={value} placeholder={auto||login} maxLength={40} onChange={e=>{setValue(e.target.value);setNote('');}} onBlur={save} onKeyDown={e=>{if(e.key==='Enter')save();}}/>{note&&<small role="status">{note}</small>}</label>;
}
export function WatchStreams({active=true,onReview=()=>{},onContextChange}:{active?:boolean;onReview?:(streamer:string)=>void;onContextChange?:(location:string)=>void}) {
  const bridge = window.shortsFactory;
  const addDialog=useRef<HTMLDialogElement>(null);
  const [videoMode,setVideoMode]=useState(true);
  const [sessions,setSessions]=useState<ChatSession[]>([]);
  const [selectedId,setSelectedId]=useState('');
  const [streams,setStreams] = useState<WatchedStream[]>([]);
  const [loading,setLoading] = useState(!!bridge);
  const [url,setUrl] = useState('');
  const [name,setName] = useState('');
  const [filter,setFilter] = useState('all');
  const [search,setSearch] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [message,setMessage] = useState('');
  // Who is live right now, with profile pictures; refreshed every minute while this page is open.
  const [now,setNow]=useState<Record<string,{live:boolean;game:string;avatar:string}>>({});
  useEffect(()=>{if(!active||!bridge?.getWatchStatus)return;let alive=true;const load=()=>{void bridge.getWatchStatus().then(value=>{if(alive)setNow(value);}).catch(()=>{});};load();const timer=setInterval(load,60000);return()=>{alive=false;clearInterval(timer);};},[active,bridge,streams.length]);
  // Clip capture can be switched on from the list; it runs in the background with the chat, no need to open the stream.
  const captures=useCaptures(),bufferOf=(id:string)=>captures.buffers.find(b=>b.source_id===id&&!['stopped','error'].includes(b.status)),capturing=(id:string)=>!!bufferOf(id);
  const limit=6,on=captures.buffers.filter(b=>!['stopped','error'].includes(b.status));
  // Switching capture on answers at once; each card then shows what its capture is doing.
  const capture=async(ids:string[],start:boolean)=>{if(!bridge||busy)return;setBusy(true);setError('');setMessage('');let failed='';try{for(const id of ids){const r=await (start?bridge.startCapture(id):bridge.stopCapture(id));if(!r.ok){failed=r.message??'';break;}}if(failed)setError(failed);}catch{setError('Capture could not change. Try again.');}finally{setBusy(false);}};
  const refresh = async () => {
    if (!bridge?.getWatchlist) {setLoading(false);return;}
    setLoading(true);setError('');
    try {
      const result = await bridge.getWatchlist();
      if(result.ok) setStreams(result.value); else setError(result.message);
    } catch {setError('Your watchlist couldn’t be read. Try again or report the problem.');}
    finally {setLoading(false);}
  };
  useEffect(()=>{void refresh();},[bridge]);
  // Quiet reload when the GTA top 6 added someone (no loading flash).
  const reload=()=>{void bridge?.getWatchlist?.().then(r=>{if(r.ok)setStreams(r.value);}).catch(()=>{});};
  // While Auto-clip top 6 GTA is on, a capturing streamer can be locked so the button never kicks them off.
  const [gta,setGta]=useGtaStatus(reload);
  const lock=(id:string,locked:boolean)=>{void bridge?.setGtaLock?.(id,locked).then(setGta).catch(()=>{});};
  const priority=(id:string,on:boolean)=>{void bridge?.setGtaPriority?.(id,on).then(setGta).catch(()=>{});};
  const change = async (operation:()=>Promise<WatchResult<WatchedStream[]>>, success?:string) => {
    if (busy) return false;
    setBusy(true);setError('');setMessage('');
    try {
      const result = await operation();
      if (!result.ok) {setError(result.message);return false;}
      setStreams(result.value); if(success) setMessage(success); return true;
    } catch {setError('That change couldn’t be saved. Try again or report the problem.');return false;}
    finally {setBusy(false);}
  };
  useEffect(()=> {
    if(!bridge?.getChatSessions)return;
    void bridge.getChatSessions().then(setSessions).catch(()=>{});
    return bridge.onChatChanged(setSessions);
  },[bridge]);
  const analyse = async (id:string,start:boolean) => {
    if(!bridge || busy)return;
    setBusy(true);setError('');setMessage('');
    try {
      const result=await (start?bridge.startChatAnalysis(id):bridge.stopChatAnalysis(id));
      if(result.ok){setSessions(result.value);if(start)setStreams(current=>current.map(stream=>stream.id === id?{...stream,enabled:true}:stream));}
      else setError(result.message);
    } catch {setError('The chat connection couldn’t change. Try again.');} finally {setBusy(false);}
  };
  const watch=(id:string,video=true)=> {
    setSelectedId(id);setVideoMode(video);
    const session=sessions.find(item=>item.source_id === id);
    if(!session || ['stopped','error'].includes(session.status))void analyse(id,true);
  };
  const selected=streams.find(stream=>stream.id === selectedId);
  // Only the stream open here keeps its chat (plus streams being captured); leaving lets the chat go.
  // Coming back to a stream whose chat was let go meanwhile starts it again.
  const viewing=active&&selected?.provider==='twitch'?selected.id:null;
  useEffect(()=>{if(!bridge?.setChatViewing)return;void bridge.setChatViewing(viewing).then(list=>{setSessions(list);if(viewing&&!list.some(s=>s.source_id===viewing))void analyse(viewing,true);}).catch(()=>{});},[viewing,bridge]);
  useEffect(()=>{onContextChange?.(selected?`Watch streams → ${selected.name}`:'Watch streams');},[selected?.id,selected?.name,onContextChange]);
  const connectionCount=sessions.filter(session=>!['stopped','error'].includes(session.status)).length;
  const visible = streams.filter(stream=>(filter === 'all' || stream.provider === filter) && `${stream.name} ${stream.url}`.toLowerCase().includes(search.toLowerCase().trim()));
  // Streams being clipped first, then the ones live now, then the rest.
  const groups:[string,typeof visible][]=[['Clipping now',visible.filter(s=>capturing(s.id))],['Live',visible.filter(s=>!capturing(s.id)&&now[s.id]?.live)],['Offline',visible.filter(s=>!capturing(s.id)&&!now[s.id]?.live)]];
  return <section className="watch-section" aria-label="Watch streams">
    {!selected && <div className="watch-page-heading"><h1 id="watch-title">Watch streams</h1><button className="primary-button" disabled={!bridge || loading} onClick={()=>addDialog.current?.showModal()}>Add stream</button></div>}
    {error && <div className="library-error" role="alert">{error}<button className="text-button" onClick={()=>void refresh()} disabled={busy}>Retry</button></div>}
    {message && <p className="watch-message" role="status">{message}</p>}
    {selected?.provider === 'twitch' ? <>
      <div className="watch-navigation"><button className="secondary-button" onClick={()=>setSelectedId('')}>← All streams</button><label>Switch stream<select aria-label="Switch stream" disabled={busy} value={selectedId} onChange={event=>watch(event.target.value,videoMode)}>{streams.filter(item=>item.provider === 'twitch').map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label><span className="watch-running">{connectionCount} {connectionCount === 1?'chat running':'chats running'}</span></div>
      <StreamAnalysis onReview={()=>onReview(new URL(selected.url).pathname.slice(1))} source={selected} session={sessions.find(session=>session.source_id === selected.id)} active={active} videoVisible={videoMode} onToggleVideo={()=>setVideoMode(value=>!value)} onClose={()=>setSelectedId('')} onToggleChat={()=>void analyse(selected.id,!sessions.some(session=>session.source_id === selected.id && !['stopped','error'].includes(session.status)))}/>
    </> : <>
      {!bridge && <p className="library-browser-note">Watch streams is available in the desktop app.</p>}
      {bridge&&<GtaAuto status={gta} setStatus={setGta} onChange={reload}/>}{bridge&&<RawVideos/>}
      {(()=>{const free=Math.max(0,limit-on.length),ready=streams.filter(s=>s.provider==='twitch'&&now[s.id]?.live&&!capturing(s.id)).map(s=>s.id).slice(0,free),offlineReady=streams.filter(s=>s.provider==='twitch'&&!now[s.id]?.live&&!capturing(s.id)).map(s=>s.id).slice(0,Math.max(0,free-ready.length)),waiting=on.filter(b=>b.status==='waiting').length;return <div className="capture-summary"><span role="status">{on.length?`Capturing ${on.length} of ${limit} streams${waiting?` · ${waiting} waiting for the stream`:''}. Clips appear in Library → Clips when chat reacts.`:`Capture is off. Up to ${limit} streams at once.`}</span>{ready.length>0&&<button className="primary-button capture-all" disabled={busy} onClick={()=>void capture(ready,true)}>● Capture {ready.length===1?'the live stream':`${ready.length} live streams`}</button>}{offlineReady.length>0&&<button className="secondary-button" disabled={busy} title="Capture waits for these streams and starts by itself when they go live" onClick={()=>void capture(offlineReady,true)}>● Also wait for {offlineReady.length===1?'1 offline stream':`${offlineReady.length} offline streams`}</button>}{on.length>1&&<button className="text-button" disabled={busy} onClick={()=>void capture(on.map(b=>b.source_id),false)}>Stop all</button>}</div>;})()}<div className="watch-toolbar"><span>{streams.length} {streams.length === 1?'stream':'streams'}{connectionCount ? ` · ${connectionCount} chats running`:''}</span><div><label>Platform<select aria-label="Platform" value={filter} onChange={event=>setFilter(event.target.value)}><option value="all">All platforms</option><option value="twitch">Twitch</option><option value="youtube">YouTube</option></select></label><label>Search<input type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Find a stream"/></label></div></div>
      {loading ? <p role="status">Loading streams…</p> : !streams.length ? <div className="library-empty"><h2>No streams yet.</h2><p>Add a Twitch or YouTube link to get started.</p></div> : !visible.length ? <p>No streams match your search.</p> : <div className="watch-groups" role="region" aria-label="Saved streams" tabIndex={0}>{groups.map(([label,list])=>list.length>0&&<section key={label} className="watch-group" aria-label={label}><h2 className="watch-group-title">{label} <span>{list.length}</span></h2><div className="watch-grid">{list.map(stream=>{
          const session=sessions.find(item=>item.source_id === stream.id),running=session && !['stopped','error'].includes(session.status);
          const open=async()=>{
            if(!bridge)return;setBusy(true);setError('');
            try {const result=await bridge.openWatchedStream(stream.id);if(!result.ok)setError(result.message);}
            catch {setError('Couldn’t open the stream.');}finally{setBusy(false);}
          };
          return <article key={stream.id} className={`watch-card provider-${stream.provider}`} aria-label={stream.name}>
            <div className={`stream-card-art${now[stream.id]?.live?' is-live':''}`} aria-hidden="true">{now[stream.id]?.avatar?<img className="stream-avatar" src={now[stream.id].avatar} alt=""/>:null}<svg viewBox="0 0 240 90"><rect x="56" y="14" width="128" height="62" rx="8" fill="none" stroke="currentColor" strokeWidth="3"/><path d="M105 31l28 14-28 14z" fill="currentColor"/></svg><span>{stream.provider === 'twitch'?'Twitch':'YouTube'}</span></div>
            <div className="stream-card-title"><h2>{stream.name}</h2>{gta&&stream.provider==='twitch'&&<button type="button" className="gta-star" aria-pressed={gta.priority.includes(stream.identity.toLowerCase())} aria-label={`Priority: ${stream.name}`} title={gta.priority.includes(stream.identity.toLowerCase())?'Priority: always captured when live, before the GTA picks':'Make priority: always captured when live'} onClick={()=>priority(stream.id,!gta.priority.includes(stream.identity.toLowerCase()))}>{gta.priority.includes(stream.identity.toLowerCase())?'★':'☆'}</button>}{stream.provider==='twitch'&&now[stream.id]&&<span className={`live-badge ${now[stream.id].live?'live':'offline'}`}>{now[stream.id].live?`Live${now[stream.id].game?` · ${now[stream.id].game}`:''}`:'Offline'}</span>}<span className={`watch-status ${running?'chat-on':''}`}>{session?.status === 'connected'?'Chat on':running?'Connecting…':session?.status === 'stopped'?'Chat paused':'Ready'}</span></div>
            {bufferOf(stream.id)&&<p className={`stream-card-capture capture-${bufferOf(stream.id)!.status}`}>● {bufferOf(stream.id)!.status==='armed'?'Capturing':bufferOf(stream.id)!.status==='waiting'?'Capture waiting':'Capture starting'} · {bufferOf(stream.id)!.message}{gta?.on&&stream.provider==='twitch'&&<button type="button" className="text-button gta-lock" aria-pressed={gta.locked.includes(stream.id)} title={gta.locked.includes(stream.id)?'Locked: the GTA button won’t stop this one':'Lock so the GTA button won’t stop this one'} onClick={()=>lock(stream.id,!gta.locked.includes(stream.id))}>{gta.locked.includes(stream.id)?'🔒 Locked':'🔓 Lock'}</button>}</p>}{session?.status === 'connected' && <p className="stream-card-stats">{session.reading.messages_per_minute} msgs/min · {session.reading.active_chatters} active chatters</p>}
            <div className="stream-card-buttons">{stream.provider === 'twitch'?<><button className="primary-button" disabled={busy} onClick={()=>watch(stream.id,true)}>Watch</button><button className="secondary-button" disabled={busy} onClick={()=>watch(stream.id,false)}>Chat only</button><button className="secondary-button" aria-pressed={capturing(stream.id)} disabled={busy} onClick={()=>void capture([stream.id],!capturing(stream.id))}>{capturing(stream.id)?'■ Stop capture':'● Capture clips'}</button></>:<button className="primary-button" disabled={busy} onClick={()=>void open()}>Open YouTube ↗</button>}
            </div>
            <details className="stream-more"><summary>More</summary><div>{stream.provider==='twitch'&&<StreamerName login={stream.identity}/>}<button className="text-button" disabled={busy} onClick={()=>void open()}>Open on {stream.provider === 'twitch'?'Twitch':'YouTube'} ↗</button>{running && <button className="text-button" disabled={busy} onClick={()=>void analyse(stream.id,false)}>Stop clip detection</button>}<button className="text-button" disabled={busy} onClick={()=>void change(()=>bridge!.removeWatchedStream(stream.id),'Stream removed.')}>Remove</button></div></details>
          </article>;
        })}</div></section>)}
      </div>}
    </>}
    <dialog ref={addDialog} className="report-dialog add-stream-dialog" aria-labelledby="add-stream-title"><div className="report-heading"><h2 id="add-stream-title">Add a stream</h2><button className="report-close" aria-label="Close add stream" onClick={()=>addDialog.current?.close()}>×</button></div>
      <form className="watch-add" onSubmit={async event=>{
        event.preventDefault();if(!bridge)return;
        // A bare Twitch username is enough: it is always https://www.twitch.tv/<name>.
        const typed=url.trim(),link=/^@?[A-Za-z0-9_]{1,25}$/.test(typed)?`https://www.twitch.tv/${typed.replace(/^@/,'').toLowerCase()}`:typed;
        if(await change(()=>bridge.addWatchedStream({url:link,name}))){setUrl('');setName('');addDialog.current?.close();}
      }}><label>Twitch username or link<input required autoFocus maxLength={2048} value={url} onChange={event=>setUrl(event.target.value)} placeholder="jokerdtv" disabled={busy}/></label><label>Display name (optional)<input maxLength={80} value={name} onChange={event=>setName(event.target.value)} placeholder="e.g. sodapoppin" disabled={busy}/></label><p>A Twitch username, or a Twitch or YouTube link.</p><button className="primary-button" disabled={!bridge || busy || !url.trim()}>{busy?'Saving…':'Save stream'}</button>{error && <p role="alert" className="watch-form-error">{error}</p>}</form>
      <StreamerFinder known={streams} busy={busy} onAdd={async(login,display)=>!!bridge&&await change(()=>bridge.addWatchedStream({url:`https://www.twitch.tv/${login}`,name:display}))}/>
    </dialog>
  </section>;
}
