import test from 'node:test';
import assert from 'node:assert/strict';
import { titleIdeas,topicOf,standaloneQuote,clipDetails,cleanTags,namedThing,reactionTo,factOf,guessedAboutLine } from '../packages/contracts/src/titles.js';

// Synthetic transcripts written for these tests.
const daily='you hear about the daily then give you up to a hundred gold I did I saw how upset everyone was and it made me hate the wild player base even more I also recognized that no one in the comments understood what it even meant they are like oh my god three hundred gold a week and most people get ten gold';
test('a fragment is not the title: the subject said more than once is, and a word heard once is not guessed at',()=>{
  const ideas=titleIdeas({text:daily,streamer:'sodapoppin',kind:'discussion'});
  assert.equal(ideas.titles[0],'Sodapoppin on gold');
  assert.ok(ideas.titles.every(t=>!/everyone was|wild|…/i.test(t)),ideas.titles.join(' | '));
  assert.ok(ideas.titles.includes('Sodapoppin discussion'),'a neutral label is always offered');
  assert.ok(ideas.titles.length<=4&&new Set(ideas.titles).size===ideas.titles.length);
});
test('incomplete openings and pronouns without context never become a quoted title',()=>{
  assert.equal(standaloneQuote('and it made me hate them even more. It was so bad for everyone there. They never fixed that thing again.'),'');
  assert.equal(standaloneQuote('because the patch notes hide the real odds'),'','no ending, no quote');
  assert.equal(standaloneQuote('We lost. Remakes are overrated when nothing changes. Then he left.'),'Remakes are overrated when nothing changes.');
  const ideas=titleIdeas({text:'and it made me hate them even more. It was so bad.',streamer:'sodapoppin',kind:'discussion'});
  assert.deepEqual(ideas.titles,['Sodapoppin discussion']);
});
test('bad recognition: repeated-word loops, music tags and one-off odd words give a neutral label',()=>{
  assert.equal(topicOf('kettle kettle kettle kettle and then the kettle kettle'),'');
  assert.equal(topicOf('I went to the florb yesterday and then we left for home'),'');
  assert.deepEqual(titleIdeas({text:'[upbeat music] (upbeat music) ♪ ♪',streamer:'riotgames',game:'League of Legends',kind:'no_speech'}).titles,['Riotgames League of Legends clip']);
  assert.deepEqual(titleIdeas({text:'',kind:'unclear'}).titles,['Clip']);
});
test('discussion, story and routine travel read as plain labels and use names only when known',()=>{
  const talk='I think the caster is too strong right now. Every caster just kites you, and the caster players know it.';
  assert.deepEqual(titleIdeas({text:talk,streamer:'sodapoppin',game:'World of Warcraft',kind:'discussion'}).titles,['The caster is too strong','Why the caster is too strong','Sodapoppin on the caster','Sodapoppin’s take on the caster','Sodapoppin talks about the caster in World of Warcraft','Sodapoppin World of Warcraft discussion']);
  assert.deepEqual(titleIdeas({text:talk,kind:'discussion'}).titles,['The caster is too strong','Why the caster is too strong','Talking about the caster','“I think the caster is too strong right now”','A discussion']);
  const story='So I get to my seat and a guy is in my seat. He said the seat was his. Turns out we had the same seat number.';
  assert.equal(titleIdeas({text:story,streamer:'sodapoppin',kind:'story'}).titles[0],'Sodapoppin tells a story about the seat');
  const travel='Okay go back this way. Where is the flight path? Over here, follow me, we have to go to the vendor.';
  assert.deepEqual(titleIdeas({text:travel,streamer:'sodapoppin',kind:'routine'}).titles,['Sodapoppin clip']);
  assert.equal(titleIdeas({text:'Oh my god! No way!',streamer:'riotgames',kind:'reaction'}).titles[0],'Riotgames reaction');
});
test('suggestions follow the cut: trimming to another part changes the subject',()=>{
  const first='The reward is tiny. Nobody read the reward text.',second='My keyboard broke again. This keyboard is two weeks old.';
  assert.equal(titleIdeas({text:first+' '+second,streamer:'sodapoppin',kind:'discussion'}).topic,'the reward');
  assert.equal(titleIdeas({text:second,streamer:'sodapoppin',kind:'discussion'}).topic,'the keyboard');
  for(const t of titleIdeas({text:first+' '+second,streamer:'sodapoppin',kind:'discussion'}).titles)assert.ok(!/exciting|insane|crazy|shocking|you won.t believe/i.test(t)&&t.length<=100);
});

