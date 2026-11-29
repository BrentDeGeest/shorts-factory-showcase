// Explicit, opt-in private local video capture. Never creates platform clips or posts chat.
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { CaptureTools } from '../desktop/capture-tools.js';
import { CaptureService } from '../desktop/capture-service.js';
import { defaultCaptureSettings } from '../desktop/capture-planner.js';
const root=process.cwd(),directory=path.join(root,'artifacts/capture-smoke',String(Date.now()));
await mkdir(directory,{recursive:true});
const python=path.join(root,'.vendor/youtube/python/python.exe');
const tools=new CaptureTools({directory:path.join(root,'.vendor/tools/capture-v1'),python,script:path.join(root,'desktop/capture-setup.py'),changed(){}});
await tools.ensure();
const service=new CaptureService({directory,python,tools,changed(){}}),id='11111111-1111-4111-8111-111111111111';
const wait=async(check:()=>boolean,timeout:number)=>{const end=Date.now()+timeout;while(!check()){if(Date.now()>end)throw new Error('Timed out: '+JSON.stringify(service.snapshot()));await new Promise(r=>setTimeout(r,1000));}};
try {
  await service.start(id,'sodapoppin',{...defaultCaptureSettings,automatic:false});
  await wait(()=>service.snapshot().buffers[0]?.status==='armed',90000);
  console.log('Buffer armed:',service.snapshot().buffers[0]?.quality);
  const candidate=service.trigger(id)!;
  await wait(()=>['ready','error'].includes(service.snapshot().candidates[0]?.status??''),300000);
  const clip=service.snapshot().candidates[0];assert.equal(clip.status,'ready',clip.message);assert.ok(clip.duration>=60&&clip.duration<75);assert.ok(clip.event_offset>=15&&clip.event_offset<25);assert.equal(clip.height,1080);
  service.stop(id);
  await service.render(candidate,clip.trim_start,clip.trim_end);
  const edited=service.snapshot().candidates[0];assert.ok(edited.edited_url,edited.message);
  const original=await service.media(candidate,'original'),cut=await service.media(candidate,edited.edited_version!);
  assert.ok(original.bytes>0);assert.ok(cut.bytes>0);
  await writeFile(path.join(directory,'result.json'),JSON.stringify(service.snapshot(),null,2));
  console.log('Saved original, local speech transcript and separate edit:',JSON.stringify({duration:clip.duration,event:clip.event_offset,speech:clip.transcript.length,trim:[clip.trim_start,clip.trim_end],bytes:original.bytes,edited:cut.bytes}));
}finally{service.close();}
