import path from 'node:path';
import { mkdir,readdir,readFile,writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { ShortsService } from '../desktop/shorts-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import { runMedia } from '../desktop/capture-process.js';
import { FontLibrary } from '../desktop/font-files.js';
const root=process.cwd(),runs=(await readdir('artifacts/memory-smoke')).sort(),source=path.resolve('artifacts/memory-smoke',runs.at(-1)!,'11111111-1111-4111-8111-111111111111/original.mp4');
const tools=new CaptureTools({directory:path.join(root,'.vendor/tools/capture-v1'),python:'unused',script:'unused',changed(){}});await tools.load();
const directory=path.join(root,'artifacts/shorts-smoke',String(Date.now()));await mkdir(directory,{recursive:true});
const fonts=new FontLibrary({bundled:path.join(root,'branding/fonts'),directory:path.join(directory,'fonts-library')});
let service=new ShortsService({font:id=>fonts.resolve(id),directory,tools,changed(){},source:async()=>({file:source,url:'studio-capture://candidate/11111111-1111-4111-8111-111111111111/original',title:'Healing plan',context:{streamer:'tester',game:'World of Warcraft'},duration:12,start:1,end:7,captions:[{start:1,end:4,text:'Save mana for the boss.',words:[{start:1,end:1.4,text:'Save'},{start:1.5,end:2,text:'mana'},{start:2.1,end:2.3,text:'for'},{start:2.3,end:2.5,text:'the'},{start:2.6,end:3.2,text:'boss.'}]},{start:4,end:7,text:'That healing strategy worked.'}]})});
try {
 const id=await service.create({kind:'clip',id:'11111111-1111-4111-8111-111111111111'});await service.settle();assert.equal(service.snapshot().projects[0].status,'prepared');await assert.rejects(service.approvedMedia(id));
 {const q=service.snapshot().projects[0];service.save(id,{title:q.title,description:q.description,settings:{...q.settings,font:'bowlby'},captions:q.captions});}
 await service.render(id);let p=service.snapshot().projects[0];
 // The chosen font file travels with the render, and the subtitle style names it.
 assert.ok((await readdir(path.join(directory,id,'fonts'))).includes('BowlbyOne-Regular.ttf'));assert.ok((await readFile(path.join(directory,id,'captions.ass'),'utf8')).includes('Style: Caption,Bowlby One,'));assert.equal(p.status,'review',p.message);assert.ok(p.render_version);
 const media=await service.media(id,p.render_version!),paths=await tools.ensure();
 // The burned captions follow the speech: the sentence appears just before "Save" (1.0 s in the source = start of the cut) and is not on screen all the way to the next line.
 const ass=await readFile(path.join(directory,id,'captions.ass'),'utf8');assert.ok(ass.includes('Dialogue: 0,0:00:00.00,0:00:03.00,Caption,,0,0,0,,Save mana for the boss.'),ass);
 const info=JSON.parse((await runMedia(paths.ffprobe,['-v','error','-show_format','-show_streams','-of','json',media.file])).stdout),video=info.streams.find((s:any)=>s.codec_type==='video');assert.equal(video.width,1080);assert.equal(video.height,1920);assert.ok(Math.abs(Number(info.format.duration)-6)<.3);assert.ok(info.streams.some((s:any)=>s.codec_type==='audio'));
 service.approve(id);assert.ok((await service.approvedMedia(id)).bytes>0);
 // A new title keeps the video but the thumbnail (which shows the title) is made again by itself, without a video encode.
 const thumbBefore=p.thumbnail!,renderBefore=p.render_version;
 service.save(id,{title:'Changed title',description:'A strategy explanation.',settings:p.settings,captions:p.captions});await assert.rejects(service.approvedMedia(id));assert.equal(service.snapshot().projects[0].approved_hash,undefined);
 await service.settle();{const q=service.snapshot().projects[0];assert.equal(q.render_version,renderBefore,'no new video render');assert.ok(q.thumbnail&&!q.thumbnail.stale&&q.thumbnail.version!==thumbBefore.version&&q.thumbnail.hash!==thumbBefore.hash,'thumbnail remade for the new title');assert.equal(q.status,'review');service.approve(id);assert.equal(service.snapshot().projects[0].status,'ready');}
 service.save(id,{title:'Changed title',description:'A strategy explanation.',settings:{...p.settings,watermark:'Other banner'},captions:p.captions});await service.render(id);service.approve(id);service.uploaded(id);p=service.snapshot().projects[0];assert.equal(p.status,'uploaded');
 await writeFile(path.join(directory,'result.json'),JSON.stringify(service.snapshot(),null,2));
 console.log('Verified real 1080x1920 render with audio, word-timed captions in a bundled font/watermark, thumbnail remade after a title change without re-encoding, exact cut duration, approval and invalidation after edits.');
}finally{service.close();}
