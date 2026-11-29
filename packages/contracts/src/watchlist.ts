export type StreamSource = {
  provider: 'twitch' | 'youtube';
  kind: 'channel' | 'video';
  identity: string;
  url: string;
  suggested_name: string;
};
export type WatchedStream = StreamSource & {
  id: string;
  name: string;
  enabled: boolean;
  added_at: string;
};
export type WatchResult<T> = {ok:true;value:T} | {ok:false;code:string;message:string};
