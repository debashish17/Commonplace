# Demo script

About 13 minutes, two people at two laptops (or two Chrome windows side by side). It shows the
office as a place (walk, sit, call), the CRM side (records, approvals), meetings that write the
records, the company brain, Ada the AI coworker, characters and the office's layouts and themes.

**Alone, in three minutes:** open `/demo` and walk in as Maya. Theo calls you into a meeting that takes about a minute
and ends with a question for you; type your answer, leave, approve what the AI proposes, and ask why it changed. "Try
this" in the corner lists the rest, and lets you see the same office as Theo, Priya or Sam. Nothing below is needed for it
but steps 1 and 3.

## Before the demo

1. Start Docker, then the local database: `pnpm db:start` (first time: `pnpm db:reset`).
2. Seed the demo with history: `pnpm demo:seed` (4 people, 3 clients with projects, tasks,
   promises, 2 waiting changes, last week's Acme and Globex check-in). Run it again to start over.
3. Start the app: `pnpm dev`. The server rebuilds the brain when it starts, so seed first.
   - With `LLM_PROVIDER` unset (or `fixture`) everything runs offline with the deterministic
     extractor and Ada. With a key in `.env.local`, Ada and the meeting notes use the real model.
   - Calls need LiveKit (`LIVEKIT_*` in `.env.local`); captions need Chrome, a microphone each and the
     internet. Use headphones, or two rooms: a laptop that hears the other one writes its words down too.
4. Open `http://localhost:5173/login` in two Chrome windows. In the first pick **Maya Patel** (admin),
   in the second **Theo Grant** (Lead of Acme) under "Try the demo".
5. Check: `http://localhost:2567/health` says `ok`.

## The script

| # | Who | Do | Point out |
|---|---|---|---|
| 1 | Maya | Walk with WASD or click the floor; scroll to zoom. Walk past the team desks into the Acme room, press **Join Acme room**, then click a chair at the table to sit. | One shared office; the camera follows you; everyone sees you walk. |
| 2 | Theo | Walk to the Acme room door and **Knock**; Maya clicks **Let in**. Watch Ada get up from her desk and walk in. | An occupied room asks before you enter. A call in a client room is a business meeting from the start; Ada attends business meetings. Elsewhere, click a person (or the Members list) to call them; those calls start personal. |
| 3 | Both | Talk in whole sentences: "The checkout redirect is done now", "Let us move Go-live to 12 Feb, Acme's campaign starts that week", then Globex: "Mapping the legacy fields is finished". Wait for the last caption, then **Leave**. Before that, press **Full screen** once: large faces, with the transcript, the chat and Acme's record beside them; Escape leads back. | Captions show for everyone in the call, a second or two after the words. They are not perfect, and the notes allow for that. On leaving: "Meeting notes saved: topics, proposed changes". |
| 4 | Maya | Workspace → **Meetings**: open the meeting just held, then last week's check-in. | A topic per client, proposals per topic, the transcript for attendees only. |
| 5 | Theo | Workspace → **Approvals**: "Move Go-live to 2027-02-12" shows the old and the new date and what was said. **Edit first** if a word was misheard, then approve. Then **Clients → Acme Co**. | AI never writes records; the Lead approves. The timeline shows the meeting and the change. |
| 6 | Theo | Press **Ctrl K** and ask "What's going on with Acme?", then "Why did Acme's go-live move?" | Answers cite records. The reason is there because somebody said it; where nobody did, the answer says that the records do not say why. Ask about something unknown and it says it has no record. |
| 7 | Maya | Workspace → **Brain**: drag a page of the graph, click Acme Co, follow a [[link]], switch to **Markdown**. Then walk to the Library: the same graph is on the wall. | The brain is written from records, meetings and approved decisions; every line has a source. |
| 8 | Theo | Workspace → **My day**: what to do first, the brief, promises due. Tick a task off. **Ask Ada for a follow-up draft**, then Copy. | Ada works as the person asking, cites sources, and drafts for you to send yourself. Drafts are kept. |
| 9 | Theo | In the Ada dialog: "Mark the checkout redirect done for Acme". | Ada proposes the change; it waits in Approvals. |
| 10 | Maya | Upload a PDF or Word file under My day → Documents. Ask Ada about it. | Documents feed the brain and Ada's search. |
| 11 | Maya | Account menu → **Character**: pick a body, colours and glasses; Save. | Everyone sees the new look; it is kept. |
| 12 | Theo | Click a desk chair: Theo pulls it out, sits down and types. Press 1 to wave, E to get up. | Everyone sees it. Nobody goes through the chair or the desk. |
| 13 | Maya | Workspace → Admin → **Office layout & theme**: choose Focus, then Evening. Switch to the office tab. | One click refurnishes the team floors for everyone; rooms and records stay where they are. |
| 14 | Maya | Put it back: Team clusters, Daylight. | |
| 15 | Theo | Top right, switch from **Theo · Lead** to **Sam · Guest**. | A guest has rooms, calls and chat. Records, meeting notes, the brain and Ada are not there at all. |

## If something goes wrong

- No captions: the call is still business; check the microphone permission, or demo with typed
  room chat instead (decisions said in room chat feed the brain).
- The server restarts: both pages come back by themselves, and the notes of what was said are kept.
- Start over: `pnpm demo:seed` (with the app running, then reload both windows; the brain refills
  on the next question or meeting, or restart `pnpm dev`).

## Recorded run

`pnpm demo:record` (needs `pnpm dev` and the seeded database) plays steps 1 to 9 and 11 to 13 with two
scripted people and saves a video per person under `test-results/demo/<person>/` (the next e2e run clears `test-results`; copy them out to keep them, e.g. to `recordings/`, which git ignores). Speech is scripted through the
development hook, so it needs no microphone.

## Performance (M11, the owner's Chrome, 1280 x 665 at DPR 1.5)

| | fps | mean / p95 frame | draw calls | triangles |
|---|---|---|---|---|
| Before M11, 1 person | 42 | 23.8 / 26.7 ms | 328 | 3.0 M |
| SMAA instead of 4x MSAA, 1 person | 60 (vsync) | 16.7 / 19.7 ms | 330 | 3.0 M |
| SMAA, 15 people, Team clusters | 45.5 | 22.0 / 24.5 ms | 502 | 4.2 M |
| SMAA, 15 people, Focus | 45.0 | 22.2 / 24.3 ms | 496 | 4.0 M |
| SMAA, 15 people, Hybrid social | 40.0 | 25.0 / 27.6 ms | 734 | 4.8 M |

The composer's 4x multisampling cost about 7 ms a frame; effects off entirely also gave 60 fps.
Pixel ratio 1 gives 60 fps too. With 15 people the remaining cost is drawing them (see
`CHARACTER_TRIAL.md`); Hybrid social adds about 230 draw calls for its many lounge parts.
