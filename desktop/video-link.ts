import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { createWriteStream } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { youtubeUrl, YoutubeError } from './youtube.js';

export function videoLink(value: unknown): { url: string; type: 'youtube' | 'direct'; extension: string } {
  if (typeof value !== 'string' || value.length > 2048) throw new YoutubeError('link_url', 'Paste a video link.');
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new YoutubeError('link_url', 'Paste a complete video link.'); }
  if (['youtu.be','www.youtu.be','youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','www.youtube-nocookie.com'].includes(url.hostname))
    return {url: youtubeUrl(value), type: 'youtube', extension: '.mp4'};
  validateRemote(url);
  const extension = path.posix.extname(url.pathname).toLowerCase();
  if (!['.mp4','.webm','.mov','.mkv','.m4v'].includes(extension)) throw new YoutubeError('link_url','Use a YouTube video link or a direct HTTPS MP4, WebM, MOV or MKV link. Other website pages aren’t supported yet.');
  return {url: url.href, type: 'direct', extension};
}
function validateRemote(url: URL) {
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || !url.hostname.includes('.') || url.hostname.endsWith('.local'))
    throw new YoutubeError('link_url','Use a public HTTPS video link.');
}
export function publicIpv4(address: string) {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a,b,c] = parts;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113));
}
async function response(url: URL, signal: AbortSignal, redirects = 0): Promise<import('node:http').IncomingMessage> {
  validateRemote(url);
  if (redirects > 5) throw new YoutubeError('youtube_network','Too many redirects.');
  const addresses = await lookup(url.hostname, {family: 4, all: true});
  if (signal.aborted) signal.throwIfAborted();
  if (!addresses.length || addresses.some(item => !publicIpv4(item.address))) throw new YoutubeError('link_url','Use a public HTTPS video link.');
  const result = await new Promise<import('node:http').IncomingMessage>((resolve,reject) => {
    // Pin the validated address. Redirects repeat validation; DNS cannot rebind
    // the actual request to a local service after the check above.
    const req = request(url, {signal, family: 4, agent: false, headers: {'User-Agent':'Shorts-Factory/0.5'}, lookup: (_host,_options,done) => done(null,addresses[0].address,4)}, resolve);
    req.setTimeout(20000, () => req.destroy(new Error('network_timeout')));
    req.once('error',reject); req.end();
  });
  if ([301,302,303,307,308].includes(result.statusCode ?? 0) && result.headers.location) {
    result.destroy();
    return response(new URL(result.headers.location,url),signal,redirects + 1);
  }
  if (result.statusCode !== 200 || !/^(video\/|application\/octet-stream)/i.test(result.headers['content-type'] ?? '')) {
    result.destroy(); throw new YoutubeError('youtube_unavailable','This link does not return a video file.');
  }
  return result;
}
export async function downloadDirect(url: string, directory: string, signal: AbortSignal, progress: (percent:number) => void) {
  const link = videoLink(url);
  const deadline = AbortSignal.any([signal,AbortSignal.timeout(60 * 60 * 1000)]);
  const incoming = await response(new URL(link.url),deadline);
  const length = Number(incoming.headers['content-length'] ?? 0);
  const limit = 10 * 1024 ** 3;
  let copied = 0, checked = -1;
  const file = path.join(directory,'video' + link.extension);
  const meter = new Transform({transform(chunk,_encoding,done) {
    copied += chunk.length;
    if (copied > limit || length > limit) { done(new YoutubeError('youtube_size','Video is too large.')); return; }
    const check = Math.floor(copied / (16 * 1024 ** 2));
    const space = check !== checked ? statfs(directory).then(info => {
      checked = check;
      if (info.bavail * info.bsize < 64 * 1024 ** 2) throw new YoutubeError('no_space','Not enough disk space.');
    }) : Promise.resolve();
    space.then(() => { if (length) progress(Math.min(99,Math.floor(copied / length * 100))); done(null,chunk); },error => done(error));
  }});
  await pipeline(incoming,meter,createWriteStream(file,{flags:'wx'}),{signal:deadline});
  if (!copied || (length && copied !== length)) throw new YoutubeError('youtube_network','Incomplete download.');
  return {file,title: path.posix.basename(new URL(link.url).pathname).replace(/[\x00-\x1f]/g,'').slice(0,200) || 'Linked video'};
}
