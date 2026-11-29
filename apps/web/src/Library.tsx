import { useEffect, useRef, useState } from "react";
import type {
  LibrarySnapshot,
} from "@shorts-factory/contracts/library";
import "./library.css";
import { PrepareShortButton } from './Shorts.js';

const duration = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};
const bytes = (value: number) =>
  value >= 1024 ** 3
    ? `${(value / 1024 ** 3).toFixed(1)} GB`
    : value >= 1024 ** 2
      ? `${(value / 1024 ** 2).toFixed(1)} MB`
      : `${Math.ceil(value / 1024)} KB`;
const diagnostic = (code: string) =>
  window.dispatchEvent(new CustomEvent("studio-diagnostic", { detail: code }));

function RecordingThumbnail({id}: {id:string}) {
  const element = useRef<HTMLSpanElement>(null);
  const [thumbnail,setThumbnail] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry=>entry.isIntersecting)) return;
      observer.disconnect();
      void window.shortsFactory?.getThumbnail(id).then(value=> {
        if (active && value?.startsWith('data:image/jpeg;base64,')) setThumbnail(value);
      }).catch(()=>{});
    },{rootMargin:'100px'});
    if (element.current) observer.observe(element.current);
    return () => { active = false; observer.disconnect(); };
  },[id]);
  return <span ref={element} className="recording-thumbnail" aria-hidden="true" title={thumbnail ? "Video thumbnail" : "Thumbnail unavailable or loading"}>
    {thumbnail ? <img src={thumbnail} alt="" loading="lazy" /> : <span className="thumbnail-placeholder">▷<small>Video</small></span>}
  </span>;
}

