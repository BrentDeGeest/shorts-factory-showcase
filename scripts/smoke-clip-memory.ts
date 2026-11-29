import path from 'node:path';
import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { CaptureService } from '../desktop/capture-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import { runMedia } from '../desktop/capture-process.js';
import { isAd,relatedClips } from '../desktop/clip-memory.js';
const root=process.cwd(),directory=path.join(root,'artifacts/memory-smoke',String(Date.now()));await mkdir(directory,{recursive:true});
const tools=new CaptureTools({directory:path.join(root,'.vendor/tools/capture-v1'),python:path.join(root,'.vendor/youtube/python/python.exe'),script:path.join(root,'desktop/capture-setup.py'),changed(){}}),paths=await tools.ensure();
const clips=[
 {id:'11111111-1111-4111-8111-111111111111',streamer:'sodapoppin',text:'HEALING PLAN',title:'Healing setup',transcript:[{start:0,end:5,text:'My healing strategy is to save mana for the boss.'}],time:'2026-11-14T14:00:00Z',audio:true},
 {id:'22222222-2222-4222-8222-222222222222',streamer:'sodapoppin',text:'BOSS DEFEATED',title:'Healing payoff',transcript:[{start:0,end:5,text:'That healing strategy saved us against the boss.'}],time:'2026-11-14T14:15:00Z',audio:false},
 {id:'33333333-3333-4333-8333-333333333333',streamer:'sodapoppin',text:'COMMERCIAL BREAK',title:'Commercial test',transcript:[],time:'2026-11-14T14:20:00Z',audio:true},
 {id:'44444444-4444-4444-8444-444444444444',streamer:'riotgames',text:'RIOT MATCH',title:'Match finish',transcript:[{start:0,end:4,text:'Honestly the blue side is better here because their carry is two items ahead.'},{start:4,end:8,text:'Usually that trade is worse, which means the red side has to force a fight now.'},{start:8,end:12,text:"If you wait, most people lose this, and that's why they never give up the dragon."}],time:'2026-11-14T14:25:00Z',audio:true},
];
const db=new DatabaseSync(path.join(directory,'captures.sqlite'));db.exec('CREATE TABLE candidates (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
for(const [index,c] of clips.entries()) {
 const dir=path.join(directory,c.id);await mkdir(dir);
 await runMedia(paths.ffmpeg,['-v','error','-y','-f','lavfi','-i',`color=c=${index%2?'0x274a3d':'0x20222c'}:s=1280x720:r=30:d=12`,...(c.audio?['-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=12']:[]),'-vf',`drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='${c.text}':fontcolor=white:fontsize=70:x=(w-tw)/2:y=(h-th)/2`,'-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p',...(c.audio?['-c:a','aac']:[]),'-t','12',path.join(dir,'original.mp4')],{timeout:30000});
 db.prepare('INSERT INTO candidates VALUES (?,?)').run(c.id,JSON.stringify({id:c.id,source_id:c.id,streamer:c.streamer,game:'Test game',created_at:c.time,status:'ready',message:'Synthetic fixture',duration:12,event_offset:5,trim_start:1,trim_end:8,reason:'Synthetic test',width:1280,height:720,fps:30,original_url:`studio-capture://candidate/${c.id}/original`,transcript:c.transcript,title:c.title}));
}
db.close();let service=new CaptureService({directory,python:'unused',tools,scanScript:path.join(root,'desktop/scan-frames.ps1'),changed(){}});
try {
 for(const c of clips)await service.scan(c.id);
 const ad=service.snapshot().candidates.find(c=>c.id===clips[2].id)!,adDir=path.join(directory,ad.id);
 await copyFile(path.join(adDir,'original.mp4'),path.join(adDir,'source.mp4'));await writeFile(path.join(adDir,'parts.txt'),"file 'source.mp4'");
 ad.status='saving';await (service as unknown as {process(c:typeof ad,dir:string):Promise<void>}).process(ad,adDir);
 assert.equal(ad.status,'ready');assert.equal(ad.visual_scan?.status,'possible_ad');assert.match(ad.message,/commercial/i);
 let snapshot=service.snapshot();const talk=snapshot.candidates.find(c=>c.id===clips[3].id)!.insight;assert.equal(talk?.kind,'discussion');assert.ok(talk!.speech_score>=50&&talk!.cut&&talk!.title);assert.ok((snapshot.candidates.find(c=>c.id===clips[0].id)!.insight?.speech_score??100)<50);assert.equal(snapshot.candidates.filter(isAd).length,1);assert.equal(snapshot.candidates.find(c=>c.id===clips[2].id)!.visual_scan?.status,'possible_ad');assert.ok(snapshot.candidates.every(c=>c.poster_url));
 assert.equal(relatedClips(snapshot.candidates.find(c=>c.id===clips[0].id)!,snapshot.candidates)[0].clip.id,clips[1].id);
 service.annotate(clips[0].id,{notes:'Setup: healing strategy. Link with later boss result.',favorite:true,review:'kept'});
 const story=service.stories.save(null,'Healing: setup and payoff',[{clip_id:clips[0].id,start:1,end:4},{clip_id:clips[1].id,start:2,end:5}]);
 await assert.rejects(service.remove(clips[0].id));await service.renderStory(story);
 const saved=service.stories.list()[0];assert.equal(saved.status,'ready',saved.message);
 const media=await service.stories.media(story,saved.render_version!);const info=JSON.parse((await runMedia(paths.ffprobe,['-v','error','-show_format','-show_streams','-of','json',media.file])).stdout);
 assert.ok(Number(info.format.duration)>5.9&&Number(info.format.duration)<6.2);assert.equal(info.streams.find((s:any)=>s.codec_type==='video').width,1920);assert.ok(info.streams.some((s:any)=>s.codec_type==='audio'));
 service.close();service=new CaptureService({directory,python:'unused',tools,changed(){}});snapshot=service.snapshot();assert.ok(snapshot.candidates.find(c=>c.id===clips[0].id)?.favorite);assert.equal(snapshot.stories?.[0].items.length,2);assert.ok(snapshot.stories?.[0].render_url);
 await writeFile(path.join(directory,'result.json'),JSON.stringify(snapshot,null,2));
 console.log('Passed speech reading of saved clips, real local OCR on video, no false marker on gameplay fixture, related topics, saved notes/review/favorites, restart persistence and ordered audiovisual join (including a silent source).');
}finally{service.close();}
