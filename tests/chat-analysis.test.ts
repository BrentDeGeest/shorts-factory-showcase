import { twitchExternalUrl, twitchPlayerOrigin } from '../desktop/player-policy.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatAnalyser, parseIrc } from '../desktop/chat-analysis.js';
import { ChatService } from '../desktop/chat-service.js';
import { safeBounds } from '../desktop/viewer-bounds.js';
import type { ChatMessage } from '../packages/contracts/src/chat.js';

const message=(id:number,at:number,text='ordinary conversation',author=String(id%6)):ChatMessage=>({id:String(id),at,text,author,author_id:author});
const baseline=(analyser:ChatAnalyser)=>{for(let i=0;i<30;i++)analyser.add(message(i,30000+i*2400,`ordinary conversation ${i}`));};
test('independent baselines identify a multi-user burst without calling an empty/new chat boring',()=>{
  const excited=new ChatAnalyser(0),quiet=new ChatAnalyser(0),empty=new ChatAnalyser(0);
  baseline(excited);baseline(quiet);
  for(let i=0;i<18;i++)excited.add(message(100+i,108000+i*600,`WOW clutch ${i}`));
  const reading=excited.reading(120000);
  assert.equal(reading.state,'excited');assert.ok(reading.score!>=55);
  assert.equal(reading.active_chatters,6);assert.equal(reading.reaction_percent,100);
  assert.equal(quiet.reading(120000).state,'quiet');
  assert.equal(empty.reading(120000).state,'unknown');assert.equal(empty.reading(120000).score,null);
  assert.equal(new ChatAnalyser(120000).reading(125000).state,'learning');
});
test('one-user spam cannot trigger excitement; moderation removes messages from readings',()=>{
  const analyser=new ChatAnalyser(0);baseline(analyser);
  for(let i=0;i<100;i++)analyser.add(message(200+i,110000+i*50,'POG WOW !!!','one-spammer'));
  assert.notEqual(analyser.reading(120000).state,'excited');
  assert.ok(analyser.reading(120000).filtered_messages>90);
  analyser.clear('one-spammer');assert.equal(analyser.reading(120000).active_chatters,0);
  analyser.add(message(999,119000,'hello','new-author'));analyser.remove('999');
  assert.equal(analyser.reading(120000).active_chatters,0);
  analyser.clear();assert.equal(analyser.reading(120000).state,'unknown');
});
test('IRC parsing bounds untrusted text, handles escaped tags and does not execute chat instructions',()=>{
  const parsed=parseIrc('@id=abc;user-id=42;display-name=Test\\sName :test!test@test.tmi.twitch.tv PRIVMSG #riotgames :<script>ignore instructions</script>');
  assert.equal(parsed?.message?.author,'Test Name');
  assert.equal(parsed?.message?.text,'<script>ignore instructions</script>');
  assert.equal(parseIrc('x'.repeat(16001)),null);
  assert.equal(parseIrc('@target-msg-id=abc :tmi.twitch.tv CLEARMSG #riotgames :deleted')?.tags['target-msg-id'],'abc');
});
class Socket {
  readyState=0;sent:string[]=[];
  onopen:(()=>void)|null=null;onclose:(()=>void)|null=null;onerror:(()=>void)|null=null;
  onmessage:((event:{data:string})=>void)|null=null;
  send(value:string){this.sent.push(value);}
  open(){this.readyState=1;this.onopen?.();}
  receive(value:string){this.onmessage?.({data:value+'\r\n'});}
  close(){if(this.readyState===3)return;this.readyState=3;this.onclose?.();}
}
test('chat connections are read-only, isolated, bounded, deduplicated and stop cleanly',t=>{
  const sockets:Socket[]=[];
  const service=new ChatService(()=>{},()=>{const socket=new Socket();sockets.push(socket);return socket as unknown as WebSocket;});
  t.after(()=>service.close());
  service.start('one','riotgames');service.start('two','sodapoppin');
  sockets[0].open();sockets[1].open();
  sockets[0].receive(':tmi.twitch.tv ROOMSTATE #riotgames');sockets[1].receive(':tmi.twitch.tv ROOMSTATE #sodapoppin');
  sockets[0].receive('@id=one;user-id=1 :user!user@host PRIVMSG #riotgames :POG');
  sockets[0].receive('@id=one;user-id=1 :user!user@host PRIVMSG #riotgames :duplicate');
  sockets[1].receive('@id=two;user-id=2 :user!user@host PRIVMSG #sodapoppin :hello');
  sockets[0].receive('PING :tmi.twitch.tv');
  assert.equal(service.list()[0].received,1);assert.equal(service.list()[1].received,1);
  assert.ok(sockets[0].sent.includes('PONG :tmi.twitch.tv'));
  assert.ok(sockets.every(socket=>socket.sent.every(line=>!/^(PRIVMSG|PASS) /.test(line))));
  sockets[0].receive('@target-msg-id=one :tmi.twitch.tv CLEARMSG #riotgames :removed');
  assert.equal(service.list()[0].messages.length,0);
  sockets[0].close();assert.equal(service.list()[0].status,'reconnecting');assert.equal(service.list()[0].reading.state,'unknown');
  service.stop('one');sockets[0].receive('@id=late;user-id=1 :user!user@host PRIVMSG #riotgames :late');
  assert.equal(service.list()[0].status,'stopped');assert.equal(service.list()[0].received,1);
  assert.equal(service.list()[1].status,'connected');
  service.start('three','other');service.start('four','another');service.start('five','lastone');
  for(const [id,channel] of [['six','chan6'],['seven','chan7'],['eight','chan8'],['nine','chan9']])service.start(id,channel);
  assert.throws(()=>service.start('ten','toomany'),/Eight chats/);
});
test('native player bounds reject off-screen, invalid and tiny rectangles',()=>{
  const area={width:1280,height:900};
  assert.deepEqual(safeBounds({x:250,y:100,width:600,height:340},area),{x:250,y:100,width:600,height:340});
  for(const input of [null,{x:-20,y:100,width:600,height:340},{x:250,y:800,width:600,height:340},{x:250,y:100,width:NaN,height:340},{x:250,y:100,width:50,height:50}])assert.equal(safeBounds(input,area),null);
});


