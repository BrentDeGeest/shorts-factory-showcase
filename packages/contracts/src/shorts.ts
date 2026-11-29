// start/end: optional cut to begin with (seconds in the source), e.g. the cut shown on a clip card.
export type ShortSource={kind:'clip'|'video'|'story';id:string;start?:number;end?:number};
// p: the recogniser's confidence in the word (0–1). Low values are shown as words to check.
export type CaptionWord={start:number;end:number;text:string;p?:number};
// words: when each word is spoken, from local speech alignment. Absent = the whole line shows at once.
// speaker: who says the line. Absent = the streamer; 1 or 2 = a guest, shown in that guest's colour.
export type SubtitleLine={start:number;end:number;text:string;words?:CaptionWord[];speaker?:1|2};
export type ShortContext={chat?:{count:number;hype:boolean};streamer?:string;game?:string;kind?:string;important?:boolean};
// layout 'stack': facecam on top, gameplay below. cam_*: where the facecam sits in the source picture (0–1).
// font: caption font id (see fonts.ts); absent means Arial.
// cam_share: part of the phone's height the facecam takes in the stacked layout (default 700/1920).
// cam_below: in the stacked layout the gameplay is on top and the facecam underneath (like many talking Shorts).
// cam_chat: in the stacked layout the Twitch chat runs beside the gameplay (talking clips, so something moves on screen).
// music: 'remove' keeps only the voices (the music remover leaves out music and background sound); absent or 'keep': original sound.
// chat_hidden: chat message ids the owner switched off for this Short.
// cam_face: where the streamer's face is across the facecam area (0 left – 1 right); the trimmed sides keep it centred.
export type ShortSettings={cam_face?:number;music?:'keep'|'remove';cam_chat?:boolean;chat_hidden?:string[];cam_below?:boolean;cam_share?:number;font?:string;cam_x?:number;cam_y?:number;cam_w?:number;cam_h?:number;start:number;end:number;layout:'fit'|'crop'|'stack'|'big'|'chat';crop_x:number;watermark:string;captions_on:boolean;font_size:number;caption_y:number;platform:'youtube'|'tiktok'|'instagram';banner_style?:'box'|'accent'|'badge';corner_left?:string;corner_right?:string};
export type UploadVisibility='unlisted'|'private';
// can_publish: the sign-in allows changing a video to Public (connected with the extra permission).
export type YouTubeStatus={connected:boolean;connecting:boolean;message:string;can_publish?:boolean};
// Facebook page + Instagram sign-in (desktop/meta-posting.ts). expires_at: when the sign-in ends, if it does.
export type MetaStatus={connected:boolean;connecting:boolean;page?:string;instagram?:string;expires_at?:string;message:string};
// A Short's Reel on Facebook or Instagram. at: its time (the YouTube slot). hash: the approved video that was sent.
// preparing: Instagram has the video and processes it until the slot. unknown: the request that makes it go out was
// sent without a clear answer; the app never sends it again by itself. skipped: the owner posted it by hand or left it out.
export type SocialPost={state:'preparing'|'scheduled'|'published'|'failed'|'unknown'|'skipped';at:string;hash:string;id?:string;container?:string;message:string;updated_at:string;tries?:number};
export type ShortSocial={facebook?:SocialPost;instagram?:SocialPost};
// thumbnail: sending the Short's thumbnail to YouTube after the upload (hash = which thumbnail was sent).
// publish_at: scheduled to go public at this time (ISO). public_at: when the owner made it public from the app.
// job: fingerprint of the video plus title, description, tags, visibility and schedule (main process only).
// resumable: the same upload can be sent again to ask YouTube what arrived.
// details_sent: fingerprint of the title, description and tags YouTube has. details_current: they match the Short now.
export type ShortUpload={details_sent?:string;details_current?:boolean;job?:string;resumable?:boolean;publish_at?:string;public_at?:string;thumbnail?:{state:'waiting'|'set'|'refused'|'failed';message:string;hash:string};state:'uploading'|'checking'|'done'|'failed'|'unknown';hash:string;revision:number;visibility:UploadVisibility;sent:number;total:number;final_sent?:boolean;video_id?:string;url?:string;processing?:boolean;message:string;started_at:string;finished_at?:string;session?:string};
// timed_range: the part of the source whose subtitles were timed to the speech automatically.
// thumbnail: picture shown before the Short plays. time = moment in the source; title = title text on it.
// made_for: fingerprint of the title and look it was made from. stale: the title or look changed since.
export type ShortThumbnail={time:number;title:boolean;version?:string;hash?:string;url?:string;made_for?:string;stale?:boolean};
// An earlier version of this Short that is still on YouTube after a corrected version was uploaded.
export type EarlierUpload={video_id:string;url:string;uploaded_at?:string;visibility:string;made_private_at?:string};
// description_auto: the description as the app last wrote it; while it is unchanged the app may improve it.
// ai_handoff: when this Short was handed to an AI chat; only such Shorts take an AI answer.
// talk_layout: the talking layout upgrade (streamer on top, chat beside them) was applied once at start; later changes stay.
// YouTube numbers for the uploaded video, refreshed every 6 hours (at: when they were read).
export type ShortViews={count:number;likes:number;comments:number;at:string;published_at?:string;privacy?:string};
export type ShortProject={views?:ShortViews;sync_version?:number;social?:ShortSocial;approved_at?:string;cam_version?:number;talk_layout?:number;ai_handoff?:string;auto?:boolean;description_auto?:string;ai_titles?:{titles:string[];at:string;description?:string};font_auto?:string;rendered_font?:string;earlier_uploads?:EarlierUpload[];thumbnail?:ShortThumbnail;poster_url?:string;tags?:string[];timed_range?:{start:number;end:number};caption_version?:number;context?:ShortContext;upload?:ShortUpload;id:string;source:ShortSource;title:string;description:string;created_at:string;updated_at:string;duration:number;source_url:string;settings:ShortSettings;captions:SubtitleLine[];revision:number;status:'prepared'|'editing'|'working'|'review'|'ready'|'uploaded'|'error';message:string;render_version?:string;render_revision?:number;render_url?:string;render_hash?:string;approved_revision?:number;approved_hash?:string;uploaded_at?:string};
// The render line: what is rendering now (step, percent, seconds left) and what waits, in order, with a time estimate.
export type RenderQueue={current?:{id:string;title:string;step:string;percent:number;left:number};waiting:{id:string;title:string;left:number}[]};
// Posting schedule and automatic Shorts (see desktop/posting-plan.ts). upcoming: scheduled on YouTube or waiting for a slot.
export type Posting={plan:{on:boolean;per_day:number;from:string;to:string};auto:{on:boolean;min:number;per_day:number};auto_today:number;upcoming:{id:string;title:string;at:string;state:'scheduled'|'uploading'|'waiting';facebook?:SocialPost['state'];instagram?:SocialPost['state']}[];meta?:{on:boolean;facebook:boolean;instagram:boolean}};
export type ShortsSnapshot={posting?:Posting;render_queue?:RenderQueue;music_tool?:{phase:string;percent:number;ready:boolean};chat_tool?:{phase:string;percent:number;ready:boolean};writer?:{phase:string;percent:number;ready:boolean;busy?:boolean};fonts?:import('./fonts.js').CaptionFont[];game_fonts?:Record<string,string>;word_fixes?:string;youtube?:YouTubeStatus;meta?:MetaStatus;projects:ShortProject[];tools:{ready:boolean;phase:string;percent:number}};

