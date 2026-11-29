import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { StreamSource, WatchedStream } from '../packages/contracts/src/watchlist.js';

export class WatchlistError extends Error {
  constructor(public code:string,message:string) {super(message);}
}
const invalid = () => new WatchlistError('stream_url','Use a Twitch channel link, a YouTube @handle/channel link, or one YouTube video link.');
export function streamSource(value: unknown): StreamSource {
  if (typeof value !== 'string' || value.length > 2048) throw invalid();
  let url: URL;
  try { url = new URL(value.trim()); } catch {throw invalid();}
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw invalid();
  let parts: string[];
  try { parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent); } catch {throw invalid();}
  const host = url.hostname.toLowerCase();
  if (['twitch.tv','www.twitch.tv','m.twitch.tv'].includes(host)) {
    const name = parts[0]?.toLowerCase();
    const reserved = new Set(['directory','downloads','settings','login','signup','search','videos','clips','subscriptions','wallet','bits','inventory','following','turbo','prime','p','jobs','friends','messages','moderator','dashboard','store']);
    if (parts.length !== 1 || !/^[a-z0-9_]{1,25}$/.test(name ?? '') || reserved.has(name)) throw invalid();
    return {provider:'twitch',kind:'channel',identity:name,url:`https://www.twitch.tv/${name}`,suggested_name:name};
  }
  const youtube = ['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com'].includes(host);
  if (youtube && parts.length >= 1 && parts.length <= 2 && (parts.length === 1 || parts[1] === 'live') && /^@[\p{L}\p{M}\p{N}_.·-]{1,40}$/u.test(parts[0])) {
    const handle = parts[0].normalize('NFC');
    return {provider:'youtube',kind:'channel',identity:handle.toLowerCase(),url:`https://www.youtube.com/${encodeURIComponent(handle).replace('%40','@')}/live`,suggested_name:handle};
  }
  if (youtube && (parts.length === 2 || (parts.length === 3 && parts[2] === 'live')) && parts[0] === 'channel' && /^UC[A-Za-z0-9_-]{22}$/.test(parts[1])) {
    return {provider:'youtube',kind:'channel',identity:parts[1],url:`https://www.youtube.com/channel/${parts[1]}/live`,suggested_name:parts[1]};
  }
  let id: string | null = null;
  if (['youtu.be','www.youtu.be'].includes(host) && parts.length === 1) id = parts[0];
  if (youtube && parts.length === 1 && parts[0] === 'watch') id = url.searchParams.get('v');
  if (youtube && parts.length === 2 && ['live','shorts','embed'].includes(parts[0])) id = parts[1];
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) throw invalid();
  return {provider:'youtube',kind:'video',identity:id,url:`https://www.youtube.com/watch?v=${id}`,suggested_name:`YouTube · ${id}`};
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export class StreamWatchlist {
  private db: DatabaseSync;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
    try {
      if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version ?? 0) > 1) throw new Error('Newer watchlist');
      this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1500;
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS streams(id TEXT PRIMARY KEY,provider TEXT NOT NULL,kind TEXT NOT NULL,identity TEXT NOT NULL,url TEXT NOT NULL,name TEXT NOT NULL,enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),added_at TEXT NOT NULL,UNIQUE(provider,kind,identity));
        PRAGMA user_version=1; COMMIT;`);
    } catch(error) {this.db.close();throw error;}
  }
  list(): WatchedStream[] {
    return this.db.prepare('SELECT * FROM streams ORDER BY added_at DESC,rowid DESC').all().map(row=>({
      id:String(row.id),provider:row.provider as StreamSource['provider'],kind:row.kind as StreamSource['kind'],
      identity:String(row.identity),url:String(row.url),suggested_name:String(row.name),name:String(row.name),enabled:row.enabled === 1,added_at:String(row.added_at),
    }));
  }
  add(input: unknown) {
    if (!input || typeof input !== 'object') throw invalid();
    const data = input as Record<string,unknown>;
    const source = streamSource(data.url);
    if (data.name !== undefined && (typeof data.name !== 'string' || data.name.length > 80)) throw new WatchlistError('stream_name','Use a display name of up to 80 characters.');
    if (this.db.prepare('SELECT id FROM streams WHERE provider=? AND kind=? AND identity=?').get(source.provider,source.kind,source.identity))
      throw new WatchlistError('stream_duplicate','That stream is already on your watchlist.');
    if (Number(this.db.prepare('SELECT count(*) AS n FROM streams').get()?.n ?? 0) >= 100) throw new WatchlistError('stream_limit','Your watchlist is full. Remove a saved stream before adding another.');
    const name = typeof data.name === 'string' ? data.name.replace(/[\x00-\x1f\x7f]/g,'').trim() : '';
    this.db.prepare('INSERT INTO streams VALUES(?,?,?,?,?,?,1,?)').run(randomUUID(),source.provider,source.kind,source.identity,source.url,name || source.suggested_name,new Date().toISOString());
    return this.list();
  }
  private entry(id: unknown) {
    if (typeof id !== 'string' || !uuid.test(id)) throw new WatchlistError('stream_missing','This saved stream is no longer available.');
    const row = this.db.prepare('SELECT * FROM streams WHERE id=?').get(id);
    if (!row) throw new WatchlistError('stream_missing','This saved stream is no longer available.');
    return row;
  }
  setEnabled(id: unknown,enabled: unknown) {
    this.entry(id);
    if (typeof enabled !== 'boolean') throw new WatchlistError('stream_state','Choose whether to include this stream.');
    this.db.prepare('UPDATE streams SET enabled=? WHERE id=?').run(enabled ? 1 : 0,id as string);
    return this.list();
  }
  remove(id: unknown) {
    this.entry(id);
    this.db.prepare('DELETE FROM streams WHERE id=?').run(id as string);
    return this.list();
  }
  openUrl(id: unknown) {
    const row = this.entry(id);
    // Re-validate saved data as well; never pass an arbitrary renderer URL to the OS.
    const source = streamSource(row.url);
    if (source.provider !== row.provider || source.kind !== row.kind || source.identity !== row.identity) throw invalid();
    return source.url;
  }
  close() { this.db.close(); }
}
export function watchFailure(error: unknown) {
  return {ok:false as const,code:error instanceof WatchlistError ? error.code : 'watchlist_unavailable',message:error instanceof WatchlistError ? error.message : 'Your watchlist couldn’t be updated. Try again or report the problem. Saved streams haven’t been cleared.'};
}
