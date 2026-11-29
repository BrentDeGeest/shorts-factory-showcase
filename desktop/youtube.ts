import { spawn } from 'node:child_process';
import { readdir, stat, statfs } from 'node:fs/promises';
import path from 'node:path';

export class YoutubeError extends Error { constructor(public code: string, message: string) { super(message); } }
export function youtubeUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048) throw new YoutubeError('youtube_url', 'Paste a link to one YouTube video.');
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new YoutubeError('youtube_url', 'Paste a complete YouTube video link.'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) throw new YoutubeError('youtube_url', 'Use a normal YouTube video link.');
  const host = url.hostname.toLowerCase();
  let id: string | null = null;
  if (host === 'youtu.be' || host === 'www.youtu.be') id = url.pathname.split('/')[1];
  else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'www.youtube-nocookie.com'].includes(host)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else if (/^\/(shorts|live|embed)\//.test(url.pathname)) id = url.pathname.split('/')[2];
  }
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) throw new YoutubeError('youtube_url', 'Use a link to one YouTube video, rather than a playlist or channel.');
  return `https://www.youtube.com/watch?v=${id}`;
}

export const youtubeMessages: Record<string,string> = {
  youtube_url: 'Paste a link to one YouTube video.',
  youtube_unavailable: 'This video isn’t available through link import. Try another link or import a file.',
  youtube_failed: 'This video isn’t available through link import. Try another link or import a file.',
  youtube_blocked: 'YouTube is refusing downloads right now (it asked to sign in or to slow down). Try again later.',
  youtube_format: 'An importable download isn’t available for this video on this device. Try another link or import a file.',
  youtube_live: 'Live videos aren’t supported yet. Try a finished video.',
  youtube_network: 'The download couldn’t connect. Check your internet connection and try again.',
  youtube_tools: 'The link importer couldn’t start. Update the app or report the problem.',
  youtube_size: 'This video is too large for link import. Try a shorter video or import a local file.',
  no_space: 'There isn’t enough free space for this download. Free some space and try again.',
  cancelled: 'Download cancelled.'
};
export function classifyYoutubeError(text: string) {
  // YouTube refusing this computer (bot check, rate limit), not this one video: checked first.
  if (/confirm you.?re not a bot|not a robot|http error 429|too many requests|rate.?limit/i.test(text)) return 'youtube_blocked';
  if (/live|upcoming|match filter/i.test(text)) return 'youtube_live';
  if (/requested format|no video formats|format is not available|ffmpeg/i.test(text)) return 'youtube_format';
  if (/private|unavailable|sign in|login|not available|removed|age.restrict|bot/i.test(text)) return 'youtube_unavailable';
  if (/max.filesize|larger than|file is larger/i.test(text)) return 'youtube_size';
  if (/timed out|connection|network|name resolution|ssl|certificate/i.test(text)) return 'youtube_network';
  // Not recognised: shown like an unavailable video, but the raw import tries it again before skipping.
  return 'youtube_failed';
}

