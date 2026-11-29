import { twitchExternalUrl, twitchPlayerOrigin } from './player-policy.js';
import { WebContentsView, shell, type BrowserWindow } from 'electron';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { safeBounds } from './viewer-bounds.js';

export class StreamViewer {
  private view?:WebContentsView;
  private server?:Server;
  private generation=0;
  sourceId?:string;
  private fullscreen=false;
  private restoreWindowFullscreen=false;
  private lastBounds?:Electron.Rectangle;
  private lastExternal=0;
  constructor(private window:BrowserWindow) {
    window.on('resize',()=>{if(this.fullscreen)this.fillWindow();});
    window.webContents.on('before-input-event',(event,input)=>{if(input.key === 'Escape' && this.fullscreen){event.preventDefault();this.exitFullscreen();}});
  }
  private fillWindow() {const [width,height]=this.window.getContentSize();this.view?.setBounds({x:0,y:0,width,height});}
  private enterFullscreen() {
    if(!this.view || this.fullscreen)return;
    this.fullscreen=true;this.window.setFullScreen(true);this.fillWindow();
  }
  private exitFullscreen() {
    if(!this.fullscreen)return;
    this.fullscreen=false;
    if(!this.window.isDestroyed())this.window.setFullScreen(this.restoreWindowFullscreen);
    if(this.view && !this.window.isDestroyed() && !this.view.webContents.isDestroyed() && this.lastBounds)this.view.setBounds(this.lastBounds);
    if(this.view && !this.view.webContents.isDestroyed())void this.view.webContents.executeJavaScript('if(document.fullscreenElement)document.exitFullscreen().catch(()=>{})').catch(()=>{});
  }
  toggleFullscreen() {if(this.fullscreen)this.exitFullscreen();else this.enterFullscreen();return this.fullscreen;}

  async open(id:string,channel:string,input:unknown) {
    if(!/^[a-z0-9_]{1,25}$/.test(channel))throw new Error('Invalid channel');
    const [width,height]=this.window.getContentSize();const bounds=safeBounds(input,{width,height});
    if(!bounds || bounds.width<400 || bounds.height<300)throw new Error('Make the player area larger to view this stream.');
    this.close();this.restoreWindowFullscreen=this.window.isFullScreen();const generation=++this.generation;
    const route=`/viewer/${randomUUID()}`,nonce=randomUUID();
    const player=new URL('https://player.twitch.tv/');
    player.search=new URLSearchParams({channel,parent:'localhost',autoplay:'false',muted:'true'}).toString();
    const server=createServer((request,response)=>{
      if(request.method !== 'GET' || request.url !== route){response.writeHead(404);response.end();return;}
      response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':`default-src 'none'; style-src 'nonce-${nonce}'; frame-src https://player.twitch.tv; frame-ancestors 'none'; base-uri 'none'`,'Referrer-Policy':'strict-origin-when-cross-origin'});
      response.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style nonce="${nonce}">html,body,iframe{margin:0;width:100%;height:100%;border:0;background:#111}</style></head><body><iframe src="${player.href.replace(/&/g,'&amp;')}" title="Twitch stream" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen></iframe></body></html>`);
    });
    this.server=server;
    await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve());});
    if(generation !== this.generation){server.close();return false;}
    const address=server.address();if(!address || typeof address === 'string')throw new Error('Viewer unavailable');
    const url=`http://localhost:${address.port}${route}`;
    const view=new WebContentsView({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,partition:'stream-viewer',backgroundThrottling:true}});
    this.view=view;this.sourceId=id;
    const contents=view.webContents;
    let lastInput=0;
    contents.on('before-mouse-event',()=>{lastInput=Date.now();});
    contents.on('before-input-event',(event,input)=>{
      lastInput=Date.now();
      if(input.key === 'Escape' && this.fullscreen){event.preventDefault();this.exitFullscreen();}
    });
    const external=(target:string)=>{
      const safe=twitchExternalUrl(target);
      if(safe && Date.now()-lastInput < 2500 && Date.now()-this.lastExternal > 1000){this.lastExternal=Date.now();void shell.openExternal(safe).catch(()=>{});}
    };
    contents.setWindowOpenHandler(details=>{if(!details.postBody)external(details.url);return {action:'deny'};});
    contents.on('will-navigate',(event,target)=>{if(target !== url){event.preventDefault();external(target);}});
    contents.on('will-frame-navigate',event=>{
      if(event.isMainFrame)return;
      try {if(new URL(event.url).origin !== 'https://player.twitch.tv'){event.preventDefault();external(event.url);}}catch{event.preventDefault();}
    });
    contents.session.setPermissionRequestHandler((_webContents,permission,callback,details)=>callback(permission === 'fullscreen' && twitchPlayerOrigin(details.requestingUrl)));
    contents.session.setPermissionCheckHandler((_webContents,permission,origin,details)=>permission === 'fullscreen' && twitchPlayerOrigin(details.requestingUrl ?? origin));
    contents.on('enter-html-full-screen',()=>this.enterFullscreen());
    contents.on('leave-html-full-screen',()=>this.exitFullscreen());
    if(!contents.session.listenerCount('will-download'))contents.session.on('will-download',event=>event.preventDefault());
    contents.session.webRequest.onBeforeRequest((details,callback)=>{
      let allowed=details.url === url;
      try {
        const remote=new URL(details.url);
        // Remote content has no app bridge, credentials or file/loopback access.
        allowed ||= remote.protocol === 'https:' && !remote.username && !remote.password && !remote.port &&
          ['twitch.tv','ttvnw.net','jtvnw.net','twitchcdn.net','twitchsvc.net','amazon-adsystem.com','amazonaws.com','cloudfront.net','scorecardresearch.com','googlesyndication.com','doubleclick.net','google.com','gstatic.com'].some(domain=>remote.hostname === domain || remote.hostname.endsWith('.'+domain));
        allowed ||= remote.protocol === 'wss:' && ['twitch.tv','twitchsvc.net'].some(domain=>remote.hostname.endsWith('.'+domain));
      }catch{}
      callback({cancel:!allowed});
    });
    this.window.contentView.addChildView(view);this.lastBounds=bounds;view.setBounds(bounds);
    try {await contents.loadURL(url);return generation === this.generation;}
    catch {if(generation===this.generation)this.close();throw new Error('The Twitch player couldn’t open. Try again or open the stream in your browser.');}
  }
  resize(input:unknown) {
    if(!this.view)return;
    const [width,height]=this.window.getContentSize(),bounds=safeBounds(input,{width,height});
    if(bounds){this.lastBounds=bounds;if(this.fullscreen)this.fillWindow();else this.view.setBounds(bounds);this.view.setVisible(true);}else this.view.setVisible(false);
  }
  close() {
    this.exitFullscreen();this.generation++;this.sourceId=undefined;
    if(this.view){if(!this.window.isDestroyed())this.window.contentView.removeChildView(this.view);if(!this.view.webContents.isDestroyed())this.view.webContents.close();this.view=undefined;}
    this.server?.close();this.server=undefined;
  }
}
