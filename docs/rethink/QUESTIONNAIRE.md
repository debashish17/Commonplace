# Commonplace rethink: decision questionnaire

Started 2026-12-23. We answer one question at a time, in order: later questions
depend on earlier ones. Each answer goes in the **Answer** line. "Rec." is Claude's
recommendation, for guidance only. Nothing gets built until the section is answered.

Status key: [ ] open, [x] answered, [~] parked (decide later)

---

## A. Purpose: what is this, and for whom

1. [x] **Who is it for?** Client-services teams (agencies, consultancies, B2B onboarding) / any remote team / online communities / just my own team.
   Rec.: client-services teams. They do customer work through conversations, which is where CRMs lose information.
   **Answer:** Client-services teams (agencies, consultancies, B2B onboarding).

2. [x] **Why would someone open it every morning?** To be "at work" with the team (presence) / to see their customers and tasks (CRM) / to ask the AI what's going on / all three, in that order.
   Rec.: presence first. People come for each other and stay for the records.
   **Answer:** All three equally: presence, customers/records and the AI. (Note: milestone order still has to pick one to build first; see Q34.)

3. [x] **Does it replace other tools or sit alongside them?** Replace Discord/Slack + a light CRM / sit alongside and sync with them / replace chat only, sync the CRM.
   Rec.: replace chat and voice for the team, keep a light CRM of its own, add imports later.
   **Answer:** Replace chat and voice; own a light CRM; imports later.

4. [x] **What team size are we designing for?** 2–10 / 10–50 / 50+.
   Rec.: 2–15 people on one floor.
   **Answer:** 2–15 people, one floor.

5. [x] **What is the goal of the project?** Portfolio/demo piece / a product to sell / an internal tool / learning.
   **Answer:** Portfolio / demo piece. A polished, impressive demo path matters more than breadth.

6. [x] **Is there a deadline or a demo date?**
   **Answer:** No fixed deadline (changed 2026-12-23; was "within 1 month"). Build milestone by milestone, one at a time, in the roadmap's order. Parked [~] questions stay parked until a milestone needs them.

## B. Talk and presence (the "Discord" part)

7. [x] **How does open-floor voice work?** Volume fades with distance / a talk bubble forms when you get close (on or off) / press-to-talk to whoever is nearby.
   Rec.: a bubble forms when you're close, with a short fade at the edge. Clear and predictable.
   **Answer:** It's a call, not ambient audio. Approach someone and you get the option to talk (like a call), or call someone directly from the workspace. If a third person joins, the call becomes a meeting. Each call or meeting is classed as **personal** or **business**: business calls are transcribed (they feed the records), personal ones are not.

7a. [x] **Who sets personal/business, and what is the default?** (Follows from Q7.)
    **Answer:** Default by place: customer/project rooms start as business, the open floor and direct calls as personal. The person who started the call can switch it. A visible "Transcribing" badge shows while it records, and anyone in the call can turn it to personal.

8. [x] **Video:** off by default / a camera bubble above the avatar / a video grid only inside rooms.
   Rec.: a small bubble above the head on the floor, a grid inside rooms.
   **Answer:** Camera off by default. Floor/1:1 calls: a small video bubble above each avatar. Meeting rooms: a video grid panel.

9. [x] **Rooms and privacy:** anyone can walk in / door you knock on / locked with invite only / per-room setting.
   Rec.: a per-room setting, defaulting to "knock".
   **Answer:** Per-room setting (open / knock / locked), default knock: people inside get "X is knocking" and let them in.

10. [x] **Text chat:** one channel per room / plus DMs / plus threads / plus a global channel.
    Rec.: a channel per room + DMs + one global channel. Threads later.
    **Answer:** A channel per room + DMs + one global #office channel. No threads for the demo.

11. [~] **Screen share:** in v1 or later?
    **Answer:** Parked: keep whatever already works in meeting rooms; no new work for the demo.

12. [x] **Is there anything you can do without walking?** E.g. "call Maya" from the people list, which teleports or rings them.
    Rec.: yes. Ringing someone should never need a walk across the floor.
    **Answer:** Yes: call anyone directly from the workspace (answered in Q7).

