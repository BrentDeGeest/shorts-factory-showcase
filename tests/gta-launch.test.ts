// GTA 6 launch: huge chats still show reaction bursts, gameplay clips get the game on top. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatAnalyser } from '../desktop/chat-analysis.js';
import { autoLayout, gameLayout } from '../desktop/shorts-service.js';
import { verticalFilter, shortSettings, cornerTop } from '../desktop/shorts-format.js';
import type { ChatMessage } from '../packages/contracts/src/chat.js';

const msg=(i:number,at:number,text:string):ChatMessage=>({id:`m${i}`,author:`u${i%40000}`,author_id:`u${i%40000}`,text,at});
const usual=['nice','lol what','W','he is so bad','KEKW','go left','who is that','first time?','lmao','true'];

test('a launch-day chat of 300 messages a second still shows a reaction burst, and its usual W spam alone does not',()=>{
  const start=1_000_000,a=new ChatAnalyser(start);let i=0;
  // Two minutes at 300 messages a second, the usual mix (about a third reacting all the time).
  for(let t=0;t<120000;t+=1000)for(let k=0;k<300;k++)a.add(msg(i++,start+t+k*3,usual[(i*7)%usual.length]));
  const calm=a.reading(start+120000);
  assert.notEqual(calm.state,'excited',`usual spam is not a moment (${calm.state}, ${calm.reasons[0]})`);
  assert.notEqual(calm.state,'learning','the busy chat keeps its baseline (messages are not cut off too early)');
  // Then fifteen seconds of everyone reacting at the same pace.
  for(let t=120000;t<135000;t+=1000)for(let k=0;k<300;k++)a.add(msg(i++,start+t+k*3,['💀💀💀','OMEGALUL','ICANT','W','LMFAOOO','no way'][(i*5)%6]));
  const burst=a.reading(start+135000);
  assert.equal(burst.state,'excited',burst.reasons.join(' '));
});

test('GTA 6 gameplay clips: the game on top and bigger, the streamer and the chat below; talking GTA clips keep the streamer on top',()=>{
  const look={cam_x:0,cam_y:.6,cam_w:.23,cam_h:.29};
  const play=autoLayout('reaction',look,{count:40,hype:true},'Grand Theft Auto VI');
  assert.equal(play.layout,'stack');assert.equal(play.cam_below,true);assert.equal(play.cam_share,.4);assert.equal(play.cam_chat,true);
  assert.ok(play.crop_x!>.3,'the game half moves off the stream webcam');
  assert.equal(autoLayout('story',look,{count:40,hype:false},'Grand Theft Auto VI').cam_below,false,'talking: streamer on top');
  assert.equal(autoLayout('reaction',{},{count:40,hype:true},'Grand Theft Auto VI').layout,'big','no facecam found: big gameplay');
  assert.equal(autoLayout('reaction',look,{count:40,hype:true},'World of Warcraft').layout,'chat','other games unchanged');
  const s=shortSettings({start:0,end:30,crop_x:.5,watermark:'',captions_on:true,font_size:76,caption_y:.78,platform:'youtube',...look,...gameLayout({count:40},look)} as never,60);
  const f=verticalFilter(s,'captions.ass',1);
  assert.match(f,/scale=700:768.*\[face\];\[1:v\]scale=380:768.*\[game\]scale=-2:1152,crop=1080:1152.*\[bottom\]\[top\]vstack,drawbox=x=0:y=1143/);
  assert.equal(cornerTop(s),1180,'handles just under the line, on the streamer and chat part');
});
