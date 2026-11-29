import { useEffect, useRef, useState } from 'react';
import { defaultDetection, type DetectionSettings } from '@shorts-factory/contracts/chat';
import type { ChatSession, ViewerBounds } from '@shorts-factory/contracts/chat';
import type { WatchedStream } from '@shorts-factory/contracts/watchlist';
import './stream-analysis.css';
import { CaptureControls } from './Capture.js';

const labels={learning:'Learning chat',excited:'Excitement detected',active:'Active chat',steady:'Steady chat',quiet:'Possible lull',unknown:'Not enough evidence'};
const age=(seconds:number)=>`${Math.floor(Math.max(0,seconds)/60)}m ${Math.floor(Math.max(0,seconds)%60)}s`;
export function ChatActivityNotice() {
  const [sessions,setSessions]=useState<ChatSession[]>([]);
  const [dismissed,setDismissed]=useState('');
  useEffect(()=>window.shortsFactory?.onChatChanged?.(setSessions),[]);
  const latest=sessions.flatMap(session=>session.moments.map(moment=>({...moment,channel:session.channel}))).sort((a,b)=>b.at-a.at)[0];
  if(!latest || latest.id === dismissed || Date.now()-latest.at > 45000)return null;
  return <div className={`chat-alert signal-${latest.state}`} role="status" aria-live="polite"><div><strong>{latest.state === 'excited'?'Excitement detected':'Possible quiet period'} · {latest.channel}</strong><p>{latest.reason}</p></div><button aria-label="Dismiss chat alert" onClick={()=>setDismissed(latest.id)}>×</button></div>;
}
export function StreamAnalysis({source,session,active,videoVisible,onToggleVideo,onClose,onToggleChat,onReview}:{source:WatchedStream;session?:ChatSession;active:boolean;videoVisible:boolean;onToggleVideo:()=>void;onClose:()=>void;onToggleChat:()=>void;onReview:()=>void}) {
  const slot=useRef<HTMLDivElement>(null),feed=useRef<HTMLDivElement>(null),follow=useRef(true);
  const showVideo=videoVisible;
  const [player,setPlayer]=useState('Loading player…');
  const [detection,setDetection]=useState<DetectionSettings>(defaultDetection),[settingsMessage,setSettingsMessage]=useState('');
  useEffect(()=>{let live=true;void window.shortsFactory?.chatDetection(source.id).then(value=>{if(live)setDetection(value);}).catch(()=>{if(live)setSettingsMessage('Couldn’t load detection settings.');});return()=>{live=false;};},[source.id]);
  const [following,setFollowing]=useState(true);
  useEffect(()=>{follow.current=true;setFollowing(true);},[source.id]);
  useEffect(()=>{
    const bridge=window.shortsFactory;
    if(!bridge?.openStreamViewer || !active || !showVideo){void bridge?.closeStreamViewer?.();return;}
    let disposed=false,frame=0,openingFrame=0;
    setPlayer('Loading player…');
    const bounds=():ViewerBounds|null=> {
      if(document.querySelector('dialog[open]'))return null;
      const rectangle=slot.current?.getBoundingClientRect();
      if(!rectangle || rectangle.y<0 || rectangle.bottom>innerHeight || rectangle.width<400)return null;
      return {x:rectangle.x,y:rectangle.y,width:rectangle.width,height:rectangle.height};
    };
    const resize=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{if(!disposed)void bridge.resizeStreamViewer(bounds());});};
    const observer=new ResizeObserver(resize),dialogs=new MutationObserver(resize);
    if(slot.current)observer.observe(slot.current);
    dialogs.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['open']});
    window.addEventListener('scroll',resize,true);window.addEventListener('resize',resize);
    slot.current?.scrollIntoView({block:'center'});
    const ready=requestAnimationFrame(()=>{
      openingFrame=requestAnimationFrame(()=>{
        if(disposed)return;
        const area=bounds();
        if(!area){setPlayer('Make the player area visible to watch the stream. Use Show video to try again.');return;}
        void bridge.openStreamViewer(source.id,area).then(result=>{
          if(disposed)return;
          setPlayer(result.ok?'Press Play to watch.':result.message);
          resize();
        }).catch(()=>{if(!disposed)setPlayer('The Twitch player couldn’t open. You can still analyse chat or open the stream in your browser.');});
      });
    });
    return ()=>{disposed=true;cancelAnimationFrame(ready);cancelAnimationFrame(openingFrame);cancelAnimationFrame(frame);observer.disconnect();dialogs.disconnect();window.removeEventListener('scroll',resize,true);window.removeEventListener('resize',resize);void bridge.closeStreamViewer();};
  },[source.id,active,showVideo]);
  useEffect(()=>{if(follow.current && feed.current)feed.current.scrollTop=feed.current.scrollHeight;},[session?.messages.at(-1)?.id]);
  const running=session && !['stopped','error'].includes(session.status),connected=session?.status === 'connected';
  const reading=session?.reading;
  const metrics:[string,string|number][]=[
    ['Messages / minute (recent)',connected?reading!.messages_per_minute:'—'],
    ['Active chatters (15s)',connected?reading!.active_chatters:'—'],
    ['Recent baseline / minute',connected?reading!.baseline_per_minute:'—'],
    ['Reaction messages (15s)',connected?`${reading!.reaction_percent}%`:'—'],
    ['Lull mentions (15s)',connected?reading!.lull_mentions:'—'],
    ['Spam filtered (15s)',connected?reading!.filtered_messages:'—'],
    ['Messages received',session?.received ?? 0],
    ['Excitement alerts',session?.excited_moments ?? 0],
    ['Quiet-period alerts',session?.quiet_moments ?? 0],
    ['Connection age',connected && session?.connected_at?age((Date.now()-session.connected_at)/1000):'—'],
    ['Last message',session?.last_message_at?`${age((Date.now()-session.last_message_at)/1000)} ago`:'None yet'],
    ['Reconnect attempts',session?.reconnects ?? 0],
  ];
  // Hiding the chat only hides the panel: the chat is still read for hype moments, so clips keep coming.
  const [chatHidden,setChatHidden]=useState(()=>{try{return localStorage.getItem('watch.chat-hidden')==='1';}catch{return false;}});
  return <section className="stream-analysis" aria-label={`Stream analysis for ${source.name}`}>
    <div className="analysis-heading"><div><h1>{source.name}</h1><p>{session?.message ?? 'Connecting chat…'}</p></div><div className="analysis-actions"><button onClick={onClose}>✕ Close</button><button onClick={()=>void window.shortsFactory?.openWatchedStream(source.id)}>Open on Twitch ↗</button><button onClick={onToggleVideo}>{showVideo?'Hide video':'Show video'}</button><button disabled={!showVideo} title="Esc to exit" onClick={()=>void window.shortsFactory?.toggleStreamFullscreen()}>Full screen</button></div></div>
    <CaptureControls key={source.id} sourceId={source.id} onReview={onReview}/>
    <div className="analysis-viewers">
      <div className="analysis-video-column">{showVideo?<div ref={slot} className="stream-player-slot" role="region" aria-label="Stream video player"><p>{player}</p></div>:<div className="video-hidden"><button className="secondary-button" onClick={onToggleVideo}>Show video</button></div>}</div>
      <div className={`chat-column${chatHidden?' chat-hidden':''}`}><div className="chat-feed-heading"><strong>Chat</strong><button onClick={()=>{const next=!chatHidden;setChatHidden(next);try{localStorage.setItem('watch.chat-hidden',next?'1':'0');}catch{}}}>{chatHidden?'Show chat':'Hide chat'}</button><button className="chat-toggle" title={running?'Stops reading this chat: no new clips from it until you start it again':'Starts reading this chat again for hype moments'} onClick={onToggleChat}>{running?'Stop clip detection':'Start clip detection'}</button>{!following && <button onClick={()=>{follow.current=true;setFollowing(true);if(feed.current)feed.current.scrollTop=feed.current.scrollHeight;}}>Follow latest</button>}</div>{chatHidden?<p className="chat-empty">Chat hidden. It's still read for hype moments.</p>:null}<div ref={feed} hidden={chatHidden} className="chat-feed" role="region" aria-label={`Chat messages for ${source.name}`} tabIndex={0} onScroll={()=>{if(!feed.current)return;follow.current=feed.current.scrollHeight-feed.current.scrollTop-feed.current.clientHeight<60;setFollowing(follow.current);}}>
        {!session?.messages.length?<p className="chat-empty">{session?.status === 'stopped'?'Chat paused.':connected?'Waiting for chat…':'Connecting chat…'}</p>:session.messages.map(message=><p className="chat-message" key={message.id}><strong>{message.author}</strong> <span>{message.text}</span></p>)}
      </div></div>
    </div>
    <div className={`chat-reading signal-${reading?.state ?? 'unknown'}`} aria-live="polite"><div><span className="eyebrow">Chat activity</span><h3>{connected && reading?labels[reading.state]:session?.status === 'stopped'?'Analysis stopped':session?.status === 'error'?'Connection unavailable':'Waiting for chat'}</h3></div><strong className="signal-score">{connected && reading?.score !== null && reading?.score !== undefined?`${reading.score}/100`:'—'}</strong><ul>{(reading?.reasons ?? ['No analysis running.']).slice(0,1).map(reason=><li key={reason}>{reason}</li>)}</ul></div>
    <details className="analysis-method"><summary>Detection settings · {source.name}</summary><p>Only changes this streamer. Selective requires a stronger chat reaction; it cannot judge what the streamer is saying.</p><label>Sensitivity <select aria-label="Sensitivity" value={detection.sensitivity} onChange={e=>setDetection({...detection,sensitivity:e.target.value as DetectionSettings['sensitivity']})}><option value="sensitive">Sensitive</option><option value="balanced">Balanced</option><option value="selective">Selective</option></select></label><label>Reaction lasts (seconds) <input type="number" aria-label="Reaction lasts (seconds)" min="2" max="20" value={detection.sustain_seconds} onChange={e=>setDetection({...detection,sustain_seconds:Number(e.target.value)})}/></label><label>Time between alerts (seconds) <input type="number" aria-label="Time between alerts (seconds)" min="15" max="300" value={detection.cooldown_seconds} onChange={e=>setDetection({...detection,cooldown_seconds:Number(e.target.value)})}/></label><button onClick={()=>{void window.shortsFactory?.chatDetection(source.id,detection).then(value=>{setDetection(value);setSettingsMessage('Saved for this streamer.');}).catch(error=>setSettingsMessage(error instanceof Error?error.message:'Couldn’t save settings.'));}}>Save detection settings</button><p role="status">{settingsMessage}</p></details>
    <div className="chat-metrics">{metrics.map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <details className="analysis-method"><summary>About these stats</summary><p>Based on chat pace and reactions. Each channel has its own baseline. The score is an estimate, not a judgement of the gameplay.</p></details>
    <div className="chat-timeline"><h3>Recent moments</h3>{!session?.moments.length?<p>Nothing flagged yet.</p>:<ol>{[...session.moments].reverse().map(moment=><li key={moment.id}><time>{new Date(moment.at).toLocaleTimeString()}</time><strong>{moment.state === 'excited'?'Excitement':'Possible lull'}</strong><span>{moment.reason}</span></li>)}</ol>}</div>
  </section>;
}