## C. Rooms are records (the CRM part)

13. [x] **Which records exist in v1?** Pick from: accounts, contacts, deals/pipeline, projects, tasks, milestones, commitments, notes, files.
    Rec.: accounts, contacts, projects, tasks, commitments. Deals later.
    **Answer:** Clients + projects. Clients are outside companies the team works for (records only, they never log in), with a status, a contact and promises made to them. Clients own projects; projects own tasks and milestones. No deals/pipeline for the demo.

14. [x] **How are customer/project rooms created?** Automatically for every account and project / manually, only for important ones / both.
    Rec.: manually. You "give a customer a room". Everything else lives in a directory.
    **Answer:** Manually: assign one of the office's rooms to a client or project. Clients without a room stay in the client list.

15. [~] **What happens with 50+ customers?** More floors / a corridor of small rooms / a room that switches its customer.
    Rec.: a "customer wing" of small rooms, plus a lobby directory.
    **Answer:** Parked: the demo needs only a few customers.

16. [x] **Topics in meetings:** the AI splits them automatically after the meeting / people tag topics live / both.
    Rec.: automatic, corrected in the approval drawer.
    **Answer:** The AI splits a business meeting into topics after it ends and links each to a client/project; unclear topics go to the approval drawer for a person to assign.

17. [x] **What does a room's wall screen show?** Status + tasks / a timeline / a dashboard you choose.
    **Answer:** Status + timeline: client status, next milestone, open tasks and promises on top; a timeline of recent meetings and changes below.

18. [~] **Imports and integrations in v1?** None / CSV / HubSpot / Google Calendar.
    Rec.: none in v1, CSV next.
    **Answer:** Parked: none for the demo (seeded data).

## D. The AI coworker

19. [x] **What is the AI's job?** Pick from: note-taker in meetings, answers questions, proposes record updates, drafts emails and follow-ups, prepares daily briefs, reminds people of commitments.
    **Answer:** All four: meeting note-taker, answers questions (with sources or "no record"), proposes record updates for approval, and errands & briefs (follow-up email drafts, morning brief, reminders about due promises). The first three mostly exist; errands & briefs are new work.

20. [x] **Does it have a body?** An avatar with a desk that walks into meetings / a panel only / both.
    Rec.: both. The avatar is the face, the panel is the fast path.
    **Answer:** Both: an AI avatar with its own desk that walks into business meetings, plus the Ask panel for quick access from anywhere.

21. [x] **How much can it do on its own?** Proposes only, a person approves everything (current rule) / small things automatically (e.g. notes) / more later.
    Rec.: keep "propose, then approve" for records. Notes and drafts need no approval.
    **Answer:** Record changes always need a person's approval. Notes, summaries, briefs and email drafts appear directly (they change no records; emails are never sent automatically).

22. [x] **Which AI provider?** Keep Meta Muse / switch / provider-agnostic.
    Rec.: provider-agnostic behind one interface (today it is tied to Meta).
    **Answer:** Provider-agnostic: one interface, provider chosen in config (Meta, Anthropic, OpenAI, …). Keep the offline fixture mode.

23. [~] **One AI or several?** One office assistant / one per room or role (e.g. "sales assistant").
    Rec.: one in v1.
    **Answer:** Parked: one AI for the demo.

## E. Characters and animation

24. [x] **Art style:** stylized/toon / semi-realistic / anime-leaning (VRM). Please share 2–3 reference images.
    **Answer:** Stylized, soft: slightly larger heads, clean simple shapes, soft materials; friendly but grown-up, readable from the isometric camera. (Reference images still welcome.)

25. [x] **Where do the characters come from?** Buy a modular kit / build our own through the Blender pipeline / VRM ecosystem.
    **Answer (2026-12-23, after the M2 trial):** stock characters + stock animations. Expand the cast beyond the old
    repo's three (more men and women, ages, skin tones, outfits) and optimise the animations. Customisation is recolouring
    for now; the library's shared skeleton lets a customisable kit or an artist's set replace the bodies later without redoing
    animation. Rejected: Quaternius free pack (superhero bodies, no clothes), our own scripted Blender build (too simple),
    Meshy (download needs Pro). Licence: royalty-free in the app; files must not be redistributed, so the repo stays private.
    Proposed spike (to confirm): about 4 days. Each option gets one test character in the real office, scored on: fits the office look, customisable parts, rig works with shared animations, face/mouth shapes for talking, performance with 15 people, licence allows use in the app, cost and time. Paid packs need approval of the pack and price before buying.

