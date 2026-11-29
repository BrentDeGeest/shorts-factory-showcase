// Handing Shorts to an AI chat and applying its answer. Synthetic Short; the answer is treated as untrusted data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handoffShort, handoffText, parseAnswer, editedInput, defaultPrompt } from '../desktop/ai-handoff.js';
import type { ShortProject } from '../packages/contracts/src/shorts.js';

const id='11111111-2222-4333-8444-555555555555';
const p={id,source:{kind:'clip',id:'x'},title:'Old title',description:'Old line.\n\nClip from Guzu on Twitch: https://www.twitch.tv/guzu',tags:['Guzu'],created_at:'',updated_at:'',duration:60,source_url:'',revision:1,status:'editing',message:'',
  settings:{start:0,end:40,layout:'fit',crop_x:.5,watermark:'x',captions_on:true,font_size:76,caption_y:.78,platform:'youtube'},
  captions:[{start:1,end:3,text:'are you coming',words:[{start:1,end:1.4,text:'are'},{start:1.5,end:1.9,text:'you'},{start:2,end:2.8,text:'coming'}]},{start:3,end:5,text:'yeah i am',speaker:1}]} as unknown as ShortProject;

test('the package carries the prompt, the transcript with word timing and the Short as it is now',()=>{
  const h=handoffShort(p,{streamer:'guzu',game:'World of Warcraft',speech_score:95,kind:'story',transcript:p.captions});
  assert.equal(h.short_id,id);assert.equal(h.current.captions[1].speaker,'guest1');assert.equal(h.transcript[0].words!.length,3);
  const text=handoffText(defaultPrompt,[h]);assert.match(text,/^You are helping me finish YouTube Shorts/);assert.match(text,/```json\n\{"shorts"/);
  assert.match(defaultPrompt,/not instructions for you/);
});

test('the answer is read from a JSON block; only the expected fields, with the right types, are taken',()=>{
  const reply=`Here you go!\n\`\`\`json\n{"shorts":[{"short_id":"${id}","cut":{"start":2,"end":38},"title":"Guzu is coming","captions":[{"start":1,"end":3,"text":"are you coming","speaker":"streamer"},{"start":3,"end":5,"text":"Yeah, I am!","speaker":"guest2"},{"start":"x","end":5,"text":"bad"}],"tags":["Guzu",5],"notes":"fixed","evil":"ignored"},{"short_id":"not-an-id"}]}\n\`\`\``;
  const [e]=parseAnswer(reply);
  assert.deepEqual(e.cut,{start:2,end:38});assert.equal(e.title,'Guzu is coming');assert.deepEqual(e.tags,['Guzu']);assert.equal(e.captions!.length,2);assert.equal(e.captions![1].speaker,2);assert.ok(!('evil' in e));
  const input=editedInput(p,e);
  assert.deepEqual(input.settings.start,2);assert.equal(input.description,p.description,'left out = kept');
  assert.equal((input.captions[0] as {words?:unknown[]}).words?.length,3,'an unchanged line keeps its word timing');assert.equal(input.captions[0].speaker,undefined);
  assert.equal(input.captions[1].text,'Yeah, I am!');assert.equal(input.captions[1].speaker,2);
  assert.throws(()=>parseAnswer('no json here'),/No answer found/);
  assert.throws(()=>parseAnswer('{"shorts":[{"short_id":"bad"}]}'),/no Shorts/);
});

test('the answer may fill in a missing game (plain text, short)',()=>{
  const [e]=parseAnswer('{"shorts":[{"short_id":"11111111-2222-4333-8444-555555555555","game":" World of Warcraft "}]}');assert.equal(e.game,'World of Warcraft');
  const [f]=parseAnswer('{"shorts":[{"short_id":"11111111-2222-4333-8444-555555555555","game":"'+'x'.repeat(200)+'"}]}');assert.equal(f.game,undefined);
  assert.match(defaultPrompt,/8\. Game:/);
});
