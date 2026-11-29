// Joining the 2-second capture pieces into a clip's original.mp4, and checking that the picture decodes.
// Sometimes the Twitch feed itself arrives broken: on 18 Nov 2026 an OhnePixel capture held only about half of its
// 60 fps frames for 78 s (until the feed restarted on a fresh keyframe), so the picture froze and smeared there. All
// 19 damaged clips found were captured between 18 Nov 00:00 and 19 Nov 05:42, from four streamers at once, so the cause
// was most likely on this PC's side (connection or load) that day. Lost frames cannot be brought back. So each clip is
// decoded once and a damaged one is marked, kept out of the weekly pick and labelled in the app.
import path from 'node:path';
import type { ClipCandidate } from '../packages/contracts/src/capture.js';
import { MediaError, runMedia } from './capture-process.js';

// Real decoder complaints, not the null muxer's timestamp notes. Healthy captures give none; the broken ones give thousands.
export const isDecoderError=(line:string)=>/\[(h264|hevc)\s*@|Decoding error/i.test(line);
export function decoderErrors(stderr:string){return stderr.split(/\r?\n/).filter(isDecoderError).length;}
export const damageLimit=30;
export const damagedMessage='The stream feed broke up during this capture, so the picture freezes or smears. Better not to use it.';
export const isDamaged=(c:Pick<ClipCandidate,'video_check'>)=>(c.video_check?.errors??0)>=damageLimit;
// ffmpeg read the file and found it is not a usable video: that is a real verdict. Anything else that stops the check
// (the file locked by a virus scanner, gone, the tool missing, a time-out) says nothing about the clip.
const unreadable=/Invalid data found|moov atom not found|could not find codec parameters|Invalid NAL unit|no frame!/i;

// Decodes the whole picture once (about 8 s for a 2-minute 1080p60 clip). Every stderr line is counted as it arrives,
// so a long clip's early errors are not lost. undefined = the check could not finish; try again another time.
export async function decodeCheck(ffmpeg:string,file:string,signal?:AbortSignal):Promise<number|undefined>{
  let errors=0;
  try{await runMedia(ffmpeg,['-hide_banner','-v','error','-nostdin','-threads','2','-i',file,'-map','0:v:0','-f','null','-'],{signal,timeout:300000,errorLine:l=>{if(isDecoderError(l))errors++;}});return errors;}
  catch(error){
    if(signal?.aborted)throw error;
    if(errors>=damageLimit)return errors;
    return error instanceof MediaError&&!error.timedOut&&unreadable.test(error.detail)?damageLimit:undefined;
  }
}

export async function joinClip(ffmpeg:string,dir:string,signal?:AbortSignal):Promise<ClipCandidate['video_check']>{
  await runMedia(ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-y','-f','concat','-safe','1','-i','parts.txt','-map','0:v:0','-map','0:a:0?','-c','copy','-movflags','+faststart','original.mp4'],{cwd:dir,signal,timeout:120000});
  const errors=await decodeCheck(ffmpeg,path.join(dir,'original.mp4'),signal);
  return errors===undefined?undefined:{at:new Date().toISOString(),errors};
}
