import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error plain .mjs helper used by the weekly scripts
import { addCampaignTags, campaignOf } from '../scripts/weekly/campaign.mjs';

test('campaign hashtag goes on the hashtag line once, only for the campaign streamer', () => {
  const d = 'OhnePixel tries a cheat code.\nhttps://twitch.tv/ohnepixel\n#Shorts #GTA6';
  const once = addCampaignTags(d);
  assert.equal(once, 'OhnePixel tries a cheat code.\nhttps://twitch.tv/ohnepixel\n#Shorts #GTA6 #ohnepixel');
  assert.equal(addCampaignTags(once), once);
  assert.equal(addCampaignTags('Kai.\nhttps://twitch.tv/kaicenat\n#Shorts'), 'Kai.\nhttps://twitch.tv/kaicenat\n#Shorts');
  assert.equal(campaignOf('twitch.tv/ohnepixelfan'), null);
  assert.equal(addCampaignTags('No tags\nhttps://www.twitch.tv/OhnePixel'), 'No tags\nhttps://www.twitch.tv/OhnePixel\n#ohnepixel');
});
