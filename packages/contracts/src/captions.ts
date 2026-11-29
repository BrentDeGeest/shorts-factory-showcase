import type { CaptionWord, SubtitleLine } from './shorts.js';

// One caption timeline shared by the phone preview and the burned render, so both
// show the same words at the same moment. Times are seconds in the source video.
export type CaptionFrame={start:number;end:number;shown:string;hidden:string;speaker?:1|2};
// Subtitle colours: the streamer white, guests yellow and light blue. Same values in the preview and the video.
export const speakerColours={0:'#FFFFFF',1:'#FFD84D',2:'#7FD3FF'} as const;
export const speakerLabel=(s?:1|2)=>s===1?'Guest 1':s===2?'Guest 2':'Streamer';
// Splits a line where the cursor is. With word timing the second part starts exactly at its first word;
// without it the time is shared by the length of the text on each side.
export function splitLine(line:SubtitleLine,at:number):[SubtitleLine,SubtitleLine]|undefined {
  const before=line.text.slice(0,at).trim(),after=line.text.slice(at).trim();if(!before||!after)return undefined;
  const count=clean(before).split(' ').filter(Boolean).length,speaker=line.speaker?{speaker:line.speaker}:{};
  let cut:number;
  if(line.words&&line.words.length===clean(line.text).split(' ').filter(Boolean).length&&count<line.words.length)cut=line.words[count].start;
  else cut=line.start+(line.end-line.start)*before.length/(before.length+after.length);
  cut=Math.min(line.end-.1,Math.max(line.start+.1,Math.round(cut*1000)/1000));if(line.end-line.start<.2)return undefined;
  const first:SubtitleLine={start:line.start,end:cut,text:before,...speaker},second:SubtitleLine={start:cut,end:line.end,text:after,...speaker};
  if(line.words&&line.words.length===clean(line.text).split(' ').filter(Boolean).length){first.words=line.words.slice(0,count).map(w=>({...w,end:Math.min(w.end,cut)}));second.words=line.words.slice(count).map(w=>({...w,start:Math.max(w.start,cut)}));}
  return [first,second];
}
export const captionChars=(fontSize:number)=>Math.max(24,Math.floor(54*56/fontSize));
const clean=(text:string)=>text.replace(/\s+/g,' ').trim();

