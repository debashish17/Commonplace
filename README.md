<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/pals-hello-loop-on-dark.svg">
    <img src="docs/readme/pals-hello-loop.svg" alt="The Commonplace pals, the logo: a tall dark one and a small orange one, peeking out to say hello" width="220">
  </picture>
</p>

<h1 align="center">Commonplace</h1>

<p align="center">
  <b>The office that remembers.</b><br>
  A shared 3D office for client-services teams: walk up to people and call them, meet in client rooms, and let
  meetings update the team's records and company brain, with an AI coworker that cites its sources.
</p>

<p align="center">
  <a href="https://commonplace-office.vercel.app"><b>Open it</b></a> ·
  <a href="https://commonplace-office.vercel.app/demo">Try the demo</a> (no account) ·
  <a href="https://commonplace-office.vercel.app/engineering">Under the hood</a> ·
  <a href="https://commonplace-office.vercel.app/security">Security</a>
</p>

![The office: desks, a meeting room, the lounge and reception, with Maya walking in and Ada at her desk](docs/readme/office.webp)

## What it does

- **An office you can walk into.** Isometric 3D, everybody at a desk, in a room or on the sofa. Click the floor to walk,
  a chair to sit, a person to call or wave to them. Rooms are open, ask you to knock, or are locked.
- **Calls and meetings** over LiveKit. Business calls are written down with who said what, and a meeting can fill the
  screen. Messages to everybody or to one person.
- **Clients and projects:** a light CRM with milestones, tasks and promises, a timeline of who changed what, a room per
  client, and guests who see only their own.
- **A company brain:** Markdown pages with links and a graph you can drag, PDFs and Word files that become searchable,
  and answers that cite their records.
- **Ada,** an AI coworker with a desk: she sits in on business meetings, drafts, summarises and proposes changes.
- **In Claude and ChatGPT:** connect the office to your own assistant and work in it from there.
- **People who look like people:** 13 characters (7 women, 6 men) to pick and recolour; they walk, sit down at any chair
  without going through the table, type at desks, wave, clap, nod and shrug.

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
    <td><b>Ask the office.</b> Answers come only from records the person asking may see, and name them. (Taken offline, without the live model: the sources are quoted as they are.)</td>
    <td><b>The company brain.</b> Pages the office writes from its records, meetings, documents and decisions, as a graph you can drag.</td>
  </tr>
</table>

## The pals

The logo moves. It bumps in on the front page, goes round and round while the office loads, peeks out on the
sign-in page, sneezes when it is clicked, naps where nothing is waiting, dances when something worked, and melts
down when a page is not there. Each animation is an SVG that ends on the still logo and shows only the still logo
with reduced motion turned on.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/pals-sneeze-loop-on-dark.svg">
    <img src="docs/readme/pals-sneeze-loop.svg" alt="The pals sneezing" width="200">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/pals-nap-loop-on-dark.svg">
    <img src="docs/readme/pals-nap-loop.svg" alt="The pals taking a nap" width="200">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/pals-dance-loop-on-dark.svg">
    <img src="docs/readme/pals-dance-loop.svg" alt="The pals dancing" width="200">
  </picture>
</p>

## How it works

- **The AI never writes to a record.** It proposes; a person with the right role approves. Each proposal quotes the
  lines of the meeting it comes from.
- **Answers cite records,** and only those the person asking may see. With no record, the answer says so.
- **It is measured:** 265 cases, 313 checks, 306 right with the live model. The seven wrong ones are named in
  `docs/rethink/eval/README.md` and on the site's Under the hood page (`/engineering`).
- **Who may see what is decided in the database,** by row-level security in Postgres, also for the AI's searches.
  `pnpm test:rules` breaks 25 of these rules one at a time, and the tests notice every one.
- **The server decides where everybody is** (Colyseus, 20 times a second); calls run over LiveKit.
- **Claude and ChatGPT can work in it** as the person who connects them (MCP at `/mcp`, signed in through Supabase's
  OAuth server): read, follow a meeting, propose changes and approve everyday ones, and write in the chat, marked
  "via Claude". Off until an admin turns it on; the database holds a connector below an admin's rights.

TypeScript throughout: React with Three.js in `apps/web`, one Node process in `apps/server`, what both need in
`packages/shared`, Supabase (Postgres, sign-in, files) in `supabase`.

| To read                                           |                                  |
| ------------------------------------------------- | -------------------------------- |
| `docs/rethink/DEMO.md`                          | The demo, step by step           |
| `docs/rethink/eval/README.md`                   | How well the AI does, in numbers |
| `docs/rethink/REVIEW.md`                        | What a critical review found     |
| `docs/rethink/DEPLOY.md`                        | How it is put on the internet    |
| `docs/rethink/ROADMAP.md`, `CHANGELOG.md`     | How it came to be                |

## On your computer

Node 22, pnpm and Docker:

```
pnpm install
pnpm db:start   # the database, in Docker (the first time it downloads the images), and its settings in .env.local
pnpm db:reset   # its tables and the demo office
pnpm dev        # http://localhost:5173: the front page (with Features), Pricing, Security and Under the hood
```

`/demo` gives a visitor a demo office of their own, with a scripted meeting to join and colleagues at work. `/login` signs people in and, in
development, lets you be one of the four people of the seeded office. Two things need keys of your own in `.env.local`:
calls with sound (a free LiveKit Cloud project) and the live AI (any OpenAI-compatible endpoint). Without them, calls
connect in silence and simple offline rules take the notes and answer.

Without the database the office only asks for a name: enough to walk around with others, nothing more.

```
pnpm typecheck && pnpm lint && pnpm test   # the database tests need pnpm db:start and a fresh pnpm db:seed
pnpm test:e2e      # the browser tests: lines are typed, not spoken, and the AI is the offline one
pnpm test:spoken   # one real meeting: three Chromes talk over LiveKit (Windows voices, keys in .env.local; two minutes)
pnpm test:rules    # breaks 25 access rules of the local database, one at a time: do the tests notice? (five minutes)
pnpm test:seats    # with pnpm dev running: does anybody sitting or greeting go through furniture? (needs the character files)
```

After changing what the office looks like:

```
pnpm models:squeeze   # the furniture the office loads: compressed copies of the pipeline's models, photos shared
pnpm people:webp      # the people's photos as WebP (the people are not in git; pnpm hosted page runs it too)
pnpm pals:sheet       # the loading screen's pals as a sheet of frames, after its SVG changes
```
