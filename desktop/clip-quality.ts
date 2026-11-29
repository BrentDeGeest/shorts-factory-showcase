import type { ClipInsight, SpeechSegment } from '../packages/contracts/src/capture.js';
import { titleIdeas } from '../packages/contracts/src/titles.js';

// Local, deterministic reading of the speech-recognition text only. It cannot see
// gameplay and the tiny English recogniser makes mistakes, so every result is a
// suggestion with its evidence quoted from the transcript, never a verdict.
// 3: titles come from the newer title rules (named things, reactions, facts). Older clips are re-read on start.
// 4: long passages are tightened to their strongest 30–45 seconds.
// 5: titles use the streamer's name (Kai Cenat), not the capitalised login.
export const insightVersion=5;
// New clips whose speech read scored this high are the ones the owner checks first.
// The owner's tiers: 100 Must see, 95+ High priority (both in Must look at), 85+ checked eventually,
// 70–85 stays only with strong chat or an AI "interesting", under 70 goes to the bin. Big chat reactions always stay.
export const mustLookScore=95,keepScore=85,binScore=70,strongChat=85;
// Priority game (GTA 6 launch, November 2026): its clips go above every other clip, even a 100, and count as Must look
// at from a lower score; only the weakest go to the bin.
export const priorityGame=(game?:string)=>/^\s*(?:grand theft auto|gta)\s*(?:vi|6)\b/i.test(game??'');
export const priorityMustLook=70;
// The clip's game, or Twitch's category for it while the game is not filled in yet.
export const gameOf=(c:{game?:string;game_guess?:string})=>c.game||c.game_guess||'';
export const isPriority=(c:{game?:string;game_guess?:string})=>priorityGame(gameOf(c));
// Priority-game clips are Must look at from a 70 in speech or in chat (gameplay clips often have little talking).
export const mustLook=(c:{review?:string;status?:string;insight?:ClipInsight;bin?:unknown;game?:string;game_guess?:string;chat_score?:number;important?:boolean})=>!c.bin&&(c.review??'new')==='new'&&['ready','saving','analysing'].includes(c.status??'')&&(isPriority(c)?(c.insight?.speech_score??0)>=priorityMustLook||(c.chat_score??0)>=priorityMustLook||!!c.important:(c.insight?.speech_score??0)>=mustLookScore);
export const tierOf=(score?:number,game?:string)=>score===undefined?'':priorityGame(game)&&score>=priorityMustLook?'GTA 6 priority':score>=100?'Must see':score>=mustLookScore?'High priority':'';
// Order for Must look at, Promising first and the AI hand-off: priority-game clips first, then by score.
export const clipRank=(c:{insight?:ClipInsight;game?:string;game_guess?:string;chat_score?:number})=>(isPriority(c)?1000+Math.max(c.chat_score??0,0):0)+(c.insight?.speech_score??-1);
type Sortable={game_guess?:string;game?:string;status?:string;review?:string;favorite?:boolean;keep?:boolean;title?:string;edited_version?:string;important?:boolean;chat_score?:number;insight?:ClipInsight;ai_verdict?:{interesting:boolean}};
// 'keep', 'bin' (with the reason shown in the bin) or 'ask' (the AI writer decides a 70–85 clip).
export function triage(c:Sortable):{verdict:'keep'|'bin'|'ask';reason:string} {
  if(c.status!=='ready'||!c.insight||c.keep||c.favorite||c.title?.trim()||c.edited_version||(c.review&&c.review!=='new'))return {verdict:'keep',reason:''};
  if(c.important||(c.chat_score??0)>=strongChat)return {verdict:'keep',reason:'Strong chat reaction.'};
  const s=c.insight.speech_score;
  // The priority game is never binned by itself during its launch: the owner wants to see every clip of it.
  if(isPriority(c))return {verdict:'keep',reason:''};
  if(s<binScore)return {verdict:'bin',reason:`Speech score ${s}, under ${binScore}.`};
  if(s>=keepScore)return {verdict:'keep',reason:''};
  if(c.ai_verdict)return c.ai_verdict.interesting?{verdict:'keep',reason:'The AI writer found it interesting.'}:{verdict:'bin',reason:`Speech score ${s} and the AI writer did not find it interesting enough.`};
  return {verdict:'ask',reason:''};
}
type Passage={start:number;end:number;segments:SpeechSegment[];words:string[];text:string};
type Scored=Passage&{score:number;kind:ClipInsight['kind'];reasons:string[];substance:number;story:number;payoff:number;routine:number};

