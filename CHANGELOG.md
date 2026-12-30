# Changelog

## Steadier: chat, faults, tests, tools (2026-12-31)

- **A room's chat goes with its client:** when a room is given to somebody else, what was written there stays with the client it was written for, and is back when the room is. What was written while the room was nobody's stays for all. Messages from before a room's present client are hidden, not deleted (whose they were was never kept). Migration `20261231000000`; open pages let go of the old messages too.
- **What broke, on /operator:** faults in the page and in the server are counted per day like visits: what kind and on which page, never who or a record's words. Migration `20261231010000`.
- **`/health` says how the database is, `/ready` is 503 without it.** `.github/workflows/watch.yml` asks for `/ready` and the page every half hour; when it fails, GitHub emails the owner.
- **Without a graphics card the office is drawn plainly** (`office/graphics.ts`): no shadows, effects, reflections or street, fewer pixels and frames. A second person used to wait over a minute, now about 13 s. With a graphics card nothing changes.
- **Notices** last their six seconds of a page that runs: on a slow computer one could be over before it was ever seen.
- **Browser tests on GitHub** run in four parts side by side and name each test as it ends; in one part, drawn in full, they never finished within 45 minutes.
- **The seed removes uploaded files** that the browser tests leave, which made a later `pnpm test` fail.
- **Tools:** pnpm 12.31, Vitest 4.1, and fixed versions of semver, minimatch and esbuild. `pnpm audit` finds nothing.

## Visits in Vercel Web Analytics (2026-12-30)

- **`@vercel/analytics`** counts visits to each page in the published build (`entry/SiteAnalytics.tsx`), beside the operator's own counts. It is given only the page's name: `/office/clients/<id>` is "/office", nothing after `?` or `#` (sign-in links, consent requests), and `/operator` is left out. No cookies. /privacy says so. It has to be turned on once in the Vercel project, under Analytics.
- A page opened with a slash at the end ("/pricing/") no longer counts as "/not-found" before it goes to "/pricing".

## The pals move (2026-12-28)

