// Chat connections are held only while in use: capture on, or the stream open on the Watch page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatKept, chatsToRelease } from '../desktop/chat-keep.js';
import { ChatService } from '../desktop/chat-service.js';

const s=(...ids:string[])=>ids.map(source_id=>({source_id}));

test('offline streamers without capture lose their chat; capturing ones keep it, live or waiting',()=>{
  // The owner's setup: four chats left on from earlier, two streamers being captured.
  const sessions=s('hasan','caseoh','burntpeanut','xqc','zack','storm');
  assert.deepEqual(chatsToRelease(sessions,{capturing:['zack','storm']}),['hasan','caseoh','burntpeanut','xqc']);
});

test('a stream opened by hand (Watch / Chat only) keeps its chat until the owner leaves it',()=>{
  const sessions=s('xqc','zack');
  assert.deepEqual(chatsToRelease(sessions,{capturing:['zack'],viewing:'xqc'}),[]);
  assert.deepEqual(chatsToRelease(sessions,{capturing:['zack'],viewing:null}),['xqc']);
  assert.equal(chatKept('xqc',{capturing:[],viewing:'xqc'}),true);
  assert.equal(chatKept('xqc',{capturing:[],viewing:'zack'}),false);
});

test('leaving a capturing stream’s page keeps its chat, so the baseline is ready before they go live',()=>{
  assert.deepEqual(chatsToRelease(s('storm'),{capturing:new Set(['storm']),viewing:null}),[]);
});

test('let-go chats disappear from the list (card shows Ready) and the eight-chat limit is no longer reached',()=>{
  const sockets:{close():void}[]=[];
  const service=new ChatService(()=>{},()=>{const socket={readyState:0,send(){},close(){}} as unknown as WebSocket;sockets.push(socket);return socket;});
  try {
    const ids=['a','b','c','d','e','f','g','h'];
    for(const id of ids)service.start(id,`chan_${id}`);
    assert.throws(()=>service.start('i','chan_i'),/Eight chats/);
    for(const id of chatsToRelease(service.list(),{capturing:['a','b'],viewing:null}))service.remove(id);
    assert.deepEqual(service.list().map(x=>x.source_id),['a','b']);
    // Turning capture on for another (offline) streamer starts its chat straight away.
    service.start('i','chan_i');
    assert.deepEqual(service.list().map(x=>x.source_id),['a','b','i']);
  } finally {service.close();}
});
