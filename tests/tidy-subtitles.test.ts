// Tidying subtitle text: capitals and punctuation change, words and timing never do. Synthetic lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tidyRules, applyTidy, withTokens, textFace, punctuateFrom, addFaces } from '../packages/contracts/src/captions.js';
import { tidyMessages } from '../desktop/title-writer.js';
import type { SubtitleLine } from '../packages/contracts/src/shorts.js';

const timed=(start:number,text:string):SubtitleLine=>{const words=text.split(' ').map((t,i)=>({start:start+i*.3,end:start+i*.3+.25,text:t,...(t==='rath'?{p:.2}:{})}));return {start,end:words.at(-1)!.end,text,words};};

test('rules: sentence starts, I, and names get capitals; nothing else changes',()=>{
  const lines=[timed(0,'so i went to stormwind and then'),timed(2,'sodapoppin said the Holy Wrath thing. it was'),timed(4,"crazy i'm telling you")];
  const out=tidyRules(lines,['sodapoppin','World of Warcraft']);
  assert.deepEqual(out.map(l=>l.text),['So I went to stormwind and then','Sodapoppin said the Holy Wrath thing. It was',"crazy I'm telling you"]);
  out.forEach((l,i)=>assert.deepEqual(l.words!.map(w=>[w.start,w.end]),lines[i].words!.map(w=>[w.start,w.end]),'timing kept'));
  assert.equal(tidyRules([timed(0,'we went to Stormwind'),timed(2,'it is near Stormwind, and'),timed(4,'stormwind is big')])[2].text,'Stormwind is big','a name the recogniser capitalised mid-sentence is capitalised everywhere');
});

test('rewritten lines are used only when the words are the same; a face is added after the last word',()=>{
  const lines=[timed(0,'holy rath is so good chat'),timed(2,'and then he plays the talent')];
  const out=applyTidy(lines,['Holy rath is so good, chat! :D','And then he plays the BEST talent.']);
  assert.equal(out[0].text,'Holy rath is so good, chat! :D');
  assert.equal(out[0].words!.length,7);assert.deepEqual(out[0].words!.at(-1),{start:out[0].words![5].end,end:out[0].words![5].end,text:':D'});
  assert.equal(out[0].words![1].p,.2,'doubtful word stays doubtful when only its capital/punctuation changed');
  assert.equal(out[1],lines[1],'a word was added, so the line is left alone');
  assert.equal(withTokens(lines[1],[':)','and','then','he','plays','the','talent']),undefined,'faces only at the end');
  assert.equal(applyTidy([timed(0,'gg')],['GG :) :D'])[0].text,'GG :)','one face at most');
  for(const f of [':)','>:)',':D','xD',';)',':(',':P','<3',':O'])assert.ok(textFace.test(f),f);
  assert.ok(!textFace.test('D:'.repeat(3)));
});

test('the request to the writer forbids changing words; faces never come from it',()=>{
  const m=tidyMessages('okay oh I think I did holy shit',{streamer:'guzu',game:'World of Warcraft'});
  assert.match(m[0].content,/Keep every word exactly/);assert.match(m[0].content,/Do not add faces or emoji/);assert.match(m[0].content,/World of Warcraft/);
  assert.match(m[1].content,/Transcript:\nokay oh I think I did holy shit\n/);
});

test('punctuation from the whole passage lands on the right lines; words the writer changed keep their original form',()=>{
  const lines=[timed(0,'okay oh okay great i guess this guys'),timed(3,'in charge now did i just deliver him a bomb'),timed(6,'i think i did holy shit')];
  const out=punctuateFrom(lines,"Okay, oh, okay. Great. I guess this guy is in charge now. Did I just deliver him a bomb? I think I did. Holy shit! :D");
  assert.deepEqual(out.map(l=>l.text),['Okay, oh, okay. Great. I guess this guys','in charge now. Did I just deliver him a bomb?','I think I did. Holy shit!']);
  out.forEach((l,i)=>assert.deepEqual(l.words!.map(w=>[w.start,w.end]),lines[i].words!.map(w=>[w.start,w.end])));
  assert.deepEqual(punctuateFrom(lines,'something else entirely').map(l=>l.text),lines.map(l=>l.text),'nothing matching, nothing changed');
});

test('faces come from what was said, at most one line in three and never twice in a row',()=>{
  const lines=['I think I did. Holy shit!','haha that was great','he died so bad','let us move on','we are fine','still fine'].map((t,i)=>timed(i*3,t));
  const out=addFaces(lines).map(l=>l.text);
  assert.equal(out[0],'I think I did. Holy shit! :O');assert.equal(out[1],'haha that was great','not twice in a row');
  assert.equal(out[2],'he died so bad :(');assert.equal(out.filter(t=>/ (:O|xD|:D|:\(|>:\)|:\))$/.test(t)).length,2);
  assert.deepEqual(addFaces([timed(0,'nothing happening here')]).map(l=>l.text),['nothing happening here']);
});

test('a word that starts a line is not taken for a name',()=>{
  const lines=['maybe we go','Maybe later then','then we see','Then it was','that is fine','That would be cool'].map((t,i)=>timed(i*2,t));
  assert.deepEqual(tidyRules(lines).map(l=>l.text),['Maybe we go','Maybe later then','then we see','Then it was','that is fine','That would be cool']);
});
