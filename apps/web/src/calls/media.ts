import type { LocalTrackPublication, Participant, RemoteParticipant, RemoteTrack, RemoteTrackPublication, Room, TrackPublication } from 'livekit-client'
import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import { myCall, selfView, send, useNet } from '../net/room'

/**
 * Call media over LiveKit Cloud. The office room decides who is in which call and hands each
 * member a token for that call's LiveKit room; this connects with it, publishes the microphone
 * (camera off by default, Q8), plays everyone's audio and keeps each person's camera track by
 * their session id (the LiveKit identity). No token or key is ever logged.
 *
 * The LiveKit library itself (about half the office's script) is loaded when the first call
 * connects, not with the office: most visits make no call.
 */
export type MediaState = 'off' | 'quiet' | 'connecting' | 'live' | 'unavailable' | 'failed'

type Media = {
  /** "quiet": everybody else in the call is scripted, so nothing is connected until you want to talk. */
  state: MediaState
  micOn: boolean
  camOn: boolean
  /** Camera tracks by session id, the local one included while the camera is on. */
  videos: Record<string, MediaStreamTrack>
  /** Session ids speaking right now. */
  speaking: string[]
  /** Session ids of the others whose microphone is off. */
  muted: string[]
  /** Your own published microphone track while it is live: what captions listen to (M5). */
  mic: MediaStreamTrack | null
  error: string | null
}

export const useMedia = create<Media>(() => ({ state: 'off', micOn: true, camOn: false, videos: {}, speaking: [], muted: [], mic: null, error: null }))

type LiveKit = typeof import('livekit-client')
let LK: LiveKit | null = null
const loadLiveKit = async (): Promise<LiveKit> => (LK ??= await import('livekit-client'))

let lk: Room | null = null
let liveCallId: string | null = null
const audio = new Map<string, HTMLMediaElement>()

/** Rebuild the cameras and who is muted from the room as it is now (simpler and safer than patching per event). */
function refreshTracks() {
  const room = lk
  const videos: Record<string, MediaStreamTrack> = {}
  const muted: string[] = []
  const Source = LK?.Track.Source
  if (room && Source) {
    const mine = room.localParticipant.getTrackPublication(Source.Camera)
    if (mine?.track && !mine.isMuted) videos[room.localParticipant.identity] = mine.track.mediaStreamTrack
    for (const who of room.remoteParticipants.values()) {
      const pub = who.getTrackPublication(Source.Camera)
      if (pub?.track && pub.isSubscribed && !pub.isMuted) videos[who.identity] = pub.track.mediaStreamTrack
      if (who.getTrackPublication(Source.Microphone)?.isMuted !== false) muted.push(who.identity)
    }
  }
  const mic = Source ? room?.localParticipant.getTrackPublication(Source.Microphone) : undefined
  useMedia.setState({ videos, muted, mic: mic?.track && !mic.isMuted ? mic.track.mediaStreamTrack : null })
}

function onSubscribed(track: RemoteTrack, _pub: RemoteTrackPublication, who: RemoteParticipant) {
  if (track.kind === 'audio') {
    const el = track.attach()
    el.dataset.identity = who.identity
    el.style.display = 'none'
    document.body.appendChild(el)
    audio.set(track.sid ?? who.identity, el)
  }
  refreshTracks()
}

function onUnsubscribed(track: RemoteTrack, _pub: RemoteTrackPublication, who: RemoteParticipant) {
  if (track.kind === 'audio') {
    for (const el of track.detach()) el.remove()
    audio.delete(track.sid ?? who.identity)
  }
  refreshTracks()
}

/** Yours can move to another device in the middle of a call (headphones unplugged): captions and your own picture follow. */
function onPublished(pub: LocalTrackPublication) {
  if (LK) pub.track?.on(LK.TrackEvent.Restarted, refreshTracks)
  refreshTracks()
}

/** Your camera or microphone can stop by itself (unplugged, taken by another program): the button must not say it is on. */
function onMuted(pub: TrackPublication, who: Participant) {
  const Source = LK?.Track.Source
  if (Source && who === lk?.localParticipant) {
    const { camOn, micOn } = useMedia.getState()
    if (pub.source === Source.Camera && camOn) useMedia.setState({ camOn: false, error: 'Your camera stopped. Turn it on again to show video.' })
    if (pub.source === Source.Microphone && micOn) useMedia.setState({ micOn: false, error: 'Your microphone stopped. Unmute to talk again.' })
  }
  refreshTracks()
}

