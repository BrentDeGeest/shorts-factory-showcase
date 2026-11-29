// Local stand-in for Google sign-in and YouTube upload, for packaged-app checks only.
// It accepts any test client and stores uploaded bytes in memory. Nothing leaves this PC.
import { createServer } from 'node:http';
export async function fakeYouTube(channel) {
  const state={inits:[],received:Buffer.alloc(0),total:0,video:'vid_123456',thumbnails:[],updates:[],snippet:null,privacy:null};
  const read=request=>new Promise(resolve=>{const parts=[];request.on('data',d=>parts.push(d));request.on('end',()=>resolve(Buffer.concat(parts)));});
  const json=(response,status,value,headers={})=>response.writeHead(status,{'Content-Type':'application/json',...headers}).end(JSON.stringify(value));
  let base='';
  const server=createServer(async(request,response)=>{
    const url=new URL(request.url,'http://127.0.0.1'),data=await read(request);
    if(url.pathname==='/token')return json(response,200,{access_token:'access-1',refresh_token:'refresh-1',expires_in:3600,scope:'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.force-ssl'});
    if(request.headers.authorization!=='Bearer access-1')return json(response,401,{});
    if(url.pathname==='/youtube/v3/channels')return json(response,200,{items:[{id:channel}]});
    // In-place changes (title/description/tags, privacy) are recorded and shown by later reads.
    if(url.pathname==='/youtube/v3/videos'&&request.method==='PUT'){const body=JSON.parse(data.toString());state.updates.push({part:url.searchParams.get('part'),...body});if(body.snippet)state.snippet=body.snippet;if(body.status?.privacyStatus)state.privacy=body.status.privacyStatus;return json(response,200,body);}
    if(url.pathname==='/youtube/v3/videos')return json(response,200,{items:[{id:state.video,status:{privacyStatus:state.privacy??state.inits.at(-1)?.status.privacyStatus,uploadStatus:'uploaded',...(state.inits.at(-1)?.status?.publishAt?{publishAt:state.inits.at(-1).status.publishAt}:{})},processingDetails:{processingStatus:'succeeded'},snippet:{channelId:channel,categoryId:'20',...(state.snippet??state.inits.at(-1)?.snippet??{})}}]});
    if(url.pathname==='/upload/youtube/v3/thumbnails/set'&&request.method==='POST'){state.thumbnails.push({video:url.searchParams.get('videoId'),type:request.headers['content-type'],bytes:data});return json(response,200,{items:[{default:{url:'x'}}]});}
    if(url.pathname==='/upload/youtube/v3/videos'&&request.method==='POST'){state.inits.push(JSON.parse(data.toString()));state.total=Number(request.headers['x-upload-content-length']);state.received=Buffer.alloc(0);return response.writeHead(200,{Location:`${base}/upload/youtube/v3/videos?upload_id=1`}).end();}
    if(url.pathname==='/upload/youtube/v3/videos'&&request.method==='PUT'){
      const m=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(request.headers['content-range']));
      if(m&&Number(m[1])===state.received.length)state.received=Buffer.concat([state.received,data]);
      return state.received.length===state.total?json(response,201,{id:state.video}):response.writeHead(308,state.received.length?{Range:`bytes=0-${state.received.length-1}`}:{}).end();
    }
    response.writeHead(404).end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  base=`http://127.0.0.1:${server.address().port}`;
  return {base,state,close:()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);})};
}
