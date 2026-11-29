import { ShortsService, talkLayout, gameLayout } from './shorts-service.js';
import { CompilationService } from './compilation-service.js';
import { priorityGame } from './clip-quality.js';
import { findFacecam } from './facecam.js';
import { SpeechPlus } from './speech-plus.js';
import { MusicRemover } from './music-remover.js';
import { StreamerNames } from './streamer-names.js';
import { TitleWriter } from './title-writer.js';
import { YouTubeAccount, uploadVideo, confirmVideo, setThumbnail, makePublic, makePrivate, updateDetails, videoStats, googleEndpoints, type Endpoints } from './youtube-upload.js';
import type { ShortSource } from '../packages/contracts/src/shorts.js';
import { ChatService } from './chat-service.js';
import { CaptureService, captureLimit } from './capture-service.js';
import { TopClipper } from './gta-top.js';
import { CaptureTools } from './capture-tools.js';
import { runMedia } from './capture-process.js';
import { ActivityLog, activity, useActivityLog } from './activity-log.js';
import { FontLibrary } from './font-files.js';
import { clipDetails } from '../packages/contracts/src/titles.js';
import { defaultPrompt, handoffShort, handoffText, handoffReadme, parseAnswer, editedInput } from './ai-handoff.js';
import { ChatRenderer } from './chat-render.js';
import { StreamViewer } from './stream-viewer.js';
import { StreamWatchlist, watchFailure } from './watchlist.js';
import { YoutubeDownloader } from './youtube.js';
import { RawImport, listChannel, twitchAudio, twitchSection } from './raw-import.js';
import { cleanupPlan } from './clip-cleanup.js';
import { MetaAccount, META_REDIRECT, metaEndpoints, metaCaption, facebookReel, instagramPrepare, instagramState, instagramPublish, type MetaEndpoints } from './meta-posting.js';
import { videoLink, downloadDirect } from './video-link.js';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  safeStorage,
  protocol,
  shell,
} from "electron";
import { autoUpdater } from "electron-updater";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, writeFile, readFile, copyFile, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createReport, feedbackMessage } from "../packages/contracts/src/report.js";
import { UpdateService } from "./update-service.js";
import { LocalLibrary, libraryFailure } from "./library.js";
import { inspectVideo } from "./media-inspector.js";
import { mediaResponse } from "./media-response.js";
import { chatsToRelease } from "./chat-keep.js";
import { writeFileSync, renameSync, readFileSync, existsSync, type ReadStream } from "node:fs";

