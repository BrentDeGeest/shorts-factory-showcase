import test from 'node:test';
import assert from 'node:assert/strict';
import { shortSettings,subtitleLines,sourceLines,captionAss,verticalFilter } from '../desktop/shorts-format.js';
import type { ShortSettings } from '../packages/contracts/src/shorts.js';
const settings:ShortSettings={start:5,end:20,layout:'fit',crop_x:.5,watermark:'MyChannel',captions_on:true,font_size:56,caption_y:.78,platform:'youtube'};
test('phone edit settings bound cuts, caption placement and text input',()=>{
 assert.deepEqual(shortSettings(settings,60),settings);
 for(const patch of [{end:600},{start:-1},{crop_x:Infinity},{font_size:5},{caption_y:1},{watermark:'x'.repeat(61)}])assert.throws(()=>shortSettings({...settings,...patch},60));
 assert.equal(subtitleLines([{start:1,end:6,text:'one'},{start:5,end:7,text:'two'}],60)[0].end,5,'a line that runs into the next ends where it starts');
 assert.throws(()=>subtitleLines([{start:0,end:Infinity,text:'bad'}],60));
});
test('burned captions use cut-relative time and cannot inject ASS commands',()=>{
 const text=captionAss(settings,[{start:6,end:9,text:'Healing {\\pos(0,0)} strategy'}]);
 assert.ok(text.includes('0:00:01.00,0:00:04.00'));assert.ok(text.includes('MyChannel'));assert.equal(text.includes('{\\pos'),false);
 assert.ok(verticalFilter(settings).includes('1080:1920'));assert.ok(verticalFilter({...settings,layout:'crop',crop_x:.2}).includes('(in_w-out_w)*0.2'));
});
test('banner styles and corner handles are burned in; old projects keep the plain box',()=>{
  const plain=captionAss(settings,[]);assert.ok(plain.includes(',Brand,,0,0,0,,MyChannel'));assert.equal(plain.includes('CornerL,,'),false);
  const dressed=captionAss(shortSettings({...settings,banner_style:'accent',corner_left:' @MyChannel ',corner_right:'IG {\\b1}@mychannel'},60),[]);
  assert.ok(dressed.includes(',BrandAccent,,0,0,0,,{\\c&H7AEFC9&\\p1}m 0 0 l 30 18 0 36{\\p0\\c&HFFFFFF&}  MyChannel'));
  assert.ok(dressed.includes(',CornerL,,0,0,0,,@MyChannel\n'));const right=dressed.split('\n').find(l=>l.includes(',CornerR,,'))!.split(',,0,0,0,,')[1];assert.ok(right.endsWith('@mychannel')&&!right.includes('{')&&!right.includes('}')&&!right.includes('\\'),right);
  assert.ok(captionAss({...settings,banner_style:'badge'},[]).includes(',BrandBadge,,0,0,0,,MyChannel'));
  assert.throws(()=>shortSettings({...settings,banner_style:'neon'},60));
  assert.equal(shortSettings({...settings,corner_left:'   '},60).corner_left,undefined);
});

test('stacked layout: facecam strip on top, gameplay below, area kept inside the picture',()=>{
  const stacked=shortSettings({...settings,layout:'stack',crop_x:.4},60),filter=verticalFilter(stacked);
  assert.ok(filter.includes('crop=trunc(iw*0.2600/2)*2:trunc(ih*0.2700/2)*2:iw*0.0000:ih*0.6600,scale=1080:700'));
  assert.ok(filter.includes('scale=-2:1220,crop=1080:1220:(in_w-out_w)*0.4:0'));assert.ok(filter.includes('vstack')&&filter.endsWith('ass=captions.ass:fontsdir=fonts[outv]'));
  assert.ok(verticalFilter(shortSettings({...settings,layout:'stack',cam_x:.7,cam_y:.1,cam_w:.3,cam_h:.3},60)).includes('iw*0.7000:ih*0.1000'));
  for(const bad of [{cam_x:.9,cam_w:.3},{cam_h:.01},{cam_y:2}])assert.throws(()=>shortSettings({...settings,layout:'stack',...bad},60));
});

test('speech text from a clip is tidied, not refused (a line past the end used to block Prepare Short)',()=>{
  // Shapes seen in the owner's clips: the last line ends after the clip, a zero-length line, a very long line, overlap.
  const lines=sourceLines([{start:49.64,end:53.6,text:'in searing gorge you remember doing the dragon quest'},{start:53.6,end:63.42,text:'remember doing the dragon quest um let me'},{start:10,end:10,text:'empty'},{start:1,end:6,text:'word '.repeat(80)},{start:5,end:9,text:'overlaps the long one'},{start:'x',end:3,text:'bad'},{start:2,end:3,text:'   '}],62.24);
  assert.doesNotThrow(()=>subtitleLines(lines,62.24));
  assert.equal(lines.at(-1)!.end,62.24);assert.ok(lines.every(l=>l.text.length<=240&&l.end>l.start));
  assert.equal(lines.find(l=>l.text.startsWith('word'))!.end,5,'overlap trimmed');assert.equal(lines.some(l=>l.text==='empty'||l.text==='bad'),false);
  assert.deepEqual(sourceLines('nonsense',10),[]);
});
test('the thumbnail uses the same layout and banner, adds the title in the chosen font, and can go without text',async()=>{
  const { thumbnailAss }=await import('../desktop/shorts-format.js');
  const s:ShortSettings={...settings,layout:'stack',banner_style:'accent',corner_left:'@MyChannel'};
  const withTitle=thumbnailAss(s,'Sodapoppin gets {stun} locked','Marcellus');
  assert.ok(withTitle.includes('Style: Title,Marcellus,104,'));assert.ok(withTitle.includes('pos(540,1240)}Sodapoppin gets (stun) locked'));
  assert.ok(withTitle.includes(',BrandAccent,,')&&withTitle.includes(',CornerL,,'));assert.equal(withTitle.includes('Dialogue: 0,'),false,'no subtitles on the thumbnail');
  assert.equal(thumbnailAss(s,'  ','Marcellus').includes('Title'),false);
  assert.ok(verticalFilter(s,'thumb.ass').endsWith('ass=thumb.ass:fontsdir=fonts[outv]'));
  const { thumbnailFilter }=await import('../desktop/shorts-format.js');
  assert.ok(thumbnailFilter(s).includes('scale=1080:1150')&&thumbnailFilter(s).includes('scale=-2:770')&&thumbnailFilter(s).endsWith('ass=thumb.ass:fontsdir=fonts[outv]'),'the camera is bigger on the thumbnail');
  assert.equal(thumbnailFilter({...s,layout:'fit'}),verticalFilter({...s,layout:'fit'},'thumb.ass'));
});
test('subtitle lines that run into each other are trimmed and sorted, not refused',()=>{
  const out=subtitleLines([{start:1,end:3,text:'one two'},{start:0,end:3,text:'added at the start'},{start:2.5,end:4,text:'three',words:[{start:2.5,end:3,text:'three'}]},{start:3.9,end:5,text:'four'}],10);
  assert.deepEqual(out.map(l=>[l.start,l.end,l.text]),[[0,1,'added at the start'],[1,2.5,'one two'],[2.5,3.9,'three'],[3.9,5,'four']]);
  assert.throws(()=>subtitleLines([{start:1,end:3,text:'a'},{start:1.05,end:4,text:'b'}],10),/lines 1 and 2 start at the same moment/);
});
