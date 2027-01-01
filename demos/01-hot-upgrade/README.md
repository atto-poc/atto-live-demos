# 01 · Change shipping under load

**Three minutes.** Can we lower the free shipping threshold from $50 to $40 and reverse the decision while orders keep coming in?

Start the [stage](../../README.md) and show the Hot upgrade tab beside `node live.mjs watch`. Run these commands from the repository root or use the matching buttons.

1. **Baseline.** Point to the PID and order number. A $45 basket pays $5 shipping. The generator attempts one request every 50 ms. The chart measures completed responses each second.
2. **Canary.** Run `node live.mjs canary`. Watch the v2 counter. Ten of each 100 consecutive orders use the new handler. Pink shows the target share, not the actual sample count.
3. **Promote.** Run `node live.mjs promote`. The next $45 order pays $0 shipping. Check that the PID stayed fixed, the receipt count rose and failures stayed at zero.
4. **Reverse.** Run `node live.mjs rollback`. The $5 fee returns and earlier receipts stay counted. If failures rise, stop the presentation and inspect status. A restart loses the ledger.

This demonstrates in-process routing between two preloaded functions. The load generator shares the event loop, so a stalled process can also stall measurement. Zero observed failures cannot establish uninterrupted production availability.

## Production edition work

Use a dedicated synthetic tenant. Have [Atto Stack](https://github.com/atto-stack/atto-stack-cli) stage two signed AOT builds and [Atto Lambda](https://github.com/atto-lambda/atto-lambdas) supply independent traffic and receipts. These adapters are pending. Show build IDs, actor identity, mailbox depth, epoch, external latency and missing or duplicate receipt IDs. Drain in-flight work at a safe transition, verify schema compatibility, fence the previous writer, then resume. Rehearse rollback with the same state and stop on a receipt mismatch. Keep production controls outside this rehearsal server.
