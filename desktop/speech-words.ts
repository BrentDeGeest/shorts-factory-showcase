import type { CaptionWord, SubtitleLine } from '../packages/contracts/src/shorts.js';
import { phraseLines,fixWords,fixText,fixNames,type WordFix } from '../packages/contracts/src/captions.js';

// Word timing from the local recogniser's alignment output (whisper-cli -ojf -dtw).
// Measured on real clips: its per-token time lands near the END of each token, and the
// first token after a silence is sometimes placed seconds early. So: a word starts where
// the previous word ended, never earlier than a plausible length before its own end, and
// never inside measured silence. Segments whose timing fails these checks get no word
// timing at all rather than an invented one.
// dtw: the word-timing preset of the model in use (tiny.en for the regular model, small.en for the better one). A preset
// that does not fit the model gives word times that drift: subtitles come late, then rush.
export const speechArguments=(model:string,dtw:'tiny.en'|'small.en'='tiny.en')=>['-m',model,'-f','audio.wav','-l','en','-ng','-t','4','-ojf','-of','speech','-np','-dtw',dtw,'-nfa'];

export type Envelope={step:number;loud:boolean[]};
// 20 ms loudness frames from 16-bit mono PCM. Returns undefined when the audio has no clear
// quiet level (constant game sound or music), because then silence cannot be told apart.
export function envelope(wav:Buffer,rate=16000):Envelope|undefined {
  const at=wav.indexOf('data');if(at<0||at+8>=wav.length)return undefined;
  const data=wav.subarray(at+8),hop=Math.round(rate*.02),count=Math.floor(data.length/2/hop);if(count<25)return undefined;
  const db:number[]=[];
  for(let f=0;f<count;f++){let sum=0;for(let i=0;i<hop;i++){const v=data.readInt16LE((f*hop+i)*2)/32768;sum+=v*v;}db.push(10*Math.log10(sum/hop+1e-10));}
  const sorted=[...db].sort((a,b)=>a-b),quiet=sorted[Math.floor(count*.15)],high=sorted[Math.floor(count*.9)];
  if(high-quiet<15)return undefined;
  return {step:.02,loud:db.map(v=>v>quiet+8)};
}
// Alignment times ran about a tenth of a second behind the audio on the clips measured.
const lag=.1;
const expected=(text:string)=>Math.min(.8,Math.max(.2,.15+.07*text.replace(/[^A-Za-z0-9]/g,'').length));
type Segment={start:number;end:number;text:string;words?:CaptionWord[]};
export function speechSegments(json:unknown,audio?:Envelope):Segment[] {
  const out:Segment[]=[];
  for(const s of ((json as any)?.transcription??[]).slice(0,400)) {
    const from=Number(s?.offsets?.from)/1000,to=Number(s?.offsets?.to)/1000,text=typeof s?.text==='string'?s.text.replace(/\s+/g,' ').trim():'';
    if(!Number.isFinite(from)||!Number.isFinite(to)||to<=from||!text||/^[\[(][^\])]*[\])]$/.test(text))continue;
    const segment:Segment={start:from,end:to,text:text.slice(0,500)};out.push(segment);
    // Join sub-word tokens into words; a word's end is the alignment time of its last spoken token.
    const raw:{text:string;end:number;p:number}[]=[];
    for(const t of Array.isArray(s.tokens)?s.tokens:[]) {
      const piece=typeof t?.text==='string'?t.text:'';if(!piece||piece.startsWith('[_'))continue;
      const time=Number(t.t_dtw)>=0?Number(t.t_dtw)/100-lag:NaN,spoken=/[A-Za-z0-9]/.test(piece),sure=spoken&&Number.isFinite(Number(t.p))?Number(t.p):1;
      if(piece.startsWith(' ')||!raw.length){if(piece.trim())raw.push({text:piece.trim(),end:spoken?time:NaN,p:sure});}
      else{const last=raw.at(-1)!;last.text+=piece;if(spoken){last.end=time;last.p=Math.min(last.p,sure);}}
    }
    if(!raw.length||raw.map(w=>w.text).join(' ')!==segment.text)continue;
    let previous=from-.3,bad=0;const valid=raw.map(w=>{const ok=Number.isFinite(w.end)&&w.end>=previous&&w.end<=to+.6;if(ok)previous=w.end;else bad++;return ok;});
    if(bad/raw.length>.4)continue;
    // Fill a few unusable times between their usable neighbours, by word length.
    for(let i=0;i<raw.length;i++)if(!valid[i]) {
      let j=i;while(j<raw.length&&!valid[j])j++;
      const before=i?raw[i-1].end:from,after=j<raw.length?raw[j].end-expected(raw[j].text):to,span=Math.max(0,after-before),total=raw.slice(i,j).reduce((n,w)=>n+w.text.length,0)||1;
      let used=0;for(let k=i;k<j;k++){used+=raw[k].text.length;raw[k].end=before+span*used/total;}
      i=j-1;
    }
    const words:CaptionWord[]=[];
    for(let i=0;i<raw.length;i++) {
      const end=Math.max(raw[i].end,(words.at(-1)?.end??from)+.05);
      let start=Math.max(i?words[i-1].end:from,end-expected(raw[i].text));
      if(audio)while(start<end-.08&&audio.loud[Math.floor(start/audio.step)]===false)start+=audio.step;
      words.push({start:Math.round(start*100)/100,end:Math.round(end*100)/100,text:raw[i].text.slice(0,60),p:Math.round(raw[i].p*100)/100});
    }
    segment.words=words;
  }
  return out;
}
// Subtitle lines for the editor, shifted to source time. Unreliable segments become plain lines.
export function speechLines(json:unknown,offset:number,limit:number,maxChars:number,audio?:Envelope,fixes:WordFix[]=[],names:string[]=[]):SubtitleLine[] {
  const lines:SubtitleLine[]=[];
  for(const s of speechSegments(json,audio)) {
    if(s.words)lines.push(...phraseLines(fixNames(fixWords(s.words,fixes),names),maxChars));else lines.push({start:s.start,end:s.end,text:fixText(s.text,fixes).slice(0,240)});
  }
  lines.sort((a,b)=>a.start-b.start);
  const shifted=lines.map((line,i)=>{const end=Math.min(line.end,lines[i+1]?.start??Infinity,limit);return {...line,start:line.start+offset,end:end+offset,words:line.words?.map(w=>({...w,start:w.start+offset,end:Math.min(w.end,end)+offset}))};});
  return shifted.filter(l=>l.end-l.start>.05&&(!l.words||l.words.every(w=>w.start<l.end)));
}
