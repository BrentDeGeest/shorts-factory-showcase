import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { decodeCheck, decoderErrors, isDamaged, isDecoderError, joinClip } from '../desktop/clip-join.js';
import { MediaError, mediaDetail, runMedia } from '../desktop/capture-process.js';
import { renderFailure } from '../desktop/shorts-service.js';

test('only real decoder complaints count as damage, not the null muxer notes', () => {
  const healthy='[null @ 000001] Application provided invalid, non monotonically increasing dts to muxer in stream 0: 6397 >= 6397\n'.repeat(160);
  assert.equal(decoderErrors(healthy),0);
  const broken='[h264 @ 000001f6a75a1400] QP 4294965915 out of range\n[h264 @ 000001f6a75a1400] no frame!\n[vist#0:0/h264 @ 0000] [dec:h264 @ 0000] Decoding error: Invalid data found when processing input\n';
  assert.equal(decoderErrors(broken),3);
});

test('a media failure keeps its last error line without file paths', () => {
  assert.equal(mediaDetail('frame=  10 fps=0\n[aac @ 00ab12] Too many bits\nC:\\Users\\someone\\My Videos\\voice.wav: No such file or directory\n'),'…: No such file or directory');
  assert.equal(mediaDetail('[libx264 @ 0000020] Error setting profile high.\nLast message repeated 1 times\n'),'Error setting profile high.');
});

test('a failed render says why', () => {
  assert.match(renderFailure(new MediaError('Media operation failed','Invalid argument')),/reported “Invalid argument”/);
  assert.match(renderFailure(new MediaError('Media operation failed','',true)),/took too long/);
  assert.match(renderFailure(new Error('x'),true),/low on space/);
  assert.match(renderFailure(new Error('the finished video came out wrong (1080×1920, 122.0 s instead of 122.8 s)')),/122\.0 s instead/);
  assert.equal(renderFailure(new Error('C:\\Users\\a\\b.mp4 broke')),'an unknown error');
});

// With the real video tool (the app's own copy, or FFMPEG=…): a clean capture passes, one with lost frames is marked.
const appTool=path.join(process.env.APPDATA??'','Shorts Factory/tools/capture-v1/video/ffmpeg-9.0.2-essentials_build/bin/ffmpeg.exe');
const ffmpeg=process.env.FFMPEG??(existsSync(appTool)?appTool:'');
// Splits an H.264 stream at its start codes and keeps only every fourth non-key picture.
function dropEveryOtherFrame(data:Buffer){
  const starts:number[]=[];for(let i=0;i+3<data.length;i++)if(data[i]===0&&data[i+1]===0&&data[i+2]===1){starts.push(i);i+=2;}
  const out:Buffer[]=[];let n=0;
  starts.forEach((s,k)=>{const unit=data.subarray(s,starts[k+1]??data.length),type=unit[3]&0x1f;if(type===1&&n++%4)return;out.push(unit);});
  return Buffer.concat(out);
}
const parts=(...names:string[])=>names.map(n=>`file '${n}'\nduration 4`).join('\n');
test('the join checks the picture: clean pieces pass, a feed that lost frames is marked damaged', {skip:!ffmpeg&&'no ffmpeg on this computer'}, async () => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'clip-join-'));
  try{
    for(const [i,offset] of [[1,0],[2,4]])await runMedia(ffmpeg,['-v','error','-y','-f','lavfi','-i','testsrc2=size=640x360:rate=60','-f','lavfi','-i','sine','-t','4','-pix_fmt','yuv420p','-c:v','libx264','-preset','veryfast','-g','120','-bf','3','-c:a','aac','-output_ts_offset',String(offset),'-f','mpegts',`seg-0000000${i}.ts`],{cwd:dir,timeout:60000});
    await writeFile(path.join(dir,'parts.txt'),parts('seg-00000001.ts','seg-00000002.ts'));
    const clean=await joinClip(ffmpeg,dir);
    assert.equal(clean?.errors,0);assert.equal(isDamaged({video_check:clean}),false);
    // Most frames dropped, like the 18 Nov OhnePixel capture: the frames that pointed at them break.
    await runMedia(ffmpeg,['-v','error','-y','-f','lavfi','-i','testsrc2=size=640x360:rate=60','-t','10','-pix_fmt','yuv420p','-c:v','libx264','-preset','veryfast','-g','120','-bf','3','-f','h264','all.h264'],{cwd:dir,timeout:60000});
    await writeFile(path.join(dir,'half.h264'),dropEveryOtherFrame(await readFile(path.join(dir,'all.h264'))));
    const errors=await decodeCheck(ffmpeg,path.join(dir,'half.h264'));
    assert.ok(errors!==undefined&&isDamaged({video_check:{at:'',errors}}),`only ${errors} decoder errors`);
    // Not a video at all: ffmpeg says so, and that is a real verdict.
    await writeFile(path.join(dir,'junk.mp4'),Buffer.alloc(4096,7));
    assert.ok(isDamaged({video_check:{at:'',errors:(await decodeCheck(ffmpeg,path.join(dir,'junk.mp4')))!}}));
    // A file that is gone says nothing about the clip: no verdict, so it is checked again later.
    assert.equal(await decodeCheck(ffmpeg,path.join(dir,'gone.mp4')),undefined);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('a check whose tool cannot start gives no verdict', async () => {
  assert.equal(await decodeCheck(path.join(os.tmpdir(),'no-such-ffmpeg.exe'),'x.mp4'),undefined);
  await assert.rejects(runMedia(path.join(os.tmpdir(),'no-such-ffmpeg.exe'),[]),(e:unknown)=>e instanceof MediaError&&e.message==='Media tool could not start'&&/could not start/.test(e.detail));
});

// 35 decoder errors early on, then far more than the kept 16 000 characters of harmless notes: all 35 still count.
test('decoder errors are counted line by line, not from the kept end of the output', async () => {
  let errors=0;
  await runMedia(process.execPath,['-e',"for(let i=0;i<35;i++)console.error('[h264 @ 0001] error while decoding MB '+i);for(let i=0;i<2000;i++)console.error('[null @ 0002] Application provided invalid, non monotonically increasing dts to muxer '+i)"],{errorLine:l=>{if(isDecoderError(l))errors++;}});
  assert.equal(errors,35);
});
