# Room recovery review of 3fa1c3e

Accepted for the scoped room-switch path. The review card is independent of the paste draft, works while idle, and posts the original room only on confirmation. Ember's browser check seeded the card and intercepted Save. Mounted tests covered delayed failures. The copy exists only in memory.

Lead fix in apps/web/src/calls/recovery.ts and adjacent test. Losing the socket clears the self player before the watcher ends the call. A null owner previously survived the next login. Capture the last known identity during disconnect and reject unowned entries for known users. Docker Cloud rerun of pnpm --filter @office/web exec vitest run src/calls passed 106 tests in 13 files. No browser rerun for the lead fix.

G4 remains open. Proceed within 4A.3 to sustained office load. Live media, session-close notification and late-caption fencing remain separate.