export function VideoLibrary() {
  const bridge = window.shortsFactory;
  const [view,setView] = useState<'list' | 'grid'>(()=> {
    try { return localStorage.getItem('library-view') === 'grid' ? 'grid' : 'list'; } catch { return 'list'; }
  });
  const viewChanged = useRef(false);
  useEffect(()=> {
    if (!bridge?.getLibraryView) return;
    let active = true;
    void bridge.getLibraryView().then(value=> {
      if (active && !viewChanged.current && (value === 'list' || value === 'grid')) setView(value);
    }).catch(()=>{});
    return ()=> { active = false; };
  },[bridge]);
  const changeView = (value:'list' | 'grid') => {
    viewChanged.current = true;
    void bridge?.setLibraryView?.(value).catch(()=>{});
    setView(value);
    try { localStorage.setItem('library-view',value); } catch { /* Storage unavailable: preference lasts this session. */ }
  };
  const [snapshot, setSnapshot] = useState<LibrarySnapshot>({
    videos: [],
    current_import: null,
  });
  const [selectedId, setSelectedId] = useState<string>("");
  const [link, setLink] = useState("");
  const [startingLink,setStartingLink] = useState(false);
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const selected =
    snapshot.videos.find((item) => item.id === selectedId) ??
    snapshot.videos[0];
  const job = snapshot.current_import;
  const importing = startingLink || job?.phase === "downloading" || job?.phase === "copying" || job?.phase === "inspecting";
  const refresh = async () => {
    if (!bridge) return;
    try {
      const result = await bridge.getLibrary();
      if (result.ok) setSnapshot(result.value);
      else setError(result.message);
    } catch {
      setError(
        "Your library couldn’t be read. Try reopening the studio or report the problem.",
      );
    }
  };
  useEffect(() => {
    if (!bridge) return;
    void refresh();
    const changed = bridge.onLibraryChanged(() => {
      void refresh();
    });
    const progress = bridge.onImportProgress((value) => {
      setSnapshot((current) => ({ ...current, current_import: value }));
      if (value.phase === "complete") {
        if (value.result_id) setSelectedId(value.result_id);
        void refresh();
      }
      if (value.phase === "error") diagnostic("import_failed");
      if (value.phase === "cancelled") diagnostic("import_cancelled");
    });
    return () => {
      changed();
      progress();
    };
  }, [bridge]);
  useEffect(() => {
    setPreviewError(false);
  }, [selected?.id]);
  const choose = async () => {
    if (!bridge) return;
    setChoosing(true);
    setError("");
    try {
      const result = await bridge.chooseVideo();
      if (!result.ok) {
        setError(result.message);
        diagnostic("import_failed");
        return;
      }
      if (!result.value) return;
      const imported = await bridge.importVideo({selection_id: result.value.selection_id});
      if (imported.ok) setSnapshot(current => ({...current, current_import: imported.value}));
      else { setError(imported.message); diagnostic("import_failed"); }
    } catch {
      setError(
        "The file picker couldn’t open. Try again or report the problem.",
      );
    } finally {
      setChoosing(false);
    }
  };
  return (
    <section className="library-section" aria-labelledby="library-title">
      <div className="library-heading">
        <div>
          <h1 id="library-title">Library</h1>
        </div>
        <button
          className="primary-button"
          disabled={!bridge || importing || choosing}
          onClick={choose}
        >
          {choosing ? "Opening file picker…" : "Import file"}
        </button>
      </div>
      <form className="link-import" onSubmit={async event => {
        event.preventDefault(); if (!bridge || importing) return;
        setStartingLink(true); setError("");
        try {
          const result = await bridge.importLink(link);
          if (result.ok) { setSnapshot(current => ({...current,current_import:result.value})); setLink(""); }
          else setError(result.message);
        } catch { setError("The download couldn’t start. Try again or report the problem."); }
        finally { setStartingLink(false); }
      }}>
        <label htmlFor="video-link">Import from a link</label>
        <div><input id="video-link" type="url" required maxLength={2048} value={link} onChange={event => setLink(event.target.value)} placeholder="Paste a video link" disabled={!bridge || importing || choosing} />
        <button className="primary-button" disabled={!bridge || importing || choosing || !link.trim()}>{startingLink ? "Starting…" : "Import link"}</button></div>
        <details className="library-formats"><summary>Supported links</summary><p>YouTube videos or direct MP4, WebM, MOV and MKV links. Live streams go in Watch streams.</p></details>
      </form>
      {!bridge && (
        <p className="library-browser-note">
          Open the desktop app to import recordings. The browser preview doesn’t
          access files on your computer.
        </p>
      )}
      {error && (
        <p className="library-error" role="alert">
          {error}
        </p>
      )}
      {job && (
        <div
          className={`import-progress import-${job.phase}`}
          aria-live="polite"
        >
          <div>
            <strong>{job.message}</strong>
            {importing && <span>{job.percent}%</span>}
          </div>
          {importing && (
            <>
              <progress
                max={100}
                value={job.percent}
                aria-label="Video import progress"
              />
              <button
                className="text-button"
                onClick={async () => {
                  try {
                    const result = await bridge!.cancelImport();
                    if (result.ok) setSnapshot(result.value);
                    else setError(result.message);
                  } catch {
                    setError("Couldn’t cancel yet. Try again.");
                  }
                }}
              >
                Cancel import
              </button>
            </>
          )}
        </div>
      )}
      {!snapshot.videos.length ? (
        <div className="library-empty">
          <span className="empty-frame" aria-hidden="true">
            ▷
          </span>
          <h3>No videos yet.</h3>
          <p>
            Import a file or paste a video link.
          </p>
        </div>
      ) : (
        <>
        <div className="library-toolbar">
          <span>{snapshot.videos.length} {snapshot.videos.length === 1 ? 'recording' : 'recordings'}</span>
          <div className="library-view-switch" role="group" aria-label="Library view">
            <button aria-pressed={view === 'list'} onClick={()=>changeView('list')}>List view</button>
            <button aria-pressed={view === 'grid'} onClick={()=>changeView('grid')}>Grid view</button>
          </div>
        </div>
        <div className={`library-workspace library-${view}`}>
          <div className="recording-list" role="region" aria-label="Recordings" tabIndex={0}>
            {snapshot.videos.map((video) => (
              <button
                key={video.id}
                className={`recording-card ${selected?.id === video.id ? "selected" : ""}`}
                aria-pressed={selected?.id === video.id}
                onClick={() => setSelectedId(video.id)}
              >
                <RecordingThumbnail id={video.id} />
                <span className="recording-card-info">
                  <strong>{video.name}</strong>
                  <small>
                    {duration(video.duration_ms)} · {video.width} ×{" "}
                    {video.height} · {bytes(video.bytes)}
                  </small>
                  <span className="recording-source">{video.source_type === "file" ? "LOCAL RECORDING" : "LINKED VIDEO"}</span>
                </span>
              </button>
            ))}
          </div>
          {selected && (
            <article
              className="recording-preview"
              aria-labelledby="recording-title"
            >
              <h3 id="recording-title">{selected.name}</h3>
              {(
                <>
                  <video
                    key={selected.id}
                    controls
                    playsInline
                    preload="metadata"
                    src={selected.preview_url}
                    aria-label={`Preview ${selected.name}`}
                    onError={() => setPreviewError(true)}
                  />
                  {previewError && (
                    <p className="preview-help" role="status">
                      Your recording is imported, but this video format can’t be
                      previewed here yet. H.264 MP4 and WebM are the best
                      choices for preview. Your file hasn’t been changed.
                    </p>
                  )}
                </>
              )}
              <PrepareShortButton source={{kind:'video',id:selected.id}}/>
              <dl className="video-details">
                <div>
                  <dt>Length</dt>
                  <dd>{duration(selected.duration_ms)}</dd>
                </div>
                <div>
                  <dt>Picture</dt>
                  <dd>
                    {selected.width} × {selected.height}
                  </dd>
                </div>
                <div>
                  <dt>Video / audio</dt>
                  <dd>
                    {selected.video_codec} / {selected.audio_codec}
                  </dd>
                </div>
                <div>
                  <dt>Frame rate</dt>
                  <dd>
                    {selected.frame_rate
                      ? `${selected.frame_rate.toFixed(2)} fps`
                      : "Not specified"}
                  </dd>
                </div>
                <div>
                  <dt>Local copy</dt>
                  <dd>{bytes(selected.bytes)}</dd>
                </div>
              </dl>
              <div className="recording-actions">
                <button
                  className="text-button"
                  onClick={async () => {
                    try {
                      const result = await bridge!.removeVideo(selected.id);
                      if (result.ok) setSnapshot(result.value);
                      else setError(result.message);
                    } catch {
                      setError(
                        "The local copy couldn’t be removed. Try again.",
                      );
                    }
                  }}
                >
                  Remove local copy
                </button>
              </div>
            </article>
          )}
        </div>
        </>
      )}
    </section>
  );
}
