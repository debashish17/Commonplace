<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/pals-bump-loop-on-dark.svg"><img src="docs/readme/pals-bump-loop.svg" alt="The pals bumping into each other" height="96"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/pals-loading-loop-on-dark.svg"><img src="docs/readme/pals-loading-loop.svg" alt="The pals going round and round" height="96"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/pals-hello-loop-on-dark.svg"><img src="docs/readme/pals-hello-loop.svg" alt="The pals peeking out" height="96"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/pals-sneeze-loop-on-dark.svg"><img src="docs/readme/pals-sneeze-loop.svg" alt="The pals sneezing" height="96"></picture>
  <br>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/pals-size-swap-loop-on-dark.svg"><img src="docs/readme/pals-size-swap-loop.svg" alt="The pals swapping sizes" height="96"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/pals-nap-loop-on-dark.svg"><img src="docs/readme/pals-nap-loop.svg" alt="The pals taking a nap" height="96"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/pals-dance-loop-on-dark.svg"><img src="docs/readme/pals-dance-loop.svg" alt="The pals dancing" height="96"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/pals-meltdown-loop-on-dark.svg"><img src="docs/readme/pals-meltdown-loop.svg" alt="The pals melting down" height="96"></picture>
</p>

<h1 align="center">Commonplace</h1>

<p align="center">
  <b>The office that remembers.</b><br>
  A shared 3D office for client-services teams of 2 to 15: walk up to people and call them, meet in client rooms, and
  let meetings update the team's records and company brain, with an AI coworker that cites its sources.
</p>

<p align="center">
  <a href="https://commonplace-office.vercel.app"><b>Open it</b></a> ·
  <a href="https://commonplace-office.vercel.app/demo">Try the demo</a> (no account) ·
  <a href="https://commonplace-office.vercel.app/engineering">Under the hood</a> ·
  <a href="https://commonplace-office.vercel.app/security">Security</a>
</p>

![The office: desks, a meeting room, the lounge and reception, with Maya walking in and Ada at her desk](docs/readme/office.webp)

## Contents