// Stacked layout geometry, shared by the render and the preview: the facecam strip is 700 of 1920 pixels high.
export const stackCam={x:0,y:.66,w:.26,h:.27};
export const stackSplit=700/1920;
// Facecam height in the stacked layout: talking clips get about half the phone; the owner can slide it.
export const camShare=(s:{cam_share?:number})=>Math.min(.55,Math.max(.25,s.cam_share??stackSplit));
export const camPixels=(s:{cam_share?:number})=>Math.round(1920*camShare(s)/2)*2;
// "Big gameplay": the game zoomed to this height (instead of 608 px when it only fits the width), sides trimmed.
export const bigHeight=1100;
// Chat on the right: the game takes the left 700 px of a 1100 px band, the Twitch chat the right 380 px.
export const chatWidth=380;
export type ShortChatOptions={hidden?:string[]};
export const camRegion=(s:ShortSettings)=>({x:s.cam_x??stackCam.x,y:s.cam_y??stackCam.y,w:s.cam_w??stackCam.w,h:s.cam_h??stackCam.h});
// The channel handles sit at the top of the gameplay, like a watermark on it, clear of the streamer, the chat and
// the channel badge in the top-left corner (pixels from the top of the 1080×1920 phone picture).
export function cornerTop(s:ShortSettings){
 if(s.layout==='stack')return s.cam_below?1920-camPixels(s)+28:camPixels(s)+28;
 if(s.layout==='big'||s.layout==='chat')return (1920-bigHeight)/2+24;
 if(s.layout==='fit')return Math.round((1920-1080*9/16)/2)+20;
 return 300;
}