- **The soft logo everywhere:** the site, the workspace rail and the tab icon use the kit's soft pals (`public/pals/`); the animations end exactly on it (`pals/Pal.tsx` lays each one over the still logo by its frame).
- **Where they move:** the front page's logo bumps in, then every 20 seconds takes a turn (peekaboo, sneeze, dance; not with reduced motion or a hidden tab); any logo sneezes when clicked; round and round on the office's loading screen; peekaboo on the sign-in page; size swap while Ada works on an answer or a document is read; nap where approvals or a chat is empty and nobody else is in; a dance when a note to the developer is sent or a document is in the brain; a meltdown when the office did not load or the connection is lost.
- **No such page:** an unknown address now says so ("There is no page here", not indexed) instead of quietly showing the front page; "/pricing/" goes to "/pricing", and every unknown address counts as one "/not-found" visit.
- **Loading screen, smoother:** the pals are a sheet of 85 frames (`pnpm pals:sheet`, 177 kB) stepped through by the compositor, so building the office no longer makes them stutter; centred; the screen stays for at least one loop (3.4 s), then fades over 0.6 s while the office's buttons fade in.
- **Sign-in:** one logo, the header's, peeking out, instead of a second one under it.
- **Security and Under the hood flow on:** no screen per section there any more (they looked empty); the front page keeps its screens.
- **Leaving the demo:** "Leave?" opens in a box under the button instead of inside the top bar, which squeezed the name onto two lines and cut the role badge; the name, role and status no longer shrink.
- **Shared links:** the picture a link shows (`share.jpg`) has the pals and the current menu.
- **README:** all eight pals looping at the top (dark-mode versions for GitHub's dark theme), fresh pictures of the office, a client, Ask and the brain (`docs/readme/`), and the whole repository: architecture with a diagram, layout, the AI's numbers, running it, settings, every command, tests, art and people, deployment and the documents.
- **README, one pal at a time:** the eight animations are one picture now (`docs/readme/pals-reel.svg`, and one for the dark theme): each plays in turn, back to the still logo for a second between them, round in 55 s.
- **Contact:** the form no longer covers the end of the intro on the centred page.

## Lighter office, steady tests, decisions written down (2026-12-28)

- **The office loads LiveKit only when a call connects:** its script goes from 419 kB to 254 kB (compressed); the call library (171 kB) comes with the first call.
- **Furniture a third of the size:** `pnpm models:squeeze` turns the pipeline's 258 .glb files (18 MB) into compressed .gltf copies in `assets/models/office` (6.3 MB) that share 21 photos instead of carrying them 196 times. Same look on side-by-side screenshots; a test fails when a copy is behind its .glb. The shared photos are cached for a year, the other models revalidate for a week.
- **People a fifth lighter:** `pnpm people:webp` (and the bake, and `pnpm hosted page`) keeps the bodies' photos as WebP at the same 1024 pixels: 16.1 MB to 12.7 MB. The bodies are not in git, so it runs where the deploy runs; the originals stay in `apps/web/.people-originals/`. Adds `sharp` as a dev package of the web app.
- **Loading screen:** the site's warm paper instead of grey, and the office's buttons and tabs wait until it has gone.
- **Tests:** the check that outsiders read nothing now covers `visitor_notes` and `site_counts`; the meetings test waits until both people see the call as business before speaking (a line said earlier was dropped, which made it flaky).
- **Docs:** QUESTIONNAIRE section O (Q65 to Q69: requests instead of self-serve offices, Google sign-in, trials parked, the operator's page, the contact address) and ROADMAP "After M12".

## The operator's page (2026-12-28)

- **`/operator`**, for the owner of the first office only: the requests, feedback and messages sent from the site (Create office, Write back, Mark done); every team office with its owner, people, clients, meetings, AI used and when it was last active (Delete, by typing its name; never the first office; one with uploaded files names the folders to delete in Supabase first); and how the site is used.
- **Counted, not tracked:** page visits, clicks on the site's buttons, demos started, sign-ins (by Google or email), office requests and offices made, as one number per day, page and label in `site_counts`. No person, no address, no cookie.
- **Under the hood, rewritten** for engineers, as rows of words beside a picture: the five parts, one meeting end to end in seven steps, six decisions with what each cost (each with a picture: the real row-level rule, a proposal, a cited answer, a step on the 20 Hz server, the speech numbers, offices in one database), the measured results, the connector's tools and the stack.
- On a laptop or desktop each section of both pages, and each feature on the front page, is one screen tall with its content in the middle; taller ones grow, phones keep the plain flow. Pricing and Get in touch sit in the middle of the window and fit it down to 720 pixels high.
- **Security, rewritten** in the same rows: a table of who can do what (admin, member, guest, a connected Claude or ChatGPT), how each protection is enforced, and what it does not have yet. Where data goes and is kept is on /privacy, which is unchanged.

## Signing in with no office yet (2026-12-28)

- **Continue with Google** on the sign-in page, once Google is turned on at Supabase (`pnpm hosted addresses` does it from `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env.hosted.local`). Google says who you are, so no email has to be sent.
- **Signed in, with no office:** instead of "not invited", a page that offers the demo, asks the developer for an office under the address you signed in with, and shows on your return what became of the request. `pnpm office:new` answers it.
- **`/privacy` and `/terms`**, linked from the footer and the sign-in page, and `hello@dibyadebashish.com` on the contact page.

## An office for another team (2026-12-28)

- **`pnpm office:new "<name>" <owner email> [--hosted]`** makes an empty office for a team that asked for one and invites its owner, who lands in it as its admin with the first sign-in. It will not place somebody already in an office, or make two offices of one name. Strangers still cannot make offices themselves (DEPLOY.md).

## For people trying it (2026-12-28)

- **Get in touch.** A new page, `/contact`: request access for your team, give feedback on the demo, or write to the developer. It is kept in the database (`visitor_notes`, which only the server writes and nobody reads through the API), five at most per visitor every 15 minutes, with a field only robots fill in. The front page, Pricing, sign-in, the demo's Things to try and the footer link to it.
- **What is open is in the address.** `/office/clients/<id>`, `/office/meetings/<id>`, `/office/brain/<id>`, `/office/admin/<page>` and the other sections: Back and Forward follow them, a reload stays, and a link opened while signed out comes back to it after signing in. Switching person in the demo starts at the office.
- **On a phone** the demo and the office first say they are made for a computer, with the link to send to one; the front page and the other pages work as they are, and "Open it here anyway" lets you in.

## Product review fixes (2026-12-28)

- **The Pals logo replaces the "C" tile:** the tab icon (`pals-favicon.svg`), the Workspace rail (`pals-mark-on-dark.svg`, no oak square) and the wordmark on the site pages (`pals-mark.svg`), with "Commonplace" beside it as before.
- **Nothing reads as done while it waits.** Meeting notes say what was agreed ("agreed to move training to 27 January"), and every list of recent meetings (My day, Ada, the connectors) says how many of a meeting's changes still wait for approval.
- **Leaving the demo is asked about first.** In a visitor's copy the sign-out button is "Leave demo", and it says the office and what you did in it are gone once you leave.
- **Notes need Chrome, and the call says so.** In a business call in another browser: "Your words are not written down here: use Chrome". The front page's notes point says Chrome too.
- **Things to try** ticks a step only once the ones before it are done.
- **Plainer words:** "notes by the AI note-taker" instead of the model's id; "Searched promises overdue, for Acme Co: none found" instead of "Looked up: … (0)"; "3 of the team here"; a room's door says "Nobody in its call yet" instead of "Empty"; a new record's summary leaves out its usual status ("New promise: Send Alex the plan (due 18 Jan)").

## Polish · People, moves and one front page (2026-12-27)

- **A new person, Eric** (Renderpeople's free scan, rigged on the same skeleton): 13 bodies, 7 women and 6 men. He wears a suit and waistcoat and cannot be recoloured (one mesh).
- **Waving** raises the arm, waves and lowers it, played once (a stock "Standing Greeting" move, 3.7 s); before, a half-second loop. Sitting, the hand goes up from the table into the same wave and back down onto it.
- **Clapping**: the hands now meet (they stopped 8 cm apart); the arms are closed in as the clip plays.
- **No accessories.** Glasses, headset and cap are gone from the character creator; a look saved with one loads without it.
- **One front page, for the people who buy it.** Features is a part of the front page now; Pricing and Security stay pages of their own. How it is built (the parts, the decisions, the connectors and the full test results) moved to a new page, Under the hood (`/engineering`); the front page keeps one line of it, how often the AI was right, with a link. The old `/features`, `/how-it-works` and `/#how-it-works` addresses lead to the new places.
- **Features shows what it says.** Each group sits beside what it looks like: two new pictures the app took of itself (a team's desks, Ada at the reception) and cards drawn like the app (a call's notes, a client's record, the pages' graph), on a warm background of its own. A new group, In Claude and ChatGPT, shows a conversation that asks about a client and writes to the team. The memory group shows the app’s own brain graph on a small example: drag a page and its links follow and settle, point at one to see its links, click it or a source of Ada’s answer to pick it. The meeting-room picture under Calls is gone; Ada's badge on the front page is darker, so its white text reads (4.5:1).
- The README says what the product does, and where Eric and the moves come from.

## M12 · Commonplace in Claude and ChatGPT (2026-12-27)

- **Connectors.** Claude or ChatGPT can work in the office as the person who connects them: search, a client's overview, meetings, transcripts, the live lines of a business meeting they are in, documents, brain pages and who is in the office; propose changes, approve or reject everyday ones, and write in the chat. A remote MCP server at `/mcp` (`@modelcontextprotocol/sdk`); no model of ours in between.
- **Signing in for them** goes through Supabase's OAuth 2.1 server. A new page, `/oauth/consent`, says what the app may do and asks to allow or deny it. Only Claude's and ChatGPT's return addresses are accepted.
- **Held in the database.** Through a connector nobody is an admin and nobody approves an important change, and an office takes none until an admin turns them on (Admin → Office settings, which also lists every call a connector made). A demo office and guests never do.
- What a connector wrote or decided says so: "via Claude" in the chat and on the change in Approvals.
- The Security page says where a connector's reads go. Decisions Q60–Q64; online since 27 December (`DEPLOY.md`); each office's switch starts off.

## After M11 · Sitting, greeting, a meeting that fills the screen, a brain you can drag (2026-12-26)

- **Sitting down.** People pull the chair out, step in front of it, sit, and roll or slide up to the table; getting up goes the same way back and puts the chair in its place. Before, they went through the table. Hands lie on the table top, or on the keyboard. `pnpm test:seats` holds all 12 characters against the furniture on 60 kinds of place: no hand, arm or body goes through a table.
- People type only at a desk with a keyboard, and never in a call. Five single desks had no keyboard and got one.
- **Greeting.** Whoever sits waves sitting. Before, it was a fist pump.
- The drink with a cup is gone, with its button at the kitchens. Stools there can be sat on like any other.
- People keep out of each other's way: nobody walks through somebody who is getting onto a chair, and two who meet pass each other instead of getting stuck. Ada sits down and gets up like everybody else, on a free chair.
- **Meetings.** "Full screen" makes the faces as large as fit, over the whole screen. Beside them: the transcript, the room's chat, or the client's record. Escape leads back to the office. In Workspace the meeting is a page. The faces beside the 3D office can be folded away.
- **The brain.** The graph moves: drag a page and the linked ones follow, scroll to come closer, point at a page to see its links, click to open it (`react-force-graph-2d`). A page is a Markdown note (`react-markdown`), with the pages around it as a small graph beside it. "Markdown" shows it as the file it is, "Download" saves it, and Obsidian opens it with its links.
- **Hair.** A grey rim showed round every person's head, on light floors and behind glass: the nearly clear edges of the hair counted as solid for the shading. They no longer do.
- **The flat pictures in the office** (mugs, kettles, bean bags, signs: crops of the reference boards). The board's shadow under ten of them is gone, and so is the board's label under the keycard reader (`blender-asset-pipeline/data/sprites.toml`, `soft_shadows`; the other 154 pictures are unchanged). The kettles no longer stand in the microwaves, the paper towels no longer float over a bin, the magazines and the water bottles stand clear of the plants, and the directory panel comes out from behind the entrance wall. Its writing, the booking tablet's and the defibrillator's read the right way round. The napkin holder and the paper reams are gone: their crops lost the white paper itself.
- The clock and the café's menu board hang flat on the kitchen wall, and the first-aid kit is clear of the wall's corner. The coat stand and the umbrella stand lost the board's white between their hooks, feet and umbrellas (`open_holes`, and `dark` for dark things).
- **Plants outside** are models now (CC0, from tevy.dev, `public/assets/plants`): ginkgos on the pavements, in the parks and in the window-side beds, hydrangeas in the beds, a clipped box hedge in each planter and along the beds' street side. Only near the office: farther trees keep their simple crowns. 1.7 MB; the textures are decoded by three's own transcoder, served from this site.
- **Cars near the office** are models too (CC0, from tevy.dev, `public/assets/cars`): a hatchback, an SUV, a classic coupe, a muscle car, a delivery van, a pickup and a taxi, in the city's own car colours, the traffic's wheels turning. Only cars on the screen are drawn, with tinted glass and plain paint: the files' see-through glass made three render the scene twice. 1.8 MB; the office keeps its 60 frames a second.
- **The demo office has colleagues**: Lena, Omar, Ines and Kofi, run by the server like Ada. They work at desks in the teams' area, take a break on a sofa or at the café now and then, and come back. Their seats count as taken, and everybody walks round them. A "Demo" badge on the name; they are nobody's record, can't be called, and a team's own office has none (`room/extras.ts`).
- **The front page moves.** Its office is live on top of its picture once the page is up: Theo and Priya talk in the Acme room, and somebody walks down the corridor and back; click somebody and they wave back. Only that part of the office loads, with two people's bodies (about 6 MB, after the page); it stops when scrolled away, and on narrow screens, with less motion asked for or saving data, the picture stays.
- **The site has pages**: Features, How it works, Pricing and Security, in the header of every page. The front page says what the product does; how it is built and how often its AI is right moved to How it works. Pricing: free while in early access, by invitation. Security says where data, calls and speech go, Chrome's speech recognition included.
- **One of each person.** Coming into the office in a second tab or browser closes the first, which says so and offers to take over again; before, the same person walked about twice.
- The site's pictures were taken again, with the new trees, hedges and cars.
- **Stress test fixes.** A chat message of up to 2,000 letters in Hindi, Chinese or any script of three bytes a letter no longer cuts its writer off (the socket's limit was the library's 4 KB). Somebody arriving no longer makes every browser in the office reload when the brain did not change. A request the server cannot read is answered with a line of JSON, not Express's page.
- **No more running.** Shift no longer makes you jog: everybody walks, at one pace, in the office and in its tests.
- The speaker bar under the meeting room's screen lies square on its cabinet, not across it.
- **People walk past** on the pavements round the office: nine of them, each way on its own line, drawn alike in every browser.
- A page that was open before this version asks to be reloaded.

## Online, and for everybody who copies the project (2026-12-25)

- The office is online: the page at Vercel, the server at Fly, the database at Supabase (`docs/rethink/DEPLOY.md`). `pnpm hosted deploy` is meant to put up a new version in one go: database, server, page.
- One folder and one branch, `main`, in a public repository. The character files are not in it, because their licence forbids handing them out.
- Without those files, people are simple figures in the colours they chose, who walk, sit and wave. Before, the office never finished loading in a fresh copy. The same figure steps in when a character's file does not arrive.
- `pnpm db:start` writes the database's address and keys into `.env.local`, so a fresh copy needs four commands and no copying by hand.
- GitHub runs the browser tests with a database, so none of them is skipped there. Known to fail there still: the tests that wait for the 3D office, which takes over a minute to open on a computer without a graphics card.

## After M11 · The way in (2026-12-25)

- "Set up your office" is in Workspace → Home, above the chat, not over the 3D view.
- One database holds several offices: the team's own, and a private copy of the demo office for each visitor (`apps/server/src/demo`). People, records, rooms, chat, files, search, the brain, notes and AI use of one are closed to the others: checked for every table and every function, and by breaking 25 of the rules on purpose (`pnpm test:rules`). Each office has a room and a layout of its own.
- Theo and Priya hold a scripted meeting with whoever tries the demo alone (`apps/server/src/demo/cast.ts`): about a minute on Acme and Initech, with a question for the visitor. The notes and the proposals that follow are the real ones. Whoever plays one of them, a friend or the visitor, takes that one's place.
- The front page follows one sentence of a meeting to the changed record, shows all 313 checks of the last evaluation with the 7 that failed, and draws how the parts fit together. `/login` and `/demo` have the same look. All three work on a phone, and the front page is 350 KB.
- The pictures of the office on these pages are taken by the app itself (`apps/web/scripts/pictures.mjs`), cut out of their background. `VITE_SITE_URL` gives a shared link its picture.
- Pages have addresses: `/` (front page), `/demo`, `/login` and `/office`. A visitor starts a demo at `/demo` without an account, sees the office as any of its four people, and can send a friend a link into it.
- What is said in a business call shows as subtitles. The notice that the notes are saved leads to the approvals, and one says that they are being written. Leaving for another person's view frees your chair at once.
- The offline note-taker no longer takes a question for a decision: it waits for a yes.
- A proposed change quotes the line that names its new date, and a question together with its answer. Before, it could show only "Agreed".
- Reading stays quick with 30 copies open: 47 ms for a round of 14 queries, where it took 1,073. What you may see is worked out once for a query.
- A database on another machine is only spoken to encrypted. Admins could always see their own team's uploads; now a test says so.
- The way onto the internet was rehearsed against a second, empty Supabase project. `pnpm hosted` checks the values without showing them, adds the tables, hands the settings to Fly and builds the page for Vercel. `pnpm hosted setup` is the owner's part in one go: three sign-ins, a project at Supabase, its values, and the settings for Fly. `docs/rethink/DEPLOY.md` has the steps.
- A room given to a client is called after it. Before, every new office had an "Acme room"; now it is a "Client room" until somebody gets it. A meeting held there earlier keeps the room's own name.
- The front page's styles stay on the front page. They had reached into the office and broken the form for a new client and the rows of milestones.
- In a meeting, notices sit beside the faces instead of over them. The message that a demo has closed has proper buttons.

## After M11 · Real meetings, a quicker first visit (2026-12-25)

- Meetings were held for real: three people with spoken microphones, over LiveKit, with Chrome's captions and the live model (`docs/rethink/REVIEW.md` R27 to R34). `pnpm test:spoken` repeats one in two minutes, from joining to the changed record, and passes.
- Why something changed: Ask, Ada and the summaries give a reason only when a record does, and otherwise say that the records do not say why. Before, 10 of 96 answers made one up. Notes keep the reasons people give, and write names instead of guessing "he" or "she".
- Captions: each utterance is heard by itself, so 22% of the words are wrong or lost instead of 38%. The last words before leaving count. What one person says in a row is one caption.
- The evaluation has 265 cases, 22 of them about reasons.
- Notes: the note-taker knows that speech recognition mishears, whose room it was, and the calendar. From speech, 27 of 29 record changes were found (before: 18); from the exact words, all.
- Guests see only Home, and read nothing of a meeting. Its page says who was there as a guest and offers Ada's follow-up.
- First visit: the sign-in card after 0.4 s instead of 0.9 s, the office 5.3 s later instead of 7.0 s (20 Mbit/s). The build is 39 MB instead of 88.
- Business calls say that Chrome sends the sound to an online service.
- Your look no longer changes on every visit. A camera or microphone that stops says so. A page that finds the server restarting waits for it.
- `docs/rethink/DEPLOY.md`: what it takes to put the office on the internet. `pnpm build` never reuses an old build.

## After M11 · Independent review and fixes (2026-12-25)

- Engineering review with 46 findings: `docs/rethink/REVIEW.md`. Product review: `docs/rethink/PRODUCT_REVIEW.md`.
- Inviting people works (it never had), people can be removed, and clients can be added, renamed and removed.
- Private clients, guests and removed people: many leaks closed, each with a test.
- Meetings and chat survive a restart, and the page rejoins by itself.
- AI: asks which record is meant, answers about the past and about waiting changes, complete lists, usage page, daily limits, and an evaluation of 243 cases (`docs/rethink/eval/README.md`).
- My day: what to do first, tasks to tick off, Ada's drafts kept. The walking instructions are gone from the office.

## After M11 · Quieter pages, a seat on every chair (2026-12-24)

- Workspace pages: the members list shows only beside Home, the fake "Details" tab and the "Not in a call" box are gone, room rows show a dot and reveal Join on hover, and only client, project, unread or open room channels are listed.
- Client and admin tables: drop-downs and dates read as plain text until you point at or tab into the row.
- Every chair, stool, armchair and sofa in every layout can be sat on (270 seats in Team clusters, up from about 200). Sofas seat two or three, stools raise the body, and you stand up from a sofa forwards.
- Three chairs could not be reached, so they moved: the huddle rooms' fourth chair, the town hall rows (now 1.25 m apart) and the window-corner lounge (0.5 m off the wall). A test now checks that every seat in every layout can be reached.
- At the tea point, E offers a drink before a nearby stool.

## M11 · Demo polish (2026-12-24)
- Demo script (docs/rethink/DEMO.md), `pnpm demo:seed` (adds a past meeting) and `pnpm demo:record` (a recorded two-person run).
- Performance: SMAA instead of 4x MSAA: 42 to 60 fps in the office, 35 to 45 fps with 15 people.
- No capsules: a loading ring while a body loads; the loading screen waits for the people already in.
- Sit-down and stand-up moves; people turn smoothly; walking blends in and out.
- Office overlay: the door and actions share one row; the hint line is removed; the mode toggle stays put.
- Workspace rail: brand mark, icons, groups, red corner badges; compact account controls; an SVG bell.

## M10 · Layouts and themes (2026-12-24)
- Three layout presets for the team floors: Team clusters, Focus (single desks), Hybrid social (half benches, half lounges and high tables). Rooms and walls do not move.
- Three themes: Daylight, Evening, Nordic (sun, fill, sky light, window shafts, floor finishes, walls, background).
- Admin → Office layout & theme: applies to everyone at once; seated people stand up, anyone inside new furniture steps to open floor. Kept in office_settings.
- Protocol 8: office layout and theme in the room state; office_set message (admins only). Migration: office_settings.
- Seats: every stand-up spot must be reachable from the entrance (walk map flood fill).

## M9 · Characters for real (2026-12-24)
- Character dialog: pick one of 12 bodies, recolour top, trousers, shoes and hair, wear glasses, a headset or a cap; live turning preview with emote tries. Looks sync and are saved (people.look).
- Sit at any desk (typing) or meeting chair by clicking it or pressing E; moving stands you up. A drink with a cup at the tea point and café (E).
- Emotes: wave, clap, laugh, nod, shrug, agree (menu or keys 1 to 6), with seated versions where the moves exist. Idle variations for people standing still.
- Protocol 7: player action, seat, emote and look; sit, stand, drink, emote and look messages. Migration: people.look.

## M8 · The AI coworker (2026-12-24)
- Ada (AI), the coworker: a desk by the reception, walks into business meetings in rooms and back, click to chat.
- Agent with tools (search records, client context, meetings, my day, propose change) run as the person asking; Zod-checked steps; cited replies; drafts you copy and send yourself; record changes always wait for approval (source ai).
- Offline Ada (fixture) for the demo and tests: brief, follow-up drafts, proposals, questions.
- My day: morning brief, my tasks, promises coming due, documents. A reminder about promises due within a week when you arrive.
- Documents: PDF (unpdf), Word .docx (mammoth), text and Markdown, uploaded to a private Storage bucket; the text becomes brain pages and search sources.
- Routes: POST /agent, GET /brief, POST /documents. New migrations: coworker (AI proposals, documents, storage bucket), grants (no anonymous execute on M5 to M8 functions).
- New dependencies: unpdf, mammoth (server). Supabase Storage enabled locally.

## M7 · Company brain (2026-12-24)
- A Brain section: a page for every client, project, person, approved important decision and meeting topic,
  with [[links]] between them, backlinks ("Linked from") and a graph. Every line shows its source (record,
  timeline, meeting, approved change, room chat), and a source opens its client.
- The AI side is the brain writer on the server: it keeps its lines in step with the records after every change,
  meeting and room note. People edit or add lines (members and admins); an edited line is marked "edited by"
  and the writer never changes it again.
- Room chat feeds the brain only with decisions and notes ("Decision: …", "we agreed …", "note: …") said in a room
  that belongs to a client.
- What you see follows the records: a line about a private client never shows on a page to someone who may not
  see that client; guests see no brain.
- The Library has the graph on a wall (where three bookcases stood); click it to open the Brain.
- Asking the office also searches what people wrote in the brain and the noted room chat.
- Not yet: model-written prose for pages (the writer is deterministic), new Library furniture models, uploads.

## M6 · The AI answers (2026-12-24)
- Ask the office from the top bar, the Ada bar in the office, or Ctrl K. "What did we promise Acme?" gets an
  answer with numbered sources; each source opens its client. "Who is Acme's CEO?" gets "I don't have a record
  of that." (Globex has a CEO on record; Acme's contact is its operations manager.)
- One fixed pipeline: keep a search index of the records in step (one plain line per client, project, milestone,
  task, promise, timeline entry and placed meeting topic), find lines by keyword and by meaning (pgvector),
  answer only from them, and drop any claim citing something that was not retrieved.
- Retrieval runs as the person asking, so row-level security applies: members get nothing from private
  clients they are not on, guests nothing at all.
- Embeddings are switchable: an offline embedder by default (no key, deterministic), or any OpenAI-compatible
  `/embeddings` endpoint, NVIDIA Nemotron included, through `EMBED_*` in `.env.local`.
- The model answers when `LLM_*` is set; tests always use the offline answerer (`/health` says which), and
  questions are never logged.

## M5 · Business meetings (2026-12-24)
- Business calls show a "Transcribing" badge and live captions. Each person captions their own speech
  (Chrome's speech recognition listening to their own published microphone); other browsers still call,
  uncaptioned, and say so. Personal calls are never captioned. Calls in client and project rooms start business.
- When a business call ends, the server writes the meeting: a summary, one topic per client it touched, and a
  proposed change per thing agreed (task done or blocked, a new task, a promise, a moved date). Proposals are
  checked against the records first: unknown clients, records of another client, deletions and bad dates are
  dropped. Parts that belong to no client are kept as unplaced topics.
- Each placed topic writes its client's timeline ("Meeting: …"); its changes wait in Approvals marked "from meeting".
- Meetings section: summary, topics with their proposals (approve in place), and the transcript. Who reads
  what: the summary, anyone who may see a client it touched; the full transcript, attendees, that client's
  Lead and admins.
- Approvals · Unassigned topics: any member places an unplaced topic on a client they may see; its changes then wait.
- AI: one `LlmClient` (OpenAI-compatible Chat Completions or Responses, set by `LLM_*` in `.env.local`). Every
  answer is validated, retried once, then falls back to the offline note-taker, which also runs when no key is
  set. Transcripts and prompts are never logged.

## M4 · Rooms are records (2026-12-24)
- Records: clients (status, a contact, promises) → projects → milestones and tasks, in the database with
  row-level security (what you read follows the clients you may see).
- Every change is a proposed change. Everyday ones (task status, owner, notes, new tasks, promises) are
  approved by anyone on the team; dates, milestones, client status and deletions by the Lead or an admin.
  If you may approve your own change it saves at once; otherwise it waits. A change whose record moved on
  since it was proposed is not applied ("out of date"). Approved changes write the client's timeline.
- Workspace: the client page (status, contact, room, records you change in place, changes waiting, timeline,
  what you can do) and Approvals (Needs me, Waiting on others, History) with a badge on the rail.
- Rooms: an admin gives a room to a client or project (Admin · Rooms for clients). Its wall TV shows the
  record: status, next milestone, open tasks, promises and the latest timeline; click it to open the record.
  People who may not see the record see "Private to the team". The room's chat links to its client.
- Everyone's views and wall screens follow a change at once (the office room relays "records changed").
- Demo office: Acme (Website relaunch), Globex (private, Data migration), Initech (Onboarding) with tasks,
  milestones, promises, history, the Acme and project rooms assigned, and two changes waiting.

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
- 12 stock characters and 32 stock moves, baked and compressed (see docs/rethink/CHARACTER_TRIAL.md).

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
