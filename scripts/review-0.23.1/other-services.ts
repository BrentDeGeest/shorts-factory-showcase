import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {CaptureService} from '../../desktop/capture-service.js';
import {UpdateService} from '../../desktop/update-service.js';
import {ID,tools,seedCapture,capture,seedShort,shorts,settings} from './fixtures.js';
const base=await mkdtemp(path.join(tmpdir(),'sf0231-other-'));
try{
 const directory=path.join(base,'capture');await seedCapture(directory);let s=capture(directory);const root=path.join(base,'chosen');await s.moveTo(root);await rename(root,root+'-offline');assert.equal(s.storage().missing,false);s.close();console.log('BUG chosen root disappears while running but missing stays false');
 s=capture(directory);assert.equal(s.storage().missing,true);await rename(root+'-offline',root);assert.equal(s.storage().missing,true);await assert.rejects(s.start(ID,'synthetic'),/not available/);s.close();console.log('BUG restored root still prevents capture until restart or move');
 const broken=tools();broken.ensure=async()=>{throw Error('Synthetic tools unavailable');};s=new CaptureService({directory:path.join(base,'start'),python:'unused',tools:broken,changed(){}});
 await s.start(ID,'synthetic');assert.equal(s.snapshot().buffers[0].status,'error');s.close();console.log('BUG capture start resolves successfully despite error buffer; list counts it as started');
 const d=path.join(base,'thumb');await seedShort(d,{thumbnail:{time:2,title:true,version:'33333333-3333-4333-8333-333333333333',hash:'synthetic-old-title-hash',url:'synthetic'}});const sh=shorts(d);sh.save(ID,{title:'Changed title',description:'Synthetic',tags:[],settings,captions:[]});sh.approve(ID);assert.equal(sh.snapshot().projects[0].thumbnail?.hash,'synthetic-old-title-hash');sh.close();console.log('OBSERVED title edit and reapproval retains old title-bearing thumbnail identity');
 class Engine extends EventEmitter {async checkForUpdates(){return {};};quitAndInstall(){}}
 const e=new Engine(),u=new UpdateService(e,'0.23.1',()=>{});u.enable();await Promise.resolve();e.emit('update-available',{version:'0.24.0'});e.emit('update-downloaded',{version:'0.24.0'});await u.check();e.emit('update-available',{version:'0.25.0'});e.emit('update-downloaded',{version:'0.24.0'});assert.equal(u.snapshot().phase,'downloading');e.emit('update-downloaded',{version:'0.25.0'});assert.equal(u.snapshot().next_version,'0.25.0');u.disconnect();e.emit('update-downloaded',{version:'0.26.0'});assert.equal(u.snapshot().phase,'needs_access');u.stop();console.log('PASS updater replacement and late event after disconnect (fake engine only)');
}finally{assert.equal(path.dirname(base),tmpdir());await rm(base,{recursive:true,force:true});}
