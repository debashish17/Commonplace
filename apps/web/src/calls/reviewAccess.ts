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
 *
 * Lead correction (V2-3B.3): the event may TARGET the saved meeting —
 * by `meetingId` when the caller knows it (the participant who ended),
 * or by `sessionId` when they only know the logical session (the peer
 * told via the `closed` announcement, resolved in the drawer via the
 * meeting's `clientRequestId`). Targeting is honoured even when a
 * different meeting is newest; an unresolvable target shows an
 * explicit unavailable state instead of silently showing another
 * meeting. Access is unchanged: resolution only reads records the
 * caller may already read (participant-filtered server reads).
 */
export const OPEN_APPROVALS_EVENT = "commonplace:open-approvals";

/** Which saved meeting a review action targets (see above). */
export interface ApprovalsTarget {
  meetingId?: string;
  sessionId?: string;
}

/** Ask the right drawer to open on Approvals, targeting a meeting when given. */
export function openApprovalsDrawer(target?: ApprovalsTarget): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<ApprovalsTarget>(OPEN_APPROVALS_EVENT, { detail: target }));
}