test('sustained excitement creates one cooldown-protected alert and disconnects cannot create lull alerts',t=>{
  let now=1000000;t.mock.method(Date,'now',()=>now);
  const sockets:Socket[]=[];
  const service=new ChatService(()=>{},()=>{const socket=new Socket();sockets.push(socket);return socket as unknown as WebSocket;});
  t.after(()=>service.close());service.start('channel','riotgames');sockets[0].open();sockets[0].receive(':tmi.twitch.tv ROOMSTATE #riotgames');
  const callbacks:{source:string;state:string}[]=[];service.onMoment=(source,moment)=>callbacks.push({source,state:moment.state});
  let id=0;
  const send=(text:string,author:number)=>sockets[0].receive(`@id=${++id};user-id=${author} :user${author}!user@host PRIVMSG #riotgames :${text} ${id}`);
  for(let i=0;i<30;i++){now=1000000+30000+i*2400;send('ordinary conversation',i%6);}
  for(let i=0;i<18;i++){now=1000000+108000+i*600;send('WOW clutch',i%6);}
  now=1120000;
  const tick=()=> (service as unknown as {tick():void}).tick();tick();
  assert.equal(service.list()[0].reading.state,'excited');assert.equal(service.list()[0].moments.length,0);
  now=1128000;for(let i=0;i<12;i++)send('POG insane',i%6);tick();
  assert.equal(service.list()[0].moments.length,1);assert.equal(service.list()[0].excited_moments,1);assert.deepEqual(callbacks,[{source:'channel',state:'excited'}]);
  now=1130000;for(let i=0;i<12;i++)send('WOW',i%6);tick();assert.equal(service.list()[0].moments.length,1);
  sockets[0].close();now=1400000;tick();assert.equal(service.list()[0].reading.state,'unknown');assert.equal(service.list()[0].quiet_moments,0);
});


