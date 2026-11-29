import type { ShortSettings,SubtitleLine,CaptionWord } from '../packages/contracts/src/shorts.js';
import { captionFrames, speakerColours } from '../packages/contracts/src/captions.js';
import { camRegion, camPixels, bigHeight, chatWidth, cornerTop } from '../packages/contracts/src/shorts.js';
export { cornerTop };
import { fontId,fitSize } from '../packages/contracts/src/fonts.js';
export function shortSettings(input:unknown,duration:number):ShortSettings {
 const s=input as ShortSettings;
 if(s&&[s.start,s.end].every(Number.isFinite)&&(s.start<0||s.end>duration+.001||s.end-s.start<3||s.end-s.start>180))throw new Error(`The cut must be inside the video (0–${Math.floor(duration*10)/10} s) and 3–180 seconds long. It is now ${s.start}–${s.end} s.`);
 if(!s||![s.start,s.end,s.crop_x,s.font_size,s.caption_y].every(Number.isFinite)||s.start<0||s.end>duration||s.end-s.start<3||s.end-s.start>180||!['fit','crop','stack','big','chat'].includes(s.layout)||s.crop_x<0||s.crop_x>1||typeof s.watermark!=='string'||s.watermark.length>60||typeof s.captions_on!=='boolean'||!Number.isInteger(s.font_size)||s.font_size<40||s.font_size>110||s.caption_y<.4||s.caption_y>.9||!['youtube','tiktok','instagram'].includes(s.platform))throw new Error('Choose a 3–180 second cut, a valid layout and readable caption settings.');
 if(s.chat_hidden!==undefined&&(!Array.isArray(s.chat_hidden)||s.chat_hidden.length>2000||!s.chat_hidden.every(v=>typeof v==='string'&&v.length<=100)))throw new Error('Check the hidden chat messages.');
 if(s.cam_face!==undefined&&(!Number.isFinite(s.cam_face)||s.cam_face<0||s.cam_face>1))throw new Error('Check the facecam area.');
 if(s.music!==undefined&&s.music!=='keep'&&s.music!=='remove')throw new Error('Choose whether to remove the music.');
 if(s.cam_chat!==undefined&&typeof s.cam_chat!=='boolean')throw new Error('Choose whether chat runs beside the game.');
 if(s.cam_below!==undefined&&typeof s.cam_below!=='boolean')throw new Error('Choose where the facecam goes.');
 if(s.cam_share!==undefined&&(!Number.isFinite(s.cam_share)||s.cam_share<.25||s.cam_share>.55))throw new Error('Choose a facecam size between 25% and 55% of the phone.');
 for(const key of ['cam_x','cam_y','cam_w','cam_h'] as const)if(s[key]!==undefined&&(!Number.isFinite(s[key])||s[key]!<0||s[key]!>1))throw new Error('Check the facecam area.');
 if(s.layout==='stack'){const c=camRegion(s);if(c.w<.05||c.h<.05||c.x+c.w>1.001||c.y+c.h>1.001)throw new Error('The facecam area must stay inside the picture.');}
 if(s.font!==undefined&&(typeof s.font!=='string'||!fontId.test(s.font)))throw new Error('Choose a font from the list.');
 const corner=(v:unknown)=>typeof v==='string'?v.replace(/[\x00-\x1f]/g,'').trim().slice(0,40):'';
 if(s.banner_style!==undefined&&!['box','accent','badge'].includes(s.banner_style))throw new Error('Choose a banner style.');
 const out:ShortSettings={...s,watermark:s.watermark.replace(/[\x00-\x1f]/g,'')};
 if(corner(s.corner_left))out.corner_left=corner(s.corner_left);else delete out.corner_left;if(corner(s.corner_right))out.corner_right=corner(s.corner_right);else delete out.corner_right;
 return out;
}
// Speech text from a capture or import is tidied, never refused: lines are kept inside the video, cut to
// 240 characters at a word, overlaps trimmed, and empty or zero-length lines dropped. (Strict checks are for
// what the owner types.) Before 0.20.1 one line running past the end of a clip made Prepare Short fail.
export function sourceLines(input:unknown,duration:number):SubtitleLine[] {
 if(!Array.isArray(input))return [];
 const lines=input.flatMap(v=>{if(!v||typeof v.text!=='string'||!Number.isFinite(v.start)||!Number.isFinite(v.end))return [];const start=Math.max(0,v.start),end=Math.min(duration,v.end);let text=v.text.replace(/[\x00-\x1f]/g,' ').replace(/\s+/g,' ').trim();if(!text||end-start<.05)return [];if(text.length>240){const cut=text.slice(0,240);text=cut.slice(0,Math.max(120,cut.lastIndexOf(' '))).trim();}const line:SubtitleLine={start,end,text};if(Array.isArray(v.words))line.words=v.words;return [line];}).sort((a,b)=>a.start-b.start);
 const out:SubtitleLine[]=[];
 for(const line of lines){const previous=out.at(-1);if(previous&&previous.end>line.start){previous.end=line.start;if(previous.end-previous.start<.05)out.pop();}out.push(line);}
 return out.filter(l=>l.end-l.start>=.05).slice(0,400);
}
export function subtitleLines(input:unknown,duration:number):SubtitleLine[] {
 if(!Array.isArray(input)||input.length>400)throw new Error('Use at most 400 subtitle lines.');
 const lines=input.map((v,i)=>{if(!v||typeof v.text!=='string'||v.text.length>240||!Number.isFinite(v.start)||!Number.isFinite(v.end)||v.start<0||v.end>duration+.1||v.end<=v.start)throw new Error(`Subtitle line ${i+1}: check its text and timing (it must end after it starts).`);const line:SubtitleLine={start:v.start,end:Math.min(duration,v.end),text:v.text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,''),...(v.speaker===1||v.speaker===2?{speaker:v.speaker as 1|2}:{})},words=captionWords(v.words,line);if(words)line.words=words;return line;}).sort((a,b)=>a.start-b.start);
 // Lines are kept in time order. A line that runs into the next one ends where the next starts; only lines that
 // start at (almost) the same moment are refused, naming them, because then there is no right order to show them in.
 const order=lines.map((line,i)=>({line,i})).sort((a,b)=>a.line.start-b.line.start||a.i-b.i);
 for(let k=1;k<order.length;k++){const prev=order[k-1].line,next=order[k].line;if(prev.end>next.start+.02){if(next.start-prev.start<.1)throw new Error(`Subtitle lines ${order[k-1].i+1} and ${order[k].i+1} start at the same moment. Move one of them.`);prev.end=next.start;if(prev.words){prev.words=prev.words.filter(w=>w.start<prev.end).map(w=>({...w,end:Math.min(w.end,prev.end)}));if(!prev.words.length||prev.words.length!==prev.text.trim().split(/\s+/).filter(Boolean).length)delete prev.words;}}}
 return order.map(o=>o.line);
}
// Word timing is kept only while it still matches the line: same word count, in order, inside the line.
function captionWords(input:unknown,line:SubtitleLine):CaptionWord[]|undefined {
 const tokens=line.text.replace(/\s+/g,' ').trim().split(' ').filter(Boolean);
 if(!Array.isArray(input)||!input.length||input.length>40||input.length!==tokens.length)return undefined;
 let previous=line.start-.25;const words:CaptionWord[]=[];
 for(const [i,w] of input.entries()){if(!w||!Number.isFinite(w.start)||!Number.isFinite(w.end)||w.start<previous||w.start>=line.end||w.end<w.start)return undefined;previous=w.start-.001;words.push({start:Math.max(line.start,w.start),end:Math.min(line.end,Math.max(w.start,w.end)),text:tokens[i].slice(0,60),...(typeof w.p==='number'&&w.p>=0&&w.p<=1?{p:w.p}:{})});}
 return words;
}
const stamp=(s:number)=>{const n=Math.round(s*100);return `${Math.floor(n/360000)}:${String(Math.floor(n/6000)%60).padStart(2,'0')}:${String(Math.floor(n/100)%60).padStart(2,'0')}.${String(n%100).padStart(2,'0')}`;};
function assText(text:string){return text.replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}\u{200D}]/gu,'').replace(/ {2,}/g,' ').replace(/\\/g,'/').replace(/\{/g,'(').replace(/\}/g,')').replace(/[\r\n]+/g,' ').trim();}
// family: the caption font's family name, as found by the renderer in the fonts folder next to captions.ass.
// '#RRGGBB' → ASS '&HBBGGRR&'.
const assColour=(hex:string)=>`&H${hex.slice(5,7)}${hex.slice(3,5)}${hex.slice(1,3)}&`;
// The channel badge (profile picture) in the top-left corner of every Short; badge: its input number.
export function withBadge(filter:string,badge:number){return filter.replace(/\[outv\]$/,`[pre];[${badge}:v]scale=64:64[badge];[pre][badge]overlay=32:32[outv]`);}
export function captionAss(settings:ShortSettings,lines:SubtitleLine[],family='Arial',font?:string) {
 const header=`[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\nWrapStyle: 0\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Caption,${family.replace(/[,\r\n{}\\]/g,'')||'Arial'},${settings.font_size},&H00FFFFFF,&H00FFFFFF,&H00101010,&H88000000,-1,0,0,0,100,100,0,0,1,${Math.max(3,Math.round(settings.font_size/19))},${settings.font_size>=70?2:1},2,90,170,${Math.round(1920*(1-settings.caption_y))},1\nStyle: Brand,Arial,40,&H10FFFFFF,&H10FFFFFF,&H70101010,&H70101010,-1,0,0,0,100,100,1,0,3,10,0,8,60,60,64,1\nStyle: BrandAccent,Arial,46,&H00FFFFFF,&H00FFFFFF,&H00181C12,&H80000000,-1,0,0,0,100,100,1,0,1,4,2,8,60,60,62,1\nStyle: BrandBadge,Arial,40,&H001C2218,&H001C2218,&H007AEFC9,&H007AEFC9,-1,0,0,0,100,100,1,0,3,12,0,8,60,60,66,1\nStyle: CornerL,Arial,28,&H20FFFFFF,&H20FFFFFF,&H40101010,&H80000000,-1,0,0,0,100,100,0,0,1,2,1,7,50,50,${cornerTop(settings)},1\nStyle: CornerR,Arial,28,&H20FFFFFF,&H20FFFFFF,&H40101010,&H80000000,-1,0,0,0,100,100,0,0,1,2,1,9,50,50,${cornerTop(settings)},1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
 const duration=settings.end-settings.start,events:string[]=[];
 // Banner looks: a plain box, the brand's lime play mark beside the name, or a lime badge. Corner handles sit
 // under the banner at the top, away from the buttons the Shorts player draws at the bottom and right.
 const style=settings.banner_style??'box',name=assText(settings.watermark);
 if(name)events.push(`Dialogue: 1,0:00:00.00,${stamp(duration)},${style==='accent'?'BrandAccent':style==='badge'?'BrandBadge':'Brand'},,0,0,0,,${style==='accent'?'{\\c&H7AEFC9&\\p1}m 0 0 l 30 18 0 36{\\p0\\c&HFFFFFF&}  ':''}${name}`);
 if(settings.corner_left)events.push(`Dialogue: 1,0:00:00.00,${stamp(duration)},CornerL,,0,0,0,,${assText(settings.corner_left)}`);
 if(settings.corner_right)events.push(`Dialogue: 1,0:00:00.00,${stamp(duration)},CornerR,,0,0,0,,${assText(settings.corner_right)}`);
 // The same frames drive the editor preview.
 if(settings.captions_on)for(const f of captionFrames(lines,settings,fitSize(settings.font_size,font)))events.push(`Dialogue: 0,${stamp(f.start-settings.start)},${stamp(f.end-settings.start)},Caption,,0,0,0,,${f.speaker?`{\\c${assColour(speakerColours[f.speaker])}}`:''}${assText(f.shown)}${f.hidden?`{\\alpha&HFF&} ${assText(f.hidden)}`:''}`);
 return header+events.join('\n')+'\n';
}
// subtitles: the subtitle file in the working folder (captions.ass for the video, thumb.ass for the thumbnail).
// chatInput: the input number of the rendered chat strip (layout 'chat', or 'stack' with cam_chat); without it that layout falls back to Big gameplay.
// Simple separators in the stacked layout: a dark band with a thin brand-lime line where the streamer and the
// gameplay meet, and a dark gap between the gameplay and the chat, so every part has its own clean place.
function stackLines(s:ShortSettings,top:number,chat:boolean){
 const seam=s.cam_below?1920-top:top,camTop=s.cam_below?1920-top:0;
 return `drawbox=x=0:y=${seam-9}:w=1080:h=18:color=0x0e0f0c@1:t=fill,drawbox=x=0:y=${seam-3}:w=1080:h=6:color=0xC9EF7A@1:t=fill,`+(chat?`drawbox=x=${1080-chatWidth-4}:y=${camTop}:w=8:h=${top}:color=0x0e0f0c@1:t=fill,`:'');
}
export function verticalFilter(s:ShortSettings,subtitles='captions.ass',chatInput?:number) {
 if(s.layout==='chat'&&chatInput!==undefined)return `[0:v]split[bg][fg];[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:2[back];[fg]scale=-2:${bigHeight},crop=${1080-chatWidth}:${bigHeight}:(in_w-out_w)*${s.crop_x}:0[game];[${chatInput}:v]scale=${chatWidth}:${bigHeight},setsar=1[chat];[game][chat]hstack[front];[back][front]overlay=0:${(1920-bigHeight)/2},setsar=1,ass=${subtitles}:fontsdir=fonts[outv]`;
 if(s.layout==='chat')s={...s,layout:'big'};
 if(s.layout==='stack') {
  // Facecam enlarged across the top (700 px by default, up to about half the phone for talking clips), gameplay below.
  // With chatInput (cam_chat) the Twitch chat runs beside the streamer, as if they talk to it; the gameplay keeps the full width.
  const c=camRegion(s),n=(v:number)=>v.toFixed(4),top=camPixels(s),below=1920-top,camWidth=chatInput!==undefined?1080-chatWidth:1080;
  const cam=`[cam]crop=trunc(iw*${n(c.w)}/2)*2:trunc(ih*${n(c.h)}/2)*2:iw*${n(c.x)}:ih*${n(c.y)},scale=${camWidth}:${top}:force_original_aspect_ratio=increase,${faceCrop(s,camWidth,top)}`+(chatInput!==undefined?`[face];[${chatInput}:v]scale=${chatWidth}:${top},setsar=1[chat];[face][chat]hstack[top];`:'[top];');
  return `[0:v]split[game][cam];${cam}[game]scale=-2:${below},crop=1080:${below}:(in_w-out_w)*${s.crop_x}:0[bottom];${s.cam_below?'[bottom][top]':'[top][bottom]'}vstack,${stackLines(s,top,chatInput!==undefined)}setsar=1,ass=${subtitles}:fontsdir=fonts[outv]`;
 }
 // Big gameplay: the game zoomed to 1100 px high in the middle (1.8× the fitted size), sides trimmed at the crop position,
 // over the blurred picture that keeps room for the banner and subtitles.
 if(s.layout==='big')return `[0:v]split[bg][fg];[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:2[back];[fg]scale=-2:${bigHeight},crop=1080:${bigHeight}:(in_w-out_w)*${s.crop_x}:0[front];[back][front]overlay=0:${(1920-bigHeight)/2},setsar=1,ass=${subtitles}:fontsdir=fonts[outv]`;
 const picture=s.layout==='fit'?'[0:v]split[bg][fg];[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:2[back];[fg]scale=1080:1920:force_original_aspect_ratio=decrease[front];[back][front]overlay=(W-w)/2:(H-h)/2':`[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920:x=(in_w-out_w)*${s.crop_x}:y=(in_h-out_h)/2`;
 return picture+`,setsar=1,ass=${subtitles}:fontsdir=fonts[outv]`;
}

// The thumbnail: the same phone layout, banner and corner texts, plus the title in big letters in the game's font.
// Placed over the picture, clear of the banner at the top and the buttons the Shorts player draws at the bottom.
export function thumbnailAss(settings:ShortSettings,title:string,family='Arial') {
 const base=captionAss({...settings,captions_on:false},[],family),text=assText(title).slice(0,100);
 if(!text)return base;
 const name=family.replace(/[,\r\n{}\\]/g,'')||'Arial',y=settings.layout==='fit'?540:settings.layout==='stack'?1240:760;
 const style=`Style: Title,${name},104,&H00FFFFFF,&H00FFFFFF,&H00101010,&H99000000,-1,0,0,0,100,100,0,0,1,9,4,5,70,70,0,1`;
 return base.replace('\n\n[Events]',`\n${style}\n\n[Events]`)+`Dialogue: 2,0:00:00.00,0:00:10.00,Title,,0,0,0,,{\\pos(540,${y})}${text}\n`;
}

// Thumbnail picture: with the facecam layout the camera gets about 60% of the height (1150 px) so the face reads
// at thumbnail size, and the gameplay the rest. Other layouts use the same picture as the video.
// A wide webcam in a narrower slot loses its sides: trimmed around the streamer's face (cam_face), not the middle.
export function faceCrop(s:ShortSettings,width:number,height:number){
 if(s.cam_face===undefined)return `crop=${width}:${height}`;
 return `crop=${width}:${height}:max(0\\,min(in_w-out_w\\,in_w*${s.cam_face.toFixed(4)}-out_w/2)):(in_h-out_h)/2`;
}
export function thumbnailFilter(s:ShortSettings){
 if(s.layout!=='stack')return verticalFilter(s.layout==='chat'?{...s,layout:'big'}:s,'thumb.ass');
 const c=camRegion(s),n=(v:number)=>v.toFixed(4);
 return `[0:v]split[game][cam];[cam]crop=trunc(iw*${n(c.w)}/2)*2:trunc(ih*${n(c.h)}/2)*2:iw*${n(c.x)}:ih*${n(c.y)},scale=1080:1150:force_original_aspect_ratio=increase,${faceCrop(s,1080,1150)}[top];[game]scale=-2:770,crop=1080:770:(in_w-out_w)*${s.crop_x}:0[bottom];[top][bottom]vstack,setsar=1,ass=thumb.ass:fontsdir=fonts[outv]`;
}
