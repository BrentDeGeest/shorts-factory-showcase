// login, color, badges, emotes, room_id: Twitch's own tags, kept so a saved clip can show chat exactly as viewers saw it.
export type ChatMessage = {id:string;author:string;author_id:string;text:string;at:number;login?:string;color?:string;badges?:string;emotes?:string;room_id?:string};
export type ChatReading = {
  state:'learning'|'excited'|'active'|'steady'|'quiet'|'unknown';
  score:number|null;
  reasons:string[];
  messages_per_minute:number;
  active_chatters:number;
  baseline_per_minute:number;
  reaction_percent:number;lull_mentions:number;filtered_messages:number;
};
// strong: one of the biggest reactions this chat produces (see strongMoment); such clips are marked Important.
export type ChatMoment = {id:string;at:number;event_at?:number;state:'excited'|'quiet';reason:string;score?:number|null;strong?:boolean};
export type ChatSession = {
  source_id:string;channel:string;
  status:'connecting'|'connected'|'reconnecting'|'stopped'|'error';
  message:string;received:number;started_at:number;connected_at:number|null;last_message_at:number|null;reconnects:number;excited_moments:number;quiet_moments:number;
  reading:ChatReading;messages:ChatMessage[];moments:ChatMoment[];
};
export type ViewerBounds = {x:number;y:number;width:number;height:number};

export type DetectionSettings={sensitivity:'sensitive'|'balanced'|'selective';sustain_seconds:number;cooldown_seconds:number};
export const defaultDetection:DetectionSettings={sensitivity:'balanced',sustain_seconds:6,cooldown_seconds:45};
export function detectionSettings(value:unknown):DetectionSettings {
 const v=value as DetectionSettings;
 if(!v || !['sensitive','balanced','selective'].includes(v.sensitivity) || !Number.isInteger(v.sustain_seconds) || v.sustain_seconds<2 || v.sustain_seconds>20 || !Number.isInteger(v.cooldown_seconds) || v.cooldown_seconds<15 || v.cooldown_seconds>300)throw new Error('Choose a reaction time of 2–20 seconds and a cooldown of 15–300 seconds.');
 return {sensitivity:v.sensitivity,sustain_seconds:v.sustain_seconds,cooldown_seconds:v.cooldown_seconds};
}
