// Which chat connections stay open. A chat is held only while it is in use:
// clip capture is on for that streamer (live or waiting for them to go live), or the owner has
// that stream open on the Watch page right now (Watch / Chat only). Every other chat is let go,
// so followed streamers who aren't being clipped don't hold a connection while offline.
export type ChatHold={capturing:Iterable<string>;viewing?:string|null};

export function chatKept(id:string,hold:ChatHold):boolean {
  if(hold.viewing&&hold.viewing===id)return true;
  for(const c of hold.capturing)if(c===id)return true;
  return false;
}

// The chat sessions to let go now (any status), given who still needs a chat.
export function chatsToRelease(sessions:readonly {source_id:string}[],hold:ChatHold):string[] {
  const capturing=new Set(hold.capturing);
  return sessions.map(s=>s.source_id).filter(id=>!chatKept(id,{capturing,viewing:hold.viewing??null}));
}