// Group timed words into caption cards: one sentence on screen at a time. A sentence ends at
// its punctuation or at a clear pause (the recogniser often leaves punctuation out). A sentence
// too long for two lines is divided at its strongest inner break: a comma, a short pause or a
// joining word, keeping the parts balanced. Each card shows whole, from just before its first
// word until the sentence is over, and long enough to read.
const sentenceEnd=/[.!?…]["”')]?$/,clauseEnd=/[,;:]$/;
const joining=new Set('and but because so then when if which that or while although like i'.split(' '));
const size=(words:CaptionWord[])=>words.reduce((n,w)=>n+w.text.length+1,-1);
function divide(words:CaptionWord[],maxChars:number):CaptionWord[][] {
  const total=size(words);if(total<=maxChars||words.length<4)return [words];
  let best=2,top=-Infinity;
  for(let i=2;i<=words.length-2;i++) {
    const before=words[i-1],gap=words[i].start-before.end,balance=1-Math.abs(size(words.slice(0,i))/total-.5)*2;
    const value=(sentenceEnd.test(before.text)?3:clauseEnd.test(before.text)?2:0)+Math.min(2,Math.max(0,gap)*4)+(joining.has(words[i].text.toLowerCase())?.8:0)+balance*1.5;
    if(value>top){top=value;best=i;}
  }
  return [...divide(words.slice(0,best),maxChars),...divide(words.slice(best),maxChars)];
}
export function phraseLines(words:CaptionWord[],maxChars:number):SubtitleLine[] {
  const sentences:CaptionWord[][]=[];let current:CaptionWord[]=[];
  for(const word of words){const last=current.at(-1);if(last&&(sentenceEnd.test(last.text)||word.start-last.end>=.7)){sentences.push(current);current=[];}current.push(word);}
  if(current.length)sentences.push(current);
  const cards=sentences.flatMap(sentence=>divide(sentence,maxChars));
  // A lone word, or a card that would be replaced in under 0.8 s, joins its nearer neighbour when it fits.
  for(let i=0;i<cards.length;i++) {
    const card=cards[i],next=cards[i+1],previous=cards[i-1],lone=card.length===1;
    if(!lone&&(!next||next[0].start-card[0].start>=.8))continue;
    const room=maxChars+(lone?12:0),after=next?next[0].start-card.at(-1)!.end:Infinity,before=previous?card[0].start-previous.at(-1)!.end:Infinity;
    const forward=after<2&&size(card)+size(next!)+1<=room,back=before<2&&size(previous!)+size(card)+1<=room;
    if(forward&&(!back||after<=before)){cards.splice(i,2,[...card,...next!]);i--;}
    else if(back){cards.splice(i-1,2,[...previous!,...card]);i-=2;}
  }
  // Appear a moment before the first word (never before the previous card's last word has ended);
  // stay until the sentence is spoken and readable; never into the next card.
  const starts=cards.map((card,i)=>Math.max(i?cards[i-1].at(-1)!.end:0,card[0].start-.12)),lines:SubtitleLine[]=[];
  for(const [i,card] of cards.entries()) {
    const text=card.map(w=>w.text).join(' '),start=starts[i],next=starts[i+1]??Infinity;
    let end=Math.min(next,Math.max(card.at(-1)!.end+.9,start+Math.max(1,text.length*.05)));if(next-end<.5)end=next;
    lines.push({start,end:Math.max(end,start+.1),text,words:card});
  }
  return lines;
}
export const wordTimed=(line:SubtitleLine)=>Array.isArray(line.words)&&line.words.length>0&&line.words.length===clean(line.text).split(' ').length;
// Correcting a word keeps its timing; changing the number of words drops word timing for that line.
export function retext(line:SubtitleLine,text:string):SubtitleLine {
  const tokens=clean(text).split(' ').filter(Boolean);
  // A word the owner retyped is no longer doubtful.
  if(line.words&&tokens.length===line.words.length)return {...line,text,words:line.words.map((w,i)=>{if(tokens[i]===w.text)return w;const {p:_,...rest}=w;return {...rest,text:tokens[i]};})};
  const {words:_,...rest}=line;return {...rest,text};
}
// A line without word timing is shown whole when it fits on two lines. A longer one is split at sentence
// ends first, then at commas or joining words, into balanced parts; never in the middle of a short sentence.
function chunks(text:string,maxChars:number):string[] {
  const words=clean(text).split(' ').filter(Boolean),line=words.join(' ');
  if(line.length<=maxChars||words.length<4)return line?[line]:[];
  let best=2,top=-Infinity;
  for(let i=2;i<=words.length-2;i++){const before=words.slice(0,i).join(' ').length,balance=1-Math.abs(before/line.length-.5)*2,value=(/[.!?…]["”')]?$/.test(words[i-1])?3:/[,;:]$/.test(words[i-1])?2:0)+(joining.has(words[i].toLowerCase())?.8:0)+balance*1.5;if(value>top){top=value;best=i;}}
  return [...chunks(words.slice(0,best).join(' '),maxChars),...chunks(words.slice(best).join(' '),maxChars)];
}
// Regroup subtitles saved by 0.14.0 (six-word phrases) into sentence cards, keeping corrected words.
export function regroup(lines:SubtitleLine[],maxChars:number):SubtitleLine[] {
  const out:SubtitleLine[]=[];let run:CaptionWord[]=[];
  const flush=()=>{if(run.length)out.push(...phraseLines(run,maxChars));run=[];};
  for(const line of [...lines].sort((a,b)=>a.start-b.start)){if(wordTimed(line))run.push(...line.words!);else{flush();out.push(line);}}
  flush();
  // Hand-timed lines keep their place: a regrouped card never overlaps one.
  return out.map((line,i)=>({...line,end:Math.max(line.start+.05,Math.min(line.end,out[i+1]?.start??Infinity))}));
}
export function captionFrames(lines:SubtitleLine[],cut:{start:number;end:number},fontSize:number):CaptionFrame[] {
  const frames:CaptionFrame[]=[],maxChars=captionChars(fontSize);
  let speaker:1|2|undefined;
  const push=(start:number,end:number,shown:string,hidden:string)=>{const a=Math.max(cut.start,start),b=Math.min(cut.end,end);if(b-a>.01&&shown)frames.push({start:a,end:b,shown,hidden,...(speaker?{speaker}:{})});};
  for(const line of [...lines].sort((a,b)=>a.start-b.start)) {
    speaker=line.speaker;
    if(!clean(line.text)||line.end<=cut.start||line.start>=cut.end)continue;
    // A timed card shows whole for its span: its start already follows the first spoken word.
    if(wordTimed(line)) {
      push(line.start,line.end,clean(line.text),'');
    } else {
      // No word timing (typed by hand, or older subtitles): whole short cards. Long text is
      // divided by length, which is only an estimate and is labelled as such in the editor.
      const parts=chunks(line.text,maxChars),total=parts.reduce((n,p)=>n+p.length,0)||1;let at=line.start;
      for(const part of parts){const end=at+(line.end-line.start)*part.length/total;push(at,end,part,'');at=end;}
    }
  }
  return frames;
}
export const frameAt=(frames:CaptionFrame[],time:number)=>frames.find(f=>time>=f.start&&time<f.end);

// Word fixes the owner keeps for terms the recogniser gets wrong ("prop warrior" → "prot warrior").
// Matching ignores case and punctuation; the timing of the replaced words is kept.
export type WordFix=[heard:string,correct:string];
export function parseFixes(text:string):WordFix[] {
  const out:WordFix[]=[];
  for(const line of String(text??'').split(/\r?\n/).slice(0,200)){const at=line.indexOf('=');if(at<1)continue;const heard=line.slice(0,at).toLowerCase().replace(/[^a-z0-9' ]/g,' ').replace(/\s+/g,' ').trim(),correct=line.slice(at+1).replace(/[\x00-\x1f{}\\]/g,' ').replace(/\s+/g,' ').trim();if(heard&&correct&&heard.split(' ').length<=4&&correct.split(' ').length<=6&&correct.length<=60&&!out.some(f=>f[0]===heard))out.push([heard,correct]);if(out.length>=100)break;}
  return out;
}
const bare=(word:string)=>word.toLowerCase().replace(/^[^a-z0-9']+|[^a-z0-9']+$/g,'');
export function fixWords(words:CaptionWord[],fixes:WordFix[]):CaptionWord[] {
  if(!fixes.length)return words;
  const out:CaptionWord[]=[];
  for(let i=0;i<words.length;) {
    const fix=fixes.find(([heard])=>{const parts=heard.split(' ');return parts.every((part,n)=>words[i+n]&&bare(words[i+n].text)===part);});
    if(!fix){out.push(words[i++]);continue;}
    const count=fix[0].split(' ').length,matched=words.slice(i,i+count),parts=fix[1].split(' '),from=matched[0].start,to=matched.at(-1)!.end;
    const lead=/^[^A-Za-z0-9']+/.exec(matched[0].text)?.[0]??'',tail=/[^A-Za-z0-9']+$/.exec(matched.at(-1)!.text)?.[0]??'';
    if(/^[A-Z]/.test(matched[0].text.slice(lead.length))&&/^[a-z]/.test(parts[0]))parts[0]=parts[0][0].toUpperCase()+parts[0].slice(1);
    parts[0]=lead+parts[0];parts[parts.length-1]+=tail;
    for(const [n,text] of parts.entries())out.push(parts.length===count?{...matched[n],text}:{text,start:from+(to-from)*n/parts.length,end:from+(to-from)*(n+1)/parts.length});
    i+=count;
  }
  return out;
}
export const fixText=(text:string,fixes:WordFix[])=>fixWords(text.replace(/\s+/g,' ').trim().split(' ').filter(Boolean).map(text=>({text,start:0,end:0})),fixes).map(w=>w.text).join(' ');
// Apply the fixes to saved subtitle lines, keeping each line's place.
export function fixLines(lines:SubtitleLine[],fixes:WordFix[]):SubtitleLine[] {
  return lines.map(line=>{if(wordTimed(line)){const words=fixWords(line.words!,fixes);return {...line,text:words.map(w=>w.text).join(' '),words};}const {words:_,...rest}=line;return {...rest,text:fixText(line.text,fixes)};});
}

// Words the recogniser was unsure about. A confident word can still be wrong; this only narrows what to check.
export const doubtBelow=.45;
export const doubtful=(line:SubtitleLine)=>wordTimed(line)?line.words!.filter(w=>typeof w.p==='number'&&w.p<doubtBelow):[];
export function trusted(line:SubtitleLine):SubtitleLine{return line.words?{...line,words:line.words.map(({p:_,...w})=>w)}:line;}
// Known names (the streamer) are corrected automatically: "soda popping" → "Sodapoppin".
// A run of up to four words whose letters are within one or two edits of the name is replaced; timing is kept.
function distance(a:string,b:string){const row=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){let previous=row[0];row[0]=i;for(let j=1;j<=b.length;j++){const keep=row[j];row[j]=Math.min(row[j]+1,row[j-1]+1,previous+(a[i-1]===b[j-1]?0:1));previous=keep;}}return row[b.length];}
export function fixNames(words:CaptionWord[],names:string[]):CaptionWord[] {
  const targets=names.map(name=>({name:name.trim(),key:name.toLowerCase().replace(/[^a-z0-9]/g,'')})).filter(t=>t.key.length>=6);
  if(!targets.length)return words;
  const out:CaptionWord[]=[];
  for(let i=0;i<words.length;) {
    let done=false;
    for(let count=Math.min(4,words.length-i);count>=1&&!done;count--) {
      const run=words.slice(i,i+count),lastText=run.at(-1)!.text,possessive=/['’]s[^A-Za-z0-9]*$/.test(lastText);
      const letters=run.map((w,n)=>(n===count-1&&possessive?w.text.replace(/['’]s[^A-Za-z0-9]*$/,''):w.text).toLowerCase().replace(/[^a-z0-9]/g,'')).join('');
      for(const t of targets) {
        if(Math.abs(letters.length-t.key.length)>2||distance(letters,t.key)>(t.key.length>=8?2:1))continue;
        const lead=/^[^A-Za-z0-9]+/.exec(run[0].text)?.[0]??'',tail=possessive?/['’]s[^A-Za-z0-9]*$/.exec(lastText)![0]:/[^A-Za-z0-9]+$/.exec(lastText)?.[0]??'',text=lead+t.name+tail;
        if(count===1&&run[0].text===text){out.push(run[0]);}else out.push({text,start:run[0].start,end:run.at(-1)!.end});
        i+=count;done=true;break;
      }
    }
    if(!done)out.push(words[i++]);
  }
  return out;
}

// Words as the owner sees them in a line, each with its timing when the line is timed to the speech.
export const bareWord=(text:string)=>text.toLowerCase().replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu,'');
export function lineWords(line:SubtitleLine):CaptionWord[]{return wordTimed(line)?line.words!:clean(line.text).split(' ').filter(Boolean).map(text=>({text,start:line.start,end:line.end}));}
// Where a word sits in its line's text, for selecting it in the editor.
export function wordRange(line:SubtitleLine,index:number){const tokens=clean(line.text).split(' ');let from=0;for(let i=0;i<index&&i<tokens.length;i++)from+=tokens[i].length+1;return {from,to:from+(tokens[index]?.length??0)};}
// Replaces one word, every instance, or every doubtful instance. Punctuation around the word is kept, a one-word
// replacement keeps that word's timing, a longer one shares its time span, and an empty one removes the word.
// Replaced words are no longer doubtful. Matching ignores case and punctuation.
export function replaceWord(lines:SubtitleLine[],target:{text:string;line?:number;index?:number;onlyDoubtful?:boolean},replacement:string):{lines:SubtitleLine[];count:number} {
  const key=bareWord(target.text),parts=clean(replacement).split(' ').filter(Boolean);let count=0;
  if(!key)return {lines,count};
  const out=lines.map((line,li)=>{
    if(target.line!==undefined&&li!==target.line)return line;
    const timed=wordTimed(line),words=lineWords(line),next:CaptionWord[]=[];let changed=false;
    for(const [wi,w] of words.entries()){
      const hit=bareWord(w.text)===key&&(target.index===undefined||wi===target.index)&&(!target.onlyDoubtful||(typeof w.p==='number'&&w.p<doubtBelow));
      if(!hit){next.push(w);continue;}
      changed=true;count++;
      if(!parts.length)continue;
      const lead=/^[^\p{L}\p{N}']+/u.exec(w.text)?.[0]??'',tail=/[^\p{L}\p{N}']+$/u.exec(w.text)?.[0]??'',texts=parts.map((t,i)=>(i===0?lead:'')+t+(i===parts.length-1?tail:''));
      texts.forEach((text,i)=>next.push({text,start:w.start+(w.end-w.start)*i/texts.length,end:w.start+(w.end-w.start)*(i+1)/texts.length}));
    }
    if(!changed)return line;
    const text=next.map(w=>w.text).join(' ');
    if(timed&&next.length){return {...line,text,words:next.map(w=>({start:Math.round(w.start*100)/100,end:Math.round(w.end*100)/100,text:w.text,...(typeof w.p==='number'?{p:w.p}:{})}))};}
    const {words:_,...rest}=line;return {...rest,text};
  });
  return {lines:out,count};
}

// Tidying subtitle text: capitals and punctuation only. The words themselves and their timing never change;
// a text face (":)", ">:)", "xD") may be added at the end of a line and takes the timing of the line's last word.
export const textFace=/^(?:>?[:;=][-']?[)(DPpOo3\]\[|\/\\]|xD|XD|<3|\^\^|\^_\^|T_T|o_O|O_o)$/;
const plain=(word:string)=>word.toLowerCase().replace(/[^a-z0-9]/g,'');
const common=/^(chat|okay|oh|yeah|dude|bro|god|then|that|this|those|these|there|and|but|so|the|it|its|is|was|to|of|in|on|at|for|with|like|just|what|when|where|why|how|we|you|he|she|they|my|did|not|yes|well|maybe|now|all|right|look|let|lets|got|get|one|two|three|let's)$/;
// Capitals by rule: the first word of a sentence, "I", and names (streamer, game, owner's word fixes, and words the
// recogniser wrote with a capital in the middle of a sentence).
export function tidyRules(lines:SubtitleLine[],names:string[]=[]):SubtitleLine[] {
  const proper=new Map<string,string>();
  const all=lines.map(l=>l.text).join(' ');
  // A word counts as a name when it is written with a capital mid-sentence more often than in lower case ("Holy Wrath" but "holy shit").
  const caps=new Map<string,number>(),lower=new Map<string,number>();
  // Only capitals inside a line count: a line may start a sentence, and its first word says nothing about names.
  for(const line of lines)for(const m of line.text.matchAll(/(?<![.!?…]["”')]?\s)(?<=\s)([A-Z][a-z]{2,}(?:[A-Z][a-z]+)*)\b/g)){const key=plain(m[1]);if(!common.test(key)){proper.set(key,m[1]);caps.set(key,(caps.get(key)??0)+1);}}
  for(const m of all.matchAll(/\b([a-z]{3,})\b/g))lower.set(m[1],(lower.get(m[1])??0)+1);
  for(const key of [...proper.keys()])if((lower.get(key)??0)>=(caps.get(key)??0))proper.delete(key);
  for(const name of names)for(const w of name.match(/[A-Za-z0-9']+/g)??[])if(w.length>1&&(/[A-Z]/.test(w)||names.length))proper.set(plain(w),/^[a-z]/.test(w)&&w.length>2?w[0].toUpperCase()+w.slice(1):w);
  let start=true;
  return lines.map(line=>{
    const tokens=clean(line.text).split(' ').filter(Boolean);
    const next=tokens.map(token=>{
      if(textFace.test(token))return token;
      const m=/^([^A-Za-z0-9]*)([A-Za-z0-9'’-]+)(.*)$/.exec(token);if(!m){return token;}
      let [,pre,word,post]=m;const key=plain(word);
      if(/^i(?:'|’|$)/.test(word.toLowerCase())&&/^(i|i'm|i’m|i'll|i’ll|i've|i’ve|i'd|i’d)$/.test(word.toLowerCase()))word='I'+word.slice(1);
      else if(proper.has(key)&&word.length===proper.get(key)!.length)word=proper.get(key)!;
      if(start)word=word.replace(/^[a-z]/,c=>c.toUpperCase());
      start=/[.!?…]["”')]*$/.test(post);
      return pre+word+post;
    });
    return withTokens(line,next)??line;
  });
}
// Puts tidied tokens on a line when its words are the same words. Text faces at the end are added as words.
export function withTokens(line:SubtitleLine,tokens:string[]):SubtitleLine|undefined {
  const old=clean(line.text).split(' ').filter(Boolean),words=tokens.filter(t=>!textFace.test(t)),faces=tokens.filter(t=>textFace.test(t));
  if(words.length!==old.length||words.some((t,i)=>plain(t)!==plain(old[i])&&!(plain(t)===''&&plain(old[i])==='')))return undefined;
  if(tokens.slice(0,words.length).some(t=>textFace.test(t)))return undefined;
  const text=[...words,...faces.slice(0,1)].join(' ');
  if(!wordTimed(line)){const {words:_,...rest}=line;return {...rest,text};}
  const timed=line.words!.map((w,i)=>({...w,text:words[i]}));const last=timed[timed.length-1];
  return {...line,text,words:faces.length?[...timed,{start:last.end,end:last.end,text:faces[0]}]:timed};
}
// Takes punctuation and capitals from a punctuated copy of the whole passage (from the local writer). Words are matched in
// order; a word the writer changed or dropped keeps its original form, so a line's words never change.
export function punctuateFrom(lines:SubtitleLine[],text:string):SubtitleLine[] {
  const out=clean(text).split(' ').filter(t=>t&&!textFace.test(t)),mine=lines.map(l=>clean(l.text).split(' ').filter(Boolean));
  const flat=mine.flat(),a=flat.map(plain),b=out.map(plain),n=a.length,m=b.length;
  if(!n||!m||n*m>2_000_000)return lines;
  // Longest common word sequence: punctuation lands on the word it belongs to even where the writer changed a word.
  const L=Array.from({length:n+1},()=>new Uint16Array(m+1));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)L[i][j]=a[i]&&a[i]===b[j]?L[i+1][j+1]+1:Math.max(L[i+1][j],L[i][j+1]);
  const pair=new Array<number>(n).fill(-1);
  for(let i=0,j=0;i<n&&j<m;){if(a[i]&&a[i]===b[j]){pair[i]=j;i++;j++;}else if(L[i+1][j]>=L[i][j+1])i++;else j++;}
  // Punctuation is only added: what the speech text already had stays.
  const merge=(mineToken:string,theirs:string)=>{
    const p=/^([^A-Za-z0-9]*)(.*?)([^A-Za-z0-9]*)$/,[,mPre,mCore,mPost]=p.exec(mineToken)!,[,tPre,tCore,tPost]=p.exec(theirs)!;
    const core=tCore.toLowerCase()===mCore.toLowerCase()?tCore:mCore;
    // A sentence does not end on "and", "the", "to", "think"…: such a full stop is a mistake.
    const added=/^(and|or|but|the|a|an|of|with|for|to|my|your|his|her|their|our|is|are|was|were|think|if|because|at|in|on|from|like)$/i.test(mCore)?tPost.replace(/[.!?…:;]/g,''):tPost;
    return (mPre||tPre.replace(/[^"“'(]/g,''))+core+(mPost||added.replace(/[^.,!?…:;"”')]/g,''));
  };
  let k=0,previous='';
  const ends=(t:string)=>/[.!?…]["”')]*$/.test(t);
  return lines.map((line,li)=>{const tokens=mine[li].map(token=>{const j=pair[k++];let next=j>=0?merge(token,out[j]):token;
    // The writer's capital for a sentence it started is dropped when that sentence break was not kept.
    if(j>=0&&(j===0||ends(out[j-1])||/^(then|that|this|those|these|there|and|but|so|or|the|a|an|it|its|is|was|be|to|of|in|on|at|for|with|like|just|what|when|where|why|how|we|you|he|she|they|me|my|do|did|not|no|yes|yeah|okay|oh|well|maybe|now|all|right|look|let|let's|go|get|got)$/i.test(token.replace(/[^A-Za-z']/g,'')))&&previous&&!ends(previous)&&/^[a-z]/.test(token.replace(/^[^A-Za-z]*/,''))&&!/^I(\b|')/.test(next))next=next.replace(/[A-Z]/,c=>c.toLowerCase());
    previous=next;return next;});return withTokens(line,tokens)??line;});
}
// Text faces from what was said: shock, laughter, hype, frustration, mischief, warmth. One line in three at most, never two in a row.
const faceRules:[RegExp,string][]=[[/\b(ha(?:ha)+|lol|lmao|lmfao|rofl)\b/i,'xD'],[/\b(holy shit|oh my god|omg|what the fuck|wtf|no way|what\?!?)/i,':O'],[/\b(let'?s go|so good|nice|pog|amazing|awesome|perfect|beautiful|gg)\b/i,':D'],[/\b(damn it|ugh|sucks|terrible|unlucky|rip|i died|we died|so bad)\b/i,':('],[/\b(he(?:he)+|muahaha|revenge|gotcha|got him|get rekt|evil)\b/i,'>:)'],[/\b(love|cute|thank you|thanks|wholesome)\b/i,':)']];
export function addFaces(lines:SubtitleLine[]):SubtitleLine[] {
  let left=Math.max(1,Math.ceil(lines.length/3)),previous=false;
  return lines.map(line=>{
    const tokens=clean(line.text).split(' ').filter(Boolean);
    if(!left||previous||!tokens.length||textFace.test(tokens[tokens.length-1])){previous=textFace.test(tokens[tokens.length-1]??'');return line;}
    const face=faceRules.find(([pattern])=>pattern.test(line.text))?.[1];
    const next=face?withTokens(line,[...tokens,face]):undefined;
    previous=!!next;if(next)left--;return next??line;
  });
}
// Applies a list of rewritten lines (from the local writer) wherever the words still match; other lines stay.
export function applyTidy(lines:SubtitleLine[],texts:string[]):SubtitleLine[] {
  return lines.map((line,i)=>typeof texts[i]==='string'?withTokens(line,clean(texts[i]).split(' ').filter(Boolean))??line:line);
}
