import { useEffect, useRef, useState } from "react";
import "./report.css";
import {
  createReport,
  feedbackMessage,
  eventCodes,
  type DiagnosticEvent,
} from "@shorts-factory/contracts/report";

type Props = { connection: string; database: string; location?:string };
export function ProblemReportButton({ connection, database, location="App" }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [events, setEvents] = useState<DiagnosticEvent[]>([]);
  const [where,setWhere]=useState(location);
  const [copied,setCopied]=useState(false);
  const [fallback,setFallback]=useState(false);
  const [description, setDescription] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (connection === "error")
      setEvents((items) => [
        ...items.slice(-19),
        { code: "connection_failed", at: new Date().toISOString() },
      ]);
  }, [connection]);
  useEffect(() => {
    const record = () =>
      setEvents((items) => [
        ...items.slice(-19),
        { code: "interface_error", at: new Date().toISOString() },
      ]);
    window.addEventListener("error", record);
    window.addEventListener("unhandledrejection", record);
    const diagnostic = (event: Event) => {
      const code = (event as CustomEvent).detail;
      if (eventCodes.includes(code))
        setEvents((items) => [
          ...items.slice(-19),
          { code, at: new Date().toISOString() },
        ]);
    };
    window.addEventListener("studio-diagnostic", diagnostic);
    return () => {
      window.removeEventListener("error", record);
      window.removeEventListener("unhandledrejection", record);
      window.removeEventListener("studio-diagnostic", diagnostic);
    };
  }, []);
  const prepare=()=>createReport({summary:description.trim().split('\n')[0].slice(0,160),description,location:where,studio:{connection,database},recent_events:events});
  const download=(json=false)=>{
    const report=prepare(),url=URL.createObjectURL(new Blob([json?JSON.stringify(report,null,2):feedbackMessage(report)],{type:json?'application/json':'text/plain'}));
    const anchor=document.createElement('a');anchor.href=url;anchor.download=`shorts-factory-feedback-${report.report_id}.${json?'json':'txt'}`;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    setMessage('Download started. Attach it to your chat.');
  };
  const copy=async()=>{
    setBusy(true);setMessage('');setFallback(false);
    try {
      const report=prepare();
      if(window.shortsFactory){const result=await window.shortsFactory.submitFeedback(report);if(!result.copied)throw new Error();setMessage(result.saved?'Copied and saved. Paste it into your Codex or Claude chat.':'Copied. Paste it into your chat. The local backup could not be saved.');}
      else{await navigator.clipboard.writeText(feedbackMessage(report));setMessage('Copied. Paste it into your Codex or Claude chat.');}
      setCopied(true);
    }catch{setMessage('Copy wasn’t available. Download the message and attach it to your chat.');setFallback(true);}
    finally{setBusy(false);}
  };
  return <><button className="report-trigger" onClick={()=>{setWhere(location);if(copied)setDescription('');setCopied(false);setFallback(false);setMessage('');dialog.current?.showModal();}}>Feedback</button>
    <dialog className="report-dialog feedback-dialog" ref={dialog} aria-labelledby="report-title">
      <div className="report-heading"><h2 id="report-title">What should change?</h2><button className="report-close" aria-label="Close feedback" onClick={()=>dialog.current?.close()}>×</button></div>
      <form onSubmit={event=>{event.preventDefault();void copy();}}>
        <label>Where?<input aria-label="Where?" maxLength={500} value={where} onChange={event=>{setWhere(event.target.value);setCopied(false);setMessage('');}}/></label>
        <label>Bug, idea or change<textarea aria-label="Bug, idea or change" autoFocus rows={4} required maxLength={2000} value={description} onChange={event=>{setDescription(event.target.value);setCopied(false);setMessage('');}} placeholder="Tell us exactly what should happen differently."/></label>
        <div className="report-actions feedback-actions"><button type="submit" disabled={busy||!description.trim()}>{busy?'Copying…':copied?'Copied':'Copy for chat'}</button>{fallback&&<button type="button" onClick={()=>download()}>Download message</button>}</div>
      </form>
      {message&&<p role="status" className="report-message">{message}</p>}
      <details><summary>App details</summary><pre>{feedbackMessage(prepare())}</pre><button className="text-button" onClick={()=>download(true)}>Download report</button></details>
    </dialog></>;
}
