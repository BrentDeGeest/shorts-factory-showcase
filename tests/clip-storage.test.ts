import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CaptureService } from '../desktop/capture-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import { folderName, clipFolder, copyVerified, checkTarget } from '../desktop/clip-storage.js';

const ids=['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','cccccccc-cccc-4ccc-8ccc-ccccccccccc2'];
const clip=(id:string,extra:object={})=>({id,source_id:id,streamer:'sodapoppin',game:'',created_at:'2026-11-15T10:05:00Z',status:'ready',message:'',duration:30,event_offset:5,trim_start:0,trim_end:30,reason:'test',width:1920,height:1080,fps:60,transcript:[],original_url:`studio-capture://candidate/${id}/original`,...extra});
// Two clips saved the old way (files in <app data>/captures/<id>), as before 0.20.0. Synthetic bytes, not video.
async function setup(rows=ids.map(id=>clip(id))) {
  const base=await mkdtemp(path.join(tmpdir(),'clip-storage-')),directory=path.join(base,'appdata','captures');await mkdir(directory,{recursive:true});
  const db=new DatabaseSync(path.join(directory,'captures.sqlite'));db.exec('CREATE TABLE candidates (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  for(const row of rows){const dir=(row as {dir?:string}).dir??path.join(directory,row.id);await mkdir(dir,{recursive:true});await writeFile(path.join(dir,'original.mp4'),`video ${row.id}`);db.prepare('INSERT INTO candidates VALUES (?,?)').run(row.id,JSON.stringify(row));}
  db.close();
  const open=()=>new CaptureService({directory,python:'unused',tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){}});
  return {base,directory,open};
}
const settle=()=>new Promise(resolve=>setTimeout(resolve,150));

test('folder names are safe on Windows and clips are laid out as streamer / game / clip',()=>{
  assert.equal(folderName('World of Warcraft: Classic','x'),'World of Warcraft Classic');
  assert.equal(folderName('con','fallback'),'fallback');assert.equal(folderName(' .. ','fallback'),'fallback');assert.equal(folderName('a/b\\c?.','x'),'a b c');
  const dir=clipFolder('D:\\Clips',{id:ids[0],streamer:'sodapoppin',game:'World of Warcraft',created_at:'2026-11-15T10:05:00Z'});
  assert.equal(path.dirname(path.dirname(dir)),path.join('D:\\Clips','sodapoppin'));assert.equal(path.basename(path.dirname(dir)),'World of Warcraft');assert.match(path.basename(dir),/^2026-11-15 \d\d\.05 bbbbbbbb$/);
  assert.equal(path.basename(path.dirname(clipFolder('D:\\Clips',{id:ids[0],streamer:'sodapoppin',created_at:'x'}))),'No game yet');
});

test('moving to a chosen folder sorts every clip into streamer / game folders, removes the old copies and survives a restart',async()=>{
  const {base,directory,open}=await setup([clip(ids[0],{game:'World of Warcraft'}),clip(ids[1])]);let service=open();
  try {
    const target=path.join(base,'D drive','My clips');
    assert.equal(service.storage().root,path.join(directory,'clips'));assert.equal((await service.storageInfo()).elsewhere,2);
    assert.equal(service.snapshot().candidates.some(c=>'dir' in c),false,'file paths are not sent to the window');
    assert.deepEqual(await service.moveTo(target),{moved:2});
    const first=(await service.media(ids[0],'original')).file,second=(await service.media(ids[1],'original')).file;
    assert.ok(first.startsWith(path.join(target,'sodapoppin','World of Warcraft')+path.sep),first);assert.ok(second.startsWith(path.join(target,'sodapoppin','No game yet')+path.sep),second);
    assert.equal(await readFile(first,'utf8'),`video ${ids[0]}`);
    assert.equal(existsSync(path.join(directory,ids[0])),false,'old copy removed');assert.equal(existsSync(path.join(directory,'storage-move.json')),false);
    assert.equal(service.storage().root,path.resolve(target));assert.equal((await service.storageInfo()).elsewhere,0);
    service.close();service=open();
    assert.equal(service.storage().root,path.resolve(target));assert.equal((await service.media(ids[1],'original')).file,second);
    // Confirming the game moves the clip to that game's folder and removes the empty "No game yet" folder.
    service.annotate(ids[1],{game:'Grand Theft Auto VI'});await settle();
    const moved=(await service.media(ids[1],'original')).file;
    assert.ok(moved.startsWith(path.join(target,'sodapoppin','Grand Theft Auto VI')+path.sep),moved);assert.equal(existsSync(path.join(target,'sodapoppin','No game yet')),false);
    // Deleting a clip removes its folder and folders it leaves empty, never the clips folder itself.
    await service.remove(ids[1]);assert.equal(existsSync(path.join(target,'sodapoppin','Grand Theft Auto VI')),false);assert.ok(existsSync(target));
    // Other files in the chosen folder are never touched.
    await writeFile(path.join(target,'my notes.txt'),'keep');await service.moveTo(target);assert.equal(await readFile(path.join(target,'my notes.txt'),'utf8'),'keep');
  }finally{service.close();await rm(base,{recursive:true,force:true});}
});

