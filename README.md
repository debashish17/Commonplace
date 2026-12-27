# Commonplace

A shared 3D office for client-services teams: walk up to people and call them, meet in client
rooms, and let meetings update the team's records and company brain, with an AI coworker that
cites its sources.

Online: https://commonplace-office.vercel.app

![The office](apps/web/public/pictures/share.jpg)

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
| `docs/rethink/REVIEW.md`, `PRODUCT_REVIEW.md` | What two critical reviews found  |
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
