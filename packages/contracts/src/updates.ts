export type UpdatePhase =
  | "needs_access"
  | "idle"
  | "checking"
  | "current"
  | "downloading"
  | "ready"
  | "error"
  | "disabled";
export type UpdateStatus = {
  phase: UpdatePhase;
  current_version: string;
  next_version?: string;
  percent?: number;
  checked_at?: string;
  message: string;
  interval_minutes: 5;
};
