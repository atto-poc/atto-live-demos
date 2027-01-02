# AttoLang live demos

Run three presentations against **compiled Atto checkout code**. The stateful host coordinates traffic, the stateless guest calculates shipping, and the debugger pauses a separate order while sales continue.

| Presentation | Audience question |
| --- | --- |
| [01 · Hot upgrade](demos/01-hot-upgrade/) | Can a $45 order gain free shipping without losing its place in the ledger? |
| [02 · Agent debugging](demos/02-agent-debug/) | Why does a customer who qualifies for free shipping pay $55 on a $50 order? |
| [03 · Live breakpoints](demos/03-live-breakpoints/) | Why do some members pay full shipping, and can an agent find out in the running process? |

## Start a show

Use Node.js 24.2+ on Linux or macOS. The repository includes the compiled Rust-backend Wasm and JS guests. No package installation is needed for the first two. Demo 03 builds its own tools, see its page.

```sh
git clone https://github.com/atto-poc/atto-live-demos.git
cd atto-live-demos
node --test
DEMO_DIR="$(mktemp -d)" ADP_PORT=7420 node live.mjs
```

Open [the dashboard](http://127.0.0.1:7421). In another terminal run `node live.mjs watch`. Use the same DEMO_DIR for a restart demonstration. If omitted it defaults to ~/.atto-live-demos. Keep separate ledgers for different artifact pairs. To switch to JS, stop the server and run `ATTO_BACKEND=js node live.mjs`.

## Rebuild and qualify

[GitHub Actions](https://github.com/atto-poc/atto-live-demos/actions/workflows/compiled.yml) checks out pinned public repositories, builds actual Atto guests and runs the same integration tests. See [compiler pins](tools/pins.json) and [the build drivers](tools/ci.sh). A missing manifest, changed source or missing backend fails closed. Use a clean Linux checkout with the corresponding toolchain for each native build.

```sh
bash tools/ci.sh llvm
ATTO_BACKEND=llvm node live.mjs
```

| ATTO_BACKEND | Compiler or runtime path |
| --- | --- |
| rs | atto-source.rs compiler distributed by Atto Play, verified by digest, emits Wasm executed by Node |
| js | Checked i32 compiler emits ES modules with a debug hook added at build time |
| forge | forge_scalar emits C++20, then the host C++ compiler builds an executable |
| llvm | atto-llvm emits native code and instrumented LLVM IR |
| java | DirectTupleNativeAotV1 emits C11, then the system C compiler links it |
| net | Ores.Net.Compiler emits C# compiled for CoreCLR |
| cranelift | orescranelift emits an object linked with the scalar ABI |
| mini | atto-mini emits an x86-64 object, task-only profile |
| wasmtime | Separate development host for precompiled Rust-backend Wasm, using upstream's test-only caller-pin feature |

The fixtures exercise two fixed baskets. They have backend-specific syntax because the scalar profiles differ. The Java path uses the Java compiler's native emitter. It does not exercise JVM class output. No Truffle interpreter is used. The Wasmtime development runner must stay off production systems.

## Deployment boundary

[Stack](stack/checkout.mjs) owns a local SQLite ledger, rollout epoch and receipt sequence. [Lambda](lambda/pricing.mjs) is a stateless compiled pricing function, embedded by default and independently invocable over stdin. Node runs the local coordinator, HTTP dashboard, transport and workers. This demonstrates a release switch between two built artifacts. It does not migrate actor heaps, run production Stack infrastructure or deploy to a cloud account.

The [Stack CLI](https://github.com/atto-stack/atto-stack-cli) needs a certified deploy adapter. The [shared Lambda runtime](https://github.com/atto-lambda/atto-lambdas) needs a shipping operation or a dedicated function adapter. No provider account is touched here.

Use a trusted single-user machine. The UI and control API are unauthenticated loopback listeners on PORT (7421) and PORT+1. Never forward them. For a private control socket set DEMO_TRANSPORT=unix and the same DEMO_DIR in every process, including MCP. ADP_PORT optionally enables a separate loopback listener with read-only access by default. Ctrl+C stops the local show.

The dashboard stays on loopback without authentication even with a Unix socket, so the socket alone does not isolate the stage from other local users. `watch` keeps running across a restart and shows the new PID.

## If something goes wrong

| Message | What to do |
| --- | --- |
| Port … is in use | Another program holds the port. Stop it, or set the variable that the message names. |
| Another stage is using … | One stage may use a ledger at a time. Stop the other stage or set a different DEMO_DIR. |
| Different build pair | The ledger belongs to other artifacts. Use a fresh DEMO_DIR. |
| No stage at … | Start the stage, then check that PORT, DEMO_TRANSPORT and DEMO_DIR match in both terminals. |
| The browser shows “Open http://127.0.0.1:…” | Use that address. `localhost` is refused on purpose. |
| Failed requests is above zero | Run `node live.mjs status` and read `lastFailure`. |
| Debugger stopped | Checkout keeps running. Restart the stage before demo 02. |

For each new presentation add a folder in demos/ containing the question, cue sheet, runnable source, expected evidence and recovery steps. Keep shared infrastructure at the root.

## Verified run · 1 January 2027

[Run 53195320484](https://github.com/atto-poc/atto-live-demos/actions/runs/53195320484) at [d330c1a](https://github.com/atto-poc/atto-live-demos/commit/d330c1a3a9716d12405a85cabd0b555ca6ca6495) passed all nine jobs. Each passed five tests covering canary distribution and reversal, lease expiry, live MCP and traffic, durable restart and stale-writer rejection, and a standalone pricing invocation. The JS job also operated the controls in Chrome and checked narrow-screen overflow. The rs job attached the upstream Rust MCP server over ADP and read the stopped order. These results cover the listed fixtures and local transports, with no Unix socket or production deployment qualification.

## Contributing

`main` takes changes through pull requests only, from people and agents alike. Run `node --test` first, then wait for both CI workflows to pass. The code is under the [MIT license](license.md).

### Live Rust controller

Build atto-debug from [PR 37](https://github.com/atto-lang/atto-debugger.rs/pull/37) at the revision pinned in the integration workflow. On a private local demo machine run the following in one Bash shell with shell tracing disabled.

```bash
token=$(openssl rand -hex 32)
ADP_PORT=7420 ATTO_ADP_CONTROL_TOKEN="$token" node live.mjs &
stage=$!
sleep 1
ATTO_DEBUG_TOKEN="$token" atto-debug attach tcp:127.0.0.1:7420
# In the prompt, run these one at a time
# break demos/02-agent-debug/debug.probe.atto 4
# stopped
# resume
# quit
kill "$stage"
unset token
```

For MCP use `atto-debug mcp tcp:127.0.0.1:7420 --allow-mutation` with the same client environment. Keep one connection open. Use debug_set_breakpoint with file and line, debug_stopped, debug_continue or debug_clear_breakpoint. Only declared sites work. A pending stop expires after 60 seconds and a hit pauses for at most 30 seconds. Disconnect releases both. This token gates ADP control only. Local observers can still read demo state. This is a dedicated worker in the demo host, with no guest JIT.

The [native debugger draft](https://github.com/atto-lang/atto-debugger.rs/pull/38) uses typed ADP commands instead. With that revision use `break demos/02-agent-debug/debug.probe.atto:4`, `stops` and `resume`. MCP uses debug_break with a single full FILE:LINE selector in sites, debug_stops with wait_ms=0 and debug_resume with the returned stop_id. The checkout adapter supports unconditional one-shot stops with the default hold. It rejects predicates, stepping and blocking waits. Each connection targets one loaded checkout build.
