# 01 · Change shipping under load

**Three minutes.** Can we lower the free shipping threshold from $50 to $40 and reverse it without losing receipts?

Start the [stage](../../README.md) beside `node live.mjs watch`. Use the buttons or the following commands from the repository root.

1. **Baseline.** Point out the host PID and order number. A $45 basket pays $5 shipping. The generator attempts a request every 50 ms. The chart counts completed responses each second.
2. **Canary.** Run `node live.mjs canary`. Ten of every 100 consecutive orders use v2. Pink shows the target share. Watch the actual v2 count and changing artifact digest.
3. **Promote.** Run `node live.mjs promote`. The next $45 order pays $0. Check that the host PID stayed fixed, receipts rose and requests succeeded.
4. **Restart if time permits.** Stop the server, restart with the same backend and ledger directory. The new PID opens the previous epoch and resumes receipt numbering. Process-local chart counters restart.
5. **Reverse.** Run `node live.mjs rollback`. The $5 fee returns. The previous receipts remain in SQLite. Stop on any unexpected failure and inspect `node live.mjs status`.

## What actually changes

Both versions are checked before service starts. Each synchronous order selects one compiled guest. A conditional SQLite update advances the routing epoch. A receipt can commit only against its original epoch. A stale host must reopen the ledger. This assumes one active coordinator. The generator shares its event loop and cannot prove production uptime.

The stateless handler also accepts a standalone local request. The shipping operation extends the Lambda envelope for this demo.

```sh
echo '{"provider":"local","requestId":"show-1","command":{"schemaVersion":"atto.worker-command.v1","operation":"shipping","payload":{"version":"v2","cents":4500}}}' | node lambda/pricing.mjs
```

A production run still needs signed release admission, actor safe points, mailbox draining, compatible state migration, independent load measurement and a certified Stack deploy target.