async function disconnect() {
  const room = lk
  lk = null
  liveCallId = null
  for (const el of audio.values()) el.remove()
  audio.clear()
  useMedia.setState({ state: 'off', videos: {}, speaking: [], muted: [], mic: null, camOn: false, error: null })
  await room?.disconnect().catch(() => undefined)
}

/** The call server let go. Still in the call, that is a fault to say; otherwise the call is over. */
async function dropped(callId: string) {
  await disconnect()
  if (selfView()?.callId === callId) useMedia.setState({ state: 'failed', error: 'The audio of this call dropped. Leave and join again to get it back.' })
}

async function connectTo(callId: string, url: string, token: string) {
  await disconnect()
  liveCallId = callId
  useMedia.setState({ state: 'connecting', error: null })
  let Room: LiveKit['Room'], RoomEvent: LiveKit['RoomEvent']
  try {
    ({ Room, RoomEvent } = await loadLiveKit())
  } catch {
    if (liveCallId === callId) useMedia.setState({ state: 'failed', error: 'Could not load the call. Check the connection, then leave and join again.' })
    return
  }
  if (liveCallId !== callId || lk) return   // left, or another call began, while it loaded
  // adaptiveStream off: our own <video> elements show the tracks, which it cannot see, so it would pause them.
  const room = new Room({ adaptiveStream: false, dynacast: true })
  lk = room
  useMedia.setState({ state: 'connecting', error: null })
  room
    .on(RoomEvent.TrackSubscribed, onSubscribed)
    .on(RoomEvent.TrackUnsubscribed, onUnsubscribed)
    .on(RoomEvent.TrackMuted, onMuted)
    .on(RoomEvent.TrackUnmuted, refreshTracks)
    .on(RoomEvent.LocalTrackPublished, onPublished)
    .on(RoomEvent.LocalTrackUnpublished, refreshTracks)
    .on(RoomEvent.TrackPublished, refreshTracks)
    .on(RoomEvent.TrackUnpublished, refreshTracks)
    .on(RoomEvent.ParticipantConnected, refreshTracks)
    .on(RoomEvent.ParticipantDisconnected, refreshTracks)
    .on(RoomEvent.ActiveSpeakersChanged, (speakers) => useMedia.setState({ speaking: speakers.map((p) => p.identity) }))
    .on(RoomEvent.Disconnected, () => { if (lk === room) void dropped(callId) })
  try {
    await room.connect(url, token)
    if (lk !== room) return
    useMedia.setState({ state: 'live' })
    try {
      await room.localParticipant.setMicrophoneEnabled(useMedia.getState().micOn)
    } catch {
      useMedia.setState({ micOn: false, error: 'Microphone blocked: allow it in the browser to talk.' })
    }
  } catch {
    if (lk === room) useMedia.setState({ state: 'failed', error: 'Could not reach the call server.' })
  }
}

/** In a quiet call: connect after all, microphone and captions with it. */
export function talkAnyway() {
  const callId = selfView()?.callId
  if (!callId) return
  useMedia.setState({ micOn: true })
  send.media(callId)
}

export async function toggleMic() {
  const on = !useMedia.getState().micOn
  useMedia.setState({ micOn: on, error: null })
  try {
    await lk?.localParticipant.setMicrophoneEnabled(on)
  } catch {
    useMedia.setState({ micOn: false, error: 'Microphone blocked: allow it in the browser to talk.' })
  }
}

export async function toggleCamera() {
  const on = !useMedia.getState().camOn
  useMedia.setState({ camOn: on, error: null })
  try {
    await lk?.localParticipant.setCameraEnabled(on)
    refreshTracks()
  } catch {
    useMedia.setState({ camOn: false, error: 'Camera blocked: allow it in the browser to show video.' })
  }
}

/** Keeps the LiveKit connection in step with the call you are in. Mount once. */
export function MediaBridge() {
  const callId = useNet((s) => myCall(s)?.id ?? null)
  const token = useNet((s) => s.token)
  const last = useRef<string | null>(null)
  useEffect(() => {
    if (!callId) {
      if (liveCallId || useMedia.getState().state !== 'off') void disconnect()
      last.current = null
      return
    }
    if (!token || token.callId !== callId) return
    const key = `${callId}:${token.token ?? ''}:${token.quiet ?? ''}`
    if (last.current === key) return
    last.current = key
    if (!token.url || !token.token) {
      void disconnect().then(() => useMedia.setState({ state: token.quiet ? 'quiet' : 'unavailable' }))
      return
    }
    void connectTo(callId, token.url, token.token)
  }, [callId, token])
  return null
}

/** Dev only: the LiveKit room, for probes. */
export const liveKitRoom = (): Room | null => (import.meta.env.DEV ? lk : null)