26. [x] **How deep is customisation?** Presets only / body + face + hair + outfit / plus accessories and colours / full sliders.
    Rec.: body type, skin, face, hair, outfit, colours, a few accessories.
    **Answer:** Mid-depth: body type, skin tone, face, hairstyle + colour, outfit + colours, a few accessories (glasses, headphones, hat).
    **Changed 2026-12-27 (owner):** no accessories; they did not fit the scanned heads well enough to keep.

27. [x] **Which "alive" behaviours matter most?** Rank: head turning to people, talking gestures and mouth movement, waving on approach, sitting and typing properly, emotes (wave, thumbs up, laugh), idle variety.
    **Answer:** Top priorities: (1) real interaction with things: sitting properly, typing at desks, holding a cup, no sliding feet; (2) emotes (wave, thumbs up, laugh, clap) + varied idles. Talking body language and looking at people are lower priority (nice to have). Changed by the owner on 2026-12-26: no drink with a cup, sitting and greeting are enough; nobody may go through a table or a chair, and nobody types in a meeting.

## F. Environment

28. [x] **Customisation scope:** themes and colours / move furniture / build rooms and walls / full office builder.
    Rec.: move and place furniture on a grid + themes first. Walls and rooms after.
    **Answer:** 2–3 ready-made layout presets to choose from, with a theme (colours, materials, lighting) applied on top. No free furniture editing for the demo.

29. [~] **Who can edit the office?** Admins only / everyone / each person for their own desk.
    Rec.: admins edit the office, everyone decorates their own desk.
    **Answer:** Parked. Assumed for the demo: whoever sets up the office picks the preset and theme.

30. [x] **Camera:** keep the fixed isometric view / allow rotating in 90° steps / free camera.
    Rec.: fixed isometric, maybe 90° steps later.
    **Answer:** Keep the fixed isometric camera (follows the avatar, wheel zoom, no rotation).

31. [~] **One floor or several?**
    **Answer:** Parked: one floor (follows from Q4).

## G. How we work

32. [x] **Keep the current codebase or restart?** Keep and refocus / restart with selected pieces.
    Rec.: keep. Multiplayer, LiveKit, records, approvals and Ask are all worth keeping.
    **Answer:** Restart: a new clean repo, copying over the pieces worth keeping one by one (e.g. multiplayer movement, LiveKit calls, records + approvals, Ask, furniture kit). The old repo stays as-is for reference. Expected cost: about 1–2 weeks of the month; the plan must account for this.

33. [x] **Process:** keep the phase/gate briefs / switch to a short roadmap + one goal per milestone.
    Rec.: a one-page roadmap; each milestone ends in something you can try.
    **Answer:** One-page roadmap with 4–5 weekly milestones, each ending in something to try in the browser, plus a short changelog. A new, short AGENTS.md for the new repo.

34. [x] **What do we build first?**
    Rec.: proximity voice + more lifelike characters (the "feels alive" milestone).
    **Answer:** Office + calls first: new repo with the office, multiplayer, walk-up/direct calls that become meetings, and chat. The character trial (Q25) runs alongside.

---

# Round 2 (added 2026-12-23 after review)

35. [x] **3D assets:** keep the existing furniture kit and Blender pipeline, improve and add to it?
    **Answer:** Yes. Keep and build on the furniture kit and pipeline; only the stock characters are replaced (see Q25).

## H. How the AI works (tech)

Today: keyword search only (Postgres full-text + record links); embeddings are a fake placeholder;
live transcription uses Chrome's built-in speech recognition (Chrome only).

36. [x] **How does the AI find information?** Keyword search only (today) / keyword + meaning-based search (embeddings, "hybrid") / meaning-based only.
    Rec.: hybrid, with embeddings stored in Postgres (pgvector, already part of Supabase: no new service).
    **Answer:** Hybrid: keyword + embeddings search, results merged; embeddings in Postgres via pgvector.