test('description and tags name the streamer and the confirmed game; a guessed topic word is left out',()=>{
  const talk='I think the caster is too strong right now. Every caster just kites you, and the caster players know it.';
  const withGame=clipDetails({text:talk,streamer:'sodapoppin',game:'World of Warcraft',kind:'discussion'});
  assert.equal(withGame.description,'Sodapoppin playing World of Warcraft.\n\n“I think the caster is too strong right now.”\n\nClip from Sodapoppin on Twitch: https://www.twitch.tv/sodapoppin\n\nSubscribe for more clips.\n\n#Shorts #Sodapoppin #WorldofWarcraft');
  assert.deepEqual(withGame.tags.slice(0,3),['Sodapoppin','World of Warcraft','Sodapoppin World of Warcraft']);assert.ok(!withGame.tags.includes('caster'),'a subject heard in the speech is never a tag: it may be a mishearing');assert.ok(withGame.tags.includes('World of Warcraft shorts')&&withGame.tags.length<=15);
  // No confirmed game, no clear subject: only what is known.
  const bare=clipDetails({text:'and it made me hate them even more.',streamer:'sodapoppin',kind:'discussion'});
  assert.equal(bare.description,'Clip from Sodapoppin on Twitch: https://www.twitch.tv/sodapoppin\n\nSubscribe for more clips.\n\n#Shorts #Sodapoppin');assert.ok(!bare.tags.some(t=>/undefined|^$/.test(t)));
  assert.deepEqual(cleanTags(['a','A','<x>',' b  c ',5,'y'.repeat(40)]),['a','x','b c','y'.repeat(30)]);
});

test('a named ability with what the speaker said about it, or a number they gave, makes the hook',()=>{
  // Synthetic: a streamer explaining a made-up ability.
  const text='So the warlock got a new spell called Shadow Lantern. Shadow Lantern is a 3 seconds stun on every single enemy around you, and honestly it is so good right now.';
  const ideas=titleIdeas({text,streamer:'someone',game:'World of Warcraft',kind:'discussion'});
  assert.deepEqual(ideas.titles.slice(0,4),['Shadow Lantern is so good','Why Shadow Lantern is so good','Shadow Lantern: 3 second stun on every enemy','Someone explains Shadow Lantern']);
  assert.equal(namedThing('Oh my God. I am in Chat. Okay.'),'','common capitalised words are not names');
  assert.equal(namedThing('we fought Ragnaros once'),'','one name said once is not enough');
  assert.equal(namedThing('we fought Ragnaros and then Ragnaros won'),'Ragnaros');
  assert.equal(reactionTo('the dungeon was long. My keyboard broke.','the dungeon'),undefined,'no hype word, no hype title');
  assert.equal(factOf('it heals for 20 percent and the 2 seconds cooldown'),'2 second cooldown');
});
test('words that start a joined line are not names',()=>{
  assert.equal(namedThing('we went there And then we left And it was fine'),'');
  assert.equal(namedThing('so Guys I\'m done and Guys I\'m out'),'');
  assert.equal(namedThing('we went to And Elwynn Forest today then Elwynn Forest again'),'Elwynn Forest');
  assert.equal(namedThing('he cast Holy Wrath and then Holy Wrath again'),'Holy Wrath','Holy is part of the name');
});
test('the opening line names a real named thing only; old guessed-topic lines are recognised',()=>{
  const d=clipDetails({text:'Holy Wrath is so good. Holy Wrath stuns every mob around you.',streamer:'jokerdtv',game:'World of Warcraft',kind:'story'}).description;
  assert.match(d,/^Jokerdtv tells a story about Holy Wrath while playing World of Warcraft\./);
  assert.ok(!/about the blue/.test(clipDetails({text:'pink or blue. the blue shirt. I have a blue shirt, the blue one.',streamer:'jokerdtv',kind:'story'}).description));
  for(const old of ['Jokerdtv tells a story about the blue.','Summit1g talks about the chair.','Guzu talks about the sea animal while playing World of Warcraft.'])assert.ok(guessedAboutLine.test(old),old);
  for(const kept of ['Jokerdtv tells about his intimate moment at the barber.','Jokerdtv talks about Holy Wrath.','Jokerdtv gets lucky with his rolls.'])assert.ok(!guessedAboutLine.test(kept),kept);
});
