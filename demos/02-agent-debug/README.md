# 02 · Why did a $50 order incur shipping?

**Two minutes.** The advertised policy says free shipping from $50. A separate synthetic order totals $55. Can an agent find the reason without freezing the main checkout flow?

Start the [stage](../../README.md), select Agent debugging and register this local stdio server in your MCP client. Replace the absolute path. Omit --control for read-only inspection and use the dashboard buttons yourself.

```json
{
  "mcpServers": {
    "atto-rehearsal": {
      "command": "node",
      "args": ["/absolute/path/atto-live-demos/demos/02-agent-debug/mcp.mjs", "--control"]
    }
  }
}
```

1. Ask the agent “Call arm once. Call inspect until the frame appears, at most five times a second apart. Compare the subtotal with the free shipping threshold. Explain the charge and call resume before you finish.”
2. Point to the moving receipt count beside the paused frame. All amounts are cents. The comparison uses strict greater-than, so equality adds 500 cents. The intended rule is greater-than-or-equal.
3. Verify the debug order counter advances again. The stop expires after 30 seconds. For a manual fallback run `node live.mjs arm`, `node live.mjs status`, then `node live.mjs resume`. If the lease expired, arm again.

The MCP process sends fixed operations over local HTTP to the rehearsal process. It cannot evaluate expressions or replace code. Omitting --control removes the tools, not the access: an agent that can run shell commands can still reach the control API. The probe holds a single synthetic continuation before applying the fee. The main checkout has its own pricing rules.

## Atto debugger track

Use the [upstream debugger](https://github.com/atto-lang/atto-debugger.rs/blob/main/docs/LIVE_DEBUGGING.md) separately. From a built debugger checkout run the following in separate terminals, or configure the final command as the agent's stdio server.

```sh
target/debug/atto-debug demo-target --listen tcp:127.0.0.1:7420
target/debug/atto-debug attach tcp:127.0.0.1:7420
target/debug/atto-debug mcp tcp:127.0.0.1:7420
```

This upstream target is simulated and speaks ADP. Its tools differ from the rehearsal tools. Never point the rehearsal HTTP client at ADP. Tracepoints and actor recordings alone do not prove a suspending breakpoint.

### Cross-compiler acceptance

| atto-source backend | Live breakpoint on compiled checkout |
| --- | --- |
| llvm, cranelift | NOT_EXECUTED |
| java, net | NOT_EXECUTED |
| rs, js, forge, wasmtime | NOT_EXECUTED |
| mini | NOT_EXECUTED (task scope) |

For each backend, compile the same checkout fixture with a source-mapped safe point. Bind the session to its build ID and an authorized tenant. Require an exact source location, a typed redacted frame, continued progress of an independent actor, one successful resume and automatic recovery on disconnect. Record compiler revision, binary digest, transport, transcript and receipt sequence per run. Reject mismatched builds. Keep production observation read-only. This repository currently supplies the rehearsal and acceptance criteria only.
