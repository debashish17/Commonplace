# Commonplace

A shared 3D office for client-services teams: walk up to people and call them, meet in client
rooms, and let meetings update the team's records and company brain, with an AI coworker that
cites its sources.

Status: **M11** (demo polish) on top of M0 to M10: the office scene, multiplayer movement,
Mixamo people, calls and chat, sign-in with roles, records and approvals, business meetings, ask the office, the company brain, Ada the AI coworker, characters, office layouts and themes. Demo: `docs/rethink/DEMO.md`. See `docs/rethink/ROADMAP.md` and `CHANGELOG.md`.

```
pnpm install
cp .env.example .env.local   # LiveKit for call media; Supabase values from pnpm db:start
pnpm db:start   # local Supabase in Docker (first run downloads images)
pnpm db:reset   # migrations and the demo office
pnpm dev        # http://localhost:5173: Try the demo as Admin, Lead, Member or Guest
```

Without Supabase settings the office falls back to a name join (development only). In development
`?name=Maya` also skips sign-in.

Private repository (the Mixamo people in `apps/web/public/assets/people/` must not be redistributed). The furniture kit is built from `/reference` by `blender-asset-pipeline/`.
