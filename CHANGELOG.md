# Changelog

## M3 · Roles, sign-in and access (2026-12-24)
- Sign in with Supabase: "Try the demo" as Maya (Admin), Theo (Lead on Acme), Priya (Member) or Sam (Guest),
  or an emailed sign-in link. Locally the mail lands in the inbox at http://127.0.0.1:54324. The first real
  person to sign in becomes the office Owner (an Admin); after that, only invited emails get in.
- Roles in the database: Admin, Member, Guest; Lead per client (and per project). Row-level security on every
  table; signed-in people only read, and every change goes through a database function that checks the rules.
- Visibility: admins see every client, members all but private clients they are not on, guests no records.
  Important changes (dates, status, team, privacy) need the Lead or an Admin; everyday changes anyone on the
  team. These approvals land with M4.
- Workspace: a Clients slice (the clients you may see, your place on each, what you can do there) and Admin
  (people and roles, invites, Leads, teams, private clients, guest room access). Admin is hidden from others.
- The office: the room checks your sign-in at join and takes your role from the database; guests wear a badge,
  join only the rooms they are invited to, and call only people inside them. A "View as" switcher in the top
  bar swaps demo people; Sign out.
- Development keeps name joins (`?name=`) and turns them off in production.
- Commands: `pnpm db:start`, `pnpm db:reset` (migrations and the demo seed), `pnpm db:seed`, `pnpm db:stop`.

## M2 · Characters (2026-12-24)
- 12 Mixamo characters and 32 Mixamo moves, baked and compressed (see docs/rethink/CHARACTER_TRIAL.md).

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
