/**
 * Direct access to human review after a meeting ends (V2-3B.3).
 *
 * The approvals drawer auto-switches while proposals are pending, but
 * a collapsed drawer or a zero-proposal meeting still needs an explicit
 * path: ending (or being told the meeting saved) offers "Review
 * proposed changes", which dispatches this event; `RightDrawer`
 * listens, opens, and selects the Approvals tab showing the meeting
 * summary and its cited proposals. No state crosses rooms: the event
 * carries no ids and grants nothing — the drawer reads records through
 * the usual authorised paths.
 */
export const OPEN_APPROVALS_EVENT = "commonplace:open-approvals";

/** Ask the right drawer to open on Approvals (no-op without a window). */
export function openApprovalsDrawer(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_APPROVALS_EVENT));
}
