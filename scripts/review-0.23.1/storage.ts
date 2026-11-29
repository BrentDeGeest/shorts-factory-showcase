// node --import tsx scripts/review-0.23.1/storage.ts [existing scratch parent on another drive]
// Child termination is real; stage notification uses the production fault hook without throwing.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,stat,rename} from 'node:fs/promises';
import {writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {ID,clip,seedCapture,capture} from './fixtures.js';
import {clipFolder} from '../../desktop/clip-storage.js';
const wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
if(process.argv[2]==='child'){
 const [directory,target,stage,marker,mode]=process.argv.slice(3);
 const s=capture(directory,at=>{if(at===stage){writeFileSync(marker,at);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);}});
 if(stage==='refolder'){
  const internals=s as any,save=internals.persist.bind(s);
  internals.persist=(c:any)=>{if(c.dir?.includes('Changed game')){writeFileSync(marker,'renamed before database write');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);}save(c);};
  s.annotate(ID,{game:'Changed game',spread:false});
 }else{await s.moveTo(target,{copy:mode==='copy'});s.close();process.exit(0);}
}
if(process.argv[2]==='child')await new Promise(()=>{});
const external=process.argv[2],base=await mkdtemp(path.join(tmpdir(),'sf0231-storage-'));
const extra=external?await mkdtemp(path.join(path.resolve(external),'sf0231-review-')):undefined;
try{
 for(const mode of ['rename','copy',...(extra?['cross-drive']:[])])for(const stage of ['journal','item:0','after-db','after-settings']){
  const directory=path.join(base,`${mode}-${stage.replace(':','-')}`);await seedCapture(directory);
  const target=path.join(extra??base,`target-${mode}-${stage.replace(':','-')}`),marker=path.join(directory,'kill-marker');
  const child=spawn(process.execPath,['--import','tsx',fileURLToPath(import.meta.url),'child',directory,target,stage,marker,mode],{stdio:'ignore',windowsHide:true});
  const exited=new Promise(r=>child.once('exit',r));
  try{for(let n=0;!existsSync(marker);n++){assert.ok(n<150&&child.exitCode===null,'child did not reach boundary');await wait(100);}child.kill('SIGKILL');await exited;
   const s=capture(directory);try{assert.equal(await readFile((await s.media(ID,'original')).file,'utf8'),'synthetic original');assert.equal(existsSync(path.join(directory,'storage-move.json')),false);}finally{s.close();}
   console.log('PASS real child kill',mode,stage);
  }finally{if(child.exitCode===null){child.kill('SIGKILL');await exited;}}
 }
 // Actual interruption during fs.cp: a large synthetic file, no mocked copy implementation.
 const directory=path.join(base,'mid-copy');await seedCapture(directory);const from=path.join(directory,ID,'original.mp4');await writeFile(from,Buffer.alloc(256*1024*1024,0x5a));
 const target=path.join(extra??base,'mid-copy-target'),partial=clipFolder(target,clip)+'.partial';
 const child=spawn(process.execPath,['--import','tsx',fileURLToPath(import.meta.url),'child',directory,target,'after-settings',path.join(directory,'marker'),'copy'],{stdio:'ignore',windowsHide:true});const exited=new Promise(r=>child.once('exit',r));
 let caught=false;
 try{for(let n=0;n<3000;n++){const size=await stat(path.join(partial,'original.mp4')).then(s=>s.size).catch(()=>-1);if(size>=0&&size<256*1024*1024){caught=true;break;}if(existsSync(path.join(directory,'marker')))break;await wait(1);}child.kill('SIGKILL');await exited;
  const s=capture(directory);try{const bytes=await readFile((await s.media(ID,'original')).file);assert.equal(bytes.length,256*1024*1024);assert.ok(bytes.every(v=>v===0x5a));}finally{s.close();}console.log(caught?'PASS interrupted in-progress copy':'LIMIT copy finished before polling caught partial file','original intact');
 }finally{if(child.exitCode===null){child.kill('SIGKILL');await exited;}}
 // Game edits move files too, but bypass the journal. Pause at the actual persistence boundary.
 const gameDir=path.join(base,'game');await seedCapture(gameDir);let gameService=capture(gameDir);await gameService.moveTo(path.join(base,'game-root'));gameService.close();const marker=path.join(gameDir,'marker');
 const gameChild=spawn(process.execPath,['--import','tsx',fileURLToPath(import.meta.url),'child',gameDir,'unused','refolder',marker,'rename'],{stdio:'ignore',windowsHide:true});const gameExit=new Promise(r=>gameChild.once('exit',r));
 try{for(let n=0;!existsSync(marker);n++){assert.ok(n<150&&gameChild.exitCode===null);await wait(100);}gameChild.kill('SIGKILL');await gameExit;gameService=capture(gameDir);await assert.rejects(gameService.media(ID,'original'));gameService.close();console.log('BUG real kill during game refolder leaves original unreachable after restart');}finally{if(gameChild.exitCode===null){gameChild.kill('SIGKILL');await gameExit;}}
 // SF-02 independent final-settings failure.
 const rollback=path.join(base,'rollback');await seedCapture(rollback);await mkdir(path.join(rollback,'storage.json'));let s=capture(rollback);await assert.rejects(s.moveTo(path.join(base,'rollback-target')),/undone/);assert.equal(await readFile((await s.media(ID,'original')).file,'utf8'),'synthetic original');s.close();console.log('PASS settings failure restores reachability');
 // Recovery's size-only equivalence accepts different content of equal size.
 const corrupt=path.join(base,'same-size');await seedCapture(corrupt);const other=clipFolder(path.join(base,'corrupt-target'),clip);await mkdir(other,{recursive:true});await writeFile(path.join(other,'original.mp4'),'synthetic original');await writeFile(path.join(corrupt,ID,'original.mp4'),'X'.repeat('synthetic original'.length));await writeFile(path.join(corrupt,'storage-move.json'),JSON.stringify({items:[{id:ID,from:path.join(corrupt,ID),to:other}]}));s=capture(corrupt);assert.equal(existsSync(other),false);assert.equal(await readFile((await s.media(ID,'original')).file,'utf8'),'X'.repeat('synthetic original'.length));s.close();console.log('OBSERVED recovery deletes good copy when retained copy has equal-size corruption');
}finally{assert.equal(path.dirname(base),tmpdir());await rm(base,{recursive:true,force:true});if(extra){assert.equal(path.dirname(extra),path.resolve(external!));assert.ok(path.basename(extra).startsWith('sf0231-review-'));await rm(extra,{recursive:true,force:true});}}
