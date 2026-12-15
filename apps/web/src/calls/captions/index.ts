/**
 * Live-call captions on the web side (P5-C): the browser recognizer, the `caption_send`
 * sender, the caption store and its room binding, "End meeting" plus the
 * paste-a-transcript route, and the transcript panel P5-B mounts beside the call bar.
 */
export { NO_SPEECH_NOTICE, assembleTranscript, type CaptionSegment } from "./assembly.js";
export { acceptedSendCounts, sendCaption, type CaptionSenderRoom } from "./sender.js";
export {
  NO_AUDIO_TRACK,
  RECOGNIZER_UNSUPPORTED,
  TRACK_BINDING_UNSUPPORTED,
  createCaptionRecognizer,
  isSpeechRecognitionSupported,
  type CaptionListener,
  type CaptionRecognizer,
  type RecognizerOptions,
} from "./recognizer.js";
export {
  CAPTIONS_MAX,
  FINALS_MAX,
  FINALS_MAX_CHARS,
  bindCaptionRoom,
  captionStats,
  clearCaptions,
  finalSegments,
  useCaptions,
  type CaptionListenerRoom,
  type CaptionStats,
  type ReceivedCaption,
} from "./store.js";
export {
  LIVE_SESSION_EXPIRED_CODE,
  LIVE_SESSION_RECOVERY_NOTICE,
  MEETING_JSON_MAX_BYTES,
  SERVER_LIVE_SESSION_RECOVERY_NOTICE,
  SESSION_ONLY_TRANSCRIPT,
  endMeeting,
  isLiveSessionKey,
  postPastedTranscript,
  postTranscriptAsMeeting,
  serializedMeetingBytes,
  utf8ByteLength,
  type EndMeetingDeps,
  type TranscriptPostResult,
} from "./endMeeting.js";
export { default as TranscriptPanel, type TranscriptPanelProps } from "./TranscriptPanel.js";
