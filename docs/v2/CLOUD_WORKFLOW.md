# Commonplace cloud workflow

Use `node scripts/cloud-demo.mjs` from the repository root when the demo is needed. Docker's [exec command](https://docs.docker.com/reference/cli/sbx/exec/) starts a stopped sandbox. The launcher targets the existing Commonplace sandbox, checks the app and API, starts missing processes and verifies the two published routes. It prints the browser URL and current model and call modes. It runs on demand and does not keep an idle machine awake. Do not run a periodic polling loop.

The launcher expects the preinstalled Commonplace-dec12 tree in the remote workspace and existing port mappings. It neither provisions a machine nor updates that snapshot. It reuses healthy processes without changing their settings. A cold API start uses in-memory fixtures with no LiveKit or model credentials. Demo data is transient. Do not expose secrets or private meetings through the demo's dev authentication. Keep calls and provider checks on isolated ports with controlled access.

## Testing current code

- Use the same authenticated CLI and sandbox for ordinary test sessions. Select the sandbox by its exact ID. For another preconfigured Commonplace machine set COMMONPLACE_SBX. Never pick the first machine in the account.
- Transfer only the intended revision with git archive into a separate work directory. Record the commit and any additional scoped patches. Do not copy a whole working directory, credentials or local dependencies. Use isolated ports. Verify the exact server version before reporting results.
- Run builds, Chromium automation, server, database and load tools in the cloud. The laptop handles editing, CLI coordination and any interactive browser view. A local browser still renders the 3D scene on the laptop.
- The current medium machine has 4 vCPUs and 8 GiB RAM. Use it for ordinary functional work and a repeatable server baseline. Record free resources and other workloads. Avoid concurrent heavy jobs during profiling.
- For realistic capacity measurements separate the load generator from the server. Record server size, database mode, region, network delay, duration and concurrent activity. Include sustained load and reconnects. Report loopback and software-rendered browser measurements separately. Verify performance using the intended deployment size before claiming capacity. A larger server alone cannot simulate internet latency or client GPU performance.
- Clean up only test processes created by the job. Preserve the shared demo, ongoing OpenCode work and other sandboxes. Never use a new billable machine or change exposed ports as an implicit fallback.
