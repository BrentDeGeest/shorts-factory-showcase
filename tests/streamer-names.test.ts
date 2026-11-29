// Streamer names in titles, descriptions and tags; links keep the Twitch login. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { StreamerNames, renameIn } from '../desktop/streamer-names.js';
import { createRequire } from 'node:module';
// The same copy of the title code the desktop side uses (the app bundles it into one file).
const { clipDetails, setNameResolver, nameCase }=createRequire(import.meta.url)('../packages/contracts/src/titles.ts') as typeof import('../packages/contracts/src/titles.js');

test('names: the owner’s choice, then a known spelling (Kai Cenat), then Twitch’s display name; the link keeps the login',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'sf-names-')),file=path.join(dir,'streamer-names.json');
  try{
    const n=new StreamerNames(file);
    n.seen('jokerdtv','JokerdTV');n.seen('ohnepixel','ohnePixel');n.seen('kaicenat','KaiCenat');n.seen('xqc','Someone else');
    assert.equal(n.name('kaicenat'),'Kai Cenat');assert.equal(n.name('jokerdtv'),'JokerdTV');assert.equal(n.name('ohnepixel'),'ohnePixel');
    assert.equal(n.name('xqc'),'Xqc','a display name that is not the same login is ignored');assert.equal(n.name('guzu'),'Guzu');
    const d=clipDetails({text:"She'll look like she just rolled off the line man.",streamer:'kaicenat',game:'Grand Theft Auto VI',kind:'story'});
    assert.match(d.description,/Clip from Kai Cenat on Twitch: https:\/\/www\.twitch\.tv\/kaicenat/);assert.match(d.description,/#KaiCenat\b/);
    assert.ok(d.tags.includes('Kai Cenat')&&!d.tags.some(t=>/Kaicenat/.test(t)),d.tags.join(', '));
    assert.equal(n.set('jokerdtv','Jokerd'),'Jokerd');assert.equal(new StreamerNames(file).name('jokerdtv'),'Jokerd','kept across a restart');
    assert.equal(n.set('jokerdtv',''),'JokerdTV','empty goes back to Twitch’s spelling');
    assert.equal(renameIn('Kaicenat discusses cars.\n\nClip from Kaicenat on Twitch: https://www.twitch.tv/kaicenat\n\n#Shorts #Kaicenat','kaicenat','Kai Cenat'),'Kai Cenat discusses cars.\n\nClip from Kai Cenat on Twitch: https://www.twitch.tv/kaicenat\n\n#Shorts #KaiCenat');
  }finally{setNameResolver(nameCase);await rm(dir,{recursive:true,force:true});}
});
