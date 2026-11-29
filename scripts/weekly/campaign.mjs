// Clip campaigns (docs/short-style.json "campaigns", rules in docs/SHORT_STYLE.md section 9).
// addCampaignTags puts the campaign hashtag (e.g. #ohnepixel) on the hashtag line of a description that links the
// campaign streamer's channel (twitch.tv/<login>), once. Used by app.mjs (YouTube) and social-schedule (Meta, TikTok).
import {readFileSync} from 'node:fs';

const style = JSON.parse(readFileSync(new URL('../../docs/short-style.json', import.meta.url), 'utf8'));
export const campaigns = style.campaigns ?? {};

export function campaignOf(description = '') {
  for (const [login, c] of Object.entries(campaigns))
    if (new RegExp(`(twitch\\.tv|kick\\.com|youtube\\.com/@?)/?${login}\\b`, 'i').test(description)) return {login, ...c};
  return null;
}

export function addCampaignTags(description = '') {
  const c = campaignOf(description);
  if (!c?.hashtag || new RegExp(`${c.hashtag}\\b`, 'i').test(description)) return description;
  const lines = description.split('\n');
  const i = lines.findIndex(l => l.trim().startsWith('#'));
  if (i >= 0) lines[i] = `${lines[i].trimEnd()} ${c.hashtag}`;
  else lines.push(c.hashtag);
  return lines.join('\n');
}
