import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { streamSource, StreamWatchlist, watchFailure } from '../desktop/watchlist.js';

test('stream sources canonicalize channels/video links and drop tracking or secret parameters',()=>{
  assert.deepEqual(streamSource('https://twitch.tv/Some_Channel?token=not-retained'),{provider:'twitch',kind:'channel',identity:'some_channel',url:'https://www.twitch.tv/some_channel',suggested_name:'some_channel'});
  assert.equal(streamSource('https://youtube.com/@Creator?tracking=ignored').url,'https://www.youtube.com/@Creator/live');
  assert.equal(streamSource('https://youtube.com/@Creator/live').identity,'@creator');
  assert.equal(streamSource('https://youtube.com/channel/UCabcdefghijklmnopqrstuv').kind,'channel');
  for(const link of ['https://youtu.be/jNQXAC9IVRw?t=2','https://youtube.com/live/jNQXAC9IVRw','https://youtube.com/watch?v=jNQXAC9IVRw&list=ignored']) assert.equal(streamSource(link).url,'https://www.youtube.com/watch?v=jNQXAC9IVRw');
  for(const link of ['https://youtube.com.evil.test/@creator','https://clips.twitch.tv/example','https://twitch.tv/directory','https://twitch.tv/streamer/videos','http://twitch.tv/streamer','https://user:pass@twitch.tv/streamer','https://twitch.tv:8888/streamer','file:///video.mp4','https://127.0.0.1/watch?v=jNQXAC9IVRw','https://youtube.com/playlist?list=example']) assert.throws(()=>streamSource(link));
});

test('watchlist add/dedupe, per-stream inclusion, persistence, bounded inputs and removal',async t=>{
  const root=path.resolve('artifacts');await mkdir(root,{recursive:true});
  const directory=await mkdtemp(path.join(root,'watchlist-test-'));
  const file=path.join(directory,'watchlist.sqlite');
  let store=new StreamWatchlist(file);
  t.after(async()=>{store.close();assert.equal(path.dirname(directory),root);await rm(directory,{recursive:true,force:true});});
  store.add({url:'https://www.twitch.tv/test_streamer',name:'My favourite stream'});
  store.add({url:'https://www.youtube.com/@TestCreator/live'});
  const twitch=store.list().find(item=>item.provider === 'twitch')!;
  assert.throws(()=>store.add({url:'https://twitch.tv/TEST_STREAMER?ref=other'}),/already/);
  assert.throws(()=>store.add({url:'https://twitch.tv/other',name:'x'.repeat(81)}),/80/);
  assert.throws(()=>store.setEnabled(twitch.id,'false'));
  store.setEnabled(twitch.id,false);
  store.close();store=new StreamWatchlist(file);
  assert.equal(store.list().find(item=>item.id === twitch.id)?.enabled,false);
  assert.equal(store.list().find(item=>item.id === twitch.id)?.name,'My favourite stream');
  assert.equal(store.list().find(item=>item.provider === 'youtube')?.enabled,true);
  assert.equal(store.openUrl(twitch.id),'https://www.twitch.tv/test_streamer');
  assert.throws(()=>store.openUrl('https://example.com'));
  assert.throws(()=>store.remove('../watchlist.sqlite'));
  const db=new DatabaseSync(file);
  db.prepare('UPDATE streams SET url=? WHERE id=?').run('file:///sensitive',twitch.id);
  assert.throws(()=>store.openUrl(twitch.id));
  db.prepare('UPDATE streams SET url=? WHERE id=?').run('https://twitch.tv/different_streamer',twitch.id);
  assert.throws(()=>store.openUrl(twitch.id));db.close();
  store.remove(twitch.id);
  assert.equal(store.list().length,1);
  assert.throws(()=>store.remove(twitch.id),/no longer/);
  assert.equal(watchFailure(new Error('private raw database path')).message.includes('private raw'),false);
});

test('newer watchlist schemas are refused without wiping the saved database',async t=>{
  const root=path.resolve('artifacts');await mkdir(root,{recursive:true});
  const directory=await mkdtemp(path.join(root,'watchlist-future-'));
  const file=path.join(directory,'watchlist.sqlite');
  t.after(async()=>{assert.equal(path.dirname(directory),root);await rm(directory,{recursive:true,force:true});});
  const db=new DatabaseSync(file);db.exec('PRAGMA user_version=99; CREATE TABLE future(value TEXT); INSERT INTO future VALUES(\'keep\');');db.close();
  const original=await readFile(file);
  assert.throws(()=>new StreamWatchlist(file));
  assert.deepEqual(await readFile(file),original);
});
