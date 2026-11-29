// Regression tests for the storage findings of the independent 0.23.0 review (SF-01, SF-02).
// Synthetic files only. "Crash" means: the move stops dead at that step, the service is closed without any
// clean-up, and a new service is started on the same folders, as after the app was killed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CaptureService } from '../desktop/capture-service.js';
import { CaptureTools } from '../desktop/capture-tools.js';
import { clipFolder } from '../desktop/clip-storage.js';

const ids=['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','cccccccc-cccc-4ccc-8ccc-ccccccccccc2','dddddddd-dddd-4ddd-8ddd-ddddddddddd3'];
const clip=(id:string)=>({id,source_id:id,streamer:'sodapoppin',game:'',created_at:'2026-11-15T10:05:00Z',status:'ready',message:'',duration:30,event_offset:5,trim_start:0,trim_end:30,reason:'test',width:1920,height:1080,fps:60,transcript:[],original_url:`studio-capture://candidate/${id}/original`});
async function setup() {
  const base=await mkdtemp(path.join(tmpdir(),'sf-review-storage-')),directory=path.join(base,'appdata','captures');await mkdir(directory,{recursive:true});
  const db=new DatabaseSync(path.join(directory,'captures.sqlite'));db.exec('CREATE TABLE candidates (id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  for(const id of ids){await mkdir(path.join(directory,id));await writeFile(path.join(directory,id,'original.mp4'),`video ${id}`);await writeFile(path.join(directory,id,'poster.jpg'),`poster ${id}`);db.prepare('INSERT INTO candidates VALUES (?,?)').run(id,JSON.stringify(clip(id)));}
  db.close();
  let fault:(stage:string)=>void=()=>{};
  const open=()=>new CaptureService({directory,python:'unused',tools:new CaptureTools({directory:path.join(directory,'tools'),python:'unused',script:'unused',changed(){}}),changed(){},fault:stage=>fault(stage)});
  return {base,directory,open,setFault:(f:(stage:string)=>void)=>{fault=f;}};
}
// Every clip must resolve to a file with its original bytes, and exist in exactly one place.
async function intact(service:CaptureService,directory:string,target:string) {
  for(const id of ids) {
    const media=await service.media(id,'original');assert.equal(await readFile(media.file,'utf8'),`video ${id}`,`${id} readable`);
    const places=[path.join(directory,id),clipFolder(target,clip(id))].filter(existsSync);assert.equal(places.length,1,`${id} exists once: ${places.join(' + ')}`);
  }
}
const crash=()=>Object.assign(new Error('simulated crash'),{crash:true});
const stages=(count:number)=>['journal',...Array.from({length:count},(_,i)=>`item:${i}`),'before-db','after-db','after-settings',...Array.from({length:count},(_,i)=>`cleanup:${i}`),'before-journal-remove'];

for(const copy of [false,true]) {
  test(`SF-01: a crash at any step of a ${copy?'copy (other drive)':'same-drive rename'} move never loses a clip`,async()=>{
    for(const stage of stages(ids.length)) {
      if(!copy&&stage.startsWith('cleanup'))continue; // rename moves have no old copies to remove
      const {base,directory,open,setFault}=await setup(),target=path.join(base,'chosen');
      try {
        let service=open();setFault(s=>{if(s===stage)throw crash();});
        await assert.rejects(service.moveTo(target,{copy}),/simulated crash/,stage);
        service.close();setFault(()=>{});service=open();
        try {
          await intact(service,directory,target);
          assert.equal(existsSync(path.join(directory,'storage-move.json')),false,`${stage}: journal settled`);
          const done=['after-db','after-settings','before-journal-remove'].includes(stage)||stage.startsWith('cleanup');
          assert.equal(service.storage().root,done?path.resolve(target):path.join(directory,'clips'),`${stage}: folder setting matches where the clips are`);
          // The app is usable afterwards: a normal move still works.
          assert.equal((await service.moveTo(path.join(base,'second'),{copy})).moved,ids.length);await intact(service,directory,path.join(base,'second'));
        }finally{service.close();}
      }finally{await rm(base,{recursive:true,force:true});}
    }
  });
  test(`SF-02: a failure at any step of a ${copy?'copy':'rename'} move leaves the clip list and files together, and says so truthfully`,async()=>{
    for(const stage of stages(ids.length)) {
      if(!copy&&stage.startsWith('cleanup'))continue;
      const {base,directory,open,setFault}=await setup(),target=path.join(base,'chosen');
      try {
        const service=open();setFault(s=>{if(s===stage)throw new Error('disk error');});
        const late=['after-settings','before-journal-remove'].includes(stage)||stage.startsWith('cleanup');
        try {
          if(late)assert.equal((await service.moveTo(target,{copy})).moved,ids.length,`${stage}: the move had already taken effect`);
          else await assert.rejects(service.moveTo(target,{copy}),/was undone/,stage);
          for(const id of ids)assert.equal(await readFile((await service.media(id,'original')).file,'utf8'),`video ${id}`,`${stage}: ${id} readable right away`);
          assert.equal(service.storage().root,late?path.resolve(target):path.join(directory,'clips'));
        }finally{service.close();}
        setFault(()=>{});const again=open();try{await intact(again,directory,target);assert.equal(existsSync(path.join(directory,'storage-move.json')),false);}finally{again.close();}
      }finally{await rm(base,{recursive:true,force:true});}
    }
  });
}
test('SF-02: when the folder setting cannot be saved, the clip list goes back to the old folders (the review reproduction)',async()=>{
  const {base,directory,open}=await setup(),target=path.join(base,'chosen');
  try {
    await mkdir(path.join(directory,'storage.json')); // a directory in its place makes saving the setting fail
    const service=open();
    try {
      await assert.rejects(service.moveTo(target),/was undone/);
      for(const id of ids)assert.equal((await service.media(id,'original')).file,path.join(directory,id,'original.mp4'));
    }finally{service.close();}
    const again=open();try{await intact(again,directory,target);}finally{again.close();}
  }finally{await rm(base,{recursive:true,force:true});}
});
test('SF-02: if the undo itself fails, nothing is called undone, every clip still opens, and the next start tidies up',async()=>{
  for(const copy of [false,true])for(const failing of ['rollback-db','rollback-item:1']) {
    const {base,directory,open,setFault}=await setup(),target=path.join(base,'chosen');
    try {
      const service=open();setFault(s=>{if(s==='after-db'||s===failing)throw new Error('disk error');});
      try {
        await assert.rejects(service.moveTo(target,{copy}),e=>!/was undone/.test(String(e))&&/still open/.test(String(e)),`${copy} ${failing}`);
        for(const id of ids)assert.equal(await readFile((await service.media(id,'original')).file,'utf8'),`video ${id}`);
      }finally{service.close();}
      setFault(()=>{});const again=open();
      try{for(const id of ids)assert.equal(await readFile((await again.media(id,'original')).file,'utf8'),`video ${id}`);await intact(again,directory,target);}finally{again.close();}
    }finally{await rm(base,{recursive:true,force:true});}
  }
});
test('SF-01: recovery never deletes a folder unless the one in use holds the same files; a journal from 0.20–0.23 is handled too',async()=>{
  const {base,directory,open}=await setup(),target=path.join(base,'chosen');
  try {
    // The exact state from the review: old-format journal, folder already renamed, clip list not yet updated.
    const moved=clipFolder(target,clip(ids[0]));await mkdir(path.dirname(moved),{recursive:true});await rename(path.join(directory,ids[0]),moved);
    // A second clip whose copy at the target is different from the original (not a copy of it): it must be kept, not deleted.
    const odd=clipFolder(target,clip(ids[1]));await mkdir(odd,{recursive:true});await writeFile(path.join(odd,'original.mp4'),'different bytes, longer than the original');
    await writeFile(path.join(directory,'storage-move.json'),JSON.stringify({items:[{id:ids[0],from:path.join(directory,ids[0]),to:moved},{id:ids[1],from:path.join(directory,ids[1]),to:odd},{id:ids[2],from:'C:\\Windows',to:'C:\\Users'}]}));
    const service=open();
    try {
      assert.equal(await readFile((await service.media(ids[0],'original')).file,'utf8'),`video ${ids[0]}`,'the only copy survived and is readable');
      assert.equal(existsSync(odd),true,'a folder that is not a copy is never deleted');assert.equal(await readFile((await service.media(ids[1],'original')).file,'utf8'),`video ${ids[1]}`);
      assert.equal(existsSync('C:/Windows'),true,'paths that are not clip folders are ignored');
      assert.equal(existsSync(path.join(directory,'storage-move.json')),false,'every clip is readable, so the journal is settled');
      // Moving there later is refused for the clip whose place is taken, and undone as a whole.
      await assert.rejects(service.moveTo(target),/was undone/);assert.equal(await readFile(path.join(odd,'original.mp4'),'utf8'),'different bytes, longer than the original');
      for(const id of ids)assert.equal(await readFile((await service.media(id,'original')).file,'utf8'),`video ${id}`);
    }finally{service.close();}
  }finally{await rm(base,{recursive:true,force:true});}
});

test('SF-01: a copy that was cut off in the middle of a file is removed on the next start, and the original is untouched',async()=>{
  const {base,directory,open}=await setup(),target=path.join(base,'chosen');
  try {
    const half=clipFolder(target,clip(ids[1]))+'.partial';await mkdir(half,{recursive:true});await writeFile(path.join(half,'original.mp4'),'vid');
    await writeFile(path.join(directory,'storage-move.json'),JSON.stringify({version:2,mode:'copy',root_before:path.join(directory,'clips'),root_after:target,items:ids.map(id=>({id,from:path.join(directory,id),to:clipFolder(target,clip(id))}))}));
    const service=open();
    try{await intact(service,directory,target);assert.equal(existsSync(half),false);assert.equal(existsSync(path.join(directory,'storage-move.json')),false);assert.equal(service.storage().root,path.join(directory,'clips'));assert.equal((await service.moveTo(target,{copy:true})).moved,3);await intact(service,directory,target);}finally{service.close();}
  }finally{await rm(base,{recursive:true,force:true});}
});