protocol.registerSchemesAsPrivileged([
  {scheme:'studio-shorts',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}},
  {scheme:'studio-capture',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}},
  {
    scheme: "studio-media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);
import {
  UpdateAccess,
  verifyPrivateAccess,
  TOKEN_HELP_URL,
  UPDATE_OWNER,
  UPDATE_REPOSITORY,
} from "./update-access.js";

// The same entry runs from desktop/ in the checkout or resources/app/desktop in a portable build.
const root = path.resolve(__dirname, "..");
const loadingFile = path.join(__dirname, "loading.html");
const loadingUrl = pathToFileURL(loadingFile).href;
const loadingResources = new Set(
  ["loading.html", "loading.js", "loading.css"].map(
    (name) => pathToFileURL(path.join(__dirname, name)).href,
  ),
);
let window: BrowserWindow;
// Shared by the window's close handler and the app's quit handler: the editor is asked to save exactly once, first.
let flushedForClose=false,flushing=false,cleanedUp=false;
let saveBeforeLeavingRef:((action:string)=>Promise<boolean>)|undefined;
let child: ChildProcess | undefined;
let origin = "";
let starting = false;
let closing = false;
let generation = 0;
let updates: UpdateService | undefined;
let library: LocalLibrary | undefined;
let watchlist: StreamWatchlist | undefined;
let chats: ChatService | undefined;
let streamViewer: StreamViewer | undefined;
let captures:CaptureService | undefined;
let topClipper:TopClipper | undefined;
let rawImport:RawImport | undefined;
let compilations:CompilationService | undefined;
let shorts:ShortsService | undefined;
let writer:TitleWriter | undefined;
const previewStreams = new Map<string, Set<ReadStream>>();
function stopPreview(id: string) {
  for (const stream of previewStreams.get(id) ?? []) stream.destroy();
  previewStreams.delete(id);
}

if (process.env.SHORTS_FACTORY_PROFILE)
  app.setPath("userData", path.resolve(process.env.SHORTS_FACTORY_PROFILE));
app.setName("Shorts Factory");
const reportsDirectory = () => path.join(app.getPath("userData"), "reports");

function trusted(event: Electron.IpcMainInvokeEvent) {
  const url = event.senderFrame?.url;
  if (
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame ||
    !(
      url?.split("#")[0] === loadingUrl ||
      (origin && url?.startsWith(origin + "/"))
    )
  )
    throw new Error("Request not allowed.");
}

async function loading(failed = false) {
  origin = "";
  await window.loadFile(loadingFile, { hash: failed ? "failed" : "" });
}

async function startEngine() {
  if (starting || closing) return;
  starting = true;
  const current = ++generation;
  child?.kill();
  await loading();
  const environment = Object.fromEntries(
    [
      "SystemRoot",
      "WINDIR",
      "TEMP",
      "TMP",
      "PATH",
      "USERPROFILE",
      "HOMEDRIVE",
      "HOMEPATH",
      "LOCALAPPDATA",
      "APPDATA",
    ].flatMap((key) =>
      process.env[key] === undefined ? [] : [[key, process.env[key]]],
    ),
  );
  const processChild = spawn(
    process.execPath,
    [path.join(root, "services/api/src/server.runtime.mjs")],
    {
      cwd: root,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      // Desktop has no external database/configuration until an in-app setup flow exists.
      env: {
        ...environment,
        ELECTRON_RUN_AS_NODE: "1",
        DESKTOP_APP: "1",
        PORT: "0",
      },
    },
  );
  child = processChild;
  let buffer = "";
  let failed = false;
  const timeout = setTimeout(() => fail(), 15000);
  const fail = () => {
    if (current !== generation || closing || failed) return;
    failed = true;
    clearTimeout(timeout);
    starting = false;
    processChild.kill();
    void loading(true);
  };
  processChild.stdout?.on("data", (chunk) => {
    if (current !== generation) return;
    buffer += String(chunk);
    if (buffer.length > 8192) {
      fail();
      return;
    }
    const match = buffer.match(/SHORTS_FACTORY_READY=(\{[^\r\n]+\})/);
    if (!match) return;
    try {
      const { port } = JSON.parse(match[1]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        fail();
        return;
      }
      clearTimeout(timeout);
      starting = false;
      origin = `http://127.0.0.1:${port}`;
      void window.loadURL(origin + "/").catch(fail);
    } catch {
      fail();
    }
  });
  // Drain output without collecting raw logs, which can contain paths or credentials.
  processChild.stderr?.on("data", () => {});
  processChild.once("error", fail);
  processChild.once("exit", () => {
    if (!closing && current === generation) fail();
  });
}

// Owner's choice (2026-11-24): always open the local control port so Claude can drive the app without a restart.
// Bound to this PC only (127.0.0.1); nothing outside the PC can reach it.
// 0.69.0: only when no port was given; test runs (Playwright) pass their own, and 9229 is then already the running app's.
const ownPort = !app.commandLine.hasSwitch("remote-debugging-port");
if (ownPort) {
  app.commandLine.appendSwitch("remote-debugging-port", "9229");
  app.commandLine.appendSwitch("remote-debugging-address", "127.0.0.1");
}
// 0.70.0: right after an update the new version can start while the old one still holds 9229, and then no port opens
// (Chromium writes DevToolsActivePort only when it is listening). Restart once, a few seconds in; never loop.
const portRetry = "--port-retry";
if (ownPort && !process.argv.includes(portRetry)) {
  const launched = Date.now() - process.uptime() * 1000; // when this process started
  void app.whenReady().then(() => setTimeout(async () => {
    try { if ((await stat(path.join(app.getPath("userData"), "DevToolsActivePort"))).mtimeMs >= launched - 1000) return; } catch {}
    app.relaunch({ args: [...process.argv.slice(1), portRetry] });
    // 0.73.1: nothing can have been edited 5 seconds after start, so this restart skips the save question (the screen
    // is still loading then and could not answer in time, which showed "Your last edit could not be saved" for nothing).
    flushedForClose = true;
    activity.event('app','port-retry');
    app.quit();
  }, 5000));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  app
    .whenReady()
    .then(async () => {
      Menu.setApplicationMenu(null);
      // The app's diary for finding out why something worked or failed (activity-log.ts; app.mjs log reads it).
      useActivityLog(new ActivityLog(path.join(app.getPath('userData'),'logs')));
      activity.event('app','start',{version:app.getVersion(),packaged:app.isPackaged});
      process.on('uncaughtExceptionMonitor',error=>activity.event('app','uncaught',{error},'error'));
      app.on('before-quit',()=>activity.event('app','quit'));
      // The owner's Light/Dark/Auto choice, remembered here too, so the start screen and the window background match it
      // from the first moment (Auto follows Windows).
      const themeFile=path.join(app.getPath('userData'),'theme.json');
      try{const v=JSON.parse(readFileSync(themeFile,'utf8')).theme;if(['system','light','dark'].includes(v))nativeTheme.themeSource=v;}catch{}
      ipcMain.handle('theme:set',(_event,value:unknown)=>{if(value!=='system'&&value!=='light'&&value!=='dark')return {ok:false};nativeTheme.themeSource=value;try{writeFileSync(themeFile+'.tmp',JSON.stringify({theme:value}));renameSync(themeFile+'.tmp',themeFile);}catch{}return {ok:true};});
      window = new BrowserWindow({
        width: 1280,
        height: 900,
        minWidth: 760,
        minHeight: 600,
        title: "Shorts Factory",
        icon: path.join(__dirname, "../branding/app.png"),
        backgroundColor: nativeTheme.shouldUseDarkColors ? "#1c1e17" : "#f5f6f3",
        webPreferences: {
          partition: "studio-local",
          preload: path.join(__dirname, "preload.cjs"),
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
        },
      });
      window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      window.webContents.on("will-navigate", (event, url) => {
        if (
          !(
            url.split("#")[0] === loadingUrl ||
            (origin && url.startsWith(origin + "/"))
          )
        )
          event.preventDefault();
      });
      window.webContents.session.setPermissionRequestHandler(
        // Only fullscreen (the Short preview) is allowed; everything else stays refused.
        (_contents, permission, callback) => callback(permission === 'fullscreen'),
      );
      window.webContents.session.webRequest.onBeforeRequest(
        (details, callback) => {
          callback({
            cancel: !(
              loadingResources.has(details.url.split("#")[0]) ||
              (origin && details.url.startsWith(origin + "/")) ||
              /^studio-media:\/\/library\/[0-9a-f-]{36}$/.test(details.url)
              || /^studio-shorts:\/\/(render|thumb|compilation)\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(details.url)
              || /^studio-capture:\/\/(candidate|story)\/[0-9a-f-]{36}\/(original|poster|[0-9a-f-]{36})$/.test(details.url)
            ),
          });
        },
      );
      window.webContents.on("render-process-gone", () => {
        if (!closing) void loading(true);
      });
      try {
        await loading();
        const youtube = new YoutubeDownloader({ toolsDirectory: path.join(root,app.isPackaged ? 'vendor/youtube' : '.vendor/youtube'), nodeExecutable: process.execPath });
        library = await LocalLibrary.create({
          download: (url,directory,signal,progress) => videoLink(url).type === 'youtube' ? youtube.download(url,directory,signal,progress) : downloadDirect(url,directory,signal,progress),
          directory: path.join(app.getPath("userData"), "library"),
          inspect: (file, signal) =>
            inspectVideo(
              file,
              path.join(__dirname, "media-worker.runtime.cjs"),
              signal,
            ),
          changed: () => {
            if (!window.isDestroyed())
              window.webContents.send("library:changed");
          },
          progress: (value) => {
            if (!window.isDestroyed())
              window.webContents.send("library:progress", value);
          },
          invalidate: stopPreview,
        });
      } catch {
        /* Preserve a damaged library; the UI offers a report instead of wiping it. */
      }
      const libraryCall = async <T>(
        operation: (value: LocalLibrary) => T | Promise<T>,
      ) => {
        if (!library)
          return {
            ok: false as const,
            code: "library_unavailable",
            message:
              "Your local library couldn’t open. Reopen the app or report the problem. Your original recordings haven’t been changed.",
          };
        try {
          return { ok: true as const, value: await operation(library) };
        } catch (error) {
          return libraryFailure(error);
        }
      };
      ipcMain.handle("library:list", (event) => {
        trusted(event);
        return libraryCall((value) => value.snapshot());
      });
      chats = new ChatService(()=>{if(!window.isDestroyed())window.webContents.send('chat:changed',chats?.list() ?? []);},undefined,path.join(app.getPath('userData'),'detection-settings.json'));
      streamViewer = new StreamViewer(window);
      try { watchlist = new StreamWatchlist(path.join(app.getPath('userData'),'watchlist.sqlite')); }
      catch { /* Preserve a damaged/newer watchlist; other app features remain usable. */ }
      const watchCall = async <T>(operation: (store:StreamWatchlist)=>T | Promise<T>) => {
        if (!watchlist) return watchFailure(null);
        try { return {ok:true as const,value:await operation(watchlist)}; }
        catch(error) { return watchFailure(error); }
      };
      ipcMain.handle('watchlist:list',event=>{trusted(event);return watchCall(store=>store.list());});
      ipcMain.handle('watchlist:add',(event,input:unknown)=>{trusted(event);return watchCall(store=>store.add(input));});
      ipcMain.handle('watchlist:enabled',(event,id:unknown,enabled:unknown)=>{trusted(event);return watchCall(store=>{const result=store.setEnabled(id,enabled);if(enabled === false && typeof id === 'string'){chats?.stop(id);captures?.stop(id);}return result;});});
      ipcMain.handle('watchlist:remove',(event,id:unknown)=>{trusted(event);return watchCall(store=>{const gone=store.list().find(e=>e.id===id),result=store.remove(id);if(typeof id === 'string'){chats?.remove(id);captures?.stop(id);if(streamViewer?.sourceId === id)streamViewer.close();}if(gone?.provider==='twitch')try{topClipper?.setPriority(gone.identity,false);}catch{}return result;});});
      ipcMain.handle('watchlist:open',(event,id:unknown)=>{
        trusted(event);
        return watchCall(async store=> {await shell.openExternal(store.openUrl(id));return true;});
      });
      const twitchSource = (id:unknown) => {
        if(!watchlist || typeof id !== 'string')throw new Error('Choose a saved Twitch channel.');
        const entry=watchlist.list().find(item=>item.id === id);
        if(!entry || entry.provider !== 'twitch')throw new Error('Chat analysis starts with Twitch channels in this update.');
        const canonical=watchlist.openUrl(id);
        return {id,channel:new URL(canonical).pathname.slice(1)};
      };
      const captureChanged=()=>{if(!window.isDestroyed()){window.webContents.send('capture:changed');window.webContents.send('shorts:changed');}};
      const python=path.join(root,app.isPackaged?'vendor/youtube/python/python.exe':'.vendor/youtube/python/python.exe');
      // Streamer names for titles and descriptions (set before clips and Shorts load, so their text uses them).
      const streamerNames=new StreamerNames(path.join(app.getPath('userData'),'streamer-names.json'),captureChanged);
      const tools=new CaptureTools({directory:path.join(app.getPath('userData'),'tools/capture-v1'),python,script:path.join(__dirname,'capture-setup.py'),changed:captureChanged});
      await tools.load();
      // Optional local title writer. A stand-in address is accepted only for packaged checks with a test profile.
      const writerTest=process.env.SHORTS_FACTORY_PROFILE&&/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(process.env.SHORTS_FACTORY_WRITER_TEST??'')?process.env.SHORTS_FACTORY_WRITER_TEST!:undefined;
      writer=new TitleWriter({directory:path.join(app.getPath('userData'),'tools/writer-v1'),python,script:path.join(__dirname,'writer-setup.py'),changed:captureChanged,test:writerTest});await writer.load();
      // Optional Twitch chat renderer (TwitchDownloader, MIT): draws saved chat like Twitch's own panel.
      const musicRemover=new MusicRemover({directory:path.join(app.getPath('userData'),'tools/music-v1'),python,setup:path.join(__dirname,'music-setup.py'),separate:path.join(__dirname,'music-separate.py'),changed:captureChanged});await musicRemover.load();
      const speechPlus=new SpeechPlus({directory:path.join(app.getPath('userData'),'tools/speech-plus-v1'),python,script:path.join(__dirname,'speech-plus-setup.py'),changed:captureChanged});await speechPlus.load();
      const chatRenderer=new ChatRenderer({directory:path.join(app.getPath('userData'),'tools/chat-v1'),python,script:path.join(__dirname,'chat-setup.py'),changed:captureChanged});await chatRenderer.load();
      // What Twitch shows for a channel right now: live or not, category and profile picture. Asked at most once a
      // minute per channel. The picture is fetched here (only from Twitch's image host, small files only) and handed
      // to the window as data, because the window itself may not load anything from the internet.
      type ChannelNow={live:boolean;game:string;avatar:string};
      const channelCache=new Map<string,{at:number;value:Promise<ChannelNow>}>(),pictures=new Map<string,string>();
      const picture=async(url:string)=>{if(pictures.has(url))return pictures.get(url)!;let data='';try{if(/^https:\/\/static-cdn\.jtvnw\.net\/[A-Za-z0-9_\-./]{1,200}\.(png|jpe?g|webp)$/.test(url)){const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(10000)}),type=response.headers.get('content-type')??'';if(response.ok&&/^image\/(png|jpeg|webp)$/.test(type)){const bytes=Buffer.from(await response.arrayBuffer());if(bytes.length<=300000)data=`data:${type};base64,${bytes.toString('base64')}`;}}}catch{}if(pictures.size>200)pictures.clear();pictures.set(url,data);return data;};
      const channelNow=(channel:string):Promise<ChannelNow>=>{
        if(!/^[a-z0-9_]{1,25}$/.test(channel))return Promise.resolve({live:false,game:'',avatar:''});
        const cached=channelCache.get(channel);if(cached&&Date.now()-cached.at<60000)return cached.value;
        const value=runMedia(python,['-I',path.join(__dirname,'twitch-game.py'),channel],{timeout:30000}).then(async result=>{const v=JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1)??'{}');streamerNames.seen(channel,v.name);return {live:v.live===true,game:typeof v.game==='string'?v.game.slice(0,80):'',avatar:typeof v.avatar==='string'?await picture(v.avatar):''};}).catch(()=>({live:false,game:'',avatar:''}));
        channelCache.set(channel,{at:Date.now(),value});return value;
      };
      const twitchGame=async(channel:string)=>(await channelNow(channel)).game;
      // Popular on Twitch right now: the most watched categories and the top 5 live English streams in one. Cached two minutes.
      // A stand-in answer is accepted only for packaged checks with a test profile.
      const topTest=process.env.SHORTS_FACTORY_PROFILE&&process.env.SHORTS_FACTORY_TWITCH_TOP_TEST?process.env.SHORTS_FACTORY_TWITCH_TOP_TEST:'';
      const topCache=new Map<string,{at:number;value:Promise<unknown>}>();
      const twitchTop=(args:string[])=>{const key=args.join('\u0000'),hit=topCache.get(key);if(hit&&Date.now()-hit.at<120000)return hit.value;
        const value=(topTest?Promise.resolve(JSON.parse(topTest)[args[0]]):runMedia(python,['-I',path.join(__dirname,'twitch-top.py'),...args],{timeout:30000}).then(r=>JSON.parse(r.stdout.trim().split(/\r?\n/).at(-1)??'[]'))).catch(error=>{topCache.delete(key);throw error;});
        topCache.set(key,{at:Date.now(),value});return value;};
      ipcMain.handle('twitch:categories',async event=>{trusted(event);try{const v=await twitchTop(['categories']);return {ok:true,value:Array.isArray(v)?v.filter((c:unknown)=>typeof c==='string').slice(0,12):[]};}catch{return {ok:false,message:'Twitch did not answer. Try again in a minute.'};}});
      ipcMain.handle('twitch:top-streams',async(event,category:unknown)=>{trusted(event);try{if(typeof category!=='string'||!category.trim()||category.length>80||/[\x00-\x1f]/.test(category))throw new Error('Choose a category.');const v=await twitchTop(['streams',category.trim()]);
        return {ok:true,value:(Array.isArray(v)?v:[]).filter((s:{login?:unknown})=>typeof s?.login==='string'&&/^[a-z0-9_]{1,25}$/.test(s.login)).slice(0,5)};}catch(error){return {ok:false,message:error instanceof Error&&error.message==='Choose a category.'?error.message:'Twitch did not answer. Try again in a minute.'};}});
      ipcMain.handle('watch:status',async event=>{trusted(event);const entries=(watchlist?.list()??[]).filter(item=>item.provider==='twitch').slice(0,40),out:Record<string,ChannelNow>={};for(let i=0;i<entries.length;i+=4)await Promise.all(entries.slice(i,i+4).map(async entry=>{out[entry.id]=await channelNow(entry.identity);}));return out;});
      // A clip from one of the strongest chat reactions gets its Short prepared right away, so it waits in Ready to edit.
      const prepareImportant=(clip:{id:string;important?:boolean;visual_scan?:{status:string};ad_override?:string|null;game?:string;game_guess?:string;chat_score?:number;insight?:{speech_score:number};bin?:unknown})=>{
        if(clip.important&&clip.ad_override!=='ad'&&clip.visual_scan?.status!=='possible_ad'){void shorts?.create({kind:'clip',id:clip.id},{auto:true}).catch(()=>{});return;}
        // Top clips of the priority game (GTA 6) become finished Shorts by themselves, rendered behind the owner's own.
        const auto=shorts?.autoShorts(),score=Math.max(clip.insight?.speech_score??0,clip.chat_score??0);
        if(!shorts||!auto?.on||clip.bin||clip.ad_override==='ad'||!priorityGame(clip.game||clip.game_guess)||score<auto.min||shorts.autoToday()>=auto.per_day||shorts.references('clip',clip.id))return;
        void shorts.create({kind:'clip',id:clip.id},{auto:true}).then(id=>{try{shorts!.queueRender(id);}catch(error){shorts!.note(id,`Not rendered yet: ${error instanceof Error?error.message:'the render did not start.'}`);}}).catch(()=>{});
      };
      try{captures=new CaptureService({dropShorts:async ids=>{if(!shorts)return false;for(const id of ids){const p=shorts.snapshot().projects.find(x=>x.id===id);if(!p)continue;if(p.status==='working')return false;await shorts.remove(id);}return true;},chatFor:(id,from,to)=>chats?.window(id,from,to)??[],inUse:id=>!!shorts?.references('clip',id),ready:prepareImportant,beforeMove:id=>stopPreview(id),game:twitchGame,directory:path.join(app.getPath('userData'),'captures'),python,tools,scanScript:path.join(__dirname,'scan-frames.ps1'),changed:captureChanged});}catch{}
      const shortsChanged=()=>{if(!window.isDestroyed())window.webContents.send('shorts:changed');};
      const fonts=new FontLibrary({bundled:path.join(__dirname,'../branding/fonts'),directory:path.join(app.getPath('userData'),'fonts')});
      try {shorts=new ShortsService({renderFrom:[app.getPath('videos'),app.getPath('userData')],music:musicRemover,betterModel:()=>speechPlus.model,badge:path.join(__dirname,'../branding/profile-badge.png'),facecam:async o=>{const media=await tools.ensure();return findFacecam({...o,ffmpeg:media.ffmpeg,work:path.join(app.getPath('temp'),'shorts-factory-faces'),script:path.join(__dirname,'find-faces.ps1')});},chatRenderer,writer,font:id=>fonts.resolve(id),directory:path.join(app.getPath('userData'),'shorts'),tools,changed:shortsChanged,source:async(source:ShortSource)=>{
        if(source.kind==='clip'){
          const clip=captures?.snapshot().candidates.find(c=>c.id===source.id);if(!clip||clip.status!=='ready'||!clip.original_url)throw new Error('Wait for the clip to finish.');
          const media=await captures!.media(clip.id,'original'),spoken=clip.transcript.filter(line=>line.end>clip.trim_start&&line.start<clip.trim_end).map(line=>line.text).join(' '),details=clipDetails({text:spoken,streamer:clip.streamer,game:clip.game,kind:clip.insight?.kind});
          return {...media,poster:clip.poster_url,url:clip.original_url,title:clip.title||clip.ai_titles?.titles[0]||clip.insight?.title||`${clip.streamer} clip`,moment:clip.event_offset,description:details.description,tags:details.tags,duration:clip.duration,start:clip.trim_start,end:clip.trim_end,captions:clip.transcript,chat:()=>captures!.chatOf(clip.id).then(chat=>chat&&{chat,streamer:clip.streamer}),context:{chat:{count:clip.chat_count??0,hype:!!clip.important||(clip.chat_score??0)>=80},streamer:clip.streamer,game:clip.game,kind:clip.insight?.kind,...(clip.important?{important:true}:{})}};
        }
        if(source.kind==='video'){
          const video=library?.snapshot().videos.find(v=>v.id===source.id);if(!video)throw new Error('Choose a library video.');return {...await library!.media(video.id),url:video.preview_url,title:video.name,duration:video.duration_ms/1000,start:0,end:Math.min(60,video.duration_ms/1000),captions:[]};
        }
        const story=captures?.stories.list().find(s=>s.id===source.id);if(!story?.render_version||!story.render_url)throw new Error('Join the sequence first.');
        const media=await captures!.stories.media(story.id,story.render_version),duration=story.items.reduce((n,i)=>n+i.end-i.start,0);return {...media,url:story.render_url,title:story.title,duration,start:0,end:Math.min(180,duration),captions:[]};
      }});}catch{}
      const shortsCall=async(operation:(service:ShortsService)=>unknown)=>{try{if(!shorts)throw new Error('The editor could not open. Report the problem.');return {ok:true,value:await operation(shorts)};}catch(error){return {ok:false,message:error instanceof Error?error.message:'That change did not finish.'};}};
      // Local fake server for packaged checks only: loopback HTTP inside an isolated test profile.
      const testApi=process.env.SHORTS_FACTORY_PROFILE&&/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(process.env.SHORTS_FACTORY_YOUTUBE_TEST??'')?process.env.SHORTS_FACTORY_YOUTUBE_TEST!:'';
      const endpoints:Endpoints=testApi?{auth:testApi+'/auth',token:testApi+'/token',api:testApi+'/youtube/v3',upload:testApi+'/upload/youtube/v3/videos'}:googleEndpoints;
      const youtube=new YouTubeAccount({directory:app.getPath('userData'),encryption:safeStorage,openExternal:url=>shell.openExternal(url),changed:shortsChanged,endpoints});
      const uploader={stats:(ids:string[])=>videoStats(youtube,ids),thumbnail:(id:string,image:Buffer)=>setThumbnail(youtube,id,image,testApi?{waitMs:200}:{}),ready:()=>youtube.ready(),send:(job:Parameters<typeof uploadVideo>[1])=>uploadVideo(youtube,job),confirm:(id:string,visibility:'unlisted'|'private',publishAt?:string)=>confirmVideo(youtube,id,visibility,undefined,publishAt),publish:(id:string)=>makePublic(youtube,id),update:(id:string,details:{title:string;description:string;tags?:string[]})=>updateDetails(youtube,id,details),retire:(id:string)=>makePrivate(youtube,id)};
      const metaTest=process.env.SHORTS_FACTORY_PROFILE&&/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(process.env.SHORTS_FACTORY_META_TEST??'')?process.env.SHORTS_FACTORY_META_TEST!:'';
      const meta=new MetaAccount({directory:app.getPath('userData'),encryption:safeStorage,changed:shortsChanged,endpoints:metaTest?{graph:metaTest+'/graph',rupload:metaTest+'/rupload',dialog:metaTest+'/dialog'} satisfies MetaEndpoints:metaEndpoints});
      const metaPoster={caption:metaCaption,facebook:(job:Parameters<typeof facebookReel>[1],hooks:Parameters<typeof facebookReel>[2])=>facebookReel(meta,job,hooks),prepare:(job:Parameters<typeof instagramPrepare>[1],started:(id:string)=>void)=>instagramPrepare(meta,job,started),state:(c:string)=>instagramState(meta,c),publish:(c:string)=>instagramPublish(meta,c)};
      // The Facebook sign-in opens in its own small window with its own storage; it only reports where Meta sent it back.
      let metaWindow:BrowserWindow|undefined;
      const metaSignIn=(url:string)=>new Promise<string>((resolve,reject)=>{
        const back=metaTest?metaTest+'/back':META_REDIRECT;
        const w=metaWindow=new BrowserWindow({parent:window,modal:true,width:620,height:760,title:'Connect Facebook and Instagram',autoHideMenuBar:true,webPreferences:{partition:'persist:meta-sign-in',nodeIntegration:false,contextIsolation:true,sandbox:true}});
        let done=false;const finish=(value?:string)=>{if(done)return;done=true;metaWindow=undefined;if(!w.isDestroyed())w.destroy();value?resolve(value):reject(new Error('Sign-in cancelled.'));};
        const check=(target:string)=>{if(target.startsWith(back))finish(target);};
        w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
        w.webContents.on('will-redirect',(_e,target)=>check(target));w.webContents.on('will-navigate',(_e,target)=>check(target));w.webContents.on('did-navigate',(_e,target)=>check(target));
        w.on('closed',()=>finish());
        void w.loadURL(metaTest?url.replace(META_REDIRECT,encodeURIComponent(back)):url).catch(()=>{});
      });
      ipcMain.handle('meta:connect',(event,input:unknown)=>{trusted(event);return shortsCall(()=>meta.connect(input,metaSignIn));});
      ipcMain.handle('meta:cancel',event=>{trusted(event);metaWindow?.close();});
      ipcMain.handle('meta:disconnect',event=>{trusted(event);return shortsCall(()=>meta.disconnect());});
      ipcMain.handle('meta:help',event=>{trusted(event);return shortsCall(()=>shell.openExternal('https://developers.facebook.com/apps/'));});
      ipcMain.handle('shorts:meta-plan',(event,input:unknown)=>{trusted(event);return shortsCall(async s=>{const v=input as {on?:boolean;facebook?:boolean;instagram?:boolean};const st=await meta.status();if(v?.on&&!st.connected)throw new Error('Connect Facebook and Instagram first.');
        if(v?.on&&!s.metaPlan().on&&!await confirmPublic('Post scheduled Shorts on Facebook and Instagram too?',`Every Short scheduled on YouTube also goes out at the same time${v.facebook!==false?` on the ${st.page} page`:''}${v.facebook!==false&&v.instagram!==false?' and':''}${v.instagram!==false?` on @${st.instagram}`:''}. They are public there at once: Instagram has no unlisted option. Shorts already scheduled are included; use “Posted by hand” on any you already put there yourself.`,'Turn on'))return s.metaPlan();
        const plan=s.setMetaPlan(input);void s.socialTick(metaPoster);return plan;});});
      ipcMain.handle('shorts:skip-social',(event,id:unknown)=>{trusted(event);return shortsCall(s=>s.skipSocial(id));});
      setInterval(()=>{void shorts?.socialTick(metaPoster).catch(()=>{});},60000).unref?.();
      ipcMain.handle('shorts:list',async event=>{trusted(event);return {...(shorts?.snapshot()??{projects:[],tools:tools.state}),youtube:await youtube.status(),meta:await meta.status(),fonts:await fonts.list(),game_fonts:shorts?.gameFonts()??{},chat_tool:{...chatRenderer.state},speech_plus:{...speechPlus.state},music_tool:{...musicRemover.state}};});
      // Compilations: longer 16:9 videos from posted Shorts (desktop/compilation-service.ts).
      const compilationsChanged=()=>{if(!window.isDestroyed())window.webContents.send('compilations:changed');};
      const segoe=path.join(process.env.WINDIR??'C:/Windows','Fonts','segoeuib.ttf'),anton=path.join(__dirname,'../branding/fonts/Anton-Regular.ttf');
      try{compilations=new CompilationService({directory:path.join(app.getPath('userData'),'compilations'),projects:()=>shorts?.snapshot().projects??[],name:login=>streamerNames.name(login),
        login:name=>Object.entries(streamerNames.list()).find(([,v])=>v.name===name)?.[0]??name.toLowerCase().replace(/[^a-z0-9_]/g,''),
        clip:async id=>{if(!captures)throw new Error('Clips are not available.');return captures.media(id,'original');},poster:id=>captures?.snapshot().candidates.find(c=>c.id===id)?.poster_url,
        media:()=>tools.ensure(),fonts:{title:anton,text:existsSync(segoe)?segoe:anton},logo:path.join(__dirname,'../branding/profile-badge.png'),changed:compilationsChanged});}catch{}
      const compilationCall=async(operation:(service:CompilationService)=>unknown)=>{try{if(!compilations)throw new Error('Compilations could not open. Report the problem.');return {ok:true,value:await operation(compilations)};}catch(error){return {ok:false,message:error instanceof Error?error.message:'That did not finish.'};}};
      ipcMain.handle('compilations:list',event=>{trusted(event);return compilationCall(c=>c.snapshot());});
      ipcMain.handle('compilations:create',(event,kind:unknown,key:unknown)=>{trusted(event);return compilationCall(c=>c.create(kind,key));});
      ipcMain.handle('compilations:save',(event,id:unknown,input:unknown)=>{trusted(event);return compilationCall(c=>c.save(id,input));});
      ipcMain.handle('compilations:render',(event,id:unknown)=>{trusted(event);return compilationCall(c=>{void c.render(id).catch(()=>{});return true;});});
      ipcMain.handle('compilations:cancel',event=>{trusted(event);return compilationCall(c=>c.cancel());});
      ipcMain.handle('compilations:approve',(event,id:unknown)=>{trusted(event);return compilationCall(c=>c.approve(id));});
      ipcMain.handle('compilations:resolve',(event,id:unknown,arrived:unknown)=>{trusted(event);return compilationCall(c=>c.resolveUpload(id,arrived));});
      ipcMain.handle('compilations:remove',async(event,id:unknown)=>{trusted(event);if((await dialog.showMessageBox(window,{type:'question',message:'Remove this compilation?',detail:'Its rendered video is deleted from this PC. The Shorts and clips in it stay. Anything already on YouTube stays there.',buttons:['Cancel','Remove'],defaultId:0,cancelId:0})).response!==1)return {ok:true};return compilationCall(c=>c.remove(id));});
      ipcMain.handle('compilations:upload',(event,id:unknown,visibility:unknown,publishAt:unknown)=>{trusted(event);return compilationCall(async c=>{if(publishAt!==undefined&&publishAt!==null){const at=typeof publishAt==='string'?new Date(publishAt):null;if(!at||!Number.isFinite(at.getTime()))throw new Error('Choose a publish time.');if(!await confirmPublic(`Schedule this compilation to go public on ${at.toLocaleString()}?`,'It uploads now as Private. At that time YouTube makes it Public: anyone can find and watch it.','Schedule'))return;}await c.upload(id,visibility,publishAt,uploader);});});
      ipcMain.handle('shorts:font-data',async(event,id:unknown)=>{trusted(event);try{if(typeof id!=='string')throw new Error();const f=await fonts.data(id);return {ok:true,value:{family:f.family,data:f.bytes.toString('base64')}};}catch{return {ok:false,message:'That font could not be loaded.'};}});
      ipcMain.handle('shorts:font-add',event=>{trusted(event);return shortsCall(async()=>{const answer=await dialog.showOpenDialog(window,{title:'Choose a font file',properties:['openFile'],filters:[{name:'Fonts',extensions:['ttf','otf']}]});if(answer.canceled||!answer.filePaths[0])return undefined;const font=await fonts.add(answer.filePaths[0]);shortsChanged();return font;});});
      ipcMain.handle('shorts:font-game',(event,id:unknown,font:unknown)=>{trusted(event);return shortsCall(s=>s.setGameFont(id,font));});
      ipcMain.handle('youtube:connect',(event,input:unknown)=>{trusted(event);return shortsCall(()=>youtube.connect(input));});
      ipcMain.handle('youtube:cancel',event=>{trusted(event);youtube.cancel();});
      ipcMain.handle('youtube:disconnect',(event)=>{trusted(event);return shortsCall(()=>youtube.disconnect());});
      ipcMain.handle('youtube:help',event=>{trusted(event);return shortsCall(()=>shell.openExternal('https://console.cloud.google.com/apis/credentials'));});
      // Going public is always confirmed here, in the main window, never by the page alone.
      const confirmPublic=async(message:string,detail:string,button:string)=>(await dialog.showMessageBox(window,{type:'question',message,detail,buttons:['Cancel',button],defaultId:0,cancelId:0})).response===1;
      ipcMain.handle('shorts:upload',(event,id:unknown,visibility:unknown,publishAt:unknown)=>{trusted(event);return shortsCall(async s=>{if(publishAt!==undefined&&publishAt!==null){const at=typeof publishAt==='string'?new Date(publishAt):null;if(!at||!Number.isFinite(at.getTime()))throw new Error('Choose a publish time.');if(!await confirmPublic(`Schedule this Short to go public on ${at.toLocaleString()}?`,'It uploads now as Private. At that time YouTube makes it Public: anyone can find and watch it.','Schedule'))return;}return s.upload(id,visibility,uploader,publishAt);});});
      // Changing a video that is already on YouTube is confirmed here too.
      ipcMain.handle('shorts:update-details',(event,id:unknown)=>{trusted(event);return shortsCall(async s=>{const p=s.snapshot().projects.find(v=>v.id===id);if(!p)throw new Error('Choose a Short.');if(!await confirmPublic('Change this video on YouTube?',`New title: ${p.title}\n\nThe title, description and tags of the video already on YouTube are replaced. The video itself is not uploaded again.`,'Update on YouTube'))return;return s.updateDetails(id,uploader);});});
      ipcMain.handle('shorts:tidy-subtitles',(event,id:unknown,lines:unknown,faces:unknown)=>{trusted(event);return shortsCall(s=>s.tidySubtitles(id,lines,faces));});
      ipcMain.handle('shorts:write-titles',(event,id:unknown)=>{trusted(event);return shortsCall(s=>s.writeTitles(id,true));});
      ipcMain.handle('shorts:write-description',(event,id:unknown)=>{trusted(event);return shortsCall(s=>s.writeDescription(id));});
      ipcMain.handle('writer:install',(event)=>{trusted(event);return shortsCall(async()=>{if(writer!.state.ready)return;if(!await confirmPublic('Download the title writer?','About 2.5 GB, one time: llama.cpp and the Qwen3-4B model (Apache-2.0). It runs on this PC only; clip text is not sent anywhere.','Download'))return;void writer!.install().catch(()=>{});});});
      // Must look at → an AI chat of the owner's choice. The app writes a work folder and copies the prompt with the clips;
      // the owner pastes it into Claude or ChatGPT, then pastes the answer back. Only Shorts handed over can change.
      const promptFile=path.join(app.getPath('userData'),'ai-prompt.md'),handedOver=new Set<string>();
      // Work folders go to Documents; packaged checks (test profile) keep them inside the profile.
      const aiRoot=()=>process.env.SHORTS_FACTORY_PROFILE?path.join(app.getPath('userData'),'ai-handoff'):path.join(app.getPath('documents'),'Shorts Factory AI');
      const aiCall=async(fn:()=>Promise<unknown>)=>{try{return {ok:true,value:await fn()};}catch(error){return {ok:false,message:error instanceof Error?error.message:'That did not finish.'};}};
      ipcMain.handle('ai:prompt',async event=>{trusted(event);return aiCall(async()=>{try{return {text:await readFile(promptFile,'utf8'),custom:true};}catch{return {text:defaultPrompt,custom:false};}});});
      ipcMain.handle('ai:prompt-save',async(event,text:unknown)=>{trusted(event);return aiCall(async()=>{if(text===null){await writeFile(promptFile,defaultPrompt);return {text:defaultPrompt,custom:false};}if(typeof text!=='string'||!text.trim()||text.length>20000)throw new Error('Keep the prompt under 20,000 characters.');await writeFile(promptFile,text);return {text,custom:true};});});
      ipcMain.handle('ai:prepare',async(event,target:unknown,ids:unknown)=>{trusted(event);return aiCall(async()=>{
        if(target!=='claude'&&target!=='chatgpt')throw new Error('Choose Claude or ChatGPT.');
        if(!Array.isArray(ids)||ids.length>30||!ids.every(id=>typeof id==='string'&&/^[0-9a-f-]{36}$/.test(id)))throw new Error('Choose up to 30 clips.');
        if(!shorts||!captures)throw new Error('The editor could not open.');
        // Must look at clips plus every clip Short still in Ready to edit (started, not rendered or uploaded yet).
        const editing=shorts.snapshot().projects.filter(p=>p.source.kind==='clip'&&['prepared','editing','error'].includes(p.status)&&!p.upload).map(p=>p.source.id);
        ids=[...new Set([...(ids as string[]),...editing])].slice(0,30);
        if(!(ids as string[]).length)throw new Error('No Must look at clips and no Shorts in Ready to edit.');
        const shortIds:string[]=[];for(const id of ids as string[])shortIds.push(await shorts.create({kind:'clip',id}) as string);
        await Promise.race([shorts.settle(),new Promise(r=>setTimeout(r,120000))]);
        const clips=captures.snapshot().candidates,projects=shorts.snapshot().projects;
        const pack=shortIds.flatMap((sid,i)=>{const p=projects.find(x=>x.id===sid),c=clips.find(x=>x.id===(ids as string[])[i]);return p&&c&&p.status!=='uploaded'?[handoffShort(p,{streamer:c.streamer,game:c.game,speech_score:c.insight?.speech_score,kind:c.insight?.kind,transcript:c.transcript})]:[];});
        if(!pack.length)throw new Error('None of these clips could be prepared.');
        // Six stills across each Short's cut, so the app can see who is on screen and judge the cut and layout.
        const media=await tools.ensure().catch(()=>undefined);
        for(const h of pack){const p=projects.find(x=>x.id===h.short_id)!;try{const file=(await captures.media(p.source.id,'original')).file,len=p.settings.end-p.settings.start;h.video=file;h.frames=[0,1,2,3,4,5].map(i=>Math.round((p.settings.start+len*(i+.5)/6)*10)/10);}catch{}}
        let prompt=defaultPrompt;try{prompt=await readFile(promptFile,'utf8');}catch{}
        const text=handoffText(prompt,pack),stamp=new Date().toISOString().replace(/[:.]/g,'-').slice(0,19),folder=path.join(aiRoot(),stamp);
        await mkdir(path.join(folder,'frames'),{recursive:true});await writeFile(path.join(folder,'prompt.md'),text);await writeFile(path.join(folder,'shorts.json'),JSON.stringify({shorts:pack},null,1));
        if(media)for(const h of pack)if(h.video&&h.frames){const p=projects.find(x=>x.id===h.short_id)!,len=p.settings.end-p.settings.start;await runMedia(media.ffmpeg,['-v','error','-nostdin','-y','-ss',String(p.settings.start),'-t',String(len),'-i',h.video,'-vf',`fps=6/${len.toFixed(3)},scale=480:-2,tile=3x2`,'-frames:v','1',path.join(folder,'frames',`${h.short_id}.jpg`)],{timeout:120000}).catch(()=>{});}
        await writeFile(path.join(folder,'README.md'),handoffReadme({app:target==='claude'?'Claude':'ChatGPT',...(media?{ffmpeg:media.ffmpeg,whisper:media.whisper,model:media.model}:{})}));
        for(const p of pack){handedOver.add(p.short_id);shorts.markHandoff(p.short_id);}
        // The desktop app (not the website) works on the folder itself: the request is one line to paste.
        clipboard.writeText(`Please finish the Shorts in this Shorts Factory work folder:\n${folder}\nStart by reading README.md there.`);
        lastHandoff=folder;
        await shell.openExternal(target==='claude'?'claude://':'codex://').catch(async()=>{await shell.openExternal(target==='claude'?'https://claude.ai/new':'https://chatgpt.com/');});
        return {folder,count:pack.length,chars:text.length};
      });});
      // The folder an app is working on; its answer.json is noticed and offered without looking for it.
      let lastHandoff='';
      ipcMain.handle('ai:answer-ready',async event=>{trusted(event);if(!lastHandoff)return {ok:true,value:{ready:false}};try{const s=await stat(path.join(lastHandoff,'answer.json'));return {ok:true,value:{ready:s.size>0,folder:lastHandoff,at:s.mtime.toISOString()}};}catch{return {ok:true,value:{ready:false,folder:lastHandoff}};}});
      ipcMain.handle('ai:apply-ready',async event=>{trusted(event);return aiCall(async()=>{if(!lastHandoff)throw new Error('No work folder yet.');return applyAnswer(await readFile(path.join(lastHandoff,'answer.json'),'utf8'));});});
      const applyAnswer=async(text:string)=>{if(!shorts)throw new Error('The editor could not open.');const edits=parseAnswer(text),results:{id:string;title:string;ok:boolean;message:string}[]=[];
        const done:string[]=[];
        for(const e of edits){const p=shorts.snapshot().projects.find(x=>x.id===e.short_id);
          if(!p||!handedOver.has(p.id)&&!p.ai_handoff){results.push({id:e.short_id,title:p?.title??'Unknown Short',ok:false,message:'This Short was not handed to the AI from this app.'});continue;}
          if(p.status==='uploaded'||p.upload?.video_id){results.push({id:p.id,title:p.title,ok:false,message:'Already uploaded; left alone.'});continue;}
          // A game the AI filled in for a clip that had none (the Short needs it to render).
          if(e.game&&p.source.kind==='clip'&&!p.context?.game?.trim()){try{captures?.annotate(p.source.id,{game:e.game,spread:false});await shorts.open(p.id);}catch{}}
          const fresh=shorts.snapshot().projects.find(x=>x.id===p.id)??p,input=editedInput(fresh,e);
          // Facecam layout: the streamer's facecam area (found now when unknown) with the half-and-half talking look;
          // when no face is found the whole picture is shown instead of a guessed area.
          if(input.settings.layout==='stack'&&e.layout==='stack'){const cam=await shorts.facecamOf(p.id).catch(()=>undefined);input.settings=cam?{...input.settings,...cam,...(priorityGame(fresh.context?.game)&&fresh.context?.kind!=='discussion'&&fresh.context?.kind!=='story'?gameLayout(fresh.context?.chat,cam):talkLayout(fresh.context?.chat,cam))}:{...input.settings,layout:'fit'};}
          if(input.settings.cam_chat&&!chatRenderer.state.ready)input.settings={...input.settings,cam_chat:false};
          // Chat on the right needs the chat renderer; without it the Short gets big gameplay instead.
          if(input.settings.layout==='chat'&&!chatRenderer.state.ready)input.settings={...input.settings,layout:'big'};
          const r=await shortsCall(s=>s.save(p.id,input));if(r.ok)done.push(p.id);results.push({id:p.id,title:e.title??p.title,ok:r.ok,message:r.ok?(e.notes??'Changes applied.'):(r as {message?:string}).message??'Not applied.'});}
        // Every Short the answer changed is rendered, one after another, so it waits in Review renders.
        for(const id of done){try{shorts!.queueRender(id);}catch(error){shorts!.note(id,`Not rendered yet: ${error instanceof Error?error.message:'the render did not start.'}`);}}
        return results;};
      ipcMain.handle('ai:apply',async(event,text:unknown)=>{trusted(event);return aiCall(()=>{if(typeof text!=='string')throw new Error('Paste the answer first.');return applyAnswer(text);});});
      ipcMain.handle('ai:apply-file',async event=>{trusted(event);return aiCall(async()=>{const answer=await dialog.showOpenDialog(window,{title:'Choose the AI answer',defaultPath:aiRoot(),properties:['openFile'],filters:[{name:'Answer',extensions:['json','txt','md']}]});if(answer.canceled||!answer.filePaths[0])return [];return applyAnswer(await readFile(answer.filePaths[0],'utf8'));});});
      ipcMain.handle('capture:tools-install',(event)=>{trusted(event);void tools.ensure().catch(()=>{});return {ok:true};});
      ipcMain.handle('chat-tool:install',(event)=>{trusted(event);return shortsCall(async()=>{if(chatRenderer.state.ready)return;if(!await confirmPublic('Download the Twitch chat renderer?','About 52 MB, one time: TwitchDownloader (MIT licence) from GitHub. It draws the chat saved with your clips like Twitch’s own chat. While rendering it fetches emote images from Twitch, 7TV, BTTV and FFZ.','Download'))return;void chatRenderer.install().catch(()=>{});});});
      ipcMain.handle('shorts:find-facecam',(event,id)=>{trusted(event);return shortsCall(async s=>{const cam=await s.findFacecam(id);if(!cam)throw new Error('No face found in this clip. Set the facecam area with the sliders.');return cam;});});
      ipcMain.handle('music-tool:install',(event)=>{trusted(event);return shortsCall(async()=>{if(musicRemover.state.ready)return;if(!await confirmPublic('Download the music remover?','About 100 MB, one time: numpy and onnxruntime (PyPI) and the UVR-MDX-NET vocal model (Ultimate Vocal Remover), checked before use. It runs on this PC only and keeps just the voices of a Short.','Download'))return;void musicRemover.install().catch(()=>{});});});
      ipcMain.handle('music-tool:cancel',(event)=>{trusted(event);musicRemover.cancel();return {ok:true};});
      ipcMain.handle('speech-plus:install',(event)=>{trusted(event);return shortsCall(async()=>{if(speechPlus.state.ready)return;if(!await confirmPublic('Download the better speech model?','About 490 MB, one time: whisper small.en (MIT licence) from Hugging Face, checked before use. GTA 6 Shorts get their subtitles from it; it runs on this PC only.','Download'))return;void speechPlus.install().catch(()=>{});});});
      ipcMain.handle('speech-plus:cancel',(event)=>{trusted(event);speechPlus.cancel();return {ok:true};});
      ipcMain.handle('chat-tool:cancel',(event)=>{trusted(event);chatRenderer.cancel();return {ok:true};});
      // The chat saved with a clip, for the editor's preview.
      ipcMain.handle('capture:chat',(event,id:unknown)=>{trusted(event);return captureCall(async service=>{if(typeof id!=='string')throw new Error('Choose a clip.');return (await service.chatOf(id))?.messages??[];});});
      ipcMain.handle('writer:cancel',(event)=>{trusted(event);writer!.cancel();return {ok:true};});
      ipcMain.handle('shorts:retire-earlier',(event,id:unknown,videoId:unknown)=>{trusted(event);return shortsCall(async s=>{if(!await confirmPublic('Make the earlier version Private?','Only you will be able to watch it. Its link stops working for others. You can change this back in YouTube Studio.','Make it Private'))return;return s.retireEarlier(id,videoId,uploader);});});
      ipcMain.handle('shorts:forget-earlier',(event,id:unknown,videoId:unknown)=>{trusted(event);return shortsCall(s=>s.forgetEarlier(id,videoId));});
      ipcMain.handle('shorts:make-public',(event,id:unknown)=>{trusted(event);return shortsCall(async s=>{if(!await confirmPublic('Make this Short public now?','Anyone can find and watch it on YouTube. You can change it back in YouTube Studio.','Make public'))return;return s.makePublic(id,uploader);});});
      ipcMain.handle('shorts:upload-cancel',(event,id:unknown)=>{trusted(event);return shortsCall(s=>s.cancelUpload(id));});
      ipcMain.handle('shorts:upload-resolve',(event,id:unknown,arrived:unknown,link:unknown)=>{trusted(event);return shortsCall(s=>s.resolveUpload(id,arrived,link));});
      ipcMain.handle('shorts:video-link',(event,id:unknown,copy:unknown)=>{trusted(event);return shortsCall(async s=>{const project=s.snapshot().projects.find(p=>p.id===id),wanted=typeof copy==='string'?project?.earlier_uploads?.find(e=>e.video_id===copy)?.url:project?.upload?.url,url=wanted;if(!url||!/^https:\/\/youtu\.be\/[A-Za-z0-9_-]{6,20}$/.test(url))throw new Error('No YouTube link yet.');if(copy===true)clipboard.writeText(url);else await shell.openExternal(url);});});
      ipcMain.handle('shorts:create',(event,source:unknown)=>{trusted(event);return shortsCall(s=>s.create(source));});
      ipcMain.handle('shorts:save',(event,id:unknown,input:unknown)=>{trusted(event);return shortsCall(s=>s.save(id,input));});
      ipcMain.handle('shorts:open',(event,id:unknown)=>{trusted(event);return shortsCall(s=>s.open(id));});
      ipcMain.handle('shorts:fixes',(event,text:unknown,id:unknown)=>{trusted(event);return shortsCall(s=>s.setWordFixes(text,id));});
      ipcMain.handle('shorts:thumbnail',(event,id:unknown,input:unknown)=>{trusted(event);return shortsCall(s=>s.thumbnail(id,input));});
      ipcMain.handle('shorts:thumbnail-send',(event,id:unknown)=>{trusted(event);return shortsCall(s=>s.sendThumbnail(id,uploader));});
      ipcMain.handle('shorts:look',(event,id:unknown)=>{trusted(event);return shortsCall(s=>s.saveLook(id));});
      ipcMain.handle('shorts:subtitles',(event,id:unknown)=>{trusted(event);return shortsCall(s=>s.transcribe(id));});
      // Posting schedule: turning it on is confirmed once (Shorts then go public by themselves at their time).
      setInterval(()=>{void shorts?.postTick(uploader).catch(()=>{});},60000).unref?.();
      // YouTube view counts: 2 minutes after start, then every 6 hours (read-only, free).
      // Then the clip clean-up (clip-cleanup.ts): low views and low scores go to the 7-day bin, 100+ views are marked proven.
      const cleanup=()=>{try{if(!captures||!shorts)return;const plan=cleanupPlan(captures.snapshot().candidates,shorts.snapshot().projects,{inStory:id=>captures!.stories.references(id)});const r=captures.applyCleanup(plan);activity.event('cleanup','done',{...r,posted_binned:plan.filter(s=>s.action==='bin'&&s.shorts.length).length});}catch(error){activity.event('cleanup','failed',{error},'warn');}};
      const views=()=>{if(youtube&&shorts)void youtube.status().then(s=>s.connected?shorts!.refreshViews(uploader):0).catch(()=>{}).finally(cleanup);};
      setTimeout(views,120000).unref?.();setInterval(views,6*3600e3).unref?.();
      ipcMain.handle('shorts:posting-plan',(event,input:unknown)=>{trusted(event);return shortsCall(async s=>{const v=input as {on?:boolean;per_day?:number;from?:string;to?:string};if(v?.on&&!s.postingPlan().on&&!await confirmPublic('Post approved Shorts automatically?',`Every Short you approve uploads right away as Private, and YouTube makes it Public at its time: up to ${v.per_day} a day, spread over ${v.from}–${v.to} and over what is left of today. Changing a Short after approving it takes it out until you approve it again. Upload now still posts straight away.`,'Turn on'))return s.postingPlan();const plan=s.setPostingPlan(input);void s.postTick(uploader);return plan;});});
      ipcMain.handle('shorts:auto-shorts',(event,input:unknown)=>{trusted(event);return shortsCall(s=>s.setAutoShorts(input));});
      ipcMain.handle('streamers:names',(event)=>{trusted(event);return {ok:true,value:streamerNames.list()};});
      ipcMain.handle('streamers:set-name',(event,login:unknown,name:unknown)=>{trusted(event);try{if(typeof login!=='string')throw new Error('Choose a streamer.');const value=streamerNames.set(login,name);captures?.renameStreamers();shorts?.renameStreamers();return {ok:true,value};}catch(error){return {ok:false,message:error instanceof Error?error.message:'That name could not be saved.'};}});
      ipcMain.handle('shorts:render',(event,id:unknown)=>{trusted(event);return shortsCall(s=>s.queueRender(id,true));});
      // A finished video made outside the app (the weekly batch) becomes a Short's newest render, without closing the app.
      ipcMain.handle('shorts:use-render',(event,id:unknown,file:unknown,details:unknown)=>{trusted(event);return shortsCall(s=>s.useRender(id,file,details));});
      ipcMain.handle('shorts:approve',(event,id:unknown)=>{trusted(event);return shortsCall(s=>{const r=s.approve(id);void s.postTick(uploader);return r;});});
      ipcMain.handle('shorts:uploaded',(event,id:unknown)=>{trusted(event);return shortsCall(s=>s.uploaded(id));});
      ipcMain.handle('shorts:export',(event,id:unknown)=>{trusted(event);return shortsCall(async s=>{const media=await s.approvedMedia(id),answer=await dialog.showSaveDialog(window,{title:'Save your Short',defaultPath:'MyChannel-short.mp4',filters:[{name:'MP4 video',extensions:['mp4']}]});if(!answer.canceled&&answer.filePath)await copyFile(media.file,answer.filePath);});});
      ipcMain.handle('shorts:copy',(event,id:unknown)=>{trusted(event);return shortsCall(async s=>{await s.approvedMedia(id);const p=s.snapshot().projects.find(p=>p.id===id)!;clipboard.writeText(p.title+'\n\n'+p.description);});});
      ipcMain.handle('shorts:upload-page',(event,id:unknown)=>{trusted(event);return shortsCall(async s=>{await s.approvedMedia(id);const p=s.snapshot().projects.find(p=>p.id===id)!;await shell.openExternal(p.settings.platform==='youtube'?'https://studio.youtube.com/channel/UCZ-j8uwrG0yG8YiElPkhJSQ':p.settings.platform==='tiktok'?'https://www.tiktok.com/tiktokstudio/upload':'https://www.instagram.com/mychannel/');});});
      ipcMain.handle('shorts:remove',(event,id:unknown)=>{trusted(event);return shortsCall(async s=>{const answer=await dialog.showMessageBox(window,{type:'question',message:'Remove this Short project and its phone renders?',buttons:['Keep Short','Remove Short'],defaultId:0,cancelId:0});if(answer.response===1){if(typeof id==='string')stopPreview(id);await s.remove(id);}});});
      window.webContents.session.protocol.handle('studio-shorts',async request=>{try{const url=new URL(request.url),m=/^\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/.exec(url.pathname);if(!shorts||!['render','thumb','compilation'].includes(url.hostname)||!m||url.search||url.hash)throw new Error();if(url.hostname==='compilation'&&!compilations)throw new Error();return mediaResponse(request,url.hostname==='compilation'?await compilations!.media(m[1],m[2]):url.hostname==='thumb'?await shorts.thumbMedia(m[1],m[2]):await shorts.media(m[1],m[2]),stream=>{const set=previewStreams.get(m[1])??new Set<ReadStream>();set.add(stream);previewStreams.set(m[1],set);stream.once('close',()=>set.delete(stream));});}catch{return new Response(null,{status:404});}});
      // Clip titles from the AI writer, in the background: one clip at a time, only while no clip is being saved or
      // analysed (that work comes first; renders may slow down a little, which the owner accepted). Runs on this PC only.
      let titling=false;
      setInterval(()=>{if(titling||!writer?.state.ready||writer.state.busy||!captures||captures.processing())return;const judge=captures.nextForVerdict();if(judge){titling=true;void writer.judge(judge.input).then(v=>captures?.setVerdict(judge.id,v),()=>captures?.setVerdict(judge.id,undefined)).finally(()=>{titling=false;});return;}const next=captures.nextForTitles();if(!next)return;titling=true;
        void writer.write(next.input).then(r=>captures?.setAiTitles(next.id,next.cut,r.titles),()=>captures?.setAiTitles(next.id,next.cut,undefined)).finally(()=>{titling=false;});},15000).unref?.();
      // A capture that is on needs its chat: if the chat connection gave up, it is started again every half minute.
      // Chat is held only while in use: capture is on for that streamer, or the owner has it open on the Watch page.
      // Everything else is let go (the card shows Ready), so followed streamers don't hold a chat while offline.
      let viewingChat:string|null=null;
      const releaseUnusedChats=()=>{if(!chats)return;for(const id of chatsToRelease(chats.list(),{capturing:(captures?.wantedIds()??[]).map(w=>w.id),viewing:viewingChat}))chats.remove(id);};
      // Auto-clip the top 6 GTA streams (button on Watch streams) and ★ priority streamers (captured whenever live, before
      // the GTA picks, button on or off); checks every 3 minutes.
      topClipper=new TopClipper({file:path.join(app.getPath('userData'),'gta-top.json'),limit:captureLimit,defaults:process.env.SHORTS_FACTORY_PROFILE?[]:undefined,
        lookup:async game=>{const v=await twitchTop(['streams',game,'10']);return Array.isArray(v)?v:(v&&typeof v==='object'?(v as Record<string,unknown>)[game]??[]:[]);},
        live:async login=>(await channelNow(login)).live,
        entries:()=>watchlist?.list()??[],
        add:(login,name)=>{if(!watchlist)throw new Error('No watchlist.');watchlist.add({url:`https://www.twitch.tv/${login}`,name});streamerNames.seen(login,name);},
        start:async(id,channel)=>{if(!captures||!chats||!watchlist)throw new Error('Capture is not available.');watchlist.setEnabled(id,true);chats.start(id,channel);await captures.start(id,channel);},
        stop:id=>{captures?.stop(id);releaseUnusedChats();},
        wanted:()=>(captures?.wantedIds()??[]).map(w=>w.id),
        changed:status=>{if(!window.isDestroyed())window.webContents.send('gta:changed',status);}});
      ipcMain.handle('gta:status',event=>{trusted(event);return topClipper!.status();});
      ipcMain.handle('gta:priority',(event,id:unknown,priority:unknown)=>{trusted(event);if(typeof priority!=='boolean')throw new Error('Choose priority or not.');return topClipper!.setPriority(twitchSource(id).channel,priority);});
      ipcMain.handle('gta:lock',(event,id:unknown,locked:unknown)=>{trusted(event);if(typeof locked!=='boolean')throw new Error('Choose lock or unlock.');return topClipper!.lock(twitchSource(id).id,locked);});
      ipcMain.handle('gta:auto',async(event,on:unknown)=>{trusted(event);if(typeof on!=='boolean')throw new Error('Choose on or off.');return topClipper!.set(on);});
      // Raw channel import (Watch streams → Raw videos): every upload of a streamer's raw YouTube channel becomes clips in
      // the Library, in the background next to the live captures (raw-import.ts). It waits while live clips are processed
      // or a Short renders. Downloads use the capture tools' ffmpeg so they come in at up to 1080p.
      if(captures){const lib=captures;rawImport=new RawImport({file:path.join(app.getPath('userData'),'raw-import.json'),
        tools:()=>tools.ensure(),run:runMedia,
        list:(url,signal)=>listChannel(runMedia,python,url,signal),
        // Twitch past broadcasts: only the sound first; the picture is fetched per moment (section).
        section:async(id,from,length,file,signal)=>{const t=await tools.ensure();return twitchSection(runMedia,python,t.ffmpeg,id,from,length,file,signal);},
        download:async(id,directory,signal,source)=>{if(source==='twitch')return twitchAudio(runMedia,python,id,directory,signal);const t=await tools.ensure();return (await new YoutubeDownloader({toolsDirectory:path.dirname(path.dirname(python)),nodeExecutable:process.execPath,ffmpeg:t.ffmpeg}).download(`https://www.youtube.com/watch?v=${id}`,directory,signal,()=>{})).file;},
        library:lib,busy:()=>lib.liveWork()||!!shorts?.busy,
        changed:status=>{if(!window.isDestroyed())window.webContents.send('raw:changed',status);}});
        rawImport.start();}
      ipcMain.handle('raw:status',event=>{trusted(event);return rawImport?.status()??{channels:[]};});
      ipcMain.handle('raw:add',(event,url:unknown,streamer:unknown)=>{trusted(event);if(!rawImport)throw new Error('Raw import is not available.');try{return {ok:true,value:rawImport.add(url,streamer)};}catch(error){return {ok:false,message:error instanceof Error?error.message:'Not added.'};}});
      ipcMain.handle('raw:set',(event,id:unknown,on:unknown)=>{trusted(event);if(typeof id!=='string'||typeof on!=='boolean')throw new Error('Choose a channel.');return rawImport!.set(id,on);});
      ipcMain.handle('raw:remove',(event,id:unknown)=>{trusted(event);if(typeof id!=='string')throw new Error('Choose a channel.');return rawImport!.remove(id);});
      setInterval(()=>{for(const w of captures?.wantedIds()??[]){const session=chats?.list().find(s=>s.source_id===w.id);if(!session||['stopped','error'].includes(session.status))try{chats!.start(w.id,w.channel);}catch{}}releaseUnusedChats();},30000).unref?.();
      chats.onMoment=(id,moment)=>{if(moment.state==='excited')try{captures?.trigger(id,moment.event_at ?? moment.at,moment.reason,true,moment.strong===true,moment.score);}catch{/* Queue limits never interrupt chat. */}};
      const captureCall=async(operation:(service:CaptureService)=>unknown)=>{try{if(!captures)throw new Error('Capture couldn’t open. Report the problem.');const value=await operation(captures);return value===undefined?{ok:true}:{ok:true,value};}catch(error){return {ok:false,message:error instanceof Error?error.message:'Capture didn’t finish. Try again.'};}};
      ipcMain.handle('capture:restore',(event,id:unknown)=>{trusted(event);return captureCall(service=>{if(typeof id!=='string')throw new Error('Choose a clip.');service.restore(id);});});
      ipcMain.handle('capture:annotate',(event,id:unknown,input:unknown)=>{trusted(event);return captureCall(service=>{if(typeof id!=='string')throw new Error('Choose a clip.');service.annotate(id,input);});});
      ipcMain.handle('capture:scan',(event,id:unknown)=>{trusted(event);return captureCall(service=>{if(typeof id!=='string')throw new Error('Choose a clip.');return service.scan(id);});});
      ipcMain.handle('story:save',(event,id:unknown,title:unknown,items:unknown)=>{trusted(event);return captureCall(service=>service.stories.save(id,title,items));});
      ipcMain.handle('story:render',(event,id:unknown)=>{trusted(event);return captureCall(service=>{if(typeof id!=='string')throw new Error('Choose a sequence.');return service.renderStory(id);});});
      ipcMain.handle('story:remove',(event,id:unknown)=>{trusted(event);return captureCall(async service=>{if(typeof id!=='string')throw new Error('Choose a sequence.');const answer=await dialog.showMessageBox(window,{type:'question',message:'Remove this sequence and its joined video?',buttons:['Keep sequence','Remove sequence'],defaultId:0,cancelId:0});if(answer.response===1){if(shorts?.references('story',id))throw new Error('Remove the linked Short project first.');stopPreview(id);await service.stories.remove(id);}});});
      ipcMain.handle('story:export',(event,id:unknown,version:unknown)=>{trusted(event);return captureCall(async service=>{if(typeof id!=='string'||typeof version!=='string')throw new Error('Choose a sequence.');const media=await service.stories.media(id,version),answer=await dialog.showSaveDialog(window,{title:'Save joined video',defaultPath:'sequence.mp4',filters:[{name:'MP4 video',extensions:['mp4']}]});if(!answer.canceled&&answer.filePath)await copyFile(media.file,answer.filePath);});});
      ipcMain.handle('capture:list',event=>{trusted(event);return captures?.snapshot() ?? {tools:tools.state,buffers:[],candidates:[]};});
      ipcMain.handle('capture:start',(event,id:unknown,settings:unknown)=>{trusted(event);return captureCall(service=>{const source=twitchSource(id);chats!.start(source.id,source.channel);return service.start(source.id,source.channel,settings);});});
      ipcMain.handle('capture:stop',(event,id:unknown)=>{trusted(event);return captureCall(service=>{service.stop(twitchSource(id).id);releaseUnusedChats();});});
      ipcMain.handle('capture:moment',(event,id:unknown)=>{trusted(event);return captureCall(service=>service.trigger(twitchSource(id).id));});
      ipcMain.handle('capture:settings',(event,id:unknown,settings:unknown)=>{trusted(event);return captureCall(service=>service.settings(twitchSource(id).id,settings));});
      ipcMain.handle('capture:render',(event,id:unknown,start:unknown,end:unknown)=>{trusted(event);return captureCall(service=>{if(typeof id!=='string')throw new Error('Choose a clip.');stopPreview(id);return service.render(id,start,end);});});
      // One confirmation for the whole list. Clips used by a Short or a saved sequence are skipped, not deleted.
      ipcMain.handle('capture:remove-many',(event,ids:unknown)=>{trusted(event);return captureCall(async service=>{if(!Array.isArray(ids)||!ids.length||ids.length>6000||ids.some(id=>typeof id!=='string'))throw new Error('Choose clips to delete.');const answer=await dialog.showMessageBox(window,{type:'warning',message:`Delete ${ids.length} clip${ids.length===1?'':'s'} for good?`,detail:'Their video files are removed from this computer. This cannot be undone. Clips used by a Short or a sequence are kept.',buttons:['Keep clips',`Delete ${ids.length}`],defaultId:0,cancelId:0});let removed=0,skipped=0;if(answer.response!==1)return {removed,skipped};for(const id of ids as string[]){try{if(shorts?.references('clip',id))throw new Error();stopPreview(id);await service.remove(id);removed++;}catch{skipped++;}}return {removed,skipped};});});
      // Clips folder: show it, open it, choose another one (moves every clip there, checked file by file), or tidy into streamer/game folders.
      ipcMain.handle('capture:storage',event=>{trusted(event);return captureCall(service=>service.storageInfo());});
      ipcMain.handle('capture:storage-open',event=>{trusted(event);return captureCall(async service=>{const error=await shell.openPath(service.storage().root);if(error)throw new Error('That folder could not be opened.');});});
      ipcMain.handle('capture:storage-cancel',event=>{trusted(event);return captureCall(service=>service.cancelMove());});
      ipcMain.handle('capture:storage-move',(event,organise:unknown)=>{trusted(event);return captureCall(async service=>{
        if(shorts?.busy)throw new Error('Wait for the Short that is rendering or uploading to finish.');
        let target=service.storage().root;
        if(organise!==true){const answer=await dialog.showOpenDialog(window,{title:'Choose where to keep your clips',properties:['openDirectory','createDirectory']});if(answer.canceled||!answer.filePaths[0])return {moved:0,canceled:true};target=answer.filePaths[0];}
        return service.moveTo(target);
      });});
      ipcMain.handle('capture:show-file',(event,id:unknown)=>{trusted(event);return captureCall(service=>{if(typeof id!=='string')throw new Error('Choose a clip.');shell.showItemInFolder(service.fileOf(id));});});
      ipcMain.handle('capture:remove',(event,id:unknown)=>{trusted(event);return captureCall(async service=>{if(typeof id!=='string')throw new Error('Choose a clip.');const answer=await dialog.showMessageBox(window,{type:'question',message:'Remove this clip and its edited version?',buttons:['Keep clip','Remove clip'],defaultId:0,cancelId:0});if(answer.response===1){if(shorts?.references('clip',id))throw new Error('Remove the linked Short project first.');stopPreview(id);await service.remove(id);}});});
      ipcMain.handle('capture:export',(event,id:unknown,version:unknown)=>{trusted(event);return captureCall(async service=>{
        if(typeof id!=='string'||typeof version!=='string')throw new Error('Choose a clip.');
        const media=await service.media(id,version),result=await dialog.showSaveDialog(window,{title:'Save clip',defaultPath:'clip.mp4',filters:[{name:'MP4 video',extensions:['mp4']}]});
        if(!result.canceled&&result.filePath)await copyFile(media.file,result.filePath);
      });});
      window.webContents.session.protocol.handle('studio-capture',async request=>{
        try{const url=new URL(request.url),match=/^\/([0-9a-f-]{36})\/(original|poster|[0-9a-f-]{36})$/.exec(url.pathname);
          if(!captures||!['candidate','story'].includes(url.hostname)||!match||url.search||url.hash)throw new Error();
          return mediaResponse(request,await (url.hostname==='story'?captures.stories.media(match[1],match[2]):captures.media(match[1],match[2])),stream=>{const set=previewStreams.get(match[1])??new Set<ReadStream>();set.add(stream);previewStreams.set(match[1],set);stream.once('close',()=>set.delete(stream));});
        }catch{return new Response(null,{status:404});}
      });
      const chatCall = async <T>(operation:()=>T | Promise<T>) => {
        try {return {ok:true as const,value:await operation()};}
        catch {return {ok:false as const,code:'chat_unavailable',message:'The stream/chat connection couldn’t start. Use a saved Twitch channel and keep at most eight chats running. Try again or report the problem.'};}
      };
      ipcMain.handle('chat:settings',(event,id:unknown,value?:unknown)=>{trusted(event);const source=twitchSource(id);return value===undefined?chats!.getSettings(source.id):chats!.setSettings(source.id,value);});
      ipcMain.handle('chat:list',event=>{trusted(event);return chats?.list() ?? [];});
      ipcMain.handle('chat:start',(event,id:unknown)=>{trusted(event);return chatCall(()=>{const source=twitchSource(id);watchlist!.setEnabled(source.id,true);viewingChat=source.id;releaseUnusedChats();chats!.start(source.id,source.channel);return chats!.list();});});
      // The stream open on the Watch page (or none): its chat is kept; leaving it lets the chat go unless capture needs it.
      ipcMain.handle('chat:viewing',(event,id:unknown)=>{trusted(event);try{viewingChat=typeof id==='string'?twitchSource(id).id:null;}catch{viewingChat=null;}releaseUnusedChats();return chats?.list()??[];});
      // Capture needs its chat to notice moments, so pausing chat also switches that stream's capture off (and the card shows it).
      ipcMain.handle('chat:stop',(event,id:unknown)=>{trusted(event);return chatCall(()=>{const source=twitchSource(id);captures?.stop(source.id);chats!.stop(source.id);return chats!.list();});});
      ipcMain.handle('viewer:open',(event,id:unknown,bounds:unknown)=>{trusted(event);return chatCall(async()=>{const source=twitchSource(id);return streamViewer!.open(source.id,source.channel,bounds);});});
      ipcMain.handle('viewer:bounds',(event,bounds:unknown)=>{trusted(event);streamViewer?.resize(bounds);});
      ipcMain.handle('viewer:fullscreen',event=>{trusted(event);return streamViewer?.toggleFullscreen() ?? false;});
      ipcMain.handle('viewer:close',event=>{trusted(event);streamViewer?.close();});
      const viewFile = path.join(app.getPath('userData'),'library-view.json');
      let libraryView: 'list' | 'grid' = 'list';
      try {
        const saved = JSON.parse(await readFile(viewFile,'utf8'));
        if (saved.view === 'grid') libraryView = 'grid';
      } catch { /* First run or unreadable preference uses the default. */ }
      ipcMain.handle('library:get-view',event => { trusted(event); return libraryView; });
      ipcMain.handle('library:set-view',(event,value: unknown) => {
        trusted(event);
        if (value !== 'list' && value !== 'grid') return false;
        try {
          // Tiny preference write completes before acknowledging the action,
          // including when the user immediately closes the window afterwards.
          writeFileSync(viewFile + '.tmp',JSON.stringify({view:value}),{mode:0o600});
          renameSync(viewFile + '.tmp',viewFile);
          libraryView = value;
          return true;
        } catch { return false; }
      });
      const thumbnailCache = new Map<string,string | null>();
      let thumbnailQueue = Promise.resolve();
      let thumbnailPending = 0;
      ipcMain.handle('library:thumbnail', async (event,id: unknown) => {
        trusted(event);
        if (typeof id !== 'string' || !library || thumbnailPending >= 64) return null;
        // Validate managed media even on cache hits; removed assets stay unavailable.
        let file: string;
        try { file = (await library.media(id)).file; } catch { return null; }
        if (thumbnailCache.has(id)) {
          const cached = thumbnailCache.get(id)!;
          thumbnailCache.delete(id); thumbnailCache.set(id,cached);
          return cached;
        }
        if (thumbnailPending >= 64) return null;
        thumbnailPending++;
        const work = thumbnailQueue.then(async () => {
          try {
            const image = await nativeImage.createThumbnailFromPath(file,{width:320,height:180});
            if (image.isEmpty()) return null;
            const size = image.getSize();
            const scale = Math.min(1,320 / size.width,180 / size.height);
            const jpeg = image.resize({width:Math.max(1,Math.round(size.width*scale)),height:Math.max(1,Math.round(size.height*scale))}).toJPEG(75);
            if (jpeg.length > 128 * 1024) return null;
            // Recheck availability after asynchronous shell decoding.
            await library!.media(id);
            return 'data:image/jpeg;base64,' + jpeg.toString('base64');
          } catch { return null; }
        });
        thumbnailQueue = work.then(() => {},() => {});
        try {
          const result = await work;
          thumbnailCache.set(id,result);
          if (thumbnailCache.size > 64) thumbnailCache.delete(thumbnailCache.keys().next().value!);
          return result;
        } finally { thumbnailPending--; }
      });
      ipcMain.handle("library:choose", async (event) => {
        trusted(event);
        const result = await dialog.showOpenDialog(window, {
          title: "Choose your recording",
          properties: ["openFile"],
          filters: [
            {
              name: "Video recordings",
              extensions: ["mp4", "m4v", "mov", "mkv", "webm"],
            },
          ],
        });
        if (result.canceled || !result.filePaths[0])
          return { ok: true, value: null };
        return libraryCall((value) => value.select(result.filePaths[0]));
      });
      ipcMain.handle("library:import", (event, input: unknown) => {
        trusted(event);
        return libraryCall((value) => value.start(input));
      });
      ipcMain.handle('library:link', (event,input: unknown) => { trusted(event); return libraryCall(value => value.startLink(input)); });
      ipcMain.handle("library:cancel", (event) => {
        trusted(event);
        return libraryCall(async (value) => {
          await value.cancel();
          return value.snapshot();
        });
      });
      ipcMain.handle("library:remove", async (event, id: unknown) => {
        trusted(event);
        if (typeof id !== "string") return libraryFailure(null);
        if(shorts?.references('video',id))return {ok:false,code:'in_use',message:'Remove the linked Short project first.'};
        const response = await dialog.showMessageBox(window, {
          type: "question",
          title: "Remove local copy?",
          message: "Remove this recording from your library?",
          detail:
            "Only the app’s copy is removed. Your original recording is never deleted.",
          buttons: ["Keep recording", "Remove local copy"],
          defaultId: 0,
          cancelId: 0,
        });
        return response.response === 1
          ? libraryCall(async (value) => {
              await value.remove(id);
              return value.snapshot();
            })
          : libraryCall((value) => value.snapshot());
      });
      window.webContents.session.protocol.handle(
        "studio-media",
        async (request) => {
          try {
            const url = new URL(request.url);
            if (
              !library ||
              url.hostname !== "library" ||
              !/^\/[0-9a-f-]{36}$/.test(url.pathname) ||
              url.search ||
              url.hash
            )
              return new Response(null, { status: 404 });
            const id = url.pathname.slice(1);
            const media = await library.media(id);
            return mediaResponse(request, media, (stream) => {
              const streams = previewStreams.get(id) ?? new Set<ReadStream>();
              streams.add(stream);
              previewStreams.set(id, streams);
              stream.once("close", () => {
                streams.delete(stream);
                if (!streams.size && previewStreams.get(id) === streams)
                  previewStreams.delete(id);
              });
            });
          } catch {
            return new Response(null, { status: 404 });
          }
        },
      );
      // Before the window closes (or restarts to update), the editor is asked to save what it has not saved yet and
      // must answer. If something cannot be saved, the owner chooses: go back, or close without it.
      const flushEditors=()=>new Promise<{ok:boolean;message?:string}>(resolve=>{
        if(window.isDestroyed()||window.webContents.isDestroyed()||window.webContents.isLoading()){resolve({ok:true});return;}
        const timer=setTimeout(()=>{ipcMain.removeListener('app:flushed',answer);resolve({ok:false,message:'The editor did not answer in time.'});},15000);
        const answer=(event:Electron.IpcMainEvent,result:unknown)=>{if(event.sender!==window.webContents)return;clearTimeout(timer);ipcMain.removeListener('app:flushed',answer);const r=result as {ok?:unknown;message?:unknown};resolve({ok:r?.ok===true,message:typeof r?.message==='string'?r.message.slice(0,300):undefined});};
        ipcMain.on('app:flushed',answer);window.webContents.send('app:flush');
      });
      const saveBeforeLeaving=async(action:string)=>{const result=await flushEditors();if(result.ok)return true;
        // Why the warning came up (the reason names a Short's title, which the log reduces to quoted text).
        activity.event('app','unsaved-warning',{action,reason:result.message??'unknown'},'warn');const choice=await dialog.showMessageBox(window,{type:'warning',message:'Your last edit could not be saved.',detail:`${result.message??'Unknown reason.'}\n\nGo back to fix it, or ${action} without that edit.`,buttons:['Go back',`${action[0].toUpperCase()}${action.slice(1)} anyway`],defaultId:0,cancelId:0});return choice.response===1;};
      saveBeforeLeavingRef=saveBeforeLeaving;
      let closePrompt = false;
      window.on("close", (event) => {
        if(!flushedForClose&&!(library?.busy && !closing)){
          event.preventDefault();if(flushing)return;flushing=true;
          void saveBeforeLeaving('close').then(leave=>{flushing=false;if(leave){flushedForClose=true;if(!window.isDestroyed())window.close();}});
          return;
        }
        if (library?.busy && !closing) {
          event.preventDefault();
          if (closePrompt) return;
          closePrompt = true;
          void dialog
            .showMessageBox(window, {
              type: "question",
              title: "Import in progress",
              message: "Cancel the import and close the studio?",
              detail: "Your original recording will be unchanged.",
              buttons: ["Keep importing", "Cancel import and close"],
              defaultId: 0,
              cancelId: 0,
            })
            .then(async (result) => {
              if (result.response === 1) {
                await library?.cancel();
                window.close();
              }
            })
            .finally(() => {
              closePrompt = false;
            });
        }
      });
      autoUpdater.logger = null;
      autoUpdater.autoDownload = true;
      autoUpdater.autoInstallOnAppQuit = false;
      autoUpdater.autoRunAppAfterInstall = true;
      autoUpdater.allowPrerelease = false;
      autoUpdater.allowDowngrade = false;
      autoUpdater.disableWebInstaller = true;
      autoUpdater.disableDifferentialDownload = true;
      updates = new UpdateService(autoUpdater, app.getVersion(), (state) => {
        if (!window.isDestroyed() && !window.webContents.isDestroyed())
          window.webContents.send("updates:status", state);
      });
      const access = new UpdateAccess(app.getPath("userData"), safeStorage);
      const configure = (token: string) => {
        autoUpdater.setFeedURL({
          provider: "github",
          owner: UPDATE_OWNER,
          repo: UPDATE_REPOSITORY,
          private: true,
          token,
        });
        updates!.enable();
      };
      // Update notes from the private release page (same read-only access as the updater). Cached for 10 minutes.
      let notesCache: { at: number; value: { version: string; date: string; notes: string }[] } | undefined;
      ipcMain.handle("updates:notes", async (event) => {
        trusted(event);
        try {
          if (notesCache && Date.now() - notesCache.at < 600000) return { ok: true, value: notesCache.value };
          const token = await access.load();
          if (!token) return { ok: true, value: [] };
          const out: { version: string; date: string; notes: string }[] = [];
          for (let page = 1; page <= 3; page++) {
            const response = await fetch(`https://api.github.com/repos/${UPDATE_OWNER}/${UPDATE_REPOSITORY}/releases?per_page=100&page=${page}`, { redirect: "error", signal: AbortSignal.timeout(15000), headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" } });
            if (!response.ok) break;
            const list = (await response.json()) as { tag_name?: unknown; body?: unknown; published_at?: unknown; draft?: unknown; prerelease?: unknown }[];
            for (const r of Array.isArray(list) ? list : []) {
              const version = typeof r.tag_name === "string" ? r.tag_name.replace(/^v/, "") : "";
              if (r.draft || r.prerelease || !/^\d+\.\d+\.\d+$/.test(version)) continue;
              out.push({ version, date: typeof r.published_at === "string" ? r.published_at : "", notes: typeof r.body === "string" ? r.body.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, 20000) : "" });
            }
            if (!Array.isArray(list) || list.length < 100) break;
          }
          notesCache = { at: Date.now(), value: out };
          return { ok: true, value: out };
        } catch { return { ok: true, value: [] }; }
      });
      ipcMain.handle("updates:status", (event) => {
        trusted(event);
        return updates!.snapshot();
      });
      ipcMain.handle("updates:check", async (event) => {
        trusted(event);
        await updates!.check();
        return updates!.snapshot();
      });
      ipcMain.handle("updates:help", async (event) => {
        trusted(event);
        await shell.openExternal(TOKEN_HELP_URL);
      });
      ipcMain.handle("updates:connect", async (event, input: unknown) => {
        trusted(event);
        try {
          const token = await verifyPrivateAccess(input);
          await access.save(token);
          configure(token);
          return { connected: true };
        } catch {
          return {
            connected: false,
            message:
              "Couldn’t connect. Check that the token has Contents: read access to shorts-factory, then try again.",
          };
        }
      });
      ipcMain.handle("updates:disconnect", async (event) => {
        trusted(event);
        updates!.disconnect();
        await access.remove();
        return updates!.snapshot();
      });
      ipcMain.handle("updates:install", async (event) => {
        trusted(event);
        if (updates!.snapshot().phase !== "ready") return false;
        if (library?.busy) {
          await dialog.showMessageBox(window, {
            type: "info",
            message:
              "Finish or cancel your import before restarting to update.",
          });
          return false;
        }
        const response = await dialog.showMessageBox(window, {
          type: "question",
          title: "Update Shorts Factory",
          message: "Restart now to install the update?",
          detail:
            "Your studio will close and reopen. Choose Later if you’re not ready.",
          buttons: ["Later", "Restart and update"],
          defaultId: 0,
          cancelId: 0,
        });
        if(response.response===1&&!await saveBeforeLeaving('restart'))return false;
        if(response.response===1){flushedForClose=true;shorts?.close();compilations?.close();rawImport?.close();captures?.close();}
        return response.response === 1 && !library?.busy
          ? updates!.install()
          : false;
      });
      updates.start();
      const storedAccess = await access.load();
      if (storedAccess) configure(storedAccess);
      ipcMain.handle("studio:retry", async (event) => {
        trusted(event);
        await startEngine();
      });
      ipcMain.handle('feedback:submit',async(event,input:unknown)=>{
        trusted(event);const report=createReport(input);let saved=false,copied=false;
        try{await mkdir(reportsDirectory(),{recursive:true});await writeFile(path.join(reportsDirectory(),`${report.created_at.replace(/[:.]/g,'-')}-${report.report_id}.json`),JSON.stringify(report,null,2),{flag:'wx',mode:0o600});saved=true;}catch{}
        try{clipboard.writeText(feedbackMessage(report));copied=true;}catch{}
        return {saved,copied};
      });
      ipcMain.handle("report:copy", async (event, input: unknown) => {
        trusted(event);
        clipboard.writeText(
          "Shorts Factory problem report\n\n" +
            JSON.stringify(createReport(input), null, 2),
        );
        return true;
      });
      ipcMain.handle("report:open-folder", async (event) => {
        trusted(event);
        await mkdir(reportsDirectory(), { recursive: true });
        return (await shell.openPath(reportsDirectory())) === "";
      });
      ipcMain.handle("report:save", async (event, input: unknown) => {
        trusted(event);
        const report = createReport(input);
        await mkdir(reportsDirectory(), { recursive: true });
        const file = path.join(
          reportsDirectory(),
          `${report.created_at.replace(/[:.]/g, "-")}-${report.report_id}.json`,
        );
        try {
          await writeFile(file, JSON.stringify(report, null, 2), {
            flag: "wx",
            mode: 0o600,
          });
          return { saved: true, report_id: report.report_id };
        } catch {
          return { saved: false };
        }
      });
      // Older clips catch up with the newest version before the studio opens, on the start-up screen.
      // "Open now" stops it: a move in progress is undone safely and the rest runs on a later start.
      const needed=captures?.upkeepNeeded();
      if(captures&&needed&&(needed.folders||needed.scans)){
        await loading();
        const send=(step:object)=>{if(!window.isDestroyed())window.webContents.send('startup:progress',step);};
        ipcMain.handle('startup:skip',event=>{trusted(event);captures?.stopUpkeep();});
        send({heading:'Updating your clips…',message:'Getting started…',done:0,total:1});
        try{const result=await captures.upkeep(step=>send({heading:'Updating your clips…',...step}));if(result.errors.length){send({heading:'Updating your clips…',message:`${result.errors[0]} The rest is tried again next start.`,done:1,total:1});await new Promise(r=>setTimeout(r,2500));}}catch{}
        ipcMain.removeHandler('startup:skip');
      }
      // Talking Shorts not uploaded yet get the streamer-on-top layout once; the rendered ones render again for Review renders.
      shorts?.upgradeMusic();
      void (async()=>{try{const again=[...new Set([...(shorts?.resumable()??[]),...(await shorts?.upgradeFacecam()??[]),...(await shorts?.upgradeTalking()??[]),...(await shorts?.upgradeSync()??[])])];for(const id of again){try{shorts!.queueRender(id);}catch(error){shorts?.note(id,`Not rendered yet: ${error instanceof Error?error.message:'the render did not start.'}`);}}}catch{}})();
      // Sorting by the owner's rules (needs the Shorts loaded, so clips in a Short are never binned).
      captures?.adoptGames();
      captures?.restoreDismissedPriority();
      captures?.renameStreamers();shorts?.renameStreamers();
      void captures?.reanalyse().catch(()=>{}).then(()=>captures?.checkVideos(()=>!!shorts?.busy)).catch(()=>{});
      captures?.sortAll();
      // Clips in the bin for a week are deleted now and once a day.
      void captures?.emptyBin().catch(()=>{});setInterval(()=>void captures?.emptyBin().catch(()=>{}),24*3600e3).unref?.();
      // Captures that were on before the restart (or update) are switched on again, live or waiting for the stream.
      for(const w of captures?.rememberedOn()??[]){try{const source=twitchSource(w.id);chats!.start(source.id,source.channel);await captures!.start(source.id,source.channel);}catch{}}
      topClipper?.begin();
      await startEngine();
    })
    .catch(() => {
      app.quit();
    });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (library?.busy && !closing) {
      event.preventDefault();
      void library.cancel().finally(() => app.quit());
      return;
    }
    // Quit asked for directly (not by closing the window): save the editor first, then quit again.
    if(!flushedForClose&&saveBeforeLeavingRef&&window&&!window.isDestroyed()){
      event.preventDefault();if(flushing)return;flushing=true;
      void saveBeforeLeavingRef('close').then(leave=>{flushing=false;if(leave){flushedForClose=true;app.quit();}});
      return;
    }
    // Shut everything down once, however many times quit is asked.
    if(cleanedUp)return;cleanedUp=true;
    updates?.stop();
    shorts?.close();
    compilations?.close();
    writer?.close();
    rawImport?.close();
    captures?.close();
    closing = true;
    generation++;
    child?.kill();
    for (const id of previewStreams.keys()) stopPreview(id);
    library?.close();
    watchlist?.close();
    streamViewer?.close();
    chats?.close();
  });
}