37. [x] **How does the AI work through a request?** Fixed pipeline: search, then answer (today) / an agent that uses tools (search records, open a meeting, draft an email) / both.
    Rec.: both: the fixed pipeline for questions (reliable citations), an agent with tools for errands.
    **Answer:** Both: the fixed pipeline for questions (citations / "no record"); an agent with tools (search_records, open_meeting, draft_email, propose_change, …) for errands. Record changes from the agent still go through approval.

38. [x] **Embeddings provider:** the same provider as the chat model / a small free model running on our server / choose in config.
    **Answer:** Choose in config. For development: NVIDIA Nemotron-3.5-Embed-8B through NVIDIA's hosted API (build.nvidia.com, free trial endpoint); the owner generates the key and puts it in `.env.local` (never committed or pasted in chat). Keep a fake embedder for tests and offline demo.
    Notes to check when wiring it: its vectors are large (the text-only predecessor gives 4096 numbers), above what pgvector can index directly (about 2000, or 4000 with half precision). Either shorten the vectors if the model allows it, or skip the index (fine for demo-sized data). The trial endpoint falls under NVIDIA's API Trial Terms, so only fictional demo data goes through it.

39. [x] **Speech to text:** Chrome built-in (today, free, Chrome only) / a cloud speech service (better quality, any browser, costs money) / an open-source model on the server.
    **Answer:** Chrome built-in for the demo (run the demo in Chrome), behind a switchable interface so NVIDIA speech or a paid service can be plugged in later.

## I. Company brain (Obsidian-like)

40. [x] **Do we build a company brain?** Every business meeting adds to linked pages: one per client, project, person, decision and topic, with backlinks and a graph view.
    **Answer:** Yes, in the demo: pages per client/project/person/decision/topic, backlinks, every line cited to its source, a simple graph view; the AI also searches it. About a week of work, so the roadmap must shrink something else. Changed by the owner on 2026-12-26: the graph can be dragged about, and a page opens as a Markdown note, as in Obsidian.

