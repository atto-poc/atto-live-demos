# 02 · Why did a $50 order incur shipping?

**Two minutes.** The advertised policy says free shipping from $50. A separate synthetic order totals $55. Can an agent find the reason while other orders keep moving?

Start the [stage](../../README.md), select Agent debugging and register this local stdio server in your MCP client. Replace the absolute path. Omit --control for read-only inspection and operate the dashboard yourself. That removes the tools, not the access: an agent that can run shell commands can still reach the control API.

```json
{
  "mcpServers": {
    "atto-checkout": {
      "command": "node",
      "args": ["/absolute/path/atto-live-demos/demos/02-agent-debug/mcp.mjs", "--control"]
    }
  }
}
```

1. Ask the agent “Call arm once. Call inspect until a frame appears, at most five times one second apart. Compare the subtotal with the advertised threshold. Explain the charge and call resume before finishing.”
2. Show the moving receipt count beside the paused frame. Values in the frame are cents. Open the matching source file. The comparison uses strict greater-than, so equality adds 500 cents. The intended rule is greater-than-or-equal.
3. Check that the debug count advances again. Stops expire after 30 seconds. Manual fallback commands are `node live.mjs arm`, `node live.mjs status` and `node live.mjs resume`.

## Where the stop occurs

- **rs** suspends the Wasm guest during a build-inserted print import. The guest reports subtotal, threshold and fee.
- **js** stops at build-time hooks before comparison and in the fee branch.
- **Forge and Java** use generated C++ or C return probes. **LLVM**, **Cranelift**, **Mini** and **.NET** hold the compiled process at its result boundary. The frame shows the process ID and computed fee. The host supplies the fixed basket amount.
- **Wasmtime** uses a host stop after the development runner returns. Its scalar admission profile forbids the print imports.

Each stop is a fixed cooperative probe in the demonstration. Arbitrary source breakpoints, general stack unwinding, actor identity and heap inspection remain outside this implementation.

## Attach the upstream debugger

With ADP_PORT=7420 on the stage and [atto-debugger.rs](https://github.com/atto-lang/atto-debugger.rs) checked out separately, run from the debugger checkout:

```sh
cargo build -p atto-debug --bin atto-debug
target/debug/atto-debug attach tcp:127.0.0.1:7420
```

For the upstream read-only MCP server use `target/debug/atto-debug mcp tcp:127.0.0.1:7420`. Request debug_info, debug_sites and debug_events after arming via the stage. The ADP bridge exposes the checkout site and the last 32 stops. Other ADP operations may return unsupported. The separate stage MCP server above owns arm and resume. Keep both local.

## On-demand breakpoints

Start checkout first. In the debug tab click a numbered probe to pause the next matching order. The CLI equivalent for the default Wasm demo is `node live.mjs arm 4`. Use `node live.mjs clear` to disarm a pending stop or `node live.mjs resume` after a hit.

An agent calls inspect, selects an entry in debug.sites, then calls arm with its numeric line and exact build digest. A missing line or a stale build is rejected. Only one one-shot stop can be active. An empty arm request still selects the result site. Read-only clients cannot control execution.

The demo build driver adds fixed probes before compilation for Wasm (4 and 8) and during JS emission (2 and 5). Other backends expose one result boundary with selector 1, not a physical source location. No agent code is injected. Run the Capture Atto demos workflow to record both presentations from Chrome.
