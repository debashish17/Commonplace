# Changelog

## M1 · Calls and chat (2026-12-23)
- Status: Available, Busy, Do not disturb; "In a call" and "In a meeting" show automatically.
- Calls: click a person (Office) or use Call in Members (Workspace). Available people ring (Accept or Decline);
  busy or talking people get a call request (Call back from Home); DND is messages only; an unanswered ring
  becomes a request after 30 s. Nobody can force a call.
- A third person turns a call into a meeting. Rooms hold one meeting each with a door: open, knock (default)
  or locked; people inside let knockers in and change the door.
- Personal or business per call: client and project rooms start as business, everything else personal; the
  starter switches either way, anyone can make it personal. Transcription itself comes in M5.
- Media on LiveKit Cloud: each call is its own LiveKit room; tokens go over the office socket; camera off by
  default; video bubbles above heads in 1:1 calls, a grid panel for meetings (Office) and a stage (Workspace).
  With no LiveKit settings, calls still work and say audio is off.
- Chat: #office, a channel per room and DMs, with unread counts; history in memory until the database (M3).
- Workspace Home is real: rooms with who is inside, channels, DMs, call requests, chat, Members panel, and the
  call panel pinned under the sidebar.
- Fixes: joining could mark the app offline while still connected; a refreshed page no longer leaves a
  20-second duplicate of you.
- Not copied from the old repo: its call code (about 12,000 lines, built for zone calls); rewritten lean.

## M0 · New repo foundation (2026-12-23)
- New repo from the Commonplace rethink; decisions in `docs/rethink/`.
- Copied from the old repo: shared world, layouts, catalogue and movement sim; the office scene
  (architecture, furniture kit, lighting, camera, city); prediction and interpolation; the room's
  fixed step and input queue; the blender asset pipeline and `/reference`.
- New: a lean movement-only office room and net contract (protocol 1), capsule stand-in people,
  a join-by-name screen, and the app frame: Office mode (full-screen 3D, bubbles, click a person
  for a menu, AI bar placeholder) and Workspace mode (rail, section sidebar, main, right panel with
  placeholders naming each section's milestone).