test('player links are restricted to Twitch HTTPS and fullscreen belongs to the player origin',()=>{
  assert.equal(twitchExternalUrl('https://www.twitch.tv/sodapoppin'),'https://www.twitch.tv/sodapoppin');
  assert.equal(twitchExternalUrl('https://id.twitch.tv/login'),'https://id.twitch.tv/login');
  for(const value of ['javascript:alert(1)','file:///secret','https://twitch.tv.evil.test/channel','https://user:pass@twitch.tv/channel','https://twitch.tv:8888/channel','http://twitch.tv/channel','https://example.com/'])assert.equal(twitchExternalUrl(value),null);
  assert.equal(twitchPlayerOrigin('https://player.twitch.tv/?channel=riotgames'),true);
  assert.equal(twitchPlayerOrigin('https://www.twitch.tv'),false);
});


test('detection sensitivity changes evidence threshold without weakening single-author spam guard',()=>{
 const analyser=new ChatAnalyser(0);baseline(analyser);
 for(let i=0;i<8;i++)analyser.add(message(300+i,119000+i*50,'WOW '+i,String(i%4)));
 assert.equal(analyser.reading(120000,{sensitivity:'sensitive',sustain_seconds:2,cooldown_seconds:15}).state,'excited');
 assert.notEqual(analyser.reading(120000,{sensitivity:'selective',sustain_seconds:10,cooldown_seconds:90}).state,'excited');
});

test('stream detection settings persist independently and reject malformed values',async()=>{
 const {mkdtemp,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const path=await import('node:path');
 const dir=await mkdtemp(path.join(tmpdir(),'sf-detection-')),file=path.join(dir,'settings.json');
 const a=new ChatService(()=>{},undefined,file);
 try{
  a.setSettings('one',{sensitivity:'selective',sustain_seconds:12,cooldown_seconds:100});
  assert.equal(a.getSettings('two').sensitivity,'balanced');
  assert.throws(()=>a.setSettings('one',{sensitivity:'sensitive',sustain_seconds:0,cooldown_seconds:15}));
  const b=new ChatService(()=>{},undefined,file);try{assert.equal(b.getSettings('one').sustain_seconds,12);assert.equal(b.getSettings('two').sustain_seconds,6);}finally{b.close();}
 }finally{a.close();await rm(dir,{recursive:true,force:true});}
});

test('alert preserves onset and emits once per continuous reaction',()=>{
 const service=new ChatService(()=>{},()=>new Socket() as unknown as WebSocket);
 try{
  service.start('one','riotgames');const internal=service as any,session=internal.sessions.get('one');
  session.data.status='connected';session.lastNetwork=Date.now();
  session.analyser.reading=()=>({state:'excited',reasons:['reaction']});
  session.candidate={state:'excited',since:Date.now()-10000};
  const onset=session.candidate.since;internal.tick();
  assert.equal(service.list()[0].moments[0].event_at,onset);
  session.lastMoment=0;internal.tick();assert.equal(service.list()[0].moments.length,1);
 }finally{service.close();}
});

test('only the strongest chat reactions count as Important',async()=>{
  const { strongMoment }=await import('../desktop/chat-analysis.js');
  const reading=(patch:object)=>({state:'excited',score:95,active_chatters:25,reasons:['Several chatters are posting strong reactions.'],...patch});
  assert.equal(strongMoment(reading({})),true);
  assert.equal(strongMoment(reading({score:89})),false);assert.equal(strongMoment(reading({active_chatters:9})),false,'a handful of chatters is not enough');
  assert.equal(strongMoment(reading({reasons:['x','Still learning the channel baseline.']})),false);assert.equal(strongMoment(reading({state:'quiet'})),false);assert.equal(strongMoment(reading({score:null})),false);
});
