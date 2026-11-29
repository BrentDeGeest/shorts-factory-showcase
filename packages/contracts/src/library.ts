export type VideoSelection = {
  selection_id: string;
  name: string;
  bytes: number;
};
export type VideoMetadata = {
  duration_ms: number;
  width: number;
  height: number;
  video_codec: string;
  audio_codec: string;
  frame_rate: number;
};
export type LibraryVideo = VideoMetadata & {
  id: string;
  name: string;
  bytes: number;
  imported_at: string;
  status: "ready";
  source_type: 'file' | 'youtube' | 'direct';
  source_url?: string;
  preview_url: string;
};
export type ImportProgress = {
  job_id: string;
  phase: "downloading" | "copying" | "inspecting" | "complete" | "cancelled" | "error";
  percent: number;
  message: string;
  result_id?: string;
};
export type LibraryResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message: string };
export type LibrarySnapshot = {
  videos: LibraryVideo[];
  current_import: ImportProgress | null;
};
