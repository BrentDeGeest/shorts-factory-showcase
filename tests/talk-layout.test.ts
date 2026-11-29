// Talking Shorts: the streamer on top, chat beside them, applied once at start to Shorts not uploaded yet. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ShortsService } from '../desktop/shorts-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import type { ShortSettings, ShortContext } from '../packages/contracts/src/shorts.js';

const settings:ShortSettings={start:0,end:10,layout:'big',crop_x:.5,watermark:'MyChannel',captions_on:true,font_size:76,caption_y:.78,platform:'youtube'};
const row=(context:ShortContext,patch:object={})=>({id:randomUUID(),source:{kind:'clip',id:randomUUID()},title:'t',description:'',created_at:'2026-11-18T00:00:00Z',updated_at:'2026-11-18T00:00:00Z',duration:20,source_url:'x',settings,captions:[],revision:1,status:'editing',message:'',context,...patch});

test('start-up upgrade: talking Shorts get the streamer on top with chat beside them, once; uploaded, approved and gameplay Shorts are left alone',async()=>{
  const story=row({streamer:'jokerdtv',kind:'story',chat:{count:40,hype:false}},{status:'review',render_version:randomUUID(),render_revision:1}),
    quiet=row({streamer:'jokerdtv',kind:'discussion'}),action=row({streamer:'jokerdtv',kind:'reaction'}),
    uploaded=row({streamer:'jokerdtv',kind:'story'},{status:'uploaded',uploaded_at:'2026-11-18T01:00:00Z'}),approved=row({streamer:'jokerdtv',kind:'story'},{status:'ready'}),
    faceless=row({streamer:'nocam',kind:'story'});
  const directory=await mkdtemp(path.join(tmpdir(),'sf-talk-')),db=new DatabaseSync(path.join(directory,'shorts.sqlite'));
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');for(const r of [story,quiet,action,uploaded,approved,faceless])db.prepare('INSERT INTO projects VALUES (?,?)').run(r.id,JSON.stringify(r));db.close();
  let looks=0;
  const s=new ShortsService({directory,tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){},
    source:async()=>({file:'video.mp4',url:'x',title:'t',duration:20,start:0,end:10,captions:[]}) as never,
    facecam:async o=>{looks++;assert.equal(o.video,'video.mp4');return looks===1?{cam_x:0,cam_y:.59,cam_w:.23,cam_h:.29}:undefined;}});
  try {
    const again=await s.upgradeTalking(),get=(id:string)=>s.snapshot().projects.find(p=>p.id===id)!;
    assert.deepEqual(again,[story.id],'only the rendered one renders again');
    const st=get(story.id).settings;
    assert.equal(st.layout,'stack');assert.equal(st.cam_below,false,'streamer on top');assert.equal(st.cam_chat,true,'chat beside the streamer');assert.equal(st.cam_x,0);
    assert.ok(st.crop_x>.6,'the gameplay half starts right of the stream webcam');
    assert.equal(get(quiet.id).settings.cam_chat,false,'no saved chat: the streamer gets the full width');
    assert.equal(looks,2,'the facecam is looked for once per streamer (jokerdtv, nocam) and remembered');
    assert.equal(get(action.id).settings.layout,'big');assert.equal(get(uploaded.id).settings.layout,'big');assert.equal(get(approved.id).settings.layout,'big');
    assert.equal(get(faceless.id).settings.layout,'big','no face found: left as it was');
    assert.equal(st.caption_y,.66,'subtitles on the gameplay, clear of the streamer and the chat');
    assert.deepEqual(await s.upgradeTalking(),[],'once only: a later change by the owner stays');
  } finally { s.close();await rm(directory,{recursive:true,force:true}); }
});

