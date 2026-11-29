import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { SystemStatus } from "@shorts-factory/contracts";
import "./theme.css";
import "./style.css";
// Theme: follows Windows unless the owner picked light or dark (remembered on this PC). Set before the first paint.
const themes=['system','light','dark'] as const;type Theme=typeof themes[number];
const savedTheme=():Theme=>{try{const v=localStorage.getItem('theme');return themes.includes(v as Theme)?v as Theme:'system';}catch{return 'system';}};
document.documentElement.dataset.theme=savedTheme();void window.shortsFactory?.setTheme?.(savedTheme()).catch(()=>{});
function ThemeButton(){
  const [theme,setTheme]=React.useState<Theme>(savedTheme);
  const next=themes[(themes.indexOf(theme)+1)%themes.length];
  return <button className="theme-button" aria-label={`Theme: ${theme==='system'?'follows Windows':theme}. Switch to ${next==='system'?'follow Windows':next}`} title="Light, dark, or follow Windows" onClick={()=>{document.documentElement.dataset.theme=next;try{localStorage.setItem('theme',next);}catch{}void window.shortsFactory?.setTheme?.(next).catch(()=>{});setTheme(next);}}>{theme==='dark'?'☾ Dark':theme==='light'?'☀ Light':'◐ Auto'}</button>;
}
import { ProblemReportButton } from "./ProblemReport.js";
import { UpdatesButton } from "./Updates.js";
import { ChatActivityNotice } from "./StreamAnalysis.js";
import { WatchStreams } from "./WatchStreams.js";
import { Home } from "./Home.js";
import { VideoLibrary } from "./Library.js";
import { CapturedClips } from './ClipBrowser.js';
import { ShortsWorkspace } from './Shorts.js';
import { CompilationsWorkspace } from './Compilations.js';
import manifest from "../../../package.json" with { type: "json" };
import "./home.css";
import { setNameResolver, nameCase } from "@shorts-factory/contracts/titles";

