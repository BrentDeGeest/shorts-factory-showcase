// Guest colours and splitting a line where two people talk. Synthetic lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitLine, captionFrames, speakerColours } from '../packages/contracts/src/captions.js';
import { subtitleLines, captionAss, verticalFilter } from '../desktop/shorts-format.js';
import { shortSettings } from '../desktop/shorts-format.js';

const timed={start:10,end:13,text:'are you coming yeah I am',words:['are','you','coming','yeah','I','am'].map((t,i)=>({start:10+i*.5,end:10+i*.5+.4,text:t}))};

test('a line is split at the cursor; with word timing the second part starts at its first word',()=>{
  const [a,b]=splitLine(timed,'are you coming'.length)!;
  assert.deepEqual([a.start,a.end,a.text,b.start,b.end,b.text],[10,11.5,'are you coming',11.5,13,'yeah I am']);
  assert.equal(a.words!.length,3);assert.equal(b.words![0].text,'yeah');
  const [c,d]=splitLine({start:0,end:4,text:'one two three four'},'one two'.length)!;assert.ok(c.end>1.5&&c.end<2.5,'shared by text length');assert.equal(d.start,c.end);
  assert.equal(splitLine(timed,0),undefined,'nothing before the cursor');assert.equal(splitLine(timed,timed.text.length),undefined);
});

test('guest lines keep their speaker and are drawn in the guest colour in the video',()=>{
  const lines=subtitleLines([{start:1,end:3,text:'hi chat'},{start:3,end:5,text:'hello there',speaker:1},{start:5,end:7,text:'third voice',speaker:2},{start:7,end:8,text:'bad',speaker:7}],60);
  assert.deepEqual(lines.map(l=>l.speaker),[undefined,1,2,undefined],'only guest 1 and 2 are kept');
  const frames=captionFrames(lines,{start:0,end:60},76);assert.deepEqual(frames.map(f=>f.speaker),[undefined,1,2,undefined]);
  const settings=shortSettings({start:0,end:60,layout:'fit',crop_x:.5,watermark:'',captions_on:true,font_size:76,caption_y:.7,platform:'youtube'},60);
  const ass=captionAss(settings,lines);
  assert.match(ass,/\{\c&H4DD8FF&\}hello there/);assert.match(ass,/\{\c&HFFD37F&\}third voice/);assert.match(ass,/,,hi chat/);
  assert.equal(speakerColours[1],'#FFD84D');
});

test('burned-in text leaves out colour emoji (they render as outlines) but keeps text faces; cut errors say what is wrong',()=>{
  const settings=shortSettings({start:0,end:60,layout:'fit',crop_x:.5,watermark:'',captions_on:true,font_size:76,caption_y:.7,platform:'youtube'},60);
  const ass=captionAss(settings,[{start:1,end:3,text:'so good 😀👍🏽 :D'}]);
  assert.match(ass,/,,so good :D/);assert.doesNotMatch(ass,/\p{Extended_Pictographic}/u);
  assert.throws(()=>shortSettings({...settings,end:500},60),/inside the video \(0–60 s\).*now 0–500 s/);
});

test('layouts: big gameplay zooms the game; talking clips get game on top and a half-size facecam below',async()=>{
  const { autoLayout }=await import('../desktop/shorts-service.js');
  const base=shortSettings({start:0,end:60,layout:'big',crop_x:.5,watermark:'',captions_on:true,font_size:76,caption_y:.78,platform:'youtube'},60);
  assert.match(verticalFilter(base),/scale=-2:1100,crop=1080:1100:\(in_w-out_w\)\*0\.5:0\[front\];\[back\]\[front\]overlay=0:410/);
  const talk=shortSettings({...base,layout:'stack',cam_share:.5,cam_below:true,caption_y:.5,cam_x:.7,cam_y:0,cam_w:.3,cam_h:.3},60);
  assert.match(verticalFilter(talk),/scale=1080:960:force_original_aspect_ratio=increase,crop=1080:960\[top\];\[game\]scale=-2:960/);assert.match(verticalFilter(talk),/\[bottom\]\[top\]vstack/);
  assert.throws(()=>shortSettings({...talk,cam_share:.9},60),/between 25% and 55%/);
  const look={cam_x:.7,cam_w:.3};
  assert.deepEqual(autoLayout('story',look),{layout:'stack',cam_share:.5,cam_below:false,caption_y:.66,cam_chat:false,crop_x:0.115});
  assert.deepEqual(autoLayout('story',look,{count:30,hype:false}),{layout:'stack',cam_share:.5,cam_below:false,caption_y:.66,cam_chat:true,crop_x:0.115},'chat saved: it runs beside the gameplay');
  const { talkLayout }=await import('../desktop/shorts-service.js');
  assert.ok(Math.abs(talkLayout(undefined,{cam_x:0,cam_w:.227}).crop_x!-.687)<.01,'webcam bottom-left: the gameplay starts right of it');
  assert.deepEqual(autoLayout('story',{}),{layout:'fit'},'facecam area not found: the whole picture, never zoomed gameplay that cuts the streamer off');
  // Chat beside the streamer: the face 700 px wide next to a 380 px chat strip, the gameplay full width.
  const withChat=verticalFilter({...talk,cam_below:false,cam_chat:true},'captions.ass',1);
  assert.match(withChat,/scale=700:960:force_original_aspect_ratio=increase,crop=700:960\[face\];\[1:v\]scale=380:960,setsar=1\[chat\];\[face\]\[chat\]hstack\[top\];\[game\]scale=-2:960,crop=1080:960/);
  assert.doesNotMatch(verticalFilter({...talk,cam_chat:true}),/hstack/,'no chat rendered: the streamer full width');
  // Streamer on top: the lime line where the halves meet, the dark gap between streamer and chat.
  assert.match(withChat,/\[top\]\[bottom\]vstack,drawbox=x=0:y=951:w=1080:h=18:color=0x0e0f0c@1:t=fill,drawbox=x=0:y=957:w=1080:h=6:color=0xC9EF7A@1:t=fill,drawbox=x=696:y=0:w=8:h=960/);
  assert.throws(()=>shortSettings({...talk,cam_chat:'yes'},60),/chat runs beside/);
  assert.deepEqual(autoLayout('reaction',look),{layout:'big'});
});

test('facecam: the face that stays in one place becomes the cam area; a moving or missing face does not',async()=>{
  const { camFromFaces }=await import('../desktop/facecam.js');
  // Face boxes found in a real stream's frames (1280×720), the streamer's cam in the bottom-left corner.
  const frames=[[78,539,51],[90,507,59],[82,511,59],[86,516,58],[148,504,41]].map(([x,y,w])=>[{x:x/1280,y:y/720,w:w/1280,h:w/720}]);
  const cam=camFromFaces(frames)!;
  assert.ok(cam.cam_x<.02&&cam.cam_y>.5&&cam.cam_y<.65&&cam.cam_w>.2&&cam.cam_w<.3&&cam.cam_y+cam.cam_h<=1,JSON.stringify(cam));
  assert.equal(camFromFaces([[],[],[],[],[],frames[0]]),undefined,'one face in six frames is not a facecam');
  assert.equal(camFromFaces([.1,.5,.8,.3,.6].map(x=>[{x,y:x/2,w:.04,h:.07}])),undefined,'a face moving around (a game character) is not a facecam');
});
