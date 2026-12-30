# Commonplace roadmap

No deadline (Q6). We do one milestone at a time, in this order. Each milestone ends with
something you can try in the browser, and you approve it before the next one starts.
"Copy" lists what we bring over from the old repo at that step: only what the step needs,
and nothing before it's needed.

Status key: [ ] not started, [>] in progress, [x] done

---

## M0. New repo foundation [x] (2026-12-23)
**You can try:** two browsers walking around the office together.
- New repo: pnpm workspace, TypeScript strict, Turborepo, lint, Vitest, Playwright, CI.
- A short AGENTS.md and a CHANGELOG.md. This product page and roadmap move in too.
- **Copy:**
  - `packages/shared/src/{world,layouts,catalogue,sim}`
  - the scene parts of `apps/web/src/office` (architecture, furniture, lighting, camera, city)
  - `apps/web/public/assets/catalogue`, `blender-asset-pipeline/`, `/reference`
  - `apps/server/src/room` (Colyseus room with fixed-step movement)
- Temporary stand-in characters (simple capsules) until M2.
- The app frame from the layout decisions (Q52–Q58): Office | Workspace toggle; Office mode full-screen with bubbles; Workspace rail + sidebar + main + right panel (sections can be empty placeholders until their milestone). Mockups: https://claude.ai/artifact/LHFAESfMBXpqqC9e6MY24Q

## M1. Calls and chat [x] (2026-12-23)
**You can try:** walking up to someone and talking, calling someone from the list, a third person joining so the call becomes a meeting, knocking on a room, and chat.
- Availability status (Available / Busy / Do not disturb / In a meeting), call requests.
- Walk-up "Talk" and direct calls through LiveKit. Call → meeting when a third person joins.
- Video bubble above the avatar on the floor, video grid in rooms. Room setting: open / knock / locked.
- Chat: a channel per room, DMs, #office.
- **Copy:** `apps/server/src/calls` (tokens, sessions), `apps/web/src/calls` (LiveKit room, store).

## M2. Character trial [x] (2026-12-24)
**You can try:** four test characters side by side in the real office, plus a scored comparison.
- About 4 days. One character from each source: a paid modular kit, our own Blender build, a free/open pack, AI-generated 3D.
- Each is scored on: fits the `/reference` look, swappable parts, rig works with shared animations, face/mouth shapes, runs well with 15 people, licence, cost and time.
- **Outcome:** you pick the source. Any purchase is approved first.
- **Decided:** Stock characters and stock animations, optimised. 12 characters (7 women, 5 men) and 32 moves baked
  to 14.1 MB and 1.2 MB; 15 people cost about 6 fps over capsules. Details in `CHARACTER_TRIAL.md`.

## M3. Roles, sign-in and access [x] (2026-12-24)
**You can try:** "Try the demo" as Admin, Lead, Member or Guest and seeing what each can do.
- Roles in the database with row-level security; Lead assigned per client/project; private clients.
- Demo accounts with a role switcher; Supabase magic-link sign-in.
- **Copy:** `apps/server/src/auth`; the auth and RLS parts of `supabase/migrations`, rewritten as fresh, clean migrations.

## M4. Rooms are records [x] (2026-12-24)
**You can try:** giving Acme a room, seeing its wall screen and timeline, and approving a change as a Member vs as a Lead.
- Clients (status, contact, promises) → projects → tasks and milestones.
- Assigning a room to a client/project; wall screen with status + timeline; the room's chat linked to the client.
- Approval drawer with the Member / Lead / Admin rules.
- **Copy:** the records and approvals code (server + panels) and the Acme demo data as the seed.

