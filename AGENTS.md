# AGENTS.md: rules for coding agents

Read first, every session: `docs/rethink/PRODUCT.md` (what we build), `docs/rethink/ROADMAP.md`
(milestones, one at a time) and `docs/rethink/QUESTIONNAIRE.md` (every decision and why).
UI mockups: https://claude.ai/artifact/LHFAESfMBXpqqC9e6MY24Q

## What this is
Commonplace: a 3D office + chat + light CRM + company brain for client-services teams of 2–15.
Two modes: **Office** (full-screen isometric 3D with bubbles; click a person for options) and
**Workspace** (Discord-style: rail, section sidebar, main, right panel). Rooms are records.

## Locked
- pnpm workspaces + Turborepo; TypeScript strict everywhere (Python only in `blender-asset-pipeline/`).
- Web: React, Vite, Three.js, React Three Fiber, Drei, Zustand. Fixed orthographic isometric camera.
- Multiplayer: Colyseus 0.18, server-authoritative movement at a fixed 20 Hz tick, client prediction.
- Calls (M1): LiveKit Cloud carries media; Colyseus owns call state; each call is its own LiveKit room.
- Zod schemas in `packages/shared` for every socket message, HTTP body and LLM output.
- Data (M3+): Supabase Postgres with row-level security. AI changes records only through approvals.
- Art follows `/reference`. Furniture kit from `blender-asset-pipeline/`. No physics engine.
- Vitest for unit/integration, Playwright for e2e.

## Layout
```
apps/web        React + R3F client (src/app = frame, src/office = scene, src/net = connection)
apps/server     Colyseus room + HTTP (one Node process)
packages/shared world, layouts, catalogue, sim, net contract (no three/react/DOM imports)
blender-asset-pipeline/  furniture kit builder
reference/      art boards (never modify)
```
`apps/web` and `apps/server` never import each other. The client predicts, the server decides.

## Rules
- Ask before: adding a dependency or service, changing a locked item, deploying, anything destructive.
- Never print, log or commit secrets. Only `.env.example` is committed; real values live in `.env.local`.
- The repository is public. Never commit `apps/web/public/assets/people/`: the library's licence forbids handing out the
  files. Without them people are simple figures (`Figure.tsx`), and everything must still work.
- Never force-push or rewrite `main`'s history. Don't change tests to make them pass.
- Done means: `pnpm typecheck`, `pnpm lint`, `pnpm test` pass; the change was run in `pnpm dev`;
  visual work has a screenshot compared with `/reference`; CHANGELOG.md has a line.
- AI (M6+): answers cite record ids from the retrieved set or say "I don't have a record of that".

## Commands
```
pnpm install
pnpm dev          # web :5173 + server :2567
pnpm typecheck && pnpm lint && pnpm test
pnpm test:e2e     # in the installed Chrome; needs `pnpm db:start` and `pnpm db:reset`
pnpm hosted deploy   # puts this folder online: ask first (docs/rethink/DEPLOY.md)
```
On this Windows machine Node/pnpm are not on PATH by default:
`$env:Path = "$env:LOCALAPPDATA\corepack-bin;C:\Program Files\nodejs;" + $env:Path`
