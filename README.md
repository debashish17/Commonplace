# Commonplace

A shared 3D office for client-services teams: walk up to people and call them, meet in client
rooms, and let meetings update the team's records and company brain, with an AI coworker that
cites its sources.

Status: all milestones (M0 to M11) are done and reviewed, and a visitor can try it without an account. It runs on
one computer; the way onto the internet is prepared and rehearsed, not taken yet.
The office scene, multiplayer movement, Mixamo people, calls and chat, sign-in with roles, records and approvals,
business meetings, ask the office, the company brain, Ada the AI coworker, characters, office layouts and themes.

| To read | |
|---|---|
| `docs/rethink/DEMO.md` | The demo, step by step |
| `docs/rethink/eval/README.md` | How well the AI does, in numbers |
| `docs/rethink/REVIEW.md`, `PRODUCT_REVIEW.md` | What two critical reviews found |
| `docs/rethink/DEPLOY.md` | How to put it on the internet |
| `docs/rethink/ROADMAP.md`, `CHANGELOG.md` | How it came to be |

```
pnpm install
cp .env.example .env.local   # LiveKit for call media; Supabase values from pnpm db:start
pnpm db:start   # local Supabase in Docker (first run downloads images)
pnpm db:reset   # migrations and the demo office
pnpm dev        # http://localhost:5173: the front page
```

`/demo` gives a visitor a demo office of their own, with a scripted meeting to join (needs `DEMO_PASSWORD`). `/login`
signs people in and, in development, lets you be one of the four people of the seeded office.

Without Supabase settings the office falls back to a name join (development only). In development
`?name=Maya` also skips sign-in.

```
pnpm typecheck && pnpm lint && pnpm test   # the database tests need pnpm db:start and a fresh pnpm db:seed
pnpm test:e2e      # the browser tests: lines are typed, not spoken, and the AI is the offline one
pnpm test:spoken   # one real meeting: three Chromes talk over LiveKit (Windows voices, keys in .env.local; two minutes)
pnpm test:rules    # breaks 25 access rules of the local database, one at a time: do the tests notice? (five minutes)
```

Private repository (the Mixamo people in `apps/web/public/assets/people/` must not be redistributed). The furniture kit is built from `/reference` by `blender-asset-pipeline/`.
