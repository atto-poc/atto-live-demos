# 03 · Why do some members pay full shipping?

**Three minutes.** Members pay $2.50 for shipping, everyone else $5.00, and orders above $50 ship free. Some members are charged $5.00. Nothing crashes and nothing is logged. Can an AI agent find out why in the running process, without a restart or a new build?

Demo 02 stops at probes that the demo build adds. Here the audience picks **any line** of a compiled native Atto program while it runs, using the debugger that ships in [atto-debugger.rs](https://github.com/atto-lang/atto-debugger.rs).

## Before the show

You need Node.js 24.2+, Rust, clang and git, on Linux or macOS. The first start builds pinned tools, which takes a few minutes. Do it beforehand.

```sh
node demos/03-live-breakpoints/start.mjs
```

It prints the process ID and three commands: for a browser, a terminal and an AI agent. The program keeps three CPU cores busy for about 20 minutes, one for each checkout lane, and then ends.

## Cue sheet

1. Show [checkout.atto](checkout.atto) and the running process in `atto-debug ps`. Point at the process ID. It must not change.
2. Register the printed MCP server and ask the agent: “Members should never pay 500 for shipping. Find an order where one does, in the running process, and explain it. Let the process run on when you finish.”
3. In a second terminal open the printed browser command with `--observe` added. The audience sees the agent's name, the line it stopped at, and the variables `member = true`, `fee = 500`, `subtotal = 4995`.
4. Point at **Passed while held**. One order waits. The other lanes keep going.
5. The cause is on the line `if member && subtotal < 4900`: an old limit. Members pay in full from $49 to $50.
6. Ask the agent to disconnect. Its breakpoint is gone, the held order runs on and the process ID is the same.

Without an agent, click line 14 in the browser with `member && fee == 500` in **Only when**.

## Expected evidence

```sh
node demos/03-live-breakpoints/check.mjs
```

This runs steps 1 to 6 over MCP and fails if any of them does not hold. CI runs it on Linux.

## Recovery

| You see | Do this |
| --- | --- |
| Another debugger session | One client controls at a time. Close it, or add `--observe` |
| The held order runs on by itself | A hold ends after 30 seconds. Set a longer one, up to 300 |
| No process is listening | The program ended. Start it again |
| A breakpoint is refused | Start through `start.mjs`. Breakpoints need `ATTO_DEBUG_BREAK=1` when the process starts |

## What this does and does not show

- The program is compiled ahead of time by `atto-llvm` with `--emit-debug-probes`. Every line already has a dormant guard. Nothing is injected, patched or compiled while it runs.
- Such a build is slower. Programs made of tiny functions, like this one, run at roughly a fifth of their normal speed. Loops with real work lose little. See [the measurements](https://github.com/atto-lang/atto-source.llvm/blob/fc987d7ad461e991ab630c1a903f18e6294154f8/docs/DEBUG_LINE_PROBES.md).
- Only the LLVM compiler does this so far, and only for `int` and `bool` variables.
- The socket is private to your user. Anyone who can use it can pause this program.
