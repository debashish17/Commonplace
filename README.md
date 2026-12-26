# Commonplace

A shared 3D office for client-services teams: walk up to people and call them, meet in client
rooms, and let meetings update the team's records and company brain, with an AI coworker that
cites its sources.

Online: https://commonplace-office.vercel.app

![The office](apps/web/public/pictures/share.jpg)

## How it works

- **The AI never writes to a record.** It proposes; a person with the right role approves. Each proposal quotes the
  lines of the meeting it comes from.
- **Answers cite records,** and only those the person asking may see. With no record, the answer says so.
- **It is measured:** 265 cases, 313 checks, 306 right with the live model. The seven wrong ones are named in
  `docs/rethink/eval/README.md` and on the site's How it works page.
- **Who may see what is decided in the database,** by row-level security in Postgres, also for the AI's searches.
  `pnpm test:rules` breaks 25 of these rules one at a time, and the tests notice every one.
- **The server decides where everybody is** (Colyseus, 20 times a second); calls run over LiveKit.
- **Claude and ChatGPT can work in it** as the person who connects them (MCP at `/mcp`, signed in through Supabase's
  OAuth server): read, follow a meeting, propose changes and approve everyday ones, and write in the chat, marked
  "via Claude". Off until an admin turns it on; the database holds a connector below an admin's rights.

TypeScript throughout: React with Three.js in `apps/web`, one Node process in `apps/server`, what both need in
`packages/shared`, Supabase (Postgres, sign-in, files) in `supabase`.

| To read | |
|---|---|
| `docs/rethink/DEMO.md` | The demo, step by step |
| `docs/rethink/eval/README.md` | How well the AI does, in numbers |
| `docs/rethink/REVIEW.md`, `PRODUCT_REVIEW.md` | What two critical reviews found |
| `docs/rethink/DEPLOY.md` | How it is put on the internet |
| `docs/rethink/ROADMAP.md`, `CHANGELOG.md` | How it came to be |

## On your computer

Node 22, pnpm and Docker:
```
pnpm install
pnpm db:start   # the database, in Docker (the first time it downloads the images), and its settings in .env.local
pnpm db:reset   # its tables and the demo office
pnpm dev        # http://localhost:5173: the front page, and Features, How it works, Pricing and Security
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

The people online are characters from [stock](the character library), whose licence allows them in the app but not as
files to hand out. So they are not in this repository: here, people are simple figures, and everything else works. With
files of your own from stock, `apps/web/scripts/people/bake.mjs` makes the real ones. The furniture is built from the
pictures in `/reference` by `blender-asset-pipeline/`.
