/**
 * Remote-camera visibility policy (V2-3B.1): at most this many remote
 * cameras are delivered at once — the one-office plan's "cap visible video
 * subscriptions, pause hidden video" for larger meetings. The store owns
 * the current page and tells each room adapter which camera-on identities
 * are visible; the adapters enforce it at the subscription seam (LiveKit
 * `setSubscribed`), never by DOM hiding alone. Peers keep their join order,
 * so paging is a stable slice of the camera-on list and a leave simply
 * slides the next camera into the window.
 */
export const VISIBLE_REMOTE_CAMERA_LIMIT = 4;

/** Number of pages needed for `cameraOnCount` cameras (always at least 1). */
export function cameraPageCount(
  cameraOnCount: number,
  limit: number = VISIBLE_REMOTE_CAMERA_LIMIT,
): number {
  if (limit <= 0) return 1;
  return Math.max(1, Math.ceil(Math.max(0, cameraOnCount) / limit));
}

/** Clamps a page index into range for the current camera-on count. */
export function clampCameraPage(
  page: number,
  cameraOnCount: number,
  limit: number = VISIBLE_REMOTE_CAMERA_LIMIT,
): number {
  const last = cameraPageCount(cameraOnCount, limit) - 1;
  if (!Number.isFinite(page) || page < 0) return 0;
  return Math.min(Math.floor(page), last);
}

/** The next/previous page index, wrapping at both ends (deterministic browse). */
export function wrapCameraPage(
  page: number,
  direction: 1 | -1,
  cameraOnCount: number,
  limit: number = VISIBLE_REMOTE_CAMERA_LIMIT,
): number {
  const pages = cameraPageCount(cameraOnCount, limit);
  if (pages <= 1) return 0;
  const current = clampCameraPage(page, cameraOnCount, limit);
  return (current + direction + pages) % pages;
}

/** The visible slice of camera-on identities for a (clamped) page. */
export function pageWindow(
  cameraOnIdentities: readonly string[],
  page: number,
  limit: number = VISIBLE_REMOTE_CAMERA_LIMIT,
): string[] {
  if (limit <= 0) return [];
  const clamped = clampCameraPage(page, cameraOnIdentities.length, limit);
  return cameraOnIdentities.slice(clamped * limit, clamped * limit + limit);
}
