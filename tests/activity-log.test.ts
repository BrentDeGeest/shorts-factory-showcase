import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ActivityLog, activity, clean, useActivityLog } from '../desktop/activity-log.js';
import { MediaError, logDetail, runMedia, toolName } from '../desktop/capture-process.js';

test('log lines never carry paths, tokens or secrets', () => {
  const out=clean({file:'C:\\Users\\someone\\Videos\\clip.mp4: No such file',url:'https://video.ttvnw.net/v1/segment/abc.ts?sig=123&token=xyz',access_token:'ya29.secret',nested:{password:'p',n:1.23456}}) as Record<string,any>;
  assert.equal(out.file,'….mp4: No such file');
  assert.equal(out.url,'https://video.ttvnw.net/…');
  assert.equal(out.access_token,'[hidden]');
  assert.deepEqual(out.nested,{password:'[hidden]',n:1.235});
  assert.equal((clean('x'.repeat(1000)) as string).length,300);
});

// The cases found in the 0.72 review (Codex, 27 Nov 2026).
test('names in paths, file links, relative links with tokens and the user name are hidden too', () => {
  assert.equal(clean("C:\\Users\\O'Brien\\Videos\\private talk.mp4"),'….mp4');
  assert.equal(clean('C:\\Users\\alice'),'…');
  assert.equal(clean('opened file:///C:/x/y.mp4?token=sample'),'opened [file]');
  assert.equal(clean('PUT /upload/session?token=sample&part=2'),'PUT /upload/session?token=[hidden]&part=2');
  assert.equal(clean('Authorization: Bearer ya29.abc'),'Authorization: Bearer [hidden]');
  assert.equal(clean(`signed in as ${os.userInfo().username} today`),'signed in as [user] today');
  assert.equal(clean('Unexpected token in JSON at "and then I said the secret plan"'),'Unexpected token in JSON at "…"');
  assert.equal(clean('Location: /upload/session?upload_id=opaque-secret-0123456789'),'Location: /upload/session?upload_id=[hidden]');
  assert.equal(clean('Location: /upload/session?upload_id=opaque-secret'),'Location: /upload/session?upload_id=[hidden]');
});

test('a failed speech/music run logged again elsewhere (music-removal-skipped) keeps only its error type', async () => {
  const error=await runMedia(process.execPath,['-e',"console.error('RuntimeError: and then I said the plan');process.exit(1)",'music-separate.py']).catch(e=>e);
  assert.ok(error instanceof MediaError);assert.equal(error.detail,'RuntimeError: and then I said the plan');// shown in the app
  assert.deepEqual(clean(error),{message:'Media operation failed',detail:'RuntimeError'});
});

test('speech and music tools never put their own text in the log, only the error type', () => {
  const py=['C:\\app\\python.exe',['-I','C:\\app\\desktop\\music-separate.py']] as const;
  assert.equal(logDetail(py[0],[...py[1]],'RuntimeError: and then I told chat the plan'),'RuntimeError');
  assert.equal(logDetail('C:\\w\\whisper-cli.exe',[],'and then I told chat the plan'),'(the reason is shown in the app only)');
  assert.equal(logDetail('C:\\x\\ffmpeg.exe',[],'Invalid argument'),'Invalid argument');
  // The stream downloader's reason is kept (27 Nov: uhn's feed loss was logged without it).
  assert.equal(logDetail('C:\\app\\python.exe',['-I','-m','yt_dlp','--x'],'ERROR: [twitch:stream] uhn: The channel is not currently live'),'ERROR: [twitch:stream] uhn: The channel is not currently live');
  assert.equal(clean(logDetail('C:\\app\\python.exe',['-m','yt_dlp'],'ERROR: unable to download https://usher.ttvnw.net/api/channel/hls/uhn.m3u8?sig=abc')),'ERROR: unable to download https://usher.ttvnw.net/…');
});

test('a JSON error is named only, and logging never throws', () => {
  let parse:unknown;try{JSON.parse('{"text":"what the streamer said"');}catch(e){parse=e;}
  assert.deepEqual(clean(parse),{message:'the file was not in the expected format',type:'SyntaxError'});
  const log=new ActivityLog(path.join(os.tmpdir(),'activity-throw-'+process.pid));
  const nasty={get boom(){throw new Error('getter');}};
  assert.doesNotThrow(()=>log.event('x','y',nasty as any));
  assert.doesNotThrow(()=>log.step('x','y').fail({toString(){throw new Error('no');}}));
});

test('events and timed steps are written as JSON lines, and the file rotates at its limit', async () => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'activity-'));
  try{
    const log=new ActivityLog(dir,600);
    log.event('app','start',{version:'0.72.0'});
    const step=log.step('render','phone',{short:'aed49cd2'});
    step.fail(new MediaError('Media operation failed','Invalid argument'),{reason:'the video tool reported “Invalid argument”'});
    const lines=readFileSync(log.path,'utf8').trim().split('\n').map(l=>JSON.parse(l));
    assert.deepEqual(lines.map(l=>`${l.area} ${l.what}`),['app start','render phone:start','render phone:fail']);
    assert.equal(lines[2].level,'error');assert.equal(lines[2].error.detail,'Invalid argument');assert.equal(typeof lines[2].ms,'number');
    for(let i=0;i<10;i++)log.event('clip','saved',{clip:String(i)});
    assert.ok(existsSync(path.join(dir,'activity.1.jsonl')));
    assert.ok(readFileSync(log.path,'utf8').length<=600);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('a failed tool run is logged by the media runner, with the tool and its reason', async () => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'activity-'));
  try{
    const log=new ActivityLog(dir);useActivityLog(log);
    await assert.rejects(runMedia(process.execPath,['-e',"console.error('C:'+String.fromCharCode(92)+'Temp'+String.fromCharCode(92)+'x.wav: Invalid data found');process.exit(3)"]),(e:unknown)=>e instanceof MediaError&&e.detail==='…: Invalid data found');
    const last=JSON.parse(readFileSync(log.path,'utf8').trim().split('\n').at(-1)!);
    assert.equal(last.area,'media');assert.equal(last.code,3);assert.equal(last.detail,'(the reason is shown in the app only)');assert.equal(last.tool,'node');
  }finally{useActivityLog(undefined);await rm(dir,{recursive:true,force:true});}
  activity.event('app','nothing');// without a log nothing happens
});

test('tool names say which step ran, without paths', () => {
  assert.equal(toolName('C:\\x\\ffmpeg.exe',['-i','a']),'ffmpeg');
  assert.equal(toolName('C:\\app\\python.exe',['-I','-X','utf8','C:\\app\\desktop\\music-separate.py','x']),'python music-separate.py');
  assert.equal(toolName('C:\\app\\python.exe',['-I','-m','yt_dlp','--x']),'python -m yt_dlp');
});