test('Shorts that got the 0.49.0 talking layout get the subtitles moved down once; a position the owner chose stays',async()=>{
  const talk={...settings,layout:'stack' as const,cam_share:.5,cam_below:false,caption_y:.5,cam_chat:true,cam_x:0,cam_y:.59,cam_w:.23,cam_h:.29};
  const old=row({streamer:'jokerdtv',kind:'story'},{talk_layout:1,settings:talk,status:'review',render_version:randomUUID(),render_revision:1}),
    moved=row({streamer:'jokerdtv',kind:'story'},{talk_layout:1,settings:{...talk,caption_y:.6}});
  const directory=await mkdtemp(path.join(tmpdir(),'sf-talk2-')),db=new DatabaseSync(path.join(directory,'shorts.sqlite'));
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,data TEXT NOT NULL)');for(const r of [old,moved])db.prepare('INSERT INTO projects VALUES (?,?)').run(r.id,JSON.stringify(r));db.close();
  const s=new ShortsService({directory,tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){},source:async()=>({}) as never});
  try {
    assert.deepEqual(await s.upgradeTalking(),[old.id]);
    const get=(id:string)=>s.snapshot().projects.find(p=>p.id===id)!;
    assert.equal(get(old.id).settings.caption_y,.66);assert.equal(get(moved.id).settings.caption_y,.6);
    assert.deepEqual(await s.upgradeTalking(),[]);
  } finally { s.close();await rm(directory,{recursive:true,force:true}); }
});

test('handles sit at the top of the gameplay; every Short gets the channel badge top-left',async()=>{
  const { cornerTop, withBadge, captionAss, verticalFilter }=await import('../desktop/shorts-format.js');
  const talk={...settings,layout:'stack' as const,cam_share:.5,cam_below:false,caption_y:.74,corner_left:'@MyChannel'};
  assert.equal(cornerTop(talk),988,'just under the line between streamer and gameplay');
  assert.equal(cornerTop({...settings,layout:'big'}),434);
  assert.match(captionAss(talk,[]),/Style: CornerL,.*,7,50,50,988,1/);
  assert.match(withBadge(verticalFilter(talk),1),/\[pre\];\[1:v\]scale=64:64\[badge\];\[pre\]\[badge\]overlay=32:32\[outv\]$/);
});

test('facecam: the webcam box’s own borders are found around the face (a wide 16:9 webcam, not a close-up of the face)',async()=>{
  const { camBox, steadyFace }=await import('../desktop/facecam.js');
  const W=640,H=360,n=6,gray=new Uint8Array(W*H*n);
  // Game: a different noisy pattern in every frame. Webcam: a steady box x 0–131, y 144–218 with its own picture.
  for(let k=0;k<n;k++)for(let y=0;y<H;y++)for(let x=0;x<W;x++){const inCam=x<131&&y>=144&&y<218;gray[k*W*H+y*W+x]=inCam?180+((x*7+y*3)%20):((x*13+y*29+k*97)%61)+((x+y+k*40)%3)*10;}
  const face={x:.15,y:.53,w:.021,h:.037};
  const box=camBox(gray,n,W,H,face)!;
  assert.ok(box,'a box is found');
  assert.ok(box.cam_x<.02&&Math.abs(box.cam_y-.4)<.02&&Math.abs(box.cam_x+box.cam_w-.205)<.02&&Math.abs(box.cam_y+box.cam_h-.606)<.02,JSON.stringify(box));
  // A character that stands still in the middle of the game loses to the face near the edge.
  const still=[0,1,2,3,4,5].map(()=>[{x:.48,y:.4,w:.06,h:.1},{x:.08,y:.53,w:.021,h:.037}]);
  assert.ok(steadyFace(still)!.x<.1,'the face near the edge is the streamer');
});

test('a wide webcam in a narrow slot is trimmed around the face, not the middle',async()=>{
  const { verticalFilter, faceCrop }=await import('../desktop/shorts-format.js');
  const base={start:0,end:30,layout:'stack' as const,crop_x:.5,watermark:'',captions_on:false,font_size:76,caption_y:.52,platform:'youtube' as const,cam_x:.006,cam_y:.406,cam_w:.195,cam_h:.194,cam_share:.4,cam_below:true,cam_chat:true};
  assert.equal(faceCrop(base,700,768),'crop=700:768','no face known: the middle, as before');
  const f=faceCrop({...base,cam_face:.2},700,768);
  assert.equal(f,String.raw`crop=700:768:max(0\,min(in_w-out_w\,in_w*0.2000-out_w/2)):(in_h-out_h)/2`);
  assert.ok(verticalFilter({...base,cam_face:.2},'captions.ass',1).includes('force_original_aspect_ratio=increase,'+f),'the render uses the face-centred trim');
});
