import { useEffect, useState, type ReactElement } from 'react';
type Setup={music?:{ready:boolean;phase:string;percent:number};speech?:{ready:boolean;phase:string;percent:number};chat?:{ready:boolean;phase:string;percent:number};tools?:{ready:boolean;phase:string;percent:number};writer?:{ready:boolean;phase:string;percent:number;busy?:boolean};youtube?:{connected:boolean}};
// Only what is still missing. Each item installs with one press, or says exactly where to go.
function SetupChecklist({onNavigate}:{onNavigate:(page:'library'|'streams')=>void}) {
  const bridge=window.shortsFactory,[s,setS]=useState<Setup>({}),[note,setNote]=useState('');
  useEffect(()=>{if(!bridge)return;let live=true;
    const load=()=>{void Promise.all([bridge.getCaptures?.().catch(()=>undefined),bridge.getShorts?.().catch(()=>undefined)]).then(([c,sh])=>{if(live)setS({tools:c?.tools,writer:sh?.writer,youtube:sh?.youtube,chat:sh?.chat_tool,speech:(sh as {speech_plus?:Setup['speech']}|undefined)?.speech_plus,music:sh?.music_tool});});};
    load();const a=bridge.onCapturesChanged?.(load),b=bridge.onShortsChanged?.(load),t=setInterval(load,3000);return()=>{live=false;a?.();b?.();clearInterval(t);};},[]);
  const run=async(fn:()=>Promise<{ok:boolean;message?:string}|undefined>)=>{setNote('');try{const r=await fn();if(r&&!r.ok)setNote(r.message??'That did not start. Try again.');}catch{setNote('That did not start. Try again.');}};
  const items:ReactElement[]=[];
  const progress=(x?:{phase:string;percent:number})=>x&&x.percent>0&&x.percent<100&&!/didn/.test(x.phase)?<span role="status">{x.phase} · {x.percent}%</span>:null;
  if(s.tools&&!s.tools.ready)items.push(<li key="tools"><strong>Video tools</strong><span>Needed to capture, cut and render clips (FFmpeg and speech recognition, free).</span>{progress(s.tools)??<button className="secondary-button" onClick={()=>void run(()=>bridge!.installCaptureTools())}>Install video tools</button>}</li>);
  if(s.writer&&!s.writer.ready)items.push(<li key="writer"><strong>AI writer for titles and descriptions</strong><span>Runs on this PC only, free. One download of about 2.5 GB. After that, every Short gets AI titles and a description by itself.</span>{progress(s.writer)?<div className="setup-progress">{progress(s.writer)}<button className="text-button" onClick={()=>void bridge!.cancelTitleWriter()}>Cancel</button></div>:<button className="secondary-button" onClick={()=>void run(()=>bridge!.installTitleWriter())}>{/didn/.test(s.writer.phase)?'Try the download again':'Install AI writer'}</button>}</li>);
  if(s.chat&&!s.chat.ready)items.push(<li key="chat"><strong>Twitch chat in your Shorts</strong><span>Shows the real chat next to the gameplay, exactly like Twitch (names, colours, badges, emotes). Free, about 52 MB.</span>{progress(s.chat)?<div className="setup-progress">{progress(s.chat)}<button className="text-button" onClick={()=>void bridge!.cancelChatTool()}>Cancel</button></div>:<button className="secondary-button" onClick={()=>void run(()=>bridge!.installChatTool())}>{/didn/.test(s.chat.phase)?'Try the download again':'Install chat renderer'}</button>}</li>);
  if(s.music&&!s.music.ready)items.push(<li key="music"><strong>Music remover</strong><span>Keeps only the voices in your Shorts, so copyrighted music (like GTA's radio) doesn't get them claimed. Runs on this PC only, free, about 100 MB.</span>{progress(s.music)?<div className="setup-progress">{progress(s.music)}<button className="text-button" onClick={()=>void bridge!.cancelMusicTool()}>Cancel</button></div>:<button className="secondary-button" onClick={()=>void run(()=>bridge!.installMusicTool())}>{/didn/.test(s.music.phase)?'Try the download again':'Install music remover'}</button>}</li>);
  if(s.speech&&!s.speech.ready)items.push(<li key="speech"><strong>Better subtitles for GTA 6</strong><span>A more accurate speech model for GTA 6 Shorts. Runs on this PC only, free, about 490 MB.</span>{progress(s.speech)?<div className="setup-progress">{progress(s.speech)}<button className="text-button" onClick={()=>void bridge!.cancelSpeechPlus()}>Cancel</button></div>:<button className="secondary-button" onClick={()=>void run(()=>bridge!.installSpeechPlus())}>{/didn/.test(s.speech.phase)?'Try the download again':'Install better subtitles'}</button>}</li>);
  if(s.youtube&&!s.youtube.connected)items.push(<li key="youtube"><strong>YouTube connection</strong><span>Open <b>Library → Shorts</b>, open any Short, go to step <b>5 Upload</b> and open <b>Connect YouTube (one-time)</b>. There: 1. press <b>Open Google Cloud credentials</b>, 2. create an OAuth client of type <b>Desktop app</b>, 3. paste its Client ID and Client secret, 4. press <b>Connect</b> and sign in as MyChannel.</span><button className="secondary-button" onClick={()=>onNavigate('library')}>Open Library</button></li>);
  if(!items.length)return null;
  return <section className="setup-checklist" aria-label="Finish setting up"><h2>Finish setting up</h2><ul>{items}</ul>{note&&<p role="alert">{note}</p>}</section>;
}
export function Home({onNavigate}:{onNavigate:(page:'library'|'streams')=>void}) {
  return <section className="home-page" aria-labelledby="home-title">
    <h1 id="home-title">Home</h1>
    <SetupChecklist onNavigate={onNavigate}/>
    <div className="home-cards">
      <button className="home-card" onClick={()=>onNavigate('library')} aria-label="Open library">
        <div className="home-art library-art"><svg viewBox="0 0 480 250" role="img" aria-label="Video library illustration">
          <rect x="103" y="34" width="282" height="162" rx="15" fill="#799b80" transform="rotate(7 244 115)"/>
          <rect x="80" y="56" width="282" height="162" rx="15" fill="#f5f7ee" stroke="#355f4e" strokeWidth="3"/>
          <rect x="94" y="70" width="254" height="134" rx="8" fill="#253e36"/>
          <path d="M94 180l65-60 49 41 56-65 84 84v24H94z" fill="#65846c"/>
          <circle cx="290" cy="105" r="15" fill="#b5cda4"/>
          <circle cx="220" cy="137" r="33" fill="#f5f7ee" fillOpacity=".94"/><path d="M212 121l24 16-24 16z" fill="#355f4e"/>
        </svg></div>
        <div className="home-card-copy"><h2>Library <span aria-hidden="true">↗</span></h2><p>Browse videos and import files or links.</p></div>
      </button>
      <button className="home-card" onClick={()=>onNavigate('streams')} aria-label="Open watch streams">
        <div className="home-art streams-art"><svg viewBox="0 0 480 250" role="img" aria-label="Stream and chat illustration">
          <rect x="63" y="44" width="261" height="158" rx="14" fill="#263336"/>
          <rect x="76" y="57" width="235" height="131" rx="7" fill="#60776f"/>
          <path d="M88 158h48l20-38 28 56 31-89 28 71h57" fill="none" stroke="#c3d4a4" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"/>
          <rect x="285" y="80" width="132" height="128" rx="13" fill="#f5f7ee" stroke="#7f9290" strokeWidth="2"/>
          <circle cx="306" cy="104" r="5" fill="#8b9c7b"/><path d="M320 104h69M306 126h83M306 147h63M306 168h75" stroke="#a6b4a4" strokeWidth="6" strokeLinecap="round"/>
          <path d="M151 218h89" stroke="#526c60" strokeWidth="6" strokeLinecap="round"/>
        </svg></div>
        <div className="home-card-copy"><h2>Watch streams <span aria-hidden="true">↗</span></h2><p>Streams, chat and live stats.</p></div>
      </button>
    </div>
  </section>;
}
