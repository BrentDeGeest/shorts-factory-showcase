// Twitch chat saved with clips and drawn in Shorts. Synthetic chat lines only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIrc } from '../desktop/chat-analysis.js';
import { savedChat, twitchDownloaderJson } from '../desktop/chat-render.js';
import { verticalFilter, shortSettings } from '../desktop/shorts-format.js';
import { autoLayout } from '../desktop/shorts-service.js';

const line='@badge-info=subscriber/14;badges=subscriber/12,premium/1;color=#FF4500;display-name=ChatterOne;emotes=25:4-8;id=abc-1;room-id=12826;user-id=999 :chatterone!chatterone@chatterone.tmi.twitch.tv PRIVMSG #jokerdtv :lol Kappa no way';

test('a chat line keeps Twitch’s name colour, badges, emotes and channel id; odd tag values are dropped',()=>{
  const m=parseIrc(line)!.message!;
  assert.deepEqual([m.author,m.login,m.color,m.badges,m.emotes,m.room_id,m.text],['ChatterOne','chatterone','#FF4500','subscriber/12,premium/1','25:4-8','12826','lol Kappa no way']);
  const odd=parseIrc(line.replace('color=#FF4500','color=red;x').replace('emotes=25:4-8','emotes=<script>'))!.message!;
  assert.equal(odd.color,undefined);assert.equal(odd.emotes,undefined);
});

test('the saved chat converts to TwitchDownloader’s format with emotes at the right place; switched-off messages are left out',()=>{
  const m=parseIrc(line)!.message!,at=m.at;
  const chat=savedChat('jokerdtv',at-10500,[m,{...m,id:'abc-2',text:'hidden one',emotes:undefined}]);
  assert.equal(chat.messages[0].t,10.5);assert.equal(chat.room_id,'12826');
  const td=twitchDownloaderJson(chat,'Jokerdtv',['abc-2']);
  assert.equal(td.comments.length,1);assert.equal(td.streamer.id,12826);
  const c=td.comments[0];assert.equal(c.content_offset_seconds,10.5);assert.equal(c.message.user_color,'#FF4500');
  assert.deepEqual(c.message.fragments,[{text:'lol ',emoticon:null},{text:'Kappa',emoticon:{emoticon_id:'25'}},{text:' no way',emoticon:null}]);
  assert.deepEqual(c.message.user_badges,[{_id:'subscriber',version:'12'},{_id:'premium',version:'1'}]);
});

test('chat on the right: game 700 px wide next to a 380 px chat strip; chat-reaction clips get it when chat was saved',()=>{
  const s=shortSettings({start:0,end:30,layout:'chat',crop_x:.5,watermark:'',captions_on:true,font_size:76,caption_y:.78,platform:'youtube'},60);
  assert.match(verticalFilter(s,'captions.ass',1),/crop=700:1100:\(in_w-out_w\)\*0\.5:0\[game\];\[1:v\]scale=380:1100,setsar=1\[chat\];\[game\]\[chat\]hstack\[front\]/);
  assert.match(verticalFilter(s),/scale=-2:1100,crop=1080:1100/,'no chat strip: falls back to big gameplay');
  assert.deepEqual(autoLayout('reaction',{},{count:40,hype:true}),{layout:'chat'});
  assert.deepEqual(autoLayout('reaction',{},{count:2,hype:true}),{layout:'big'},'too little chat');
  assert.deepEqual(autoLayout('story',{cam_x:.7,cam_w:.3},{count:40,hype:true}).layout,'stack','talking stays talking');
});
