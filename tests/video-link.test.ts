import test from 'node:test';
import assert from 'node:assert/strict';
import {videoLink, publicIpv4, downloadDirect} from '../desktop/video-link.js';
import {YoutubeDownloader} from '../desktop/youtube.js';

test('link routing restricts executable protocols, credentials, host spoofing and unsupported pages', () => {
  assert.equal(videoLink('https://youtu.be/jNQXAC9IVRw?t=3').url,'https://www.youtube.com/watch?v=jNQXAC9IVRw');
  assert.equal(videoLink('https://youtube.com/shorts/jNQXAC9IVRw').type,'youtube');
  assert.equal(videoLink('https://example.com/a.MP4?download=1').type,'direct');
  for(const link of ['file:///tmp/a.mp4','javascript:alert(1)','https://user:pass@example.com/a.mp4','http://example.com/a.mp4','https://youtube.com.evil.test/watch?v=jNQXAC9IVRw','https://youtube.com/playlist?list=1','https://example.com/a.m3u8','https://example.com:8888/a.mp4']) assert.throws(()=>videoLink(link));
  const command = new YoutubeDownloader({toolsDirectory:'tools',nodeExecutable:'node'}).command('https://youtu.be/jNQXAC9IVRw','staging');
  assert.ok(command.includes('--ignore-config'));
  assert.ok(command.includes('--no-plugin-dirs'));
  assert.ok(command.includes('--no-playlist'));
  assert.equal(command.at(-1),'https://www.youtube.com/watch?v=jNQXAC9IVRw');
});
test('direct requests reject local/metadata addresses including IP redirects after DNS validation', async () => {
  for(const ip of ['127.0.0.1','10.1.2.3','172.16.1.1','192.168.1.1','169.254.169.254','100.64.0.1','198.18.0.1','192.0.2.1','203.0.113.1','224.0.0.1','::1']) assert.equal(publicIpv4(ip),false,ip);
  assert.equal(publicIpv4('8.8.8.8'),true);
  await assert.rejects(downloadDirect('https://127.0.0.1/a.mp4','unused',new AbortController().signal,()=>{}),/public HTTPS/);
});