- [What it does](#what-it-does)
- [A look around](#a-look-around)
- [How it works](#how-it-works)
- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [How well the AI does](#how-well-the-ai-does)
- [Run it on your computer](#run-it-on-your-computer)
- [Settings](#settings)
- [Commands](#commands)
- [Tests](#tests)
- [Art and people](#art-and-people)
- [Putting it online](#putting-it-online)
- [Documents](#documents)

## What it does

Commonplace has two modes. **Office** is a full-screen isometric office, where you see who is in, walk over and talk.
**Workspace** is for the work itself: a rail of sections, a sidebar, the page and a panel beside it. Each client has a
room in the office and a record in the workspace.

- **An office you can walk into.** Everybody at a desk, in a room or on the sofa. Click the floor to walk, a chair to
  sit, a person to call or wave to them. Rooms are open, ask you to knock, or are locked.
- **Calls and meetings** over LiveKit, each call a room of its own. Business calls are written down with who said what,
  and a meeting can fill the screen. Messages to everybody or to one person.
- **Clients and projects:** a light CRM with milestones, tasks and promises, a timeline of who changed what, a room per
  client, and guests who see only their own.
- **Approvals.** A meeting, Ada or a connected assistant proposes a change; a person with the right role approves,
  edits or rejects it. Everyday changes go to anyone on the client's team, important ones (dates, status, team,
  deletions) to its Lead or an admin.
- **A company brain:** Markdown pages the office writes from its records, meetings, documents and decisions, with links
  and a graph you can drag. PDFs and Word files become searchable.
- **Ask the office** (Ctrl K): answers from the records you may see, each line citing its source, or "I don't have a
  record of that".
- **Ada,** an AI coworker with a desk: she sits in on business meetings, writes the notes, drafts, summarises, gives a
  morning brief and proposes changes.
- **In Claude and ChatGPT:** connect the office to your own assistant over MCP and work in it from there, as yourself.
- **People who look like people:** 13 characters (7 women, 6 men) to pick and recolour; they walk, sit down at any chair
  without going through the table, wave, clap, nod and shrug.
- **A demo for anybody:** `/demo` makes a visitor an office of their own, where Theo calls them into a client meeting
  and a minute later there is something for them to decide.

## A look around

<table>
  <tr>
    <td width="50%"><img src="docs/readme/meeting.webp" alt="The Acme room: Theo, Priya and Maya at a round table, the client's screen on the wall"></td>
    <td width="50%"><img src="docs/readme/client.webp" alt="A client page: where things stand with numbered sources, a change waiting for approval, the project's milestones and tasks"></td>
  </tr>
  <tr>
    <td><b>A room per client.</b> Its screen shows the next milestone, open tasks and promises; a business call there is written down for the meeting's notes.</td>
    <td><b>Clients and projects.</b> "Where things stand" cites the record behind each line, and a change from a meeting waits for a person to approve it.</td>
  </tr>
  <tr>
    <td><img src="docs/readme/ask.webp" alt="Asking the office what was promised to Acme: two answers, each with its source record"></td>
    <td><img src="docs/readme/brain.webp" alt="The company brain as a graph of clients, projects, people and decisions"></td>
  </tr>
  <tr>
    <td><b>Ask the office.</b> Answers come only from records the person asking may see, and name them. (Taken without the live model: the sources are quoted as they are.)</td>
    <td><b>The company brain.</b> Pages written from the office's records, meetings, documents and decisions, as a graph you can drag.</td>
  </tr>
</table>

## How it works

- **The AI never writes to a record.** It proposes; a person with the right role approves. Each proposal quotes the
  lines of the meeting it comes from. Every model output is checked against a Zod schema before anything uses it.
- **Answers cite records,** and only those the person asking may see. With no record, the answer says so. Text inside
  records, transcripts and documents is given to the model as data, never as instructions.
- **Who may see what is decided in the database,** by row-level security in Postgres: the page, the server, the AI's
  searches and connected assistants all meet the same rules. Many offices share one database and the same rules keep
  each office's records out of every other.
- **The server decides where everybody is.** Colyseus runs each office at 20 ticks a second; the browser predicts its own
  movement and the server corrects it. Calls are LiveKit rooms, while who is in which call is the server's.
- **Meeting notes come from what was said.** In a business call each person's own speech is captioned in their browser, Ada writes the notes and the
  decisions, and each proposed change quotes its lines.
- **Claude and ChatGPT can work in it** as the person who connects them (MCP at `/mcp`, signed in through Supabase's
  OAuth server): read, follow a meeting, propose changes and approve everyday ones, and write in the chat, marked
  "via Claude". Off until an admin turns it on; a connector holds less than its person's rights.
- **Costs have ceilings.** The AI has daily token and request limits, for the team and for demo visitors; past them it
  answers with offline rules until the next day.
- **The site counts, it does not track.** Page visits and clicks are one number per day, page and label, for the
  operator's page. No cookie, no address, no person.

## Architecture

```mermaid
flowchart LR
  B["Browser<br/>React + Three.js<br/>(apps/web)"]
  S["Server, one Node process<br/>Colyseus rooms, HTTP API, MCP, AI work<br/>(apps/server)"]
  D[("Supabase<br/>Postgres with RLS,<br/>sign-in, files")]
  L["LiveKit Cloud<br/>call audio and video"]
  M["Any OpenAI-compatible<br/>model and embeddings"]
  C["Claude / ChatGPT"]
  B <-- "WebSocket, 20 Hz" --> S
  B -- "HTTP" --> S
  B -- "sign-in, uploads" --> D
  B <-- "media" --> L
  S -- "as the person asking" --> D
  S -- "call tokens" --> L
  S --> M
  C -- "MCP over OAuth" --> S
```

`apps/web` and `apps/server` never import each other: what both need (the world, layouts, the furniture catalogue, the
movement simulation, every socket message, HTTP body and LLM output as a Zod schema) lives in `packages/shared`, which
imports no browser or 3D code.

| Part | Built with |
|---|---|
| Language | TypeScript, strict, everywhere (Python only for the asset pipeline) |
| Monorepo | pnpm workspaces and Turborepo |
| Browser | React 19, Vite, Three.js with React Three Fiber and Drei, Zustand; a fixed orthographic isometric camera |
| Multiplayer | Colyseus 0.18, server-authoritative at 20 Hz, client prediction |
| Calls | LiveKit Cloud; the call library loads with the first call |
| Data | Supabase: Postgres with row-level security, sign-in (Google and email link), storage |
| AI | Any OpenAI-compatible endpoint, all through one client, every output checked by Zod; offline rules without a key |
| Assistants | MCP server at `/mcp`, OAuth through Supabase |
| Tests | Vitest, Playwright (in the installed Chrome) |
| Hosting | Vercel (the page), Fly.io in Singapore (the server), Supabase in Singapore (the database) |

## Repository layout

```
apps/web                 the browser: src/app (the frame), src/office (the 3D scene), src/net (the connection),
                         src/entry (the site's pages), src/pals (the moving logo), scripts/ (pictures, models, people)
apps/server              the one Node process: rooms, HTTP API, MCP connector, meetings, Ask, Ada, the brain, evals
packages/shared          world, layouts, catalogue, simulation and the network contract, all as Zod schemas
supabase                 migrations (tables, row-level security, functions) and local settings
e2e                      Playwright tests of whole flows, several browsers at once
spoken                   one real meeting: three Chromes talk over LiveKit
demo                     records the demo tour as a video
blender-asset-pipeline   reads the reference boards and builds the furniture kit in Blender (Python)
reference                the art boards everything is drawn after (never changed)
docs/rethink             what is built and why: product, roadmap, every decision, reviews, evals, deployment
docs/readme              the pictures and the pals in this file
```

## How well the AI does

265 cases on a made-up office: 120 questions, 69 harder ones, 22 that ask why, 28 errands for Ada and 26 meetings.
On the held-out sets, with the live model:

| | Right |
|---|---|
| Meeting notes exactly right, from the exact words | 10/10 |
| Meeting notes exactly right, from speech | 8/10 |
| Questions | 40/40 |
| Harder questions (the past, lists, similar names, planted orders) | 26/27 |
| Questions that ask why, in the Ask box and to Ada | 22/22 |
| Ada's errands | 12/12 |

Every citation was valid and no private fact was shown. Half of the questions were answered within 1.6 s. In all, 306
of 313 checks are right; the seven wrong ones are named in [`docs/rethink/eval/README.md`](docs/rethink/eval/README.md),
which also has the offline results and how to run it (`npx tsx src/eval/run.ts --llm live --set all` in `apps/server`).

## Run it on your computer

You need Node 22, pnpm (through corepack) and Docker, for the local Supabase.

```
pnpm install
pnpm db:start   # the database in Docker (the first time it downloads the images), and its settings in .env.local
pnpm db:reset   # its tables, and the seeded office with its four people
pnpm dev        # http://localhost:5173 (the page) and :2567 (the server)
```

- `/` is the front page, with Pricing, Security, Under the hood and Contact.
- `/login` signs people in. In development it also lets you be one of the seeded office's four people: Maya (admin),
  Theo (a client's Lead), Priya (member) or Sam (guest).
- `/demo` gives a visitor a demo office of their own, with a scripted meeting to join.
- `/office?name=Maya` walks in with just a name and no account (development only): enough to walk around with others.

Two things need keys of your own in `.env.local`: calls with sound (a free LiveKit Cloud project) and the live AI (any
OpenAI-compatible endpoint). Without them calls connect in silence, and simple offline rules take the notes and answer.

## Settings

`pnpm db:start` writes `.env.local` from [`.env.example`](.env.example), which explains each one. Only the example is
committed; real values stay in `.env.local` (and `.env.hosted.local` for the online office).

| Group | Settings |
|---|---|
| Ports and origins | `WEB_PORT`, `PORT`, `VITE_SERVER_URL`, `ALLOWED_ORIGINS`, `TRUST_PROXY`, `OFFICE_TZ` |
| Calls | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` |
| Data and sign-in | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` |
| The office | `OWNER_EMAIL`, `DEMO_PASSWORD` (opens the demo), `NAME_JOIN`, `PUBLIC_SERVER_URL` |
| AI | `LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`, `LLM_TRANSPORT`, `LLM_REASONING_EFFORT` |
| AI limits and cost | `AI_TOKENS_PER_DAY`, `AI_REQUESTS_PER_PERSON`, `AI_DEMO_TOKENS_PER_DAY`, `AI_DEMO_TOKENS_PER_COPY`, `LLM_PRICE_INPUT`, `LLM_PRICE_OUTPUT` |
| Search | `EMBED_BASE_URL`, `EMBED_MODEL`, `EMBED_API_KEY`, `EMBED_INPUT_TYPES` (empty: an offline embedder) |

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | The page on :5173 and the server on :2567 |
| `pnpm build` | Builds every package |
| `pnpm typecheck`, `pnpm lint`, `pnpm test` | TypeScript, ESLint and the unit and integration tests |
| `pnpm test:e2e` | The browser tests (needs `pnpm db:start` and `pnpm db:reset`) |
| `pnpm test:spoken` | One real meeting: three Chromes talk over LiveKit (Windows voices, keys in `.env.local`; two minutes) |
| `pnpm test:rules` | Breaks 25 access rules of the local database one at a time: do the tests notice? (five minutes) |
| `pnpm test:seats` | With `pnpm dev` running: does anybody sitting or greeting go through furniture? |
| `pnpm db:start`, `db:stop`, `db:reset`, `db:seed` | The local Supabase, and the seeded office |
| `pnpm demo:seed`, `demo:record` | The seeded office with history, and a video of the demo tour |
| `pnpm office:new` | Makes an office for a team that asked for one |
| `pnpm models:squeeze` | The furniture the office loads: compressed copies of the pipeline's models, photos shared |
| `pnpm people:webp` | The people's photos as WebP (they are not in git; `pnpm hosted page` runs it too) |
| `pnpm pals:sheet` | The loading screen's pals as a sheet of frames, after its SVG changes |
| `pnpm hosted …` | Puts the office online: `deploy`, `deploy server`, `deploy page`, `secrets`, `addresses` |

## Tests

- **Unit and integration** (Vitest): `packages/shared`, `apps/web` and `apps/server`. The server's tests run against the
  local Postgres, including who may read and change each table, and that two offices never see each other.
- **End to end** (Playwright, in the installed Chrome): signing in, the demo from the front page to the decision, calls
  and meetings with several people, Ask, Ada, the brain, records and access. Lines are typed, not spoken, and the AI is
  the offline one.
- **Access rules:** `pnpm test:rules` removes the rules one at a time and checks the tests fail each time.
- **CI** on every push: typecheck, lint, unit tests and build; the server's tests and the browser tests each with a
  fresh local Supabase. Nothing is deployed by CI.

## Art and people

- **Furniture** comes from `blender-asset-pipeline/`, which reads the eleven boards in `reference/` (OCR on every
  label), builds each part in Blender sized from them, checks it and has it reviewed. The office loads compressed copies
  of those models (`pnpm models:squeeze`).
- **People** are stock characters with stock moves, baked by `apps/web/scripts/people/bake.mjs`. the library's licence
  forbids handing the files out, so `apps/web/public/assets/people/` is not in this repository. Without it, everybody
  is a simple figure (`Figure.tsx`) and everything else works the same.
- **The pals**, the moving logo, are SVGs that end on the still logo and show only the still logo with reduced motion.
  They bump in on the front page, go round while the office loads, peek out on sign-in, sneeze when clicked, nap where
  nothing waits, dance when something worked and melt down when a page is not there.

## Putting it online

The page is on Vercel, the server on Fly.io (always on, one machine: the rooms live in its memory) and the database on
Supabase, with calls on LiveKit Cloud. `pnpm hosted deploy` checks the settings, adds new migrations to the database,
puts up the server, builds the page, puts it up and checks both. A push to GitHub only runs the tests. The details,
from nothing to online, are in [`docs/rethink/DEPLOY.md`](docs/rethink/DEPLOY.md).

## Documents

| To read | |
|---|---|
| [`docs/rethink/PRODUCT.md`](docs/rethink/PRODUCT.md) | What is built, and for whom |
| [`docs/rethink/QUESTIONNAIRE.md`](docs/rethink/QUESTIONNAIRE.md) | Every decision, and why |
| [`docs/rethink/ROADMAP.md`](docs/rethink/ROADMAP.md), [`CHANGELOG.md`](CHANGELOG.md) | How it came to be, milestone by milestone |
| [`docs/rethink/DEMO.md`](docs/rethink/DEMO.md) | The demo, step by step |
| [`docs/rethink/eval/README.md`](docs/rethink/eval/README.md) | How well the AI does, in numbers |
| [`docs/rethink/REVIEW.md`](docs/rethink/REVIEW.md), [`docs/rethink/PRODUCT_REVIEW.md`](docs/rethink/PRODUCT_REVIEW.md) | What two critical reviews found |
| [`docs/rethink/DEPLOY.md`](docs/rethink/DEPLOY.md) | How it is put on the internet |
| [`AGENTS.md`](AGENTS.md) | The rules for coding agents working in this repository |

Built by Dibya Debashish.
