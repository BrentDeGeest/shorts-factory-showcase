import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adEvidence,isAd,relatedClips } from '../desktop/clip-memory.js';
import { storyItems } from '../desktop/clip-stories.js';
import type { ClipCandidate } from '../packages/contracts/src/capture.js';
const clip=(id:string,text:string,streamer='soda'):ClipCandidate=>({id,source_id:id,streamer,game:'',created_at:'2026-11-14T12:00:00Z',status:'ready',message:'',duration:60,event_offset:15,trim_start:0,trim_end:60,reason:'',width:1920,height:1080,fps:60,original_url:`studio-capture://candidate/${id}/original`,transcript:[{start:0,end:30,text}]});
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
test('visual commercial checks require explicit break language and keep bounded evidence',()=>{
  const evidence=adEvidence([{at:0,text:'COMMERCIAL\nBREAK'},{at:55,text:'Ads in progress'},{at:100,text:'commercial break'}],60);
  assert.equal(evidence.status,'possible_ad');assert.deepEqual(evidence.ranges,[{start:0,end:5},{start:55,end:60}]);
  assert.equal(adEvidence([{at:5,text:'AD carry healing damage mana'}],60).status,'no_marker');
  const c={...clip(id,'healing'),visual_scan:evidence};assert.equal(isAd(c),true);assert.equal(isAd({...c,ad_override:'content'}),false);assert.equal(isAd({...c,ad_override:'ad'}),true);
});
test('related moments use same-streamer saved text and omit commercials',()=>{
  const setup=clip(id,'My healing strategy will save mana.'),payoff=clip(other,'Our healing strategy worked.'),unrelated=clip('3','different scene'),cross=clip('4','healing strategy','other');
  assert.equal(relatedClips(setup,[setup,payoff,unrelated,cross])[0].clip.id,other);
  assert.equal(relatedClips(setup,[{...payoff,ad_override:'ad'}]).length,0);
});
test('sequence ranges validate source identity, duration and bounded composition',()=>{
  const c=clip(id,'healing strategy');assert.deepEqual(storyItems([{clip_id:id,start:3,end:10}],[c]),[{clip_id:id,start:3,end:10}]);
  for(const items of [[],Array(7).fill({clip_id:id,start:0,end:10}),[{clip_id:'../secret',start:0,end:10}],[{clip_id:id,start:-1,end:10}],[{clip_id:id,start:0,end:Infinity}],[{clip_id:id,start:0,end:61}],[{clip_id:id,start:0,end:2}]])assert.throws(()=>storyItems(items,[c]));
});
