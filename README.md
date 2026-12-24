# Commonplace

A shared 3D office for client-services teams: walk up to people and call them, meet in client
rooms, and let meetings update the team's records and company brain, with an AI coworker that
cites its sources.

Status: **M1** (calls and chat) on top of M0: the office scene, multiplayer movement with capsule stand-ins, and the
Office | Workspace frame. See `docs/rethink/ROADMAP.md`.

```
pnpm install
cp .env.example .env.local   # add LiveKit settings for call audio and video
pnpm dev     # http://localhost:5173
```

Private repository. The furniture kit is built from `/reference` by `blender-asset-pipeline/`.
