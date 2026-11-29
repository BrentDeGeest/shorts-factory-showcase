import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {ShortsService} from '../../desktop/shorts-service.ts';
import {FontLibrary} from '../../desktop/font-files.ts';
import {runMedia} from '../../desktop/capture-process.ts';
import {verticalFilter,captionAss} from '../../desktop/shorts-format.ts';
const dir=path.resolve('artifacts/codex-review-0.23.0');await mkdir(dir,{recursive:true});
const paths={ffmpeg:'/usr/bin/ffmpeg',ffprobe:'/usr/bin/ffprobe',whisper:'unused',model:'unused'};
const tools={state:{phase:'review system FFmpeg',ready:false,percent:0},ensure:async()=>paths} as any;
await runMedia(paths.ffmpeg,['-y','-v','error','-f','lavfi','-i','testsrc2=size=640x360:rate=24:duration=6','-f','lavfi','-i','sine=frequency=660:duration=6','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-c:a','aac','-shortest',path.join(dir,'wide.mp4')]);
await runMedia(paths.ffmpeg,['-y','-v','error','-i',path.join(dir,'wide.mp4'),'-an','-c:v','copy',path.join(dir,'silent.mp4')]);
const fonts=new FontLibrary({bundled:path.resolve('branding/fonts'),directory:path.join(dir,'fonts')});
const results:any[]=[];
for(const [index,[layout,file]] of [['fit','wide.mp4'],['crop','wide.mp4'],['stack','wide.mp4'],['fit','silent.mp4']].entries()){
 const root=path.join(dir,'render-'+index),service=new ShortsService({directory:root,tools,font:id=>fonts.resolve(id),changed(){},source:async()=>({file:path.join(dir,file),url:'stub',title:'Synthetic review',duration:6,start:1,end:4,captions:[{start:1,end:2.5,text:'Synthetic caption visible.'},{start:2.5,end:4,text:'Second sentence.'}]})});
 try {
  const id=await service.create({kind:'video',id:'11111111-1111-4111-8111-111111111111'});let p=service.snapshot().projects[0];
  service.save(id,{title:p.title,description:p.description,settings:{...p.settings,layout,font:'marcellus'},captions:p.captions});
  await service.render(id);p=service.snapshot().projects[0];assert.equal(p.status,'review',p.message);
  const media=await service.media(id,p.render_version!);const info=JSON.parse((await runMedia(paths.ffprobe,['-v','error','-show_format','-show_streams','-of','json',media.file])).stdout);const v=info.streams.find((s:any)=>s.codec_type==='video');assert.deepEqual([v.width,v.height],[1080,1920]);assert.ok(info.streams.some((s:any)=>s.codec_type==='audio'));assert.ok(Math.abs(Number(info.format.duration)-3)<.3);assert.ok(p.thumbnail?.version);
  await runMedia(paths.ffmpeg,['-y','-v','error','-ss','1','-i',media.file,'-frames:v','1',path.join(dir,`frame-${index}.png`)]);
  service.approve(id);assert.ok((await service.approvedMedia(id)).bytes>0);
  service.save(id,{title:'Changed metadata',description:p.description,settings:p.settings,captions:p.captions});await assert.rejects(service.approvedMedia(id));assert.equal(service.snapshot().projects[0].render_version,p.render_version);
  results.push({layout,file,status:'PASS',duration:info.format.duration,video:v.codec_name,audio:info.streams.find((s:any)=>s.codec_type==='audio').codec_name,thumbnail:true,approvalInvalidation:true,render:media.file});
 }finally{service.close();}
}
await writeFile(path.join(dir,'media-results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify(results,null,2));
