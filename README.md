# AttoLang live demos

Two short presentations share a checkout service. Start with a release under load, then ask an agent why one customer paid too much.

**Rehearsal build.** The dashboard, request loop, CLI, cooperative stop and MCP exchange run locally on Node.js. Both pricing handlers are preloaded. Production Atto upgrades and compiler-emitted breakpoints remain unverified. No production credentials or customer data are needed.

| Presentation | What the audience watches |
| --- | --- |
| [01 · Hot upgrade](demos/01-hot-upgrade/) | A $45 order gains free shipping while order numbers keep advancing. Roll back on demand. |
| [02 · Agent debugging](demos/02-agent-debug/) | An agent inspects a paused $50 order while the rest of checkout keeps serving traffic. |

## Rehearse

Use Node.js 24.2+ on Linux or macOS. No dependency installation required.

```sh
git clone https://github.com/atto-poc/atto-live-demos.git
cd atto-live-demos
node --test
node live.mjs
```

Open [the stage](http://127.0.0.1:7421). In another terminal run `node live.mjs watch` or `node live.mjs status`. Ctrl+C stops the service. Restart to reset the in-memory ledger. `watch` keeps running across a restart and shows the new PID.

Use a trusted, single-user machine. The dashboard and control API accept unauthenticated local requests on loopback ports 7421 and 7422. Never expose or tunnel these ports. Set PORT (1024 to 65534) to move the pair. For a private Unix control socket, set DEMO_TRANSPORT=unix in **every** process including MCP. The socket lives at ~/.atto-live-demos/stage.sock or under DEMO_DIR. The dashboard remains on loopback without authentication, so the socket alone does not isolate the stage from other local users.

## If something goes wrong

| Message | What to do |
| --- | --- |
| Port … is in use | Another stage or program holds the port. Stop it or set PORT. |
| A stage is already running at … | Stop the other stage or set a different DEMO_DIR. A socket left by a crash is removed for you. |
| No stage at … | Start the stage, then check that PORT, DEMO_TRANSPORT and DEMO_DIR match in both terminals. |
| The browser shows “Open http://127.0.0.1:…” | Use that address. `localhost` is refused on purpose. |
| Failed requests is above zero | Run `node live.mjs status` and read `lastFailure`. |

## Adding a presentation

Create one folder under demos/ with a runnable scenario, a README containing the audience question, cues, expected evidence and recovery steps, and a test. Keep shared tooling at the root. Label recordings, rehearsals and verified live targets separately.
