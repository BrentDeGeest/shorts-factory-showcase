export function twitchExternalUrl(value:string):string|null {
  try {
    const url=new URL(value);
    if(url.protocol !== 'https:' || url.username || url.password || url.port || !['www.twitch.tv','twitch.tv','id.twitch.tv'].includes(url.hostname))return null;
    return url.href;
  }catch{return null;}
}
export function twitchPlayerOrigin(value:string) {
  try{return new URL(value).origin === 'https://player.twitch.tv';}catch{return false;}
}