type Options = { toolsDirectory: string; nodeExecutable: string; ffmpeg?: string; spawnProcess?: typeof spawn };
export class YoutubeDownloader {
  constructor(private options: Options) {}
  command(url: string, directory: string) {
    const combined = 'b[ext=mp4][protocol=https]/b[ext=webm][protocol=https]/b[protocol=https]';
    return ['-I', '-m', 'yt_dlp', '--ignore-config', '--no-plugin-dirs', '--no-remote-components', '--no-playlist', '--no-mark-watched', '--no-warnings', '--no-colors', '--no-simulate', '--newline', '--progress', '--progress-delta', '0.5',
      '--no-js-runtimes', '--js-runtimes', `node:${this.options.nodeExecutable}`,
      '--use-extractors', 'youtube', '--match-filters', '!is_live & !is_upcoming', '--max-filesize', '10G', '--socket-timeout', '20', '--retries', '2', '--fragment-retries', '2', '--no-mtime', '--no-keep-video',
      '--print', 'before_dl:SF_TITLE:%(title)j', '--progress-template', 'download:SF_PROGRESS:%(progress.downloaded_bytes)d:%(progress.total_bytes,progress.total_bytes_estimate)d',
      '--format', this.options.ffmpeg ? `bv[ext=mp4][vcodec^=avc][height<=1080]+ba[ext=m4a]/${combined}` : combined,
      ...(this.options.ffmpeg ? ['--ffmpeg-location', this.options.ffmpeg, '--merge-output-format', 'mp4'] : ['--fixup', 'never']),
      '--output', path.join(directory, 'video.%(ext)s'), '--', youtubeUrl(url)];
  }
  async download(url: string, directory: string, signal: AbortSignal, progress: (percent: number) => void): Promise<{file:string; title:string}> {
    if (signal.aborted) throw new YoutubeError('cancelled', youtubeMessages.cancelled);
    const python = path.join(this.options.toolsDirectory, 'python/python.exe');
    try { await stat(python); } catch { throw new YoutubeError('youtube_tools', youtubeMessages.youtube_tools); }
    const environment = Object.fromEntries(['SystemRoot','WINDIR','TEMP','TMP','PATH','PATHEXT','USERPROFILE','LOCALAPPDATA','APPDATA'].flatMap(key => process.env[key] ? [[key, process.env[key]]] : []));
    const processChild = (this.options.spawnProcess ?? spawn)(python, this.command(url, directory), { windowsHide: true, cwd: directory, stdio: ['ignore','pipe','pipe'], env: { ...environment, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' } });
    let title = 'YouTube video';
    await new Promise<void>((resolve, reject) => {
      let stdout = '', stderr = '', stopped = false, failure = '';
      const kill = () => {
        if (processChild.exitCode !== null || processChild.signalCode !== null || !processChild.pid) return;
        if (process.platform === 'win32') spawn(path.join(process.env.SystemRoot ?? 'C:\\Windows','System32','taskkill.exe'), ['/PID',String(processChild.pid),'/T','/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => processChild.kill());
        else processChild.kill('SIGTERM');
      };
      const abort = () => { failure = 'cancelled'; kill(); };
      const timeout = setTimeout(() => { failure = 'youtube_network'; kill(); }, 60 * 60 * 1000);
      let watching = false;
      const disk = setInterval(() => {
        if (watching || stopped) return; watching = true;
        void (async () => {
          const space = await statfs(directory);
          if (space.bavail * space.bsize < 64 * 1024 ** 2) { failure = 'no_space'; kill(); return; }
          let total = 0;
          for (const name of await readdir(directory)) total += (await stat(path.join(directory,name))).size;
          if (total > 20 * 1024 ** 3) { failure = 'youtube_size'; kill(); }
        })().catch(() => {}).finally(() => { watching = false; });
      }, 1000);
      const finish = (code: number | null) => {
        if (stopped) return; stopped = true;
        clearTimeout(timeout); clearInterval(disk); signal.removeEventListener('abort', abort);
        if (code === 0 && !failure) resolve();
        else { const key = failure || classifyYoutubeError(stderr); reject(new YoutubeError(key, youtubeMessages[key])); }
      };
      signal.addEventListener('abort', abort, { once: true });
      processChild.stdout?.on('data', chunk => {
        stdout += chunk.toString('utf8');
        if (stdout.length > 32768) { failure = 'youtube_unavailable'; kill(); return; }
        const lines = stdout.split(/\r?\n/); stdout = lines.pop() ?? '';
        for (const line of lines) {
          if (line.startsWith('SF_TITLE:')) { try { const value = JSON.parse(line.slice(9)); if (typeof value === 'string') title = value.replace(/[\x00-\x1f]/g,'').slice(0,200); } catch {} }
          const match = /^SF_PROGRESS:(\d+):(\d+)$/.exec(line);
          if (match && Number(match[2]) > 0) progress(Math.min(99, Math.round(Number(match[1]) / Number(match[2]) * 100)));
        }
      });
      processChild.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString('utf8')).slice(-8192); });
      processChild.once('error', () => { failure = 'youtube_tools'; finish(null); });
      processChild.once('close', finish);
      if (signal.aborted) abort();
    });
    const files = (await readdir(directory)).filter(name => /^video\.(mp4|webm|mkv|m4v|mov)$/.test(name));
    if (files.length !== 1) throw new YoutubeError('youtube_format', youtubeMessages.youtube_format);
    const file = path.join(directory, files[0]);
    const size = (await stat(file)).size;
    if (!size || size > 10 * 1024 ** 3) throw new YoutubeError('youtube_size', youtubeMessages.youtube_size);
    return { file, title };
  }
}

