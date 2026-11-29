import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { closeHoles, cutFor, cutLength, parseHoles, syncCut } from '../desktop/av-sync.js';
import { runMedia } from '../desktop/capture-process.js';

const frames=(list:[number,number][])=>list.map(([pts,n])=>`pts_time=${pts}|nb_samples=${n}|sample_rate=48000`).join('\n');

test('finds the holes between sound frames, in any field order', () => {
  const text=frames([[0,1024],[1024/48000,1024],[2048/48000+0.04,1024]])+'\nsample_rate=48000|nb_samples=1024|pts_time=0.150';
  const holes=parseHoles(text);
  assert.equal(holes.length,2);
  assert.ok(Math.abs(holes[0].at-2048/48000)<1e-9&&Math.abs(holes[0].gap-0.04)<1e-9);
});

test('reads the sample rate from the stream line ffprobe prints after the frames', () => {
  const text=['pts_time=0|nb_samples=1024','pts_time=0.0613|nb_samples=1024','sample_rate=48000'].join('\n');
  assert.equal(parseHoles(text).length,1);
});

test('ignores rounding jitter and unreadable lines', () => {
  assert.deepEqual(parseHoles(frames([[0,1024],[1024/48000+0.001,1024]])+'\ngarbage\n'),[]);
});

test('a cut reads extra source so it keeps its length once the holes are closed', () => {
  const holes=[{at:2,gap:0.04},{at:4,gap:0.04},{at:6,gap:0.04},{at:30,gap:0.04}];
  const cut=syncCut(holes,1,10);
  assert.equal(cut.removed.toFixed(2),'0.12');
  assert.equal(cut.input,10.12);
  assert.ok(cut.expr!.startsWith('setpts=PTS-STARTPTS-(gte(T-STARTT'+String.fromCharCode(92)+',1.0200)*0.0400+'));
  assert.equal(cut.expr!.match(/gte/g)!.length,3);
});

test('holes before the cut and clean clips change nothing', () => {
  assert.deepEqual(syncCut([{at:2,gap:0.04}],5,10),{input:10,removed:0});
  assert.deepEqual(syncCut([],0,30),{input:30,removed:0});
  assert.equal(closeHoles('[0:v]scale=2[outv]',{input:30,removed:0}),'[0:v]scale=2[outv]');
});

test('the picture of input 0 is retimed once, before the rest of the filter', () => {
  const cut=syncCut([{at:3,gap:0.05}],0,10);
  assert.equal(closeHoles('[0:v]split[a][b];[1:v]null[c]',cut),`[0:v]${cut.expr}[synced];[synced]split[a][b];[1:v]null[c]`);
  assert.equal(closeHoles('[1:v]null[outv]',cut),'[1:v]null[outv]');// nothing reads input 0: nothing to close
});

test('a cut that runs to the end of the clip is shorter by the closed holes; any other keeps its length', () => {
  const cut={input:31,removed:0.76,expr:'x'};
  assert.equal(cutLength(30,40,cut),30);// enough footage after the cut
  assert.ok(Math.abs(cutLength(30,30.2,cut)-29.44)<1e-9);// runs to the end
  assert.equal(cutLength(30,NaN,cut),30);assert.equal(cutLength(30,29,{input:30,removed:0}),29);
});

// With the real video tool: a clip joined from pieces whose sound is a little shorter than the picture (the old joins).
const appTool=path.join(process.env.APPDATA??'','Shorts Factory/tools/capture-v1/video/ffmpeg-9.0.2-essentials_build/bin/ffmpeg.exe');
const ffmpeg=process.env.FFMPEG??(existsSync(appTool)?appTool:''),ffprobe=ffmpeg.replace(/ffmpeg(\.exe)?$/i,m=>m.replace('ffmpeg','ffprobe'));
test('a cut to the end of a clip with holes: picture and sound end together, at the real length', {skip:!ffmpeg&&'no ffmpeg on this computer'}, async () => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'av-sync-'));
  try{
    const names:string[]=[];
    for(let i=0;i<5;i++){const name=`p${i}.ts`;names.push(name);
      await runMedia(ffmpeg,['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=30:duration=2','-f','lavfi','-i','sine=duration=1.8:sample_rate=48000','-output_ts_offset',String(i*2),'-pix_fmt','yuv420p','-c:v','libx264','-preset','ultrafast','-c:a','aac','-f','mpegts',name],{cwd:dir,timeout:60000});}
    await writeFile(path.join(dir,'parts.txt'),names.map(n=>`file '${n}'\nduration 2`).join('\n'));
    await runMedia(ffmpeg,['-v','error','-y','-f','concat','-safe','1','-i','parts.txt','-c','copy','clip.mp4'],{cwd:dir,timeout:60000});
    const file=path.join(dir,'clip.mp4'),total=Number((await runMedia(ffprobe,['-v','error','-show_entries','format=duration','-of','csv=p=0',file])).stdout);
    const start=2,length=total-start,cut=await cutFor(ffprobe,file,start,length);
    assert.ok(cut.removed>0.1,`holes found: ${cut.removed}`);
    const real=cutLength(length,total-start,cut);
    await runMedia(ffmpeg,['-v','error','-y','-ss',String(start),'-t',String(cut.input),'-i',file,'-filter_complex',closeHoles('[0:v]scale=160:90[outv]',cut),'-map','[outv]','-map','0:a:0','-c:v','libx264','-preset','ultrafast','-c:a','aac','-t',String(real),'out.mp4'],{cwd:dir,timeout:60000});
    const streams=JSON.parse((await runMedia(ffprobe,['-v','error','-show_streams','-of','json',path.join(dir,'out.mp4')])).stdout).streams;
    const v=Number(streams.find((x:any)=>x.codec_type==='video').duration),a=Number(streams.find((x:any)=>x.codec_type==='audio').duration);
    assert.ok(Math.abs(v-real)<0.15&&Math.abs(a-real)<0.15,`picture ${v} s, sound ${a} s, expected ${real} s`);
  }finally{await rm(dir,{recursive:true,force:true});}
});
