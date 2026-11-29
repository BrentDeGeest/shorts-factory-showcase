import test from 'node:test';
import assert from 'node:assert/strict';
import { captionFrames,frameAt,phraseLines,regroup,retext,wordTimed,captionChars } from '../packages/contracts/src/captions.js';
import { speechSegments,speechLines,envelope } from '../desktop/speech-words.js';
import { captionAss,subtitleLines } from '../desktop/shorts-format.js';
import type { CaptionWord,ShortSettings,SubtitleLine } from '../packages/contracts/src/shorts.js';

const settings:ShortSettings={start:10,end:40,layout:'fit',crop_x:.5,watermark:'MyChannel',captions_on:true,font_size:56,caption_y:.78,platform:'youtube'};
// Synthetic timings: [text, start, end].
const words=(list:[string,number,number][]):CaptionWord[]=>list.map(([text,start,end])=>({text,start,end}));
const spoken=words([['I',12,12.1],['think',12.1,12.4],['the',12.4,12.5],['reward',12.5,13],['is',13,13.1],['fine,',13.1,13.6],['honestly.',13.7,14.3],['Nobody',17.5,17.9],['read',17.9,18.1],['it.',18.1,18.4]]);
const count=(text:string)=>text.split(' ').filter(Boolean).length;

test('one sentence shows at a time: cards end at punctuation or a pause and stay readable',()=>{
  const lines=phraseLines(spoken,captionChars(56));
  assert.deepEqual(lines.map(l=>l.text),['I think the reward is fine, honestly.','Nobody read it.']);
  assert.ok(lines.every(wordTimed));
  // Appears just before its first word, holds after the last word, and is gone before the next sentence 3 s later.
  assert.ok(Math.abs(lines[0].start-11.88)<.001);assert.ok(lines[0].end>=14.3+.8&&lines[0].end<16);assert.ok(Math.abs(lines[1].start-17.38)<.001);
  assert.ok(lines.every(l=>l.end-l.start>=1));
});
// The recogniser often gives no punctuation at all (as on the owner's clip). Timings here are synthetic.
const runOn=(text:string,start:number,pace=.3,pauses:Record<string,number>={})=>{let at=start;return text.split(' ').map(word=>{at+=pauses[word]??0;const w={text:word,start:at,end:at+pace*.9};at+=pace;return w;});};
test('unpunctuated speech: no lone words, no card over two lines, splits at pauses and joining words',()=>{
  const talk=runOn('you hear about the daily then give you up to a hundred gold I did I saw how upset everyone was and it made me hate the player base even more we also recognized that no one in the comment section understood what it even meant',1.5,.28,{we:.9});
  const lines=phraseLines(talk,captionChars(56));
  assert.ok(lines.every(l=>count(l.text)>=2),lines.map(l=>l.text).join(' | '));
  assert.ok(lines.every(l=>l.text.length<=captionChars(56)+12));
  assert.ok(lines.every((l,i)=>!i||l.start>=lines[i-1].end-.001),'never two cards at once');
  assert.equal(lines.map(l=>l.text).join(' '),talk.map(w=>w.text).join(' '),'no word lost or repeated');
  assert.ok(lines.every(l=>l.end-l.start>=.8),lines.map(l=>(l.end-l.start).toFixed(2)).join(' '));
  // The pause before "we also" starts a new card; "more" stays with its sentence instead of flashing alone.
  assert.ok(lines.some(l=>/even more$/.test(l.text)));
  // Fast speech still gives readable cards.
  const fast=phraseLines(runOn(Array.from({length:60},(_,i)=>`word${i%7}`).join(' '),0,.12),captionChars(80));
  assert.ok(fast.every(l=>l.text.length<=captionChars(80)+12&&count(l.text)>=2));
});
test('a card never shows before its first word is due, in preview and render alike',()=>{
  const lines=phraseLines(spoken,captionChars(56)),frames=captionFrames(lines,settings,56);
  assert.equal(frames.length,2);assert.ok(frames.every(f=>!f.hidden));
  for(const [i,f] of frames.entries())assert.ok(f.start>=lines[i].words![0].start-.121&&f.start<=lines[i].words![0].start,'at most a blink before the first word');
  assert.equal(frameAt(frames,11.5),undefined,'nothing before the speech');
  assert.equal(frameAt(frames,12.45)?.shown,'I think the reward is fine, honestly.');
  assert.equal(frameAt(frames,16.5),undefined,'nothing on screen during the pause');
  assert.equal(frameAt(frames,18.2)?.shown,'Nobody read it.');
  // The burned file is written from the same frames, relative to the cut start.
  const ass=captionAss(settings,lines);
  assert.ok(ass.includes('Dialogue: 0,0:00:01.88,'));assert.ok(ass.includes(',Caption,,0,0,0,,I think the reward is fine, honestly.\n'));
  assert.equal((ass.match(/Dialogue: 0/g)??[]).length,frames.length);assert.equal(ass.includes('alpha'),false);
});
test('a cut that starts mid-sentence, seeking and changed cuts stay correct',()=>{
  const lines=phraseLines(spoken,captionChars(56)),late={...settings,start:12.8,end:18};
  const frames=captionFrames(lines,late,56);
  assert.equal(frames[0].start,12.8);assert.equal(frames[0].shown,'I think the reward is fine, honestly.');
  assert.ok(frames.every(f=>f.start>=12.8&&f.end<=18));assert.equal(frameAt(frames,17.95)?.shown,'Nobody read it.');
  assert.ok(captionAss(late,lines).includes('Dialogue: 0,0:00:00.00,'));
});
test('correcting a word keeps the timing; saved lines keep it only while it matches the text',()=>{
  const [line]=phraseLines(spoken,captionChars(56)),fixed=retext(line,'I think the rework is fine, honestly.');
  assert.ok(wordTimed(fixed));assert.equal(fixed.words![3].text,'rework');assert.equal(fixed.words![3].start,12.5);assert.equal(fixed.start,line.start);
  const longer=retext(line,'I really think the reward is fine, honestly.');assert.equal(wordTimed(longer),false);assert.equal(longer.start,line.start);
  const saved=subtitleLines([fixed,{start:20,end:23,text:'typed by hand'},{...line,start:30,end:33,text:'two words',words:line.words}],60);
  assert.ok(wordTimed(saved[0]));assert.equal(saved[1].words,undefined);assert.equal(saved[2].words,undefined);
});
test('subtitles saved as six-word phrases are regrouped into sentences, keeping corrections and hand-typed lines',()=>{
  const old:SubtitleLine[]=[{start:12,end:13.1,text:'I think the rework is',words:words([['I',12,12.1],['think',12.1,12.4],['the',12.4,12.5],['rework',12.5,13],['is',13,13.1]])},{start:13.1,end:14.9,text:'fine, honestly.',words:words([['fine,',13.1,13.6],['honestly.',13.7,14.3]])},{start:20,end:22,text:'typed by hand'}];
  const lines=regroup(old,captionChars(56));
  assert.deepEqual(lines.map(l=>l.text),['I think the rework is fine, honestly.','typed by hand']);assert.ok(wordTimed(lines[0]));assert.equal(lines[1].start,20);
  assert.doesNotThrow(()=>subtitleLines(lines,60));
});
test('older long subtitles without word timing are split by length, never shown as one long block',()=>{
  const old:SubtitleLine={start:10,end:20,text:'This is an older subtitle line that was saved as one long sentence before word timing existed in the app.'};
  const frames=captionFrames([old],settings,56);
  assert.ok(frames.length>=2&&frames.every(f=>f.shown.length<=captionChars(56)&&!f.hidden));
  // A short untimed line is shown whole, not cut after six words (owner saw "You want me to not use" without "it? we see").
  assert.deepEqual(captionFrames([{start:27.24,end:33.6,text:'You want me to not use it? we see'}],{start:0,end:60},56).map(f=>f.shown),['You want me to not use it? we see']);
  assert.deepEqual(captionFrames([{start:0,end:8,text:'I think the reward is fine for everyone. Nobody read the patch notes though, so they are upset.'}],{start:0,end:60},56).map(f=>f.shown),['I think the reward is fine for everyone.','Nobody read the patch notes though, so they are upset.']);assert.equal(frames[0].start,10);assert.equal(frames.at(-1)!.end,20);
});
// Recogniser output shape: tokens with t_dtw in 1/100 s, near the end of each token.
const token=(text:string,t:number)=>({text,t_dtw:Math.round(t*100),offsets:{from:0,to:0}});
const recognised={transcription:[
  {offsets:{from:22900,to:28400},text:' I do think this is insane. Oh no.',tokens:[token(' I',23.62),token(' do',23.92),token(' think',24.26),token(' this',24.5),token(' is',24.62),token(' insane',25.3),token('.',25.3),token(' Oh',26.68),token(' no',26.95),token('.',26.95),{text:'[_TT_1420]',t_dtw:-1}]},
  // First token placed seconds early (seen on real clips): it must not pull the caption forward.
  {offsets:{from:36240,to:38600},text:' This is a plan',tokens:[token(' This',34.84),token(' is',37.18),token(' a',37.64),token(' plan',38.3)]},
  // Timing that goes backwards for most words is not trusted at all.
  {offsets:{from:40000,to:44000},text:' broken timing here now',tokens:[token(' broken',43),token(' timing',41),token(' here',40.2),token(' now',39)]},
  {offsets:{from:50000,to:52000},text:' [BLANK_AUDIO]',tokens:[]},
]};
test('recogniser word times are validated: early first tokens repaired, unreliable segments get no word timing',()=>{
  const [first,second,third,...rest]=speechSegments(recognised);assert.equal(rest.length,0,'bracketed non-speech is dropped');
  assert.deepEqual(first.words!.map(w=>w.text),['I','do','think','this','is','insane.','Oh','no.']);
  // Segment says 22.9 but the first word ends at 23.62: it starts just before that, not at 22.9.
  assert.ok(first.words![0].start>=23.2&&first.words![0].start<23.62);
  // "Oh" follows a 1.4 s pause: it appears shortly before its own end, not right after "insane."
  assert.ok(first.words![6].start>=26.2,`Oh at ${first.words![6].start}`);
  assert.ok(first.words!.every((w,i,all)=>w.end>w.start&&(!i||w.start>=all[i-1].start)));
  assert.ok(second.words![0].start>=36.24&&second.words![0].end<=37.18,'"This" stays inside its own segment');
  assert.equal(third.words,undefined);
  const lines=speechLines(recognised,5,60,captionChars(56));
  assert.ok(lines[0].start>=28,'lines are shifted to source time');assert.equal(wordTimed(lines.at(-1)!),false);
  assert.ok(lines.every((l,i)=>!i||l.start>=lines[i-1].end-.001),'lines never overlap');
});
test('measured silence delays a word that alignment placed in a quiet gap',()=>{
  // 16 kHz mono: quiet, then a loud burst from 1.0 s to 1.6 s.
  const rate=16000,pcm=Buffer.alloc(rate*2*2);for(let i=0;i<rate*2;i++)pcm.writeInt16LE(Math.round((i>=rate&&i<rate*1.6?12000:20)*Math.sin(i/5)),i*2);
  const wav=Buffer.concat([Buffer.from('RIFF....WAVEfmt ................data....'),pcm]),audio=envelope(wav)!;
  assert.ok(audio&&audio.loud[Math.floor(1.2/audio.step)]&&!audio.loud[Math.floor(.5/audio.step)]);
  const json={transcription:[{offsets:{from:0,to:2000},text:' Hello',tokens:[token(' Hello',1.3)]}]};
  assert.ok(speechSegments(json)[0].words![0].start<1,'alignment alone starts early');
  const start=speechSegments(json,audio)[0].words![0].start;assert.ok(start>=.98&&start<=1.1,`start ${start}`);
  // Constant sound has no quiet level to measure against, so no silence check is claimed.
  const flat=Buffer.alloc(rate*2*2);for(let i=0;i<rate*2;i++)flat.writeInt16LE(Math.round(9000*Math.sin(i/5)),i*2);
  assert.equal(envelope(Buffer.concat([Buffer.from('RIFF....WAVEfmt ................data....'),flat])),undefined);
});
test('word fixes replace misheard game terms and keep the timing', async()=>{
  const { parseFixes,fixWords,fixLines,fixText }=await import('../packages/contracts/src/captions.js');
  const fixes=parseFixes('prop warrior = prot warrior\nDrew it=druid\nbad line\n = nothing\nx = {\pos(0,0)}');
  assert.deepEqual(fixes,[['prop warrior','prot warrior'],['drew it','druid'],['x','pos(0,0)']]);
  const said=words([['A',1,1.1],['sword',1.1,1.5],['for',1.5,1.7],['Prop',1.7,2],['warrior,',2,2.6],['drew',3,3.2],['it.',3.2,3.5]]);
  const fixed=fixWords(said,fixes);
  assert.deepEqual(fixed.map(w=>w.text),['A','sword','for','Prot','warrior,','druid.']);
  assert.equal(fixed[3].start,1.7);assert.equal(fixed[5].start,3);assert.equal(fixed[5].end,3.5);
  assert.equal(fixText('the prop warrior build',fixes),'the prot warrior build');assert.equal(fixText('a proper warrior',fixes),'a proper warrior');
  const [line]=fixLines(phraseLines(said,captionChars(56)),fixes);assert.equal(line.text,'A sword for Prot warrior, druid.');assert.ok(wordTimed(line));
});
test('the streamer name is corrected automatically; unsure words are marked until the owner retypes or accepts them', async()=>{
  const { fixNames,doubtful,trusted }=await import('../packages/contracts/src/captions.js');
  const said=words([['oh',1,1.2],['my',1.2,1.4],['god',1.4,1.7],['soda',1.7,2],['popping,',2,2.5],['kill',2.6,2.9],['them',2.9,3.2]]);
  const fixed=fixNames(said,['Sodapoppin']);
  assert.deepEqual(fixed.map(w=>w.text),['oh','my','god','Sodapoppin,','kill','them']);assert.equal(fixed[3].start,1.7);assert.equal(fixed[3].end,2.5);
  assert.deepEqual(fixNames(words([["sodapoppin's",1,2],['stream',2,3]]),['Sodapoppin']).map(w=>w.text),["Sodapoppin's",'stream']);
  // Ordinary words are left alone, and short names are not matched loosely.
  assert.deepEqual(fixNames(words([['so',1,1.2],['the',1.2,1.4],['poppy',1.4,1.8],['seeds',1.8,2.2]]),['Sodapoppin']).map(w=>w.text),['so','the','poppy','seeds']);
  assert.deepEqual(fixNames(said,['Soda']).map(w=>w.text),said.map(w=>w.text));
  const line:SubtitleLine={start:1,end:4,text:'go to high jowl now',words:[{text:'go',start:1,end:1.2,p:.9},{text:'to',start:1.2,end:1.4,p:.95},{text:'high',start:1.4,end:1.8,p:.2},{text:'jowl',start:1.8,end:2.2,p:.19},{text:'now',start:2.2,end:2.6,p:.8}]};
  assert.deepEqual(doubtful(line).map(w=>w.text),['high','jowl']);
  const retyped=retext(line,'go to Hinterlands jowl now');assert.deepEqual(doubtful(retyped).map(w=>w.text),['jowl']);
  assert.deepEqual(doubtful(trusted(line)),[]);
  assert.deepEqual(doubtful(subtitleLines([line],10)[0]).map(w=>w.text),['high','jowl'],'confidence survives saving');
  const [segment]=speechSegments({transcription:[{offsets:{from:0,to:3000},text:' high jowl',tokens:[{text:' high',t_dtw:100,p:.2},{text:' j',t_dtw:150,p:.9},{text:'owl',t_dtw:200,p:.19}]}]});
  assert.deepEqual(segment.words!.map(w=>w.p),[.2,.19],'a word is as sure as its least sure piece');
});
test('a word can be corrected once, everywhere, or only where the recogniser was unsure; timing is kept', async()=>{
  const { replaceWord,wordRange,lineWords,doubtful }=await import('../packages/contracts/src/captions.js');
  const lines:SubtitleLine[]=[
    {start:15,end:17.7,text:'molts how do you get the molts?',words:[{text:'molts',start:15,end:15.4,p:.2},{text:'how',start:15.5,end:15.7,p:.9},{text:'do',start:15.7,end:15.8,p:.9},{text:'you',start:15.8,end:15.9,p:.9},{text:'get',start:15.9,end:16.1,p:.9},{text:'the',start:16.1,end:16.2,p:.9},{text:'molts?',start:16.2,end:16.8,p:.3}]},
    {start:17.7,end:20.3,text:'where do you get the Molts',words:[{text:'where',start:17.7,end:18,p:.9},{text:'do',start:18,end:18.1,p:.9},{text:'you',start:18.1,end:18.2,p:.9},{text:'get',start:18.2,end:18.4,p:.9},{text:'the',start:18.4,end:18.5,p:.9},{text:'Molts',start:18.5,end:19,p:.95}]},
    {start:21,end:23,text:'typed molts here'}];
  assert.deepEqual(wordRange(lines[0],6),{from:25,to:31});assert.equal(lines[0].text.slice(25,31),'molts?');
  const one=replaceWord(lines,{text:'molts',line:0,index:0},'mounts');
  assert.equal(one.count,1);assert.equal(one.lines[0].text,'mounts how do you get the molts?');assert.equal(one.lines[0].words![0].start,15);assert.equal(one.lines[0].words![0].p,undefined);
  const unsure=replaceWord(lines,{text:'molts',onlyDoubtful:true},'mounts');
  assert.equal(unsure.count,2);assert.equal(unsure.lines[0].text,'mounts how do you get the mounts?');assert.equal(unsure.lines[1].text,'where do you get the Molts','a confident instance is left alone');
  const all=replaceWord(lines,{text:'MOLTS'},'mounts');assert.equal(all.count,4);assert.equal(all.lines[2].text,'typed mounts here');assert.equal(all.lines[2].words,undefined);
  const two=replaceWord(lines,{text:'molts',line:0,index:6},'flying mounts');assert.equal(two.lines[0].text,'molts how do you get the flying mounts?');
  assert.deepEqual(two.lines[0].words!.slice(-2).map(w=>[w.text,w.start,w.end]),[['flying',16.2,16.5],['mounts?',16.5,16.8]]);
  const gone=replaceWord(lines,{text:'molts',line:0,index:0},'');assert.equal(gone.lines[0].text,'how do you get the molts?');assert.deepEqual(doubtful(gone.lines[0]).map(w=>w.text),['molts?']);
  assert.doesNotThrow(()=>subtitleLines(all.lines,60));assert.equal(lineWords(lines[2]).length,3);
});
