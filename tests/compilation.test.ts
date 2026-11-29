// Compilation plans, chapter timestamps and the ffmpeg arguments for each piece. No media is rendered here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPlan, chapters, clock, total, titleSize, titleAtTop, clipArgs, introArgs, outroArgs, INTRO, OUTRO } from '../desktop/compilation.js';

const clip=(title:string,len:number,extra:object={})=>({file:'C:/clips/a.mp4',start:10,end:10+len,title,streamer:'Asmongold',game:'GTA 6',...extra});

test('a plan needs a title, 2–40 clips and sensible cuts', () => {
  assert.throws(()=>checkPlan({title:' ',clips:[clip('a',20),clip('b',20)]}),/title/);
  assert.throws(()=>checkPlan({title:'Week',clips:[clip('a',20)]}),/between 2 and 40/);
  assert.throws(()=>checkPlan({title:'Week',clips:[clip('a',2),clip('b',20)]}),/3 seconds/);
  assert.throws(()=>checkPlan({title:'Week',clips:[clip('a',20),clip('b',200)]}),/3 minutes/);
  assert.throws(()=>checkPlan({title:'Week',clips:Array.from({length:12},(_,i)=>clip(String(i),179))}),/30 minutes/);
  const p=checkPlan({title:' Clips\nof the week ',clips:[clip('One\u0007',20),clip('',20)]});
  assert.equal(p.title,'Clips of the week');assert.equal(p.clips[0].title,'One');assert.equal(p.clips[1].title,'Clip');
});

test('total length counts intro, clips and outro', () => {
  assert.equal(total({clips:[clip('a',30),clip('b',45)]}),INTRO+75+OUTRO);
});

test('clock formats minutes and hours', () => {
  assert.equal(clock(0),'0:00');assert.equal(clock(65.9),'1:05');assert.equal(clock(3725),'1:02:05');
});

test('chapters start at 0:00, follow the clips and skip ones under 10 seconds', () => {
  const p=checkPlan({title:'Week',clips:[clip('Donnie',40),clip('Fat',30),clip('Tiny',5),clip('IKEA',61)]});
  assert.equal(chapters(p),['0:00 Donnie (Asmongold)',`${clock(INTRO+40)} Fat (Asmongold)`,`${clock(INTRO+75)} IKEA (Asmongold)`].join('\n'));
});

test('long titles get a smaller font', () => {
  assert.equal(titleSize('Short',1500,72),72);
  assert.ok(titleSize('A'.repeat(90),1500,72)<45);
  assert.equal(titleSize('A'.repeat(500),1500,72),28);
});

test('each piece is rendered with the same video and audio settings, so they join without re-encoding', () => {
  const p=checkPlan({title:'Week',subtitle:'Nov 13 – 19',clips:[clip('a',20),clip('b',20)]});
  const pieces=[introArgs(p),clipArgs(p.clips[0],0,true),clipArgs(p.clips[1],1,false),outroArgs(2)];
  for(const args of pieces){
    for(const pair of [['-c:v','libx264'],['-crf','18'],['-pix_fmt','yuv420p'],['-r','60'],['-c:a','aac'],['-ar','48000'],['-ac','2']])
      assert.equal(args[args.indexOf(pair[0])+1],pair[1],`${pair[0]} in ${args.at(-1)}`);
  }
  assert.deepEqual(pieces.map(a=>a.at(-1)),['part-000.mp4','part-001.mp4','part-002.mp4','part-003.mp4']);
});

test('clip text comes from files, never from the filter string', () => {
  const evil=clip("x':drawtext=text='hacked",20);
  const args=clipArgs(checkPlan({title:'Week',clips:[evil,clip('b',20)]}).clips[0],0,true);
  const graph=args[args.indexOf('-filter_complex')+1];
  assert.ok(!graph.includes('hacked'));assert.ok(graph.includes('textfile=t0.txt'));
  // "20% through GTA 6": a % in a title must be drawn as-is, not read as an ffmpeg text code.
  for(const g of [graph,introArgs(checkPlan({title:'100%',subtitle:'50%',clips:[clip('a',20),clip('b',20)]})).join(' ')])
    for(const d of g.match(/drawtext=[^,;]*textfile/g)??[])assert.ok(d.includes('expansion=none'),d);
  assert.equal(args[args.indexOf('-ss')+1],'10');assert.equal(args[args.indexOf('-t')+1],'20');
});

test('the clip title goes on the half of the frame without the webcam', () => {
  assert.equal(titleAtTop(undefined),false);
  assert.equal(titleAtTop({x:0.02,y:0.589,w:0.214,h:0.292}),true);
  assert.equal(titleAtTop({x:0.75,y:0.02,w:0.22,h:0.3}),false);
  const top=clipArgs(checkPlan({title:'W',clips:[clip('a',20,{cam:{x:0.02,y:0.6,w:0.2,h:0.3}}),clip('b',20)]}).clips[0],0,true);
  assert.match(top[top.indexOf('-filter_complex')+1],/drawbox=x=70:y=70:/);
  const bad=checkPlan({title:'W',clips:[clip('a',20,{cam:{x:2,y:0,w:0,h:0}}),clip('b',20)]});
  assert.equal(bad.clips[0].cam,undefined);
});

test('a clip without sound gets silence instead of failing', () => {
  const args=clipArgs(clip('a',20),0,false);
  assert.ok(args.includes('anullsrc=channel_layout=stereo:sample_rate=48000'));
  assert.ok(args[args.indexOf('-filter_complex')+1].includes('[2:a]aresample'));
});
