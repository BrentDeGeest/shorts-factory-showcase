// Explicit developer smoke check: two small public downloads, no login/cookies.
import { _electron } from '@playwright/test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, mkdtemp } from 'node:fs/promises';

await mkdir('test-results',{recursive:true});
const profile = await mkdtemp(path.resolve('test-results/link-smoke-'));
const application = await _electron.launch({
  executablePath:path.resolve('.desktop-build/Shorts Factory/Shorts Factory.exe'),
  env:{...process.env,PATH:'',NODE_PATH:'',NODE_OPTIONS:'',SHORTS_FACTORY_PROFILE:profile},
});
try {
  const page = await application.firstWindow();
  await page.getByRole('button',{name:'Library',exact:true}).click();
  await page.getByRole('heading',{name:'Clips',exact:true}).waitFor();await page.getByRole('button',{name:'Videos',exact:true}).click();
  await page.getByRole('heading',{name:'Library',exact:true}).waitFor({timeout:30000});
  for (const url of ['https://www.youtube.com/watch?v=jNQXAC9IVRw','https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4']) {
    const previous = await page.evaluate(async()=> (await window.shortsFactory.getLibrary()).value.current_import?.job_id);
    await page.getByLabel('Import from a link',{exact:true}).fill(url);
    await page.getByRole('button',{name:'Import link',exact:true}).click();
    let result;
    const deadline = Date.now() + 120000;
    do {
      result = await page.evaluate(()=>window.shortsFactory.getLibrary());
      if (result.ok && result.value.current_import?.job_id !== previous && ['complete','error','cancelled'].includes(result.value.current_import?.phase)) break;
      await new Promise(resolve=>setTimeout(resolve,300));
    } while(Date.now() < deadline);
    assert.equal(result.ok,true);
    assert.equal(result.value.current_import.phase,'complete',result.value.current_import.message);
    assert.ok(result.value.videos.some(video => video.duration_ms > 0 && video.width > 0));
  }
  const final = await page.evaluate(()=>window.shortsFactory.getLibrary());
  assert.equal(final.value.videos.length,2);
  assert.equal(final.value.videos.find(video=>video.source_type === 'youtube').audio_codec.length > 0,true);
  await page.locator('video').waitFor();
  await page.screenshot({path:'test-results/link-import.png',fullPage:true});
  console.log('Packaged smoke passed: real YouTube + direct HTTPS import with no external tools on PATH.');
} finally { await application.close(); }
