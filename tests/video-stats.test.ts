import test from 'node:test';
import assert from 'node:assert/strict';
import { videoStats } from '../desktop/youtube-upload.js';

const id=(n:number)=>`vid${String(n).padStart(8,'0')}`;
test('view counts are read 50 at a time, only for our own channel', async () => {
  const asked:string[][]=[];
  const fetch=(async(url:string)=>{const ids=new URL(url).searchParams.get('id')!.split(',');asked.push(ids);
    return new Response(JSON.stringify({items:ids.map((v,i)=>({id:v,statistics:{viewCount:String(i*10),likeCount:'2',commentCount:'1'},snippet:{channelId:v===id(3)?'UCsomeoneelse':'UCours',publishedAt:'2026-11-20T10:00:00Z'},status:{privacyStatus:'public'}}))}),{status:200});}) as unknown as typeof globalThis.fetch;
  const account={token:async()=>'t',api:{fetch,endpoints:{api:'https://example.test/youtube/v3'} as any,channel:'UCours'}};
  const ids=[...Array.from({length:120},(_,i)=>id(i)),'bad id!',id(5)];
  const stats=await videoStats(account as any,ids);
  assert.deepEqual(asked.map(a=>a.length),[50,50,20],'batches of 50, duplicates and bad ids dropped');
  assert.equal(stats.has(id(3)),false,'another channel’s video is ignored');
  assert.deepEqual(stats.get(id(5)),{views:50,likes:2,comments:1,published_at:'2026-11-20T10:00:00Z',privacy:'public'});
  assert.equal(stats.size,119);
});
test('a refused request is an error, not zero views', async () => {
  const account={token:async()=>'t',api:{fetch:(async()=>new Response('{}',{status:403})) as any,endpoints:{api:'https://example.test/youtube/v3'} as any,channel:'UCours'}};
  await assert.rejects(videoStats(account as any,[id(1)]),/view counts \(403\)/);
});
