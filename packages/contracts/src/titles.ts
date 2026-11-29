// Title suggestions from the speech text of the selected cut. Fixed local rules, no
// language model: it finds a subject the speaker names more than once and puts it in a
// plain template. It does not understand the clip, so with weak evidence it falls back
// to a neutral label instead of quoting a fragment. The owner's own title always wins.
export type TitleInput={text:string;streamer?:string;game?:string;kind?:string};
export type TitleIdeas={titles:string[];topic:string;quote:string;named:string};

const weak=new Set(`a an and are as at be been being but by can could did do does doing done for from get gets getting got had has have having he her here hers him his how i if in into is it its just like me mine my no nor not now of off oh on once only or our out over own same she should so some such than that the their them then there these they this those through to too under until up us very was we were what when where which while who whom why will with would you your yours
uh um yeah yep yes nope okay ok alright right well also really going gonna gotta wanna know think thinks thought thing things stuff people person guy guys dude bro man chat someone somebody anyone anybody everyone everybody nobody something anything everything nothing time times way ways lot lots kind sort bit point fact reason want wants wanted need needs needed make makes made making take takes took taking come comes came coming look looks looked looking feel feels felt mean means meant say says said saying tell tells told talk talking play plays played playing see sees saw seen seeing give gives gave put keep kept let lets try tried trying use used using work works actually basically literally probably maybe even more most much many still good bad great little pretty sure big whole every each other another first last next new old long back down again always never ever already almost around about because cause since though although before after during
fuck fucking fucked shit shitty damn hell god gosh crap bitch ass holy lol lmao haha yo hey hi bye please thanks thank sorry wait hold one two three four five six seven eight nine ten hundred thousand today tomorrow yesterday tonight year years day days week weeks minute minutes second seconds hour hours
best worst better worse cute cool crazy funny stupid sick insane nice free fast slow real hard easy high low huge tiny weird fine okay different true wrong full half`.split(/\s+/));
const determiner=new Set('the a an my your his her their our this these those every each'.split(' '));
const leadIn=/^(and|but|or|so|because|cause|which|that|who|of|to|it|its|it's|this|these|those|they|them|he|she|his|her|then|there|also|like|well|yeah|okay|oh|everyone was|i mean)\b/i;

const single=(word:string)=>word.length>4&&word.endsWith('s')&&!word.endsWith('ss')?word.slice(0,-1):word;
export const nameCase=(name:string)=>name.trim().replace(/^[a-z]/,c=>c.toUpperCase());
// How a streamer is named in text: set by the desktop app (the owner's choice, Twitch's display name).
let resolveName=(login:string)=>nameCase(login);
export function setNameResolver(fn:(login:string)=>string){resolveName=fn;}
export const nameOf=(login:string)=>resolveName(login);
const possessive=(name:string)=>/s$/i.test(name)?`${name}’`:`${name}’s`;

// A subject is a noun-like word or short phrase the speaker says at least twice in the cut.
// Repetition is the only evidence used: a word heard once may be a recognition mistake.
export function topicOf(text:string,exclude:string[]=[]) {
  const skip=new Set(exclude.flatMap(n=>n.toLowerCase().match(/[a-z]+/g)??[]));
  type Entry={count:number;noun:number;size:number;form:string};const found=new Map<string,Entry>();
  for(const sentence of text.split(/[.!?…]+/)) {
    const tokens=sentence.match(/[A-Za-z][A-Za-z']*/g)??[];
    const usable=(t:string)=>{const w=t.toLowerCase();return w.length>=3&&!w.includes("'")&&!weak.has(w)&&!weak.has(single(w))&&!skip.has(w);};
    for(let i=0;i<tokens.length;i++)for(let size=1;size<=3&&i+size<=tokens.length;size++) {
      const part=tokens.slice(i,i+size);if(!part.every(usable))break;
      if(new Set(part.map(t=>t.toLowerCase())).size<part.length)continue;
      const key=part.map((t,n)=>n===part.length-1?single(t.toLowerCase()):t.toLowerCase()).join(' '),before=tokens[i-1]?.toLowerCase()??'';
      const entry=found.get(key)??{count:0,noun:0,size,form:part.map((t,n)=>/^[A-Z]/.test(t)&&(i+n>0)?t:t.toLowerCase()).join(' ')};
      entry.count++;if(determiner.has(before))entry.noun++;found.set(key,entry);
    }
  }
  // One word filling the text is a recogniser loop, not a subject.
  const all=text.toLowerCase().match(/[a-z']+/g)??[];
  let best:Entry|undefined,top=0;
  for(const entry of found.values()) {
    if(entry.count<2||(entry.size===1&&!entry.noun&&entry.count<3))continue;
    const value=entry.count*(1+.7*(entry.size-1))+(entry.noun?1.5:0);
    if(value>top){top=value;best=entry;}
  }
  if(!best||(all.length>=5&&best.count*best.size/all.length>.35))return '';
  const plural=/s$/.test(best.form)&&!/ss$/.test(best.form),proper=/[A-Z]/.test(best.form);
  return (best.noun&&!plural&&!proper?'the ':'')+best.form;
}
// A complete sentence that stands on its own: short, finished, not opening mid-thought.
export function standaloneQuote(text:string) {
  let best='',top=0;
  for(const match of text.matchAll(/(?:^|[.!?…]\s+)([A-Z][^.!?…]{12,70}[.!])(?=\s|$)/g)) {
    const sentence=match[1].trim(),words=sentence.toLowerCase().match(/[a-z']+/g)??[];
    if(words.length<4||words.length>12||sentence.length>62||leadIn.test(sentence))continue;
    const content=new Set(words.filter(w=>w.length>=4&&!weak.has(w))).size;if(content<2||new Set(words).size<words.length*.7)continue;
    if(content>top){top=content;best=sentence;}
  }
  return best;
}
// A named thing: an ability, item, place or person the speech recogniser wrote with capitals ("Holy Wrath").
// Several capitalised words together, said at least once mid-sentence; a single capitalised word must be said twice.
const commonCaps=new Set('i im chat ok okay oh yeah yes no god jesus lord twitch youtube monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december english'.split(' '));
// Words that start or end a sentence but are never part of a name. ("Holy" stays: "Holy Wrath" is a name.)
const edgeWord=new Set('a an and are as at be but by can did do does for from had has have he her him his how if in is it its just me my not now of on or our she so than that the their them then there these they this those to too was we were what when where which who why will with would you your uh um yeah yep yes nope okay alright right well also really like guys guy chat dude bro man hey yo maybe please thanks sorry wait because cause anyway look listen see okay'.split(' '));
export function namedThing(text:string,exclude:string[]=[]) {
  const skip=new Set(exclude.flatMap(n=>n.toLowerCase().match(/[a-z]+/g)??[]));
  const found=new Map<string,{form:string;count:number;inside:number;size:number}>();
  for(const sentence of text.split(/[.!?…]+/)) {
    const tokens=sentence.match(/[A-Za-z][A-Za-z'-]*/g)??[];
    for(let i=0;i<tokens.length;) {
      if(!/^[A-Z]/.test(tokens[i])){i++;continue;}
      let j=i;while(j<tokens.length&&(/^[A-Z]/.test(tokens[j])||(/^(of|the)$/.test(tokens[j])&&/^[A-Z]/.test(tokens[j+1]??''))))j++;
      // Speech text joins lines without punctuation, so "And", "But" or "Guys I'm" can start a run of capitals mid-sentence.
      // Ordinary words at either end are dropped; what is left must be a real name.
      const plainWord=(t:string)=>{const w=t.toLowerCase().replace(/'/g,'');return commonCaps.has(w)||edgeWord.has(w)||/'/.test(t);};
      const part=tokens.slice(i,Math.min(j,i+4));while(part.length&&plainWord(part[0]))part.shift();while(part.length&&(plainWord(part.at(-1)!)||/^(of|the)$/.test(part.at(-1)!)))part.pop();
      if(part.length&&part.every(t=>!skip.has(t.toLowerCase()))&&!(part.length===1&&(commonCaps.has(part[0].toLowerCase().replace(/'/g,''))||part[0].length<3))) {
        const key=part.join(' ').toLowerCase(),entry=found.get(key)??{form:part.join(' '),count:0,inside:0,size:part.length};
        entry.count++;if(i>0)entry.inside++;found.set(key,entry);
      }
      i=Math.max(j,i+1);
    }
  }
  let best='',top=0;
  for(const e of found.values()){if(e.size===1?e.count<2||!e.inside:!e.inside&&e.count<2)continue;const value=e.count*(1+e.size*.8)+e.inside;if(value>top){top=value;best=e.form;}}
  return best;
}
// What the speaker said about it, in their own words. Only these, and only when said: no invented hype.
const reactions:[RegExp,string,string][]=[[/\bso good\b/i,'is so good','are so good'],[/\btoo strong\b/i,'is too strong','are too strong'],[/\bso strong\b/i,'is so strong','are so strong'],[/\bbroken\b/i,'is broken','are broken'],[/\b(overpowered|op)\b/,'is overpowered','are overpowered'],[/\bbusted\b/i,'is busted','are busted'],[/\binsane\b/i,'is insane','are insane'],[/\bnerfed\b/i,'got nerfed','got nerfed'],[/\bbuffed\b/i,'got buffed','got buffed'],[/\buseless\b/i,'is useless','are useless'],[/\bso bad\b/i,'is so bad','are so bad']];
export function reactionTo(text:string,subject:string) {
  const lower=text.toLowerCase(),at=subject?lower.indexOf(subject.toLowerCase().replace(/^the /,'')):-1;if(at<0)return undefined;
  for(const [pattern,one,many] of reactions){const m=pattern.exec(text.slice(at));if(m&&text.slice(at,at+m.index).split(/\s+/).length<=60)return /s$/.test(subject)&&!/[A-Z]/.test(subject)&&!/ss$/.test(subject)?many:one;}
  return undefined;
}
// A number the speaker gave with its unit ("2 seconds stun" → "2 second stun"), and "every single mob" → "every mob".
export function factOf(text:string) {
  // The number tied to an effect ("2 seconds stun") beats a plain measurement ("20-yard").
  const all=[...text.matchAll(/\b(\d+(?:[.,]\d+)?k?)[- ]?(second|sec|yard|meter|percent|%|damage|crit|gold|kill|minute|hour|stack|hit)s?\b(?: (stun|cooldown|cast|heal|shield|range|radius))?/gi)],m=all.find(x=>x[3])??all[0];
  if(!m)return '';
  const unit=m[2].toLowerCase()==='%'?'%':m[2].toLowerCase(),fact=`${m[1]}${unit==='%'?'%':` ${unit}`}${m[3]?` ${m[3].toLowerCase()}`:''}`;
  const every=/\bevery (?:single )?([a-z]{3,12})\b/i.exec(text);
  return every&&!weak.has(every[1].toLowerCase())?`${fact} on every ${every[1].toLowerCase()}`:fact;
}
export function titleIdeas(input:TitleInput):TitleIdeas {
  const streamer=input.streamer?nameOf(input.streamer):'',game=input.game?.trim()??'',text=(input.text??'').replace(/[\[(][^\])]{0,40}[\])]|♪/g,' ').replace(/\s+/g,' ').trim();
  const kind=input.kind??'',named=namedThing(text,[streamer,game,...(input.streamer?[input.streamer]:[])]),topic=named||topicOf(text,[streamer,game]),quote=['discussion','story','reaction'].includes(kind)?standaloneQuote(text):'',titles:string[]=[];
  const inGame=game?` in ${game}`:'',label=[streamer,game].filter(Boolean).join(' ');
  // Hooks first: the named thing with what was said about it, or with a number the speaker gave.
  if(topic&&kind!=='routine') {
    const Subject=topic.replace(/^[a-z]/,c=>c.toUpperCase()),reaction=reactionTo(text,topic),fact=named?factOf(text):'';
    if(reaction){titles.push(`${Subject} ${reaction}`);if(['discussion','story'].includes(kind)&&!reaction.startsWith('got'))titles.push(`Why ${topic} ${reaction}`);}
    if(fact)titles.push(`${Subject}: ${fact}`);
    if(named&&streamer&&['discussion','story'].includes(kind))titles.push(`${streamer} explains ${named}`);
  }
  if(topic) {
    if(kind==='story')titles.push(streamer?`${streamer} tells a story about ${topic}`:`A story about ${topic}`);
    titles.push(streamer?`${streamer} on ${topic}`:`Talking about ${topic}`);
    if(streamer)titles.push(kind==='story'?`${streamer} on ${topic}${inGame}`:`${possessive(streamer)} take on ${topic}`);
    if(streamer&&game&&kind!=='story')titles.push(`${streamer} talks about ${topic}${inGame}`);
  }
  if(quote)titles.push(`“${quote.replace(/[.]$/,'')}”${streamer?` · ${streamer}`:''}`);
  // Neutral labels: always available, and the default when no subject is clear.
  const neutral=kind==='story'?'story':kind==='discussion'?'discussion':kind==='reaction'?'reaction':'clip';
  titles.push(label?`${label} ${neutral}`:neutral==='clip'?'Clip':`A ${neutral}`);
  // Without a subject the neutral label leads; otherwise it is always the last choice offered.
  const plain=titles.pop()!,rest=[...new Set(titles.map(t=>t.slice(0,100)))].filter(t=>t!==plain).slice(0,5);
  return {titles:topic?[...rest,plain]:[plain,...rest],topic,quote,named};
}

// Description and tags for an upload, from the same evidence as the titles: who, which game
// (only when the owner confirmed it), the subject said more than once, and a complete sentence
// if one stands on its own. Plain statements only; nothing the speech text does not support.
export const cleanTags=(input:unknown):string[]=>{
  const out:string[]=[];let total=0;
  for(const value of Array.isArray(input)?input:[]){if(typeof value!=='string')continue;const tag=value.replace(/[<>",\x00-\x1f]/g,' ').replace(/\s+/g,' ').trim().slice(0,30);if(!tag||out.some(t=>t.toLowerCase()===tag.toLowerCase())||total+tag.length>400||out.length>=15)continue;out.push(tag);total+=tag.length;}
  return out;
};
const hashtag=(value:string)=>value.replace(/[^A-Za-z0-9]/g,'');
// An opening line from before 0.31.0 built on a guessed lower-case topic ("Jokerdtv tells a story about the blue.").
export const guessedAboutLine=/^[A-Z][\w'’]* (?:tells a story about|talks about) (?:the )?[a-z][a-z'’ -]*(?: while playing [^\n]+)?\.$/;
export function clipDetails(input:TitleInput):{description:string;tags:string[]} {
  const streamer=input.streamer?nameOf(input.streamer):'',game=input.game?.trim()??'',ideas=titleIdeas(input);
  // The opening line names only a real named thing ("Holy Wrath"). A guessed topic word ("the blue") reads oddly, so it is left out.
  const about=ideas.named?`${streamer||'The streamer'} ${input.kind==='story'?'tells a story about':'talks about'} ${ideas.named}${game?` while playing ${game}`:''}.`:streamer&&game?`${streamer} playing ${game}.`:'';
  const lines=[about,ideas.quote?`“${ideas.quote}”`:'',streamer?`Clip from ${streamer} on Twitch: https://www.twitch.tv/${input.streamer!.toLowerCase()}`:'','Subscribe for more clips.',['#Shorts',streamer&&`#${hashtag(streamer)}`,game&&`#${hashtag(game)}`].filter(Boolean).join(' ')].filter(Boolean);
  return {description:lines.join('\n\n'),tags:cleanTags([streamer,game,streamer&&game&&`${streamer} ${game}`,streamer&&`${streamer} clips`,game&&`${game} clips`,game&&`${game} shorts`,'shorts','twitch clips','stream highlights','gaming'])};
}
