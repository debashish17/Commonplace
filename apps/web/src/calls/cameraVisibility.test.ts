import { describe, expect, it } from "vitest";
import {
  cameraPageCount,
  clampCameraPage,
  pageWindow,
  VISIBLE_REMOTE_CAMERA_LIMIT,
  wrapCameraPage,
} from "./cameraVisibility.js";

/**
 * The remote-camera paging policy (V2-3B.1): a stable window over the
 * camera-on peers in join order, at most four delivered at once.
 */

const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `peer-${i + 1}`);

describe("camera visibility paging (V2-3B.1)", () => {
  it("bounds the delivered set to four cameras", () => {
    expect(VISIBLE_REMOTE_CAMERA_LIMIT).toBe(4);
    expect(pageWindow(ids(19), 0)).toEqual(["peer-1", "peer-2", "peer-3", "peer-4"]);
    expect(pageWindow(ids(19), 4)).toEqual(["peer-17", "peer-18", "peer-19"]);
    expect(pageWindow(ids(3), 0)).toEqual(["peer-1", "peer-2", "peer-3"]);
    expect(pageWindow([], 0)).toEqual([]);
  });

  it("counts pages and clamps a stranded page back into range", () => {
    expect(cameraPageCount(0)).toBe(1);
    expect(cameraPageCount(4)).toBe(1);
    expect(cameraPageCount(5)).toBe(2);
    expect(cameraPageCount(19)).toBe(5);
    expect(clampCameraPage(4, 19)).toBe(4);
    expect(clampCameraPage(4, 6)).toBe(1);
    expect(clampCameraPage(9, 0)).toBe(0);
    expect(clampCameraPage(-2, 19)).toBe(0);
    expect(pageWindow(ids(6), 9)).toEqual(["peer-5", "peer-6"]);
  });

  it("wraps browsing at both ends and never scrolls a single page", () => {
    expect(wrapCameraPage(0, 1, 19)).toBe(1);
    expect(wrapCameraPage(4, 1, 19)).toBe(0);
    expect(wrapCameraPage(0, -1, 19)).toBe(4);
    expect(wrapCameraPage(0, 1, 4)).toBe(0);
    expect(wrapCameraPage(3, -1, 0)).toBe(0);
  });
});