41. [x] **Who writes the brain?** The AI writes and updates pages, people can edit / people write, the AI suggests / the AI only, read-only.
    **Answer:** The AI writes and updates pages (no approval: pages aren't records); people can edit, add notes and pin lines. The AI never overwrites a person's edit; it suggests instead.

42. [x] **Where does it live?** A panel / a "Library" room in the office with the graph on its wall / both.
    **Answer:** Both: a Library room with the live graph on its wall, plus a Brain page in the app rail. Client/project wall screens link to their brain page.

43. [x] **What goes in?** Business meetings, records, chat in client rooms, uploaded docs. (Personal calls never go in.)
    **Answer:** All four: business meetings, approved record changes, client/project room chat (not DMs, not #office), and uploaded documents (new work: upload, storage, text extraction). Personal calls never go in.

## J. Roles and access (IAM)

Today: Supabase sign-in, workspace roles owner/member; anyone can approve anything, anyone can call anyone.

44. [x] **Which roles exist?** E.g. Owner, Admin, Lead (per client/project), Member, Guest.
    **Answer:** Four: Owner/Admin (runs the office: people, roles, layout, settings); Lead (assigned per client or project, owns its decisions; a person can be Lead on one client and Member elsewhere); Member (everyone else on the team); Guest (freelancer or client contact: joins only the rooms/calls they're invited to, sees no records, no brain).

45. [x] **Who approves AI proposals?** Anyone / the lead of that client or project / leads + admins / depends on what is changing.
    **Answer:** Depends on the change. Everyday changes (task status, notes, reassigning within the team): any Member on that client/project. Important changes (Q46): that client/project's Lead or an Admin. Guests never approve.

46. [x] **Who can change important things** (launch dates, promises to clients, client status)?
    **Answer:** Lead of that client/project or an Admin only for: dates & milestones; client status, Lead and team membership; deleting anything (clients, projects, tasks, brain pages). Promises to clients were not picked, so they count as everyday changes (any Member on that client/project).

47. [x] **Who can call whom?** Availability status (Available / Busy / Do not disturb / In a meeting) and what happens when you call someone who is busy.
    **Answer:** Status decides. Available: the call rings; they accept or decline. Busy / In a meeting (automatic): the call becomes a call request they can return. Do not disturb: no ring, message only. Nobody, Admins included, can force a call. Guests can only call people in rooms they're invited to.

48. [x] **Who can see what?** All members see all clients / only the people on that client or project / private rooms.
    **Answer:** Members see all clients/projects by default. A Lead or Admin can mark one private: only its team sees it, its room is locked to them, and the AI and brain hide it from everyone else. Guests see no records.

49. [x] **Who can read transcripts and the brain?** Everyone / people who were in the meeting / people on that client or project.
    **Answer:** Summaries open, transcripts limited. Anyone who can see the client/project reads its meeting summaries and brain pages. Full word-for-word transcripts: only attendees, that client/project's Lead, and Admins. Guests read nothing of a meeting, also not of one they attended; somebody on the team sends them a follow-up (settled by the owner on 2026-12-25).

50. [x] **How do people sign in for the demo?** Demo accounts with a role switcher / email magic link / Google sign-in.
    **Answer:** A "Try the demo" button with ready-made people (Admin, Lead, Member, Guest) and a role switcher to show the access rules, plus Supabase email magic-link sign-in for real use. No Google sign-in for now.
    **Changed (2026-12-28):** Google sign-in is on as well, beside the email link (Q66). The demo still needs no account.

## K. Art direction

51. [x] **What style do new 3D assets follow?** (Library room, AI desk, phone booths, characters' clothes and props, anything not yet built.)
    **Answer:** The boards in `/reference` (11 sheets: office kit, workstations, meeting rooms, kitchenette, lounge, storage, partitions, presentation & tech, print & utility, doors & windows, asset library). Same look: clean isometric, soft daylight, grey concrete floor, warm oak wood, black metal frames, white walls, glass with thin black mullions, green plants. Palette from the boards' swatches: light grey, mid grey, oak, black, off-white, warm cream. Anything not on a board is designed to sit beside those items, built through the Blender pipeline. Characters (stylized, soft, Q24) use the same palette and material feel: no cartoon outlines, no pixel art.

## L. UI layout (decide before M0)

52. [x] **Overall frame:** Discord-like (left sidebar + 3D in the middle + right panel) / full-screen 3D with floating panels (today) / 3D on top, work area below.
    **Answer:** The owner's own idea, locked after two rounds of mockups (D1/D2 on the "Commonplace layout options" canvas, https://claude.ai/artifact/LHFAESfMBXpqqC9e6MY24Q): an **Office / Workspace toggle**; a call stays connected across both modes.
    - **Office mode:** full-screen 3D, no header bar, everything as floating bubbles. Top-left: mode toggle and current place. Top-centre: the current call as one pill (faces, place, Transcribing, Mic/Cam/End). Top-right: approvals and messages bubbles (jump to Workspace) and your status. Left edge: round people bubbles with status dots.
    - **People options by click, not proximity:** clicking a person (in the scene or on a bubble) opens a menu: Call, Message, Walk to, Invite to this call, View profile. Nothing pops up just from walking near someone.
    - **AI bar:** Office mode has one bar at the bottom centre ("Ask Ada, search, or go to a room…", Ctrl K) for AI, search and navigation. Workspace mode has an "Ask about <client>…" box at the bottom of the right panel, scoped to the current channel/client; Ctrl K opens the general bar.
    - **Workspace mode:** full manual, Discord-style. A section rail (Home, Clients, Brain, Approvals, My day); a sidebar of rooms (with occupants, Join/Knock), channels and DMs, with the call panel at its bottom; the channel in the middle (Chat / Record / Timeline / Brain / Files tabs); the client record, team and Ada box on the right.

53. [x] **Main navigation:** left sidebar (Office, Clients, Brain, Approvals, My day, Chat) / top bar / icon rail on one edge / command palette (Ctrl+K) on top of any of these.
    **Answer:** Approved screen by screen (canvas row F, F1–F7). **Office mode:** bubbles + one Ctrl K bar. **Workspace mode** has four columns:
    - **Rail:** Home, Clients, Meetings, Approvals (badge), My day, Brain; at the bottom Admin (Admins only) and your avatar.
    - **Sidebar:** changes with the section.
    - **Main area.**
    - **Right panel** (collapsible) with Details / Members / Ada tabs.
    The top bar holds the mode toggle, Ctrl K, a notification bell (mentions, knocks, call requests) and your status. What each section holds:
    - **Home:** rooms with occupants (Join/Knock), channels, DMs, missed calls ("Call back"); #office chat; Members panel with Call.
    - **Clients:** search, All/Mine/At risk, list with a private marker, + New client; client page tabs Overview · Projects · Promises · Meetings · Chat · Brain · Files and "Go to room"; Ada with suggested questions.
    - **Meetings:** Live now / Today / Earlier (personal calls shown only as "not recorded"), client filter; meeting page Summary · Topics · Transcript · Proposals, where each topic went, transcript access note.
    - **Approvals:** Needs me / Important / Everyday / Unassigned topics / History; cards with the source quote and Approve · Reject · Edit first; unassigned topics ask which client; right panel shows source, side effects and who can approve.
    - **My day:** Brief / My tasks / Promises due / Meetings today / Reminders / Drafts from Ada; "3 things today" + task checklist.
    - **Brain:** search, graph, page tree; pages with [[links]], a source tag per line, pinned human edits, "Linked from"; local graph.
    - **Admin:** People & roles, Leads, Private clients, Office layout & theme, Room access, AI & providers, Settings.

54. [x] **Where chat lives:** docked column like Discord / a drawer that slides in / floating bubble.
    **Answer:** Workspace: in the main area (channels and DMs from the Home sidebar; a client's chat is also a tab on its page). Office: a "messages" bubble that jumps to Workspace.

55. [x] **Opening a client, project or brain page:** a side panel over the 3D view / a full page replacing the 3D view / split screen.
    **Answer:** In Workspace's main area as a full page with tabs; the right panel gives context. From Office, the bubbles/Ctrl K switch to Workspace.

56. [x] **Call controls and video:** floating bar at the bottom / docked in the sidebar like Discord's voice panel / inside the right panel.
    **Answer:** Office: a top-centre call pill; 1:1 video bubbles above heads; a meeting opens a grid panel on the right (expand to full screen or shrink back to the pill). Workspace: a call panel pinned at the bottom of the sidebar in every section; an active meeting shows as a video stage in the main area with Transcript / Notes / Chat / Record on the right. See canvas rows E and F.

57. [x] **Visual theme of the UI:** light (matches the bright office) / dark (like Discord) / both with a switch.
    **Answer:** Light, as drawn: warm light panels (off-white #f4f3ef, white, warm greys), dark rail and call UI (#1f1f1f), oak accent (#c8894a), Inter type. Matches the /reference office.

58. [x] **Screen sizes:** desktop only / desktop + laptop (1280 px and up) / also tablet.
    **Answer:** Laptop and up: 1280 px wide and larger (mockups drawn at 1440). On narrow laptops the right panel collapses. No tablet or phone for now.

## M. Calls: how they work inside

59. [x] **Where does the LiveKit media server run?**
    **Answer:** LiveKit Cloud (free tier for development and the demo). A LiveKit Cloud project already exists: `LIVEKIT_URL` (a `*.livekit.cloud` address), `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` are set in the old repo's `.env.local` (checked 2026-12-23, values not read out). M0/M1 copies them into the new repo's `.env.local`; they are never committed. The code reads only those, so self-hosting later is a config change.
    How it works (agreed 2026-12-23):
    - **LiveKit** carries only media: voice, video, screen share and the active-speaker signal.
    - **Our server (Colyseus)** owns call state: ringing and call requests, availability status, knocking, call → meeting, personal/business, the Transcribing badge.
    - **Our server (HTTP)** issues LiveKit tokens and enforces the rules (Do not disturb, guests only where invited, locked rooms).
    - **Calls are their own objects** (changed from the old repo's one LiveKit room per place): each call gets its own LiveKit room; when a third person joins it stays the same room and becomes a meeting. A meeting held in a client's room is still linked to that client.
    - **Transcript:** each browser captions its own speaker (Chrome speech recognition) and sends it through our server.
    - **Ada:** the demo draws Ada's tile from the transcript; later Ada can join as a real LiveKit agent with better speech-to-text.
    - **Look:** call and meeting mockups are E1–E3 on the layout canvas.

## N. Connectors: Commonplace in Claude and ChatGPT (M12, decided 2026-12-27)

60. [x] **How do Claude and ChatGPT reach the office?**
    **Answer:** As a remote MCP server at the office server's `/mcp`, with no model of ours in between: the person's own Claude or ChatGPT reads the records and answers. Each person signs in for it through Supabase's OAuth 2.1 server (dynamic client registration, PKCE), on our consent page `/oauth/consent`. The token is an ordinary Supabase sign-in with a `client_id` claim, so row-level security applies as in the app. The server says where to sign in (RFC 9728, `/.well-known/oauth-protected-resource`).

61. [x] **What may a connector do?**
    **Answer:** What the person may, less: read clients, records, meetings, transcripts (only where `can_read_transcript`), documents and the brain; follow the live lines of a business meeting the person is in; propose changes; approve or reject **everyday** changes only. Never an important change, never anything an admin does (through a connector `my_role()` is never admin), and it cannot join a call. The rules are in the database (migration `20261227000000_connectors.sql`), so the token cannot do more by calling Supabase directly.

62. [x] **May it write as the person?**
    **Answer:** Yes, in the chat, marked "via Claude" (the name the connector registered with). Changes it proposes or decides are marked the same way in Approvals.

63. [x] **Who turns it on?**
    **Answer:** An admin, under Admin → Office settings; off by default. A demo office and guests never take connectors. Admins see each call a connector made (which tool, by whom, whether it was refused), never what was asked or answered; each person sees their own.

64. [x] **Which connectors?**
    **Answer:** Claude and ChatGPT. The consent page refuses any client whose return address is not theirs (`connectorReturnAllowed`; this computer too, in development). Gmail and other integrations are not part of this (Gmail's restricted scopes need a yearly security assessment).

## O. The way in for other teams (decided 2026-12-27 and 2026-12-28)

65. [x] **How does another team get an office?** Self-serve "Create your office" / trial offices that expire / request access, made by the owner.
    **Answer:** Request access. A team asks on `/contact` ("Request access for my team"), or from the page a signed-in person without an office lands on; the owner makes the office with `pnpm office:new "Name" owner@address --hosted` or with **Create office** on `/operator`, and that address becomes its owner on first sign-in. Why: the project is there to be tried and to keep the door open to customers, not to launch; every office costs AI tokens, LiveKit minutes and storage, and an office nobody vetted is a cost nobody watches.

66. [x] **How do people sign in?** Email link only / Google as well.
    **Answer:** Google and the email link, both through Supabase Auth. The Google app is published (anyone with a Google account can sign in, scopes `email profile` only), so the owner does not need testers' addresses. Signing in gives no office by itself: a person without an invitation lands on a page that says so and lets them ask for one, instead of a dead end.

67. [~] **Trial offices (7 days, then read-only, then deleted)?**
    **Answer:** Parked (2026-12-28). A trial needs mail (reminders, invitations), and mail needs a sending domain; the owner chose not to buy one for now. Revisit with a mail service (Resend's free plan was the pick) if teams start asking.

68. [x] **How does the owner see requests, offices and use of the site?**
    **Answer:** `/operator`, open only to the owner of the first office and linked from nowhere (the server checks every call). Requests and notes with Create office / Write back / Mark done; every team office with people, clients, meetings, AI used and last activity, with Delete by typing its name (never the first office; one with uploaded files names the Storage folders to remove first). Use of the site is counted, not tracked: visits per page, clicks on the site's buttons, demos started, sign-ins, requests and offices made, one number per day, page and label in `site_counts`, with no person, address or cookie.

69. [x] **Contact address?**
    **Answer:** `hello@dibyadebashish.com` (the owner's portfolio domain), forwarded to the owner's inbox through Cloudflare Email Routing. Receiving only; sending waits for Q67.