test('moving to another drive copies, checks and only then removes the old copies',async()=>{
  const {base,directory,open}=await setup();const service=open();
  try {
    const target=path.join(base,'other drive');
    assert.deepEqual(await service.moveTo(target,{copy:true}),{moved:2});
    for(const id of ids){const file=(await service.media(id,'original')).file;assert.ok(file.startsWith(target+path.sep));assert.equal(await readFile(file,'utf8'),`video ${id}`);assert.equal(existsSync(path.join(directory,id)),false);}
    // A failed copy (the place is taken) is undone, and the clips stay readable where they are.
    const back=path.join(base,'third');await mkdir(clipFolder(back,clip(ids[1])),{recursive:true});await writeFile(path.join(clipFolder(back,clip(ids[1])),'x'),'taken');
    await assert.rejects(service.moveTo(back,{copy:true}),/undone/);assert.equal(existsSync(clipFolder(back,clip(ids[0]))),false);
    for(const id of ids)assert.ok((await service.media(id,'original')).file.startsWith(target+path.sep));
  }finally{service.close();await rm(base,{recursive:true,force:true});}
});

test('a move that fails half-way is undone and leaves every clip where it was',async()=>{
  const {base,directory,open}=await setup();const service=open();
  try {
    const target=path.join(base,'target'),blocked=clipFolder(target,clip(ids[1]));
    // Something already sits where the second clip would go.
    await mkdir(blocked,{recursive:true});await writeFile(path.join(blocked,'other.txt'),'not ours');
    await assert.rejects(service.moveTo(target),/undone/);
    for(const id of ids)assert.equal((await service.media(id,'original')).file,path.join(directory,id,'original.mp4'));
    assert.equal(existsSync(path.join(directory,ids[0],'original.mp4')),true);assert.equal(await readFile(path.join(blocked,'other.txt'),'utf8'),'not ours');
    assert.equal(existsSync(clipFolder(target,clip(ids[0]))),false,'the first clip went back');
    assert.equal(service.storage().root,path.join(directory,'clips'),'the folder setting did not change');
  }finally{service.close();await rm(base,{recursive:true,force:true});}
});

test('a missing drive is reported and never replaced by another folder; capture waits for it',async()=>{
  const {base,directory,open}=await setup();
  await writeFile(path.join(directory,'storage.json'),JSON.stringify({version:1,root:path.join(base,'unplugged drive','Clips')}));
  const service=open();
  try {
    assert.equal(service.storage().missing,true);assert.equal(existsSync(path.join(base,'unplugged drive')),false,'the missing folder is not recreated');
    await assert.rejects(service.start('dddddddd-dddd-4ddd-8ddd-ddddddddddd4','sodapoppin'),/not available/);
    assert.equal((await service.media(ids[0],'original')).file,path.join(directory,ids[0],'original.mp4'),'older clips still play');
  }finally{service.close();await rm(base,{recursive:true,force:true});}
});

test('after a crash during a move, the copy the clip list does not use is removed',async()=>{
  const {base,directory}=await setup();
  const target=path.join(base,'target'),moved=clipFolder(target,clip(ids[0])),half=clipFolder(target,clip(ids[1]));
  // Clip 1 had been switched to its new folder; clip 2 was still being copied.
  await mkdir(moved,{recursive:true});await writeFile(path.join(moved,'original.mp4'),`video ${ids[0]}`);await mkdir(half+'.partial',{recursive:true});await writeFile(path.join(half+'.partial','original.mp4'),'vid');
  const db=new DatabaseSync(path.join(directory,'captures.sqlite'));db.prepare('UPDATE candidates SET data=? WHERE id=?').run(JSON.stringify(clip(ids[0],{dir:moved})),ids[0]);db.close();
  await writeFile(path.join(directory,'storage-move.json'),JSON.stringify({items:[{id:ids[0],from:path.join(directory,ids[0]),to:moved},{id:ids[1],from:path.join(directory,ids[1]),to:half}]}));
  const service=new CaptureService({directory,python:'unused',tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){}});
  try {
    await settle();
    assert.equal(existsSync(path.join(directory,ids[0])),false,'old copy of the switched clip removed');assert.equal(existsSync(half+'.partial'),false,'unfinished copy removed');
    assert.equal(existsSync(path.join(directory,ids[1],'original.mp4')),true);assert.equal((await service.media(ids[0],'original')).file,path.join(moved,'original.mp4'));
    assert.equal(existsSync(path.join(directory,'storage-move.json')),false);
  }finally{service.close();await rm(base,{recursive:true,force:true});}
});

test('copies are checked file by file; the app data folder and unwritable places are refused',async()=>{
  const base=await mkdtemp(path.join(tmpdir(),'clip-copy-'));
  try {
    const from=path.join(base,'from'),to=path.join(base,'to','x');await mkdir(from);await writeFile(path.join(from,'original.mp4'),'abc');await writeFile(path.join(from,'poster.jpg'),'p');
    await copyVerified(from,to);assert.deepEqual((await readdir(to)).sort(),['original.mp4','poster.jpg']);
    await assert.rejects(copyVerified(from,to),/already exists/);
    const app=path.join(base,'appdata');await mkdir(app);
    await assert.rejects(checkTarget(path.join(app,'somewhere'),app,path.join(app,'clips')),/outside/);
    assert.ok(await checkTarget(path.join(app,'clips'),app,path.join(app,'clips'))>0,'the default folder itself is allowed');
    await assert.rejects(checkTarget('relative\\folder',app,path.join(app,'clips')),/Choose a folder/);
  }finally{await rm(base,{recursive:true,force:true});}
});