const nonSpeech=/^\s*[-–]?\s*(?:[\[(][^\])]*[\])]\s*)+$|♪|^\s*$/;
const stop=new Set("a an and are as at be been but by can did do does for from get got had has have he her him his how i i'm if in into is it it's its just like me my no not of oh on or our out she so some than that that's the their them then there these they this to too uh um up us was we were what when where which who will with would yeah you your okay ok alright all right well also very really going gonna gotta don't know".split(' '));
const groups={
  reasoning:/\b(because|cause|since|which is why|that'?s why|the reason|therefore|which means|that means|so that|in order to)\b/g,
  opinion:/\b(i think|i feel|i believe|honestly|in my opinion|personally|i hate|i love|the problem|the thing is|to be fair|my take|i disagree|i agree|i recognized|i realized|annoying|overrated|underrated)\b/g,
  comparison:/\b(better|worse|best|worst|usually|typically|always|never|every single|most people|no one|everyone|counters?|versus|compared|instead|too easy|too hard|way more|even more|even less)\b/g,
  explaining:/\b(basically|actually|in particular|for example|what happens|how it works|the way it|if you|when you|you have to|you need to|it'?s like|the fact that|it means|low chance|high chance)\b/g,
};
const storyGroups={
  quoted:/\b(?:he|she|they|someone|somebody|guy|dude|chat)\s+(?:said|says|was like|goes|told me|asked|typed|wrote|traded|messaged)\b|\bi was like\b|\bsaid,|["“”]/g,
  sequence:/\b(and then|turns out|ended up|all of a sudden|suddenly|after that|before this|before that|one time|the other day|yesterday|last night|last week|years ago|when i was|i remember|remember when)\b/g,
  past:/\b(i (?:saw|went|got|had|did|tried|found|heard|met|asked|told)|he (?:was|had|did|gave|took)|she (?:was|had|did|gave|took)|they (?:were|had|did|gave|took))\b/g,
};
const payoffCue=/\((?:laughs|laughing|laughter)\)|\b(ha ha|haha|lol|lmao|damn|holy (?:shit|fuck|crap|moly)|oh my god|oh my gosh|what the (?:fuck|hell|heck)|no way|that'?s (?:crazy|insane|wild)|let'?s go|i'?m dead|shut the fuck up|are you kidding)\b|!/g;
const routineCue=/\b(go back|going back|this way|that way|which way|where (?:is|are|do|am)|over here|over there|open (?:a|the|this) door|turn in|flight path|run back|wait(?:ing)? (?:for|until)|let'?s (?:do|go to)|have to go|need to go|follow me|hold on|one sec|be right back|inventory|my bags|vendor|sell (?:it|this|that)|delete (?:it|this|that)|loot|need roll|roll(?:ed)? (?:a|on)|quest|trade (?:me|you|it)|slot|auction house|talk to this guy|next to the|shortcut|i don'?t know where)\b/g;
const filler=new Set('uh um yeah okay ok alright right whatever like hmm huh yep nope oh ah well so'.split(' '));

const wordsOf=(text:string)=>text.toLowerCase().match(/[a-z0-9']+/g)??[];
const hits=(pattern:RegExp,text:string)=>text.match(pattern)?.length??0;
// Recogniser loops ("beach mouse beach mouse…") repeat the same content words back to back.
export function looped(words:string[]) {
  const content=words.filter(w=>w.length>=3&&!stop.has(w));
  if(content.length<6)return false;
  let repeats=0;for(let i=1;i<content.length;i++)if(content[i]===content[i-1]||content[i]===content[i-2])repeats++;
  return repeats/content.length>.45||new Set(content).size/content.length<.3;
}
function passages(transcript:SpeechSegment[],duration:number):{passages:Passage[];unreliable:number;speech:number} {
  const usable=transcript.filter(s=>Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.start>=0&&s.end>s.start&&s.start<duration+1&&typeof s.text==='string').sort((a,b)=>a.start-b.start);
  const out:Passage[]=[];let current:SpeechSegment[]=[],unreliable=0,speech=0;
  const flush=()=>{if(current.length){const text=current.map(s=>s.text.replace(/^\s*-\s*/,'').trim()).join(' ');out.push({start:current[0].start,end:Math.min(duration,current.at(-1)!.end),segments:current,words:wordsOf(text),text});}current=[];};
  for(const s of usable) {
    const words=wordsOf(s.text);
    if(nonSpeech.test(s.text)||!words.length){flush();continue;}
    if(looped(words)){unreliable+=words.length;flush();continue;}
    // One or two words stretched over many seconds means the timing is not usable.
    if(s.end-s.start>8&&words.length/(s.end-s.start)<.45){unreliable+=words.length;flush();continue;}
    speech+=words.length;
    if(current.length&&s.start-current.at(-1)!.end>=2.5)flush();
    current.push(s);
  }
  flush();return {passages:out,unreliable,speech};
}
function score(p:Passage,event:number):Scored {
  const text=p.text.toLowerCase(),n=p.words.length,seconds=Math.max(1,p.end-p.start),reasons:string[]=[];
  const found=(set:Record<string,RegExp>)=>Object.values(set).map(pattern=>hits(pattern,text));
  const sub=found(groups),story=found(storyGroups),substance=sub.filter(Boolean).length,narrative=story.filter(Boolean).length;
  const routine=hits(routineCue,text),tail=p.words.slice(Math.floor(n*.6)).join(' '),payoffAll=hits(payoffCue,p.text.toLowerCase()),payoffEnd=hits(payoffCue,p.segments.slice(-Math.max(1,Math.ceil(p.segments.length/3))).map(s=>s.text.toLowerCase()).join(' '))||hits(payoffCue,tail);
  const fill=p.words.filter(w=>filler.has(w)).length/Math.max(1,n),content=new Set(p.words.filter(w=>w.length>=4&&!stop.has(w))).size;
  let value=Math.min(1,Math.max(0,(n-8)/55))*30;
  const pace=n/seconds;if(pace>=1.4&&pace<=4.8&&n>=20)value+=8;else if(pace<.8)value-=8;
  value+=Math.min(28,sub.reduce((t,c)=>t+Math.min(2,c),0)*5+substance*2);
  value+=Math.min(24,story.reduce((t,c)=>t+Math.min(2,c),0)*5+narrative*2);
  value+=Math.min(12,(payoffEnd?8:0)+(payoffAll?4:0));
  if(hits(/\b\d+\b|\b(hundred|thousand|million|percent)\b/g,text)>=2)value+=4;
  value+=Math.min(8,content/5);
  const routinePenalty=Math.min(30,routine*6)*(substance>=3||narrative>=2?.5:1);value-=routinePenalty;
  if(n/Math.max(1,p.segments.length)<4.5&&p.segments.length>=4)value-=8;
  if(fill>.28)value-=8;
  if(p.start<=event+20&&p.end>=event-10)value+=4;
  let kind:ClipInsight['kind']='routine';
  if(n<12)kind=payoffAll?'reaction':'routine';
  else if(narrative>=2&&(payoffAll>0||story[0]>0)&&n>=25)kind='story';
  else if(substance>=2&&n>=35&&(routine<3||substance>=4))kind='discussion';
  else if(payoffAll>=2&&n<45)kind='reaction';
  else if(substance>=3&&n>=25&&routine<3)kind='discussion';
  if(kind==='routine')value=Math.min(44,value*.7);
  if(kind==='story')value+=8;
  if(kind==='reaction')value=Math.min(Math.max(value,30),55);
  if(kind==='discussion'||kind==='story')reasons.push(`Sustained talk: ${n} words in ${Math.round(seconds)}s.`);
  if(kind==='discussion')reasons.push('Explains or argues a point rather than giving directions.');
  if(kind==='story')reasons.push(story[0]?'Tells a story and quotes someone.':'Tells a story about something that happened.');
  if(payoffEnd&&kind!=='routine')reasons.push('Ends on a reaction.');
  if(kind==='reaction')reasons.push('Short reaction. The text can’t show what happened on screen.');
  if(kind==='routine')reasons.push(routine>=2?'Mostly directions, travel or inventory talk.':n<20?'Only a few spoken words.':'Talk without a clear point, story or reaction.');
  return {...p,score:Math.round(Math.max(0,Math.min(100,value))),kind,reasons,substance,story:narrative,payoff:payoffAll,routine};
}
const terminal=/[.!?…"”)]\s*$/;
// The most telling sentence of the passage, kept as evidence. It is no longer used as the title.
function evidenceFrom(p:Scored) {
  const text=p.segments.map(s=>s.text.replace(/^\s*-\s*/,'').trim()).join(' ').replace(/\s+/g,' ');
  let sentences=text.match(/[^.!?…]+[.!?…]*/g)?.map(s=>s.trim()).filter(Boolean)??[];
  // Unpunctuated recogniser output: fall back to its own segment lines.
  if(sentences.length<2&&p.segments.length>1)sentences=p.segments.map(s=>s.text.replace(/^\s*-\s*/,'').trim());
  let best='',bestScore=0;
  for(const sentence of sentences) {
    const words=wordsOf(sentence),lower=sentence.toLowerCase();if(words.length<4||looped(words))continue;
    const content=new Set(words.filter(w=>w.length>=4&&!stop.has(w)&&!filler.has(w))).size;
    let value=Math.min(8,content)*2+(Object.values(groups).some(g=>hits(g,lower))?3:0)+(hits(storyGroups.quoted,lower)?2:0)-(words.length>22?4:0)-hits(routineCue,lower)*3-(words.filter(w=>filler.has(w)).length/words.length>.3?4:0);
    if(/^(and|but|or|so|because|which|that|who|of|to)\b/i.test(sentence))value-=2;
    if(value>bestScore){bestScore=value;best=sentence;}
  }
  return bestScore<6?'':best;
}
// The strongest 30–45 seconds of a long passage, from one spoken line to another. It prefers windows that open on a
// new sentence, end on a finished line or a reaction, carry reasoning or story words, and (for stories) keep the ending.
export const cutMin=30,cutMax=45;
function bestWindow(p:Scored,duration:number,event:number) {
  const segs=p.segments;let best:{start:number;end:number;first:SpeechSegment;last:SpeechSegment;value:number}|undefined;
  for(let i=0;i<segs.length;i++){
    const prevText=i>0?segs[i-1].text.trim():'',opens=/^[A-Z"“]/.test(segs[i].text.trim())||(i>0&&terminal.test(prevText)),lead=/^(and|but|or|so|because|which|that|who|of|to)\b/i.test(segs[i].text.trim());
    for(let j=i;j<segs.length;j++){
      const start=Math.max(0,segs[i].start-.3),end=Math.min(duration,segs[j].end+.6),length=end-start;
      if(length<cutMin)continue;if(length>cutMax)break;
      const part=segs.slice(i,j+1),text=part.map(s=>s.text).join(' '),lower=text.toLowerCase(),words=wordsOf(text);
      const content=new Set(words.filter(w=>w.length>=4&&!stop.has(w)&&!filler.has(w))).size;
      const cues=[...Object.values(groups),...Object.values(storyGroups)].reduce((t,g)=>t+Math.min(2,hits(g,lower)),0);
      const tail=part.slice(-Math.max(1,Math.ceil(part.length/4))).map(s=>s.text.toLowerCase()).join(' ');
      let value=content/length*10+Math.min(15,cues*3)-hits(routineCue,lower)*4;
      if(hits(payoffCue,tail))value+=10;
      if(opens)value+=5;if(lead)value-=4;
      if(terminal.test(segs[j].text))value+=4;
      if(p.kind==='story'&&j===segs.length-1)value+=12;
      if(start<=event+5&&end>=event-5)value+=4;
      if(!best||value>best.value)best={start,end,first:segs[i],last:segs[j],value};
    }
  }
  // Lines too long to fit 30–45 seconds exactly: take the 45 seconds from the best place to start.
  if(!best){const i=p.kind==='story'?segs.findIndex(s=>s.end>=p.end-cutMax):0,start=Math.max(0,segs[Math.max(0,i)].start-.3);return {start,end:Math.min(duration,start+cutMax),first:segs[Math.max(0,i)],last:segs.at(-1)!};}
  return best;
}
export function clipInsight(transcript:SpeechSegment[],event:number,duration:number,context:{streamer?:string;game?:string}={}):ClipInsight {
  const empty=(kind:ClipInsight['kind'],reason:string,confidence:ClipInsight['confidence']):ClipInsight=>({version:insightVersion,kind,speech_score:kind==='unclear'?20:5,confidence,reasons:[reason],evidence:'',title:'',cut:null});
  if(!Array.isArray(transcript)||!Number.isFinite(duration)||duration<=0)return empty('no_speech','No speech text for this clip yet.','low');
  const {passages:list,unreliable,speech}=passages(transcript.slice(0,400),duration);
  if(!list.length)return unreliable>12?empty('unclear','Speech recognition looks unreliable here (repeated words).','low'):empty('no_speech',transcript.length?'Only music or no speech found.':'No speech found.',transcript.length?'high':'medium');
  const scored=list.map(p=>score(p,Number.isFinite(event)?event:0)),best=scored.reduce((a,b)=>b.score>a.score?b:a);
  const garbled=unreliable/Math.max(1,unreliable+speech),reasons=[...best.reasons];
  if(garbled>.3)reasons.push('Parts of the speech text look unreliable.');
  const confidence:ClipInsight['confidence']=garbled>.3||speech<25?'low':(best.words.length>=50&&best.score>=60)||(best.score<=25&&speech>=40)?'high':'medium';
  let cut:ClipInsight['cut']=null;
  if(best.score>=45&&best.kind!=='routine') {
    let start=Math.max(0,best.start-.4),end=Math.min(duration,best.end+.8),first=best.segments[0],last=best.segments.at(-1)!;const notes:string[]=[];
    // A long passage is tightened to its strongest 30–45 seconds, so the cut is close to a finished Short.
    if(end-start>cutMax){const w=bestWindow(best,duration,Number.isFinite(event)?event:0);if(w){start=w.start;end=w.end;first=w.first;last=w.last;notes.push(`Tightened to the strongest ${Math.round(end-start)} seconds of ${Math.round(best.end-best.start)}.`);}}
    if(end-start<8){const pad=(8-(end-start))/2;start=Math.max(0,start-pad);end=Math.min(duration,Math.max(end+pad,start+8));}
    if(first.start<1.2&&!/^[A-Z"“]/.test(first.text.trim()))notes.push('The setup may begin before this capture.');
    if(last.end>duration-1.5&&!terminal.test(last.text))notes.push('It may continue after this capture.');
    cut={start:Math.round(start*10)/10,end:Math.round(end*10)/10,confident:confidence!=='low'&&!notes.some(n=>n.includes('may')),note:[notes.some(n=>n.startsWith('Tightened'))?'Starts at the beginning of a sentence and ends on a finished line or a reaction.':'Starts where this passage begins and ends after its last line.',...notes].join(' ')};
  }
  // Titles describe the suggested cut (or the best passage), not the whole capture.
  const spoken=best.segments.filter(s=>!cut||(s.end>cut.start&&s.start<cut.end)).map(s=>s.text.replace(/^\s*-\s*/,'').trim()).join(' ');
  const evidence=best.kind==='routine'&&best.score<30?'':evidenceFrom(best),titles=titleIdeas({text:spoken,kind:best.kind,...context}).titles;
  return {version:insightVersion,kind:best.kind,speech_score:best.score,confidence,reasons:reasons.slice(0,4),evidence:evidence.slice(0,300),title:titles[0]??'',titles,cut};
}
export const insightLabel:Record<ClipInsight['kind'],string>={discussion:'Discussion',story:'Story',reaction:'Reaction',routine:'Routine',no_speech:'No speech',unclear:'Speech unclear'};
// How the owner's Keep/Dismiss ratings line up with the speech score. Pure bookkeeping.
export function ratingCheck(clips:{review?:string;favorite?:boolean;insight?:ClipInsight}[]) {
  const rated=clips.filter(c=>c.insight&&(c.review==='kept'||c.favorite||c.review==='dismissed'));
  const liked=rated.filter(c=>c.review==='kept'||c.favorite),dismissed=rated.filter(c=>c.review==='dismissed'&&!c.favorite);
  const promising=(c:{insight?:ClipInsight})=>c.insight!.speech_score>=50;
  return {rated:rated.length,liked:liked.length,liked_promising:liked.filter(promising).length,dismissed:dismissed.length,dismissed_promising:dismissed.filter(promising).length};
}
