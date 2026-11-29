/// <reference types="vite/client" />
interface Window {
  shortsFactory?: {
    getShorts():Promise<import('@shorts-factory/contracts/shorts').ShortsSnapshot>;
    createShort(source:import('@shorts-factory/contracts/shorts').ShortSource):Promise<{ok:boolean;value?:string;message?:string}>;
    saveShort(id:string,input:{tags?:string[];title:string;description:string;settings:import('@shorts-factory/contracts/shorts').ShortSettings;captions:import('@shorts-factory/contracts/shorts').SubtitleLine[]}):Promise<{ok:boolean;message?:string}>;
    openShort(id:string):Promise<{ok:boolean;message?:string}>;
    makeShortThumbnail(id:string,input:{time?:number;title?:boolean}):Promise<{ok:boolean;message?:string}>;
    sendShortThumbnail(id:string):Promise<{ok:boolean;message?:string}>;
    getFontData(id:string):Promise<{ok:boolean;message?:string;value?:{family:string;data:string}}>;
    addFont():Promise<{ok:boolean;message?:string;value?:import('@shorts-factory/contracts/fonts').CaptionFont}>;
    setGameFont(id:string,font:string):Promise<{ok:boolean;message?:string;value?:string}>;
    saveWordFixes(text:string,id?:string):Promise<{ok:boolean;message?:string}>;
    saveShortLook(id:string):Promise<{ok:boolean;message?:string;value?:string}>;
    findFacecam(id:string):Promise<{ok:boolean;message?:string;value?:{cam_x:number;cam_y:number;cam_w:number;cam_h:number}}>;
    transcribeShort(id:string):Promise<{ok:boolean;message?:string}>;
    renderShort(id:string):Promise<{ok:boolean;message?:string}>;
    setTheme?(theme:'system'|'light'|'dark'):Promise<{ok:boolean}>;
    getStreamerNames():Promise<{ok:boolean;value?:Record<string,{name:string;own:string;twitch:string}>}>;
    setStreamerName(login:string,name:string):Promise<{ok:boolean;message?:string;value?:string}>;
    setPostingPlan(plan:{on:boolean;per_day:number;from:string;to:string}):Promise<{ok:boolean;message?:string}>;
    setAutoShorts(auto:{on:boolean;min:number;per_day:number}):Promise<{ok:boolean;message?:string}>;
    approveShort(id:string):Promise<{ok:boolean;message?:string}>;
    useShortRender(id:string,file:string,details?:{title?:string;description?:string;tags?:string[]}):Promise<{ok:boolean;value?:{id:string;version:string;hash:string};message?:string}>;
    markShortUploaded(id:string):Promise<{ok:boolean;message?:string}>;
    exportShort(id:string):Promise<{ok:boolean;message?:string}>;
    copyShortDetails(id:string):Promise<{ok:boolean;message?:string}>;
    openShortUpload(id:string):Promise<{ok:boolean;message?:string}>;
    removeShort(id:string):Promise<{ok:boolean;message?:string}>;
    connectYouTube(input:{client_id:string;client_secret:string}):Promise<{ok:boolean;message?:string}>;
    connectMeta?(input:{app_id:string;config_id:string}):Promise<{ok:boolean;message?:string}>;
    cancelMetaConnect?():Promise<void>;
    disconnectMeta?():Promise<{ok:boolean;message?:string}>;
    openMetaSetup?():Promise<{ok:boolean;message?:string}>;
    setMetaPlan?(plan:{on:boolean;facebook:boolean;instagram:boolean}):Promise<{ok:boolean;message?:string}>;
    skipSocial?(id:string):Promise<{ok:boolean;message?:string}>;
    cancelYouTubeConnect():Promise<void>;
    disconnectYouTube():Promise<{ok:boolean;message?:string}>;
    openYouTubeSetup():Promise<{ok:boolean;message?:string}>;
    uploadShort(id:string,visibility:import('@shorts-factory/contracts/shorts').UploadVisibility,publishAt?:string):Promise<{ok:boolean;message?:string}>;
    makeShortPublic(id:string):Promise<{ok:boolean;message?:string}>;
    updateShortOnYouTube(id:string):Promise<{ok:boolean;message?:string}>;
    retireEarlierUpload(id:string,videoId:string):Promise<{ok:boolean;message?:string}>;
    writeShortTitles(id:string):Promise<{ok:boolean;message?:string;value?:string[]}>;
    writeShortDescription(id:string):Promise<{ok:boolean;message?:string;value?:string}>;
    tidyShortSubtitles(id:string,lines:import('@shorts-factory/contracts/shorts').SubtitleLine[],faces:boolean):Promise<{ok:boolean;message?:string;value?:{lines:import('@shorts-factory/contracts/shorts').SubtitleLine[];changed:number;ai:boolean}}>;
    installTitleWriter():Promise<{ok:boolean;message?:string}>;
    aiPrompt():Promise<{ok:boolean;value?:{text:string;custom:boolean};message?:string}>;
    saveAiPrompt(text:string|null):Promise<{ok:boolean;value?:{text:string;custom:boolean};message?:string}>;
    prepareWithAi(target:'claude'|'chatgpt',ids:string[]):Promise<{ok:boolean;value?:{folder:string;count:number;chars:number};message?:string}>;
    applyAiAnswer(text:string):Promise<{ok:boolean;value?:{id:string;title:string;ok:boolean;message:string}[];message?:string}>;
    aiAnswerReady():Promise<{ok:boolean;value?:{ready:boolean;folder?:string;at?:string}}>;
    applyReadyAnswer():Promise<{ok:boolean;value?:{id:string;title:string;ok:boolean;message:string}[];message?:string}>;
    applyAiAnswerFile():Promise<{ok:boolean;value?:{id:string;title:string;ok:boolean;message:string}[];message?:string}>;
    installChatTool():Promise<{ok:boolean;message?:string}>;
    installSpeechPlus():Promise<{ok:boolean;message?:string}>;
    installMusicTool():Promise<{ok:boolean;message?:string}>;
    cancelMusicTool():Promise<{ok:boolean}>;
    cancelSpeechPlus():Promise<{ok:boolean}>;
    cancelChatTool():Promise<{ok:boolean}>;
    clipChat(id:string):Promise<{ok:boolean;value?:{t:number;id:string;name:string;color?:string;text:string}[];message?:string}>;
    restoreClip(id:string):Promise<{ok:boolean;message?:string}>;
    installCaptureTools():Promise<{ok:boolean;message?:string}>;
    cancelTitleWriter():Promise<{ok:boolean;message?:string}>;
    forgetEarlierUpload(id:string,videoId:string):Promise<{ok:boolean;message?:string}>;
    cancelShortUpload(id:string):Promise<{ok:boolean;message?:string}>;
    resolveShortUpload(id:string,arrived:boolean,link?:string):Promise<{ok:boolean;message?:string}>;
    shortVideoLink(id:string,copy:boolean|string):Promise<{ok:boolean;message?:string}>;
    onFlushRequest(callback:()=>Promise<{ok:boolean;message?:string}>):()=>void;
    onShortsChanged(callback:()=>void):()=>void;
    getCompilations():Promise<{ok:boolean;value?:import('@shorts-factory/contracts/compilations').CompilationsSnapshot;message?:string}>;
    createCompilation(kind:import('@shorts-factory/contracts/compilations').CompilationKind,key?:string):Promise<{ok:boolean;value?:string;message?:string}>;
    saveCompilation(id:string,input:{title:string;subtitle?:string;about:string;shorts:string[]}):Promise<{ok:boolean;message?:string}>;
    renderCompilation(id:string):Promise<{ok:boolean;message?:string}>;
    cancelCompilationRender():Promise<{ok:boolean;message?:string}>;
    approveCompilation(id:string):Promise<{ok:boolean;message?:string}>;
    uploadCompilation(id:string,visibility:'unlisted'|'private',publishAt?:string|null):Promise<{ok:boolean;message?:string}>;
    resolveCompilationUpload(id:string,arrived:boolean):Promise<{ok:boolean;message?:string}>;
    removeCompilation(id:string):Promise<{ok:boolean;message?:string}>;
    onCompilationsChanged(callback:()=>void):()=>void;
    submitFeedback(input:unknown):Promise<{saved:boolean;copied:boolean}>;
    getCaptures():Promise<import('@shorts-factory/contracts/capture').CaptureSnapshot>;
    annotateClip(id:string,input:{spread?:boolean;game?:string;title?:string;notes?:string;favorite?:boolean;review?:'new'|'kept'|'dismissed'|'archived';ad_override?:'ad'|'content'|null}):Promise<{ok:boolean;message?:string}>;
    scanClip(id:string):Promise<{ok:boolean;message?:string}>;
    saveStory(id:string|null,title:string,items:import('@shorts-factory/contracts/capture').StoryItem[]):Promise<{ok:boolean;message?:string}>;
    renderStory(id:string):Promise<{ok:boolean;message?:string}>;
    removeStory(id:string):Promise<{ok:boolean;message?:string}>;
    exportStory(id:string,version:string):Promise<{ok:boolean;message?:string}>;
    startCapture(id:string,settings?:import('@shorts-factory/contracts/capture').CaptureSettings):Promise<{ok:boolean;message?:string}>;
    stopCapture(id:string):Promise<{ok:boolean;message?:string}>;
    saveMoment(id:string):Promise<{ok:boolean;message?:string}>;
    setCaptureSettings(id:string,settings:import('@shorts-factory/contracts/capture').CaptureSettings):Promise<{ok:boolean;message?:string}>;
    renderClip(id:string,start:number,end:number):Promise<{ok:boolean;message?:string}>;
    removeClip(id:string):Promise<{ok:boolean;message?:string}>;
    getClipStorage():Promise<{ok:boolean;message?:string;value?:{root:string;missing:boolean;free:number;clips:number;elsewhere:number;is_default:boolean;moving?:{done:number;total:number;message:string}}}>;
    openClipStorage():Promise<{ok:boolean;message?:string}>;
    moveClipStorage(organise?:boolean):Promise<{ok:boolean;message?:string;value?:{moved:number;canceled?:boolean}}>;
    cancelClipStorageMove():Promise<{ok:boolean;message?:string}>;
    showClipFile(id:string):Promise<{ok:boolean;message?:string}>;
    removeClips(ids:string[]):Promise<{ok:boolean;message?:string;value?:{removed:number;skipped:number}}>;
    exportClip(id:string,version:string):Promise<{ok:boolean;message?:string}>;
    onCapturesChanged(callback:()=>void):()=>void;
    saveReport(
      report: unknown,
    ): Promise<{ saved: boolean; report_id?: string }>;
    copyReport(report: unknown): Promise<boolean>;
    openReports(): Promise<boolean>;
    retryStartup(): Promise<void>;
    getChatSessions(): Promise<import("@shorts-factory/contracts/chat").ChatSession[]>;
    chatDetection(id:string,value?:import("@shorts-factory/contracts/chat").DetectionSettings): Promise<import("@shorts-factory/contracts/chat").DetectionSettings>;
    startChatAnalysis(id:string): Promise<import("@shorts-factory/contracts/watchlist").WatchResult<import("@shorts-factory/contracts/chat").ChatSession[]>>;
    stopChatAnalysis(id:string): Promise<import("@shorts-factory/contracts/watchlist").WatchResult<import("@shorts-factory/contracts/chat").ChatSession[]>>;
    setChatViewing?(id:string|null): Promise<import("@shorts-factory/contracts/chat").ChatSession[]>;
    openStreamViewer(id:string,bounds:import("@shorts-factory/contracts/chat").ViewerBounds): Promise<import("@shorts-factory/contracts/watchlist").WatchResult<boolean>>;
    resizeStreamViewer(bounds:import("@shorts-factory/contracts/chat").ViewerBounds|null): Promise<void>;
    toggleStreamFullscreen(): Promise<boolean>;
    closeStreamViewer(): Promise<void>;
    onChatChanged(callback:(sessions:import("@shorts-factory/contracts/chat").ChatSession[])=>void):()=>void;
    getWatchStatus(): Promise<Record<string,{live:boolean;game:string;avatar:string}>>;
    getWatchlist(): Promise<import("@shorts-factory/contracts/watchlist").WatchResult<import("@shorts-factory/contracts/watchlist").WatchedStream[]>>;
    twitchCategories():Promise<{ok:boolean;value?:string[];message?:string}>;
    twitchTopStreams(category:string):Promise<{ok:boolean;value?:{login:string;name:string;viewers:number;title:string}[];message?:string}>;
    getRawImport?():Promise<import('../../../desktop/raw-import.js').RawStatus>;
    addRawChannel?(url:string,streamer:string):Promise<{ok:boolean;value?:import('../../../desktop/raw-import.js').RawStatus;message?:string}>;
    setRawChannel?(id:string,on:boolean):Promise<import('../../../desktop/raw-import.js').RawStatus>;
    removeRawChannel?(id:string):Promise<import('../../../desktop/raw-import.js').RawStatus>;
    onRawChanged?(callback:(status:import('../../../desktop/raw-import.js').RawStatus)=>void):()=>void;
    getGtaAuto?():Promise<{on:boolean;checking:boolean;checked_at:string|null;picks:{login:string;name:string;viewers:number;game:string;state:"clipping"|"full"|"stopped"|"failed"}[];locked:string[];priority:string[];priority_live:string[];message:string}>;
    setGtaPriority?(id:string,priority:boolean):Promise<Awaited<ReturnType<NonNullable<NonNullable<Window["shortsFactory"]>["getGtaAuto"]>>>>;
    setGtaLock?(id:string,locked:boolean):Promise<{on:boolean;checking:boolean;checked_at:string|null;picks:{login:string;name:string;viewers:number;game:string;state:"clipping"|"full"|"stopped"|"failed"}[];locked:string[];priority:string[];priority_live:string[];message:string}>;
    setGtaAuto?(on:boolean):Promise<{on:boolean;checking:boolean;checked_at:string|null;picks:{login:string;name:string;viewers:number;game:string;state:"clipping"|"full"|"stopped"|"failed"}[];locked:string[];priority:string[];priority_live:string[];message:string}>;
    onGtaChanged?(callback:(status:{on:boolean;checking:boolean;checked_at:string|null;picks:{login:string;name:string;viewers:number;game:string;state:"clipping"|"full"|"stopped"|"failed"}[];locked:string[];priority:string[];priority_live:string[];message:string})=>void):()=>void;
    addWatchedStream(input:{url:string;name?:string}): Promise<import("@shorts-factory/contracts/watchlist").WatchResult<import("@shorts-factory/contracts/watchlist").WatchedStream[]>>;
    setWatchedStreamEnabled(id:string,enabled:boolean): Promise<import("@shorts-factory/contracts/watchlist").WatchResult<import("@shorts-factory/contracts/watchlist").WatchedStream[]>>;
    removeWatchedStream(id:string): Promise<import("@shorts-factory/contracts/watchlist").WatchResult<import("@shorts-factory/contracts/watchlist").WatchedStream[]>>;
    openWatchedStream(id:string): Promise<import("@shorts-factory/contracts/watchlist").WatchResult<boolean>>;
    getLibrary(): Promise<
      import("@shorts-factory/contracts/library").LibraryResult<
        import("@shorts-factory/contracts/library").LibrarySnapshot
      >
    >;
    getLibraryView(): Promise<"list" | "grid">;
    setLibraryView(view: "list" | "grid"): Promise<boolean>;
    getThumbnail(id: string): Promise<string | null>;
    chooseVideo(): Promise<
      import("@shorts-factory/contracts/library").LibraryResult<
        import("@shorts-factory/contracts/library").VideoSelection | null
      >
    >;
    importVideo(input: {
      selection_id: string;
    }): Promise<
      import("@shorts-factory/contracts/library").LibraryResult<
        import("@shorts-factory/contracts/library").ImportProgress
      >
    >;
    importLink(url: string): Promise<import("@shorts-factory/contracts/library").LibraryResult<import("@shorts-factory/contracts/library").ImportProgress>>;
    cancelImport(): Promise<
      import("@shorts-factory/contracts/library").LibraryResult<
        import("@shorts-factory/contracts/library").LibrarySnapshot
      >
    >;
    removeVideo(
      id: string,
    ): Promise<
      import("@shorts-factory/contracts/library").LibraryResult<
        import("@shorts-factory/contracts/library").LibrarySnapshot
      >
    >;
    onLibraryChanged(callback: () => void): () => void;
    onImportProgress(
      callback: (
        value: import("@shorts-factory/contracts/library").ImportProgress,
      ) => void,
    ): () => void;
    updateNotes():Promise<{ok:boolean;value?:{version:string;date:string;notes:string}[]}>;
    getUpdateStatus(): Promise<
      import("@shorts-factory/contracts/updates").UpdateStatus
    >;
    checkForUpdates(): Promise<
      import("@shorts-factory/contracts/updates").UpdateStatus
    >;
    openUpdateAccessHelp(): Promise<void>;
    connectUpdates(
      token: string,
    ): Promise<{ connected: boolean; message?: string }>;
    disconnectUpdates(): Promise<
      import("@shorts-factory/contracts/updates").UpdateStatus
    >;
    installUpdate(): Promise<boolean>;
    onUpdateStatus(
      callback: (
        state: import("@shorts-factory/contracts/updates").UpdateStatus,
      ) => void,
    ): () => void;
  };
}
