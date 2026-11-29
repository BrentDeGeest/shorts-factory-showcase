export type CaptureSettings={pre_seconds:number;length_seconds:number;offset_seconds:number;automatic:boolean};
export type CaptureBuffer={source_id:string;name:string;status:'starting'|'warming'|'armed'|'waiting'|'stopped'|'error';message:string;buffer_seconds:number;settings:CaptureSettings;quality:string};
export type SpeechSegment={start:number;end:number;text:string};
export type VisualScan={status:'possible_ad'|'no_marker'|'unavailable';checked_at:string;sampled:number;ranges:{start:number;end:number}[];reason:string};
export type ClipInsight={version:number;kind:'discussion'|'story'|'reaction'|'routine'|'no_speech'|'unclear';speech_score:number;confidence:'low'|'medium'|'high';reasons:string[];evidence:string;title:string;titles?:string[];cut:{start:number;end:number;confident:boolean;note:string}|null};
// game: confirmed by the owner. game_guess: the category Twitch showed when the clip was captured (a suggestion only).
// dir: where this clip's files are on disk (main process only; never sent to the window).
// important: chat reacted far above this stream's normal level when the clip was captured.
// ai_titles: titles from the local AI writer for the speech in the clip's cut; titles[0] is shown while the owner has typed none.
// chat_score: how hard chat reacted at capture (0–100, from the chat reading). bin: waiting to be deleted (after 7 days)
// unless restored. keep: the owner restored it or kept it, so sorting never bins it. ai_verdict: the AI writer's yes/no on 70–85 clips.
// chat_count: how many chat messages were saved with the clip (in chat.json next to the video).
export type ClipCandidate={proven?:{views:number;at:string};origin?:{kind:'raw';video:string;title:string;at:number;complete?:boolean};video_check?:{at:string;errors:number};chat_count?:number;chat_score?:number;bin?:{at:string;reason:string;shorts?:string[]};keep?:boolean;ai_verdict?:{interesting:boolean;reason:string;at:string};ai_titles?:{titles:string[];at:string;cut:string};important?:boolean;dir?:string;game_guess?:string;insight?:ClipInsight;capture_start?:number;capture_end?:number;id:string;source_id:string;streamer:string;game:string;created_at:string;status:'collecting'|'saving'|'analysing'|'ready'|'error';message:string;duration:number;event_offset:number;trim_start:number;trim_end:number;reason:string;original_url?:string;edited_url?:string;edited_version?:string;width:number;height:number;fps:number;transcript:SpeechSegment[];poster_url?:string;title?:string;notes?:string;favorite?:boolean;review?:'new'|'kept'|'dismissed'|'archived';ad_override?:'ad'|'content'|null;visual_scan?:VisualScan};
export type StoryItem={clip_id:string;start:number;end:number};
export type ClipStory={id:string;title:string;created_at:string;updated_at:string;items:StoryItem[];status:'draft'|'rendering'|'ready'|'error';message:string;render_version?:string;render_url?:string};
export type CaptureSnapshot={tools:{phase:string;percent:number;ready:boolean};buffers:CaptureBuffer[];candidates:ClipCandidate[];stories?:ClipStory[];games?:string[];storage?:ClipStorage};
// The clips folder as the window sees it. moving: a running move (bytes).
export type ClipStorage={root:string;missing:boolean;moving?:{done:number;total:number;message:string}};
