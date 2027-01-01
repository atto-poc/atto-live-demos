/** Starts the compiled checkout program and prints how to attach to it. */
import { spawn } from 'node:child_process';
import { build } from './build.mjs';

const { program, debug } = build();
const child = spawn(program, [], {
  stdio: 'inherit',
  env: { ...process.env, ATTO_DEBUG: 'auto', ATTO_DEBUG_BREAK: '1', ATTO_DEBUG_INSTANCE: 'checkout' },
});
child.on('spawn', () => {
  const target = 'pid:' + child.pid;
  console.log(`
Checkout is running as process ${child.pid}. It keeps three CPU cores busy for about 20 minutes. Ctrl+C stops it.

Browser   ${debug} web ${target}
Terminal  ${debug} attach ${target}
AI agent  ${JSON.stringify({ mcpServers: { 'atto-debug': { command: debug, args: ['mcp', target, '--allow-mutation'] } } })}

One of them controls the process at a time. Add --observe to watch beside it.
`);
});
child.on('exit', (code, signal) => { process.exitCode = signal ? 1 : code; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill());
