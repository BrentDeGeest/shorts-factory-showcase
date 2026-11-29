// Compilations: longer 16:9 videos made from clips that already went out as Shorts (desktop/compilation-service.ts).
export type CompilationKind='week'|'month'|'streamer'|'game';
// One clip in a compilation: the Short it came from and that Short's cut of the original clip.
export type CompilationItem={short_id:string;clip_id:string;start:number;end:number;title:string;streamer:string;game?:string;poster?:string;posted_at:string;cam?:{x:number;y:number;w:number;h:number}};
// Same safety rules as a Short's YouTube upload: only the approved render is sent, an unknown outcome blocks retries.
export type CompilationUpload={state:'uploading'|'checking'|'done'|'failed'|'unknown';hash:string;job:string;visibility:'unlisted'|'private';publish_at?:string;sent:number;total:number;final_sent?:boolean;session?:string;video_id?:string;url?:string;message:string;started_at:string;finished_at?:string};
// about: the owner's opening line(s) of the description; chapters and clip credits are added when it renders.
export type Compilation={id:string;kind:CompilationKind;key?:string;title:string;subtitle?:string;about:string;items:CompilationItem[];revision:number;
  status:'draft'|'rendering'|'review'|'ready'|'uploaded'|'error';message:string;progress?:{done:number;of:number};
  render_version?:string;render_revision?:number;render_url?:string;render_hash?:string;description?:string;approved_hash?:string;approved_at?:string;
  upload?:CompilationUpload;created_at:string;updated_at:string};
// eligible: every Short that can go into a compilation (posted or approved, made from a saved clip).
export type CompilationsSnapshot={compilations:Compilation[];eligible:CompilationItem[];streamers:string[];games:string[];busy:boolean};
export const kindLabel:Record<CompilationKind,string>={week:'Clips of the week',month:'Clips of the month',streamer:'Best of a streamer',game:'Best of a game'};
// Length the suggestions aim for: weekly and per-streamer/game videos stay under YouTube's 15-minute limit for
// channels that are not phone-verified; monthly ones use the full 15 minutes.
export const targetSeconds:Record<CompilationKind,number>={week:11*60,month:14*60,streamer:11*60,game:11*60};
