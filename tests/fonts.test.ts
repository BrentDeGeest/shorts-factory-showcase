import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { mkdtemp, writeFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fontFamily, FontLibrary } from '../desktop/font-files.js';
import { builtInFonts, suggestedFont } from '../packages/contracts/src/fonts.js';
import { captionAss, verticalFilter, shortSettings } from '../desktop/shorts-format.js';
import type { ShortSettings } from '../packages/contracts/src/shorts.js';

const bundled=path.resolve('branding/fonts');
test('every bundled font exists, carries its licence and has the family name the renderer looks for',()=>{
  for(const f of builtInFonts.filter(f=>f.file)) {
    const data=readFileSync(path.join(bundled,f.file!));assert.equal(fontFamily(data),f.family,f.id);
  }
  for(const licence of ['marcellus','cinzel','bowlbyone','bangers','anton'])assert.match(readFileSync(path.join(bundled,`${licence}-OFL.txt`),'utf8'),/SIL Open Font License/);
  assert.equal(fontFamily(Buffer.from('not a font at all')),'');
});
test('games get a matching font suggestion; unknown games keep Arial',()=>{
  assert.equal(suggestedFont('World of Warcraft'),'marcellus');assert.equal(suggestedFont('Grand Theft Auto VI'),'bowlby');assert.equal(suggestedFont('GTA V'),'bowlby');
  assert.equal(suggestedFont('Elden Ring'),'cinzel');assert.equal(suggestedFont('League of Legends'),undefined);assert.equal(suggestedFont(undefined),undefined);
});
test('the burned subtitles use the chosen family and the renderer looks in the fonts folder; font ids are checked',()=>{
  const settings:ShortSettings={start:0,end:10,layout:'fit',crop_x:.5,watermark:'MyChannel',captions_on:true,font_size:56,caption_y:.78,platform:'youtube',font:'marcellus'};
  assert.ok(captionAss(settings,[],'Marcellus').includes('Style: Caption,Marcellus,56,'));
  assert.ok(captionAss(settings,[],'Evil,{\\b1}Font').includes('Style: Caption,Evilb1Font,56,'),'family names cannot break the style line');
  assert.ok(captionAss(settings,[]).includes('Style: Caption,Arial,56,'));
  assert.ok(verticalFilter(settings).endsWith('ass=captions.ass:fontsdir=fonts[outv]'));
  assert.ok(verticalFilter({...settings,layout:'stack'}).endsWith('ass=captions.ass:fontsdir=fonts[outv]'));
  for(const bad of ['../x','Marcellus','own-123',''])assert.throws(()=>shortSettings({...settings,font:bad},60),bad);
  assert.equal(shortSettings({...settings,font:'own-0123456789abcdef'},60).font,'own-0123456789abcdef');
});
test('own font files are checked, stored once and listed after the bundled ones',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'fonts-'));
  try {
    const library=new FontLibrary({bundled,directory:path.join(dir,'library')});
    await assert.rejects(library.add(path.join(dir,'missing.txt')),/\.ttf or \.otf/);
    await writeFile(path.join(dir,'fake.ttf'),'this is not a font');await assert.rejects(library.add(path.join(dir,'fake.ttf')),/not a font/);
    // A real font file under another name stands in for one the owner bought.
    await copyFile(path.join(bundled,'Bangers-Regular.ttf'),path.join(dir,'My Font.ttf'));
    const added=await library.add(path.join(dir,'My Font.ttf'));assert.match(added.id,/^own-[0-9a-f]{16}$/);assert.equal(added.family,'Bangers');
    assert.equal((await library.add(path.join(dir,'My Font.ttf'))).id,added.id,'the same file is stored once');
    const list=await library.list();assert.equal(list.at(-1)!.id,added.id);assert.equal(list.filter(f=>f.own).length,1);assert.equal(list[0].id,'arial');
    const own=await library.resolve(added.id);assert.ok(own?.file&&existsSync(own.file));
    assert.equal((await library.resolve('marcellus'))!.file,path.join(bundled,'Marcellus-Regular.ttf'));assert.equal((await library.resolve('arial'))!.file,undefined);
    assert.equal(await library.resolve('../../etc'),undefined);assert.equal((await library.data('cinzel')).family,'Cinzel');
  }finally{await rm(dir,{recursive:true,force:true});}
});