## M5. Business meetings [x]
**You can try:** holding a meeting in the Acme room that touches Acme and Globex, and seeing each part land in its own room's timeline with proposals.
- Personal/business switch with the "Transcribing" badge; defaults by place.
- Chrome speech-to-text behind a switchable interface.
- After the meeting: summary, topic split, a proposal per topic; unclear topics go to the drawer.
- Transcript access rules (attendees, Lead, Admin).
- **Copy:** `apps/web/src/calls/captions`, the transcript code in `apps/server/src/calls`, and the meeting-extraction code.
- **Done 2026-12-24:** captions through a `SpeechSource` (Chrome's recognizer on your own published mic track); notes by the `LlmClient` (OpenAI-compatible, or the offline fixture without a key), checked against the records before saving; Meetings section; Unassigned topics in Approvals. Proof: `e2e/meetings.spec.ts`, `apps/server/src/access/meetings.test.ts`, `docs/rethink/screens/m5-*.png`.

## M6. The AI answers [x]
**You can try:** asking "What did we promise Acme?" and getting a cited answer, and "Who is Acme's CEO?" and getting "no record".
- One `LlmClient` with switchable providers; the offline fixture is kept.
- Hybrid search: keyword + embeddings (NVIDIA Nemotron for development, a fake one for tests).
- Ask panel using the fixed question pipeline, respecting access rules.
- **Copy:** `apps/server/src/{ask,retrieval,llm,embeddings,indexing}`, reworked to be provider-agnostic.
- **Done 2026-12-24:** `search_docs` (one line per record, row-level security) with Postgres full text + pgvector, merged by reciprocal rank; retrieval runs as the asker. Embeddings switchable: an offline hashed embedder by default, any OpenAI-compatible `/embeddings` (Nemotron included) via `EMBED_*` when a key exists. Ask dialog (top bar, Ada bar, Ctrl K). Proof: `e2e/ask.spec.ts`, `apps/server/src/access/ask.test.ts`, `docs/rethink/screens/m6-*.png`.

## M7. Company brain [x]
**You can try:** opening the Library room after a meeting and seeing new linked pages and the graph grow.
- Pages for clients, projects, people, decisions and topics; backlinks; a source on every line.
- The AI writes and updates pages; people edit; the AI never overwrites a person's edit.
- Fed by meetings, approved changes and room chat. Library room graph wall + Brain page.
- The brain becomes one more search source for the AI.
- New assets: Library room furniture and graph wall, in the `/reference` style.
- **Done 2026-12-24:** brain pages, lines with sources and `[[links]]` (row-level security per line), the brain writer (server) that never changes a person's line, room-chat decisions, Brain section (graph, pages, backlinks, edit/add), graph wall in the Library, brain lines in search. Proof: `e2e/brain.spec.ts`, `apps/server/src/access/brain.test.ts`, `docs/rethink/screens/m7-*.png`.
- **Not done, still open:** the writer is deterministic (it writes from records, not model-written prose; a model pass can come with M8's agent). No new GLB furniture: the graph wall is procedural (frame + screen) and replaces three tall bookcases; Library furniture through the Blender pipeline is left for M10. Uploads feed the brain in M8.

## M8. The AI coworker [x]
**You can try:** the AI avatar walking into a business meeting, then asking it for a follow-up email draft and a morning brief.
- AI avatar with a desk; you walk up to it to ask; it joins business meetings.
- An agent with tools (search_records, open_meeting, draft_email, propose_change, …); its record changes go to approval.
- Morning brief and reminders about due promises.
- Uploaded documents (upload, storage, text extraction) feed the brain.

## M9. Characters for real [x]
**You can try:** making your own character, then sitting, typing, holding a cup and using emotes.
- The chosen source from M2, with a character creator: body, skin, face, hair, outfit, colours, accessories.
- Interaction with objects: sitting properly, typing at desks, holding a cup, no sliding feet.
- Emotes (wave, thumbs up, laugh, clap) and varied idles.
- **Done 2026-12-24:** owner chose pick + recolour (2026-12-24): a Character dialog (account menu) with a turning live preview: one of the 12 stock bodies (it sets face, skin and hairstyle), top, trousers, shoes and hair recoloured by a shader that keeps the fabric shading (swatches or any colour), and glasses, a headset or a cap made procedurally and hung on the head bone. Looks sync to everyone and are kept in `people.look`. Click any desk or meeting chair (or E beside one) to walk up and sit: desk chairs type, meeting chairs sit, talking in a call while seated plays the seated talk; any move stands you up beside the chair. E at the tea point or café has a drink with a cup in the lifting hand. Emotes (wave, clap, laugh, nod, shrug, agree) from a menu or keys 1 to 6; seated, the ones with a seated move. People standing still now and then shift, look around or think. Walking speed still drives the walk rate, so feet do not slide. Screens: `screens/m9-*.png`.
- **Not done, still open:** there is no thumbs-up move in the baked set, so the sixth emote is "agree". Sitting down as a move, sofas and stools came after M11. One body (Lewis) is a single mesh and keeps its colours; ties and shirts under jackets keep theirs. Frame cost with the extra moves was not re-measured in a normal browser (headless Chrome renders in software).
- **Changed 2026-12-26 (owner):** the drink with a cup is gone, sitting and greeting are enough. Sitting down is a real move now: see After M11.

## M10. Layouts and themes [x]
**You can try:** switching the office between 2–3 layouts and applying a theme.
- 2–3 layout presets built from the furniture kit; themes for colours, materials and lighting.
- **Done 2026-12-24:** three layout presets for the four team floors, all from the existing kit: Team clusters (four-person benches, the old office), Focus (single desks with pedestals, 48 places) and Hybrid social (one row of benches per team, the other row casual tables, high tables and sofa corners on rugs). Rooms, kitchens, the library, reception and walls stay put, so records, doors and Ada keep their places. Three themes: Daylight (as before), Evening (low gold sun, warmer walls and floors) and Nordic (cool light, pale ash and light carpets); each sets the sun, fill, sky light, window shafts, floor finishes, wall colour and background. Admin → Office layout & theme; the change reaches everyone at once, stands seated people up, moves anyone left inside furniture to open floor, and is kept in `office_settings` for the next start. Every seat in every preset has a stand-up spot reachable from the entrance (tested). Screens: `screens/m10-*.png`.
- **Not done, still open:** no new furniture from the Blender pipeline (presets reuse the approved kit; Library GLBs stay as they are). Themes change colours and light, not materials or furniture finishes. One office-wide layout, not per-team; no layout editor (drag and drop). Frame cost of the Focus preset not measured on the owner's machine.

## M11. Demo polish [x]
**You can try:** the full demo script from start to finish, recorded.
- Demo script, seed data, performance pass, deployment (deployment needs your approval).
- **Done 2026-12-24:** `docs/rethink/DEMO.md`: a 14-step, two-person script (setup, what to point out, fallbacks). `pnpm demo:seed` adds last week's Acme and Globex check-in (transcript, topics, timeline lines) to the seed; tests seed without it. `pnpm demo:record` plays the script with two scripted people in headed Chrome and keeps a video per person (copies in the git-ignored `recordings/`). Performance: SMAA instead of the composer's 4x MSAA took the office from 42 to 60 fps (vsync) at DPR 1.5, and 15 people from 35 to 45 fps; numbers in DEMO.md. Owner's remarks (2026-12-24): the room door and the action buttons share one row (no overlap); a pulsing ring instead of a capsule while a body loads, and the loading screen waits for the bodies of everyone already in; sit-down and stand-up moves play between standing and seated; the hint line is gone; the Office | Workspace toggle no longer moves between modes; the rail has a brand mark, icons, groups and a red count in each item's corner (also on the bell and Messages); the account controls are compact icon buttons; people ease round to their heading and walking blends in and out instead of snapping. Screens: `screens/m11-*.png`.
- **Not done, still open:** the sit-down move plays in place, so the body does not slide from beside the chair into it. The video files are not in git (size; the characters’ licence). Quieter inner pages came after M11.

## After M11 [x]
- Quieter inner pages and a seat on every chair (2026-12-24).
- Two reviews, 46 findings fixed, an evaluation of the AI with 243 cases (2026-12-25): `REVIEW.md`, `PRODUCT_REVIEW.md`, `eval/README.md`.
- Real spoken meetings over LiveKit, a faster first visit, guests see only what is theirs, and a deployment list (2026-12-25): `DEPLOY.md`.
- No made-up reasons: a fault that such a meeting showed, with 22 new cases to measure it (2026-12-25): `eval/README.md`.
- The way in (2026-12-25): a front page, `/login`, and `/demo`, where each visitor gets an office of their own with a scripted meeting. Several offices share one database, kept apart. "Set up your office" sits in Workspace → Home, and a client's room is called after the client.
- Online (2026-12-25): https://commonplace-office.vercel.app. `DEPLOY.md` says how; `pnpm hosted deploy` puts up a new version.
- The repository is public and has no character files in it. A copy without them shows people as simple figures (2026-12-25).
- The owner's fixes (2026-12-26): people pull out a chair, sit and get up without going through anything, and type only at a desk; a meeting fills the screen; the brain's graph can be dragged and its pages are Markdown notes. `CHANGELOG.md` has the details.
- **Open:** a mail service, to invite others; speech to text better than Chrome's; pasting a transcript from another call tool (the next feature PRODUCT_REVIEW.md recommends). Parked by the owner: the open studio with islands and bridges.

## M12. Connectors: Claude and ChatGPT [x]
**You can try:** connect Claude to the office, ask it about a client, follow a meeting, propose a change.
- Decisions Q60–Q64. Remote MCP server at `/mcp` (`apps/server/src/connector/`), sign-in through Supabase's OAuth 2.1
  server and the consent page `/oauth/consent`, the rules in the database (`20261227000000_connectors.sql`), the admin's
  switch and list of calls under Admin → Office settings, "via Claude" in chat and Approvals.
- **Done 2026-12-27, on this computer:** 14 tools (11 read, 3 write). Tested over MCP with the SDK's own client
  (`connector.test.ts`) and by hand: the whole OAuth flow as Priya, through the consent page in Chrome.
- **Online 2026-12-27:** the server at `https://commonplace-office.fly.dev/mcp`, the hosted Supabase's OAuth server
  on (checked from outside: discovery, registration, the way to the consent page). Every office's switch is still off.
- **Not done, still open:** not yet tried from Claude and ChatGPT themselves. A connector cannot download a document's file, only its text. Nobody can yet see or disconnect their connected
  apps inside Commonplace (they do it in Claude or ChatGPT).


## After M12 [x]
- The product review's fixes (2026-12-27): meeting notes say what was agreed, not done; "Leave demo" asks first;
  plainer words. Every section and record has its own address; a phone gets a "use a computer" page with a way past it;
  `/contact` takes office requests, feedback and messages.
- An office for another team (2026-12-27): `pnpm office:new`; Google sign-in, `/privacy` and `/terms`, and a page for
  somebody signed in with no office (Q65, Q66). Online 2026-12-28.
- The operator's page `/operator` and counted site use (Q68); Under the hood rewritten for engineers and Security for
  protection only; one screen per section on a laptop or desktop (2026-12-28). Online the same day.
- **Open:** the contact address waits for Cloudflare Email Routing (Q69); invitations are still not sent (Q67); no CSV
  import of clients (Q18); the first load is heavy (the office and wall screens are each about 1 MB of script).

---

## Not copied from the old repo
- The old stock bake (3 characters): rebuilt in M2 as a 12-character, 32-move bake with compression.
- `docs/v2/`, benchmarks and eval runners: kept in the old repo for reference.
- Office life (check-in, auto-walk to desk), bookings, the company board, notes: re-add only if a milestone needs them.
- The old phase/gate process.