function App() {
  const [page,setPage] = useState<'home' | 'library' | 'streams' | 'shorts' | 'compilations'>('home');
  const [shortFocus,setShortFocus]=useState<{id:string;at:number}>();
  const [shortLocation,setShortLocation]=useState('Shorts');
  const [compilationLocation,setCompilationLocation]=useState('Compilations');
  useEffect(()=>{const open=(event:Event)=>{const id=(event as CustomEvent).detail;if(typeof id==='string'&&/^[0-9a-f-]{36}$/.test(id)){document.querySelectorAll('video').forEach(v=>v.pause());setShortFocus({id,at:Date.now()});setPage('shorts');window.scrollTo({top:0});}};window.addEventListener('shorts-open',open);return()=>window.removeEventListener('shorts-open',open);},[]);
  const [clipLocation,setClipLocation]=useState('Library → Clips');
  const [streamLocation,setStreamLocation]=useState('Watch streams');
  const [clipFocus,setClipFocus]=useState<{name:string;at:number}>();
  const [libraryTab,setLibraryTab]=useState<'videos'|'clips'>('clips');
  const [status,setStatus] = useState<SystemStatus | null>(null);
  const [state,setState] = useState<'loading' | 'connected' | 'error'>('loading');
  const [attempt,setAttempt] = useState(0);
  const navigate=(value:'home' | 'library' | 'streams' | 'shorts' | 'compilations')=>{
    if(value !== 'library')document.querySelectorAll('video').forEach(video=>video.pause());
    // The Library always opens on Clips; imported videos are one tab away.
    if(value==='library'&&page!=='library')setLibraryTab('clips');
    setPage(value);window.scrollTo({top:0});
  };
  useEffect(()=>{
    let disposed=false;const controller=new AbortController();
    setState('loading');const timeout=setTimeout(()=>controller.abort(),5000);
    fetch('/v1/system/status',{signal:controller.signal}).then(async response=>{
      if(!response.ok)throw new Error();const result=await response.json();
      if(result?.stage !== 'skeleton' || typeof result.database !== 'string')throw new Error();
      if(!disposed){setStatus(result);setState('connected');}
    }).catch(()=>{if(!disposed){setStatus(null);setState('error');}}).finally(()=>clearTimeout(timeout));
    return()=>{disposed=true;controller.abort();clearTimeout(timeout);};
  },[attempt]);
  const title=page === 'home'?'Home':page === 'library'?'Library':page==='shorts'?'Shorts':page==='compilations'?'Compilations':'Watch streams';
  return <div className="studio">
    <aside className="sidebar" aria-label="Navigation">
      <div className="app-brand">Shorts Factory</div>
      <nav className="workspace-nav" aria-label="Workspace">
        <button aria-current={page === 'home'?'page':undefined} onClick={()=>navigate('home')}><span aria-hidden="true">⌂</span>Home</button>
        <button aria-current={page === 'library'?'page':undefined} onClick={()=>navigate('library')}><span aria-hidden="true">▤</span>Library</button>
        <button aria-current={page === 'streams'?'page':undefined} onClick={()=>navigate('streams')}><span aria-hidden="true">▷</span>Watch streams</button>
        <button aria-current={page==='shorts'?'page':undefined} onClick={()=>navigate('shorts')}><span aria-hidden="true">▯</span>Shorts</button>
        <button aria-current={page==='compilations'?'page':undefined} onClick={()=>navigate('compilations')}><span aria-hidden="true">▭</span>Compilations</button>
      </nav>
      <span className="app-version">v{manifest.version}</span>
    </aside>
    <div className="content">
      <header className="topbar"><strong>{title}</strong><div className="topbar-actions">
        <span className={`app-status status-${state}`} role="status" aria-label="App status">{state === 'loading'?'Loading…':state === 'connected'?'Ready':'Offline'}</span>
        <ThemeButton/><UpdatesButton/><ProblemReportButton location={page==='home'?'Home':page==='shorts'?shortLocation:page==='compilations'?compilationLocation:page==='streams'?streamLocation:libraryTab==='clips'?clipLocation:'Library → Videos'} connection={state} database={status?.database ?? 'not_checked'}/>
      </div></header>
      <main id="main">
        {state === 'error' && <div className="connection-error" role="alert">Can’t reach the app engine. <button className="text-button" onClick={()=>setAttempt(value=>value+1)}>Try again</button></div>}
        <ChatActivityNotice/>
        <div hidden={page !== 'home'}><Home onNavigate={navigate}/></div>
        <div hidden={page !== 'library'}><div className="library-tabs"><button aria-pressed={libraryTab==='clips'} onClick={()=>setLibraryTab('clips')}>Clips</button><button aria-pressed={libraryTab==='videos'} onClick={()=>setLibraryTab('videos')}>Videos</button></div><div hidden={libraryTab!=='videos'}><VideoLibrary/></div><div hidden={libraryTab!=='clips'}><CapturedClips onContextChange={setClipLocation} focusStreamer={clipFocus}/></div></div>
        <div hidden={page!=='shorts'}><ShortsWorkspace focusId={shortFocus?.id} focusAt={shortFocus?.at} onContextChange={setShortLocation} onOpenLibrary={()=>{setLibraryTab('clips');navigate('library');}}/></div>
        <div hidden={page!=='compilations'}><CompilationsWorkspace onContextChange={setCompilationLocation}/></div>
        <div hidden={page !== 'streams'}><WatchStreams onContextChange={setStreamLocation} active={page === 'streams'} onReview={name=>{setClipFocus({name,at:Date.now()});setLibraryTab('clips');navigate('library');}}/></div>
      </main>
    </div>
  </div>;
}

class StudioBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <main className="recovery-screen">
          <h1>Something went wrong.</h1>
          <p>
            Your studio couldn’t display this screen. Try reopening it, or save
            a report for help.
          </p>
          <button
            className="report-trigger"
            onClick={() => window.location.reload()}
          >
            Reopen studio
          </button>
          <ProblemReportButton connection="error" database="not_checked" />
        </main>
      );
    return this.props.children;
  }
}

// Streamer names (Kai Cenat, JokerdTV) for the title ideas shown here, the same as the desktop side uses; refreshed
// when clips change (a name set on Watch streams).
const loadNames=()=>void window.shortsFactory?.getStreamerNames?.().then(r=>{const names=r.value??{};setNameResolver(login=>names[login.trim().toLowerCase()]?.name??nameCase(login));}).catch(()=>{});
let namesAt=0;loadNames();window.shortsFactory?.onCapturesChanged?.(()=>{if(Date.now()-namesAt>20000){namesAt=Date.now();loadNames();}});
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <StudioBoundary>
      <App />
    </StudioBoundary>
  </React.StrictMode>,
);
