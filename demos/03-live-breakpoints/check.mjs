/**
 * Runs the presentation without a presenter: an MCP client finds the bug in
 * the running process while an observer watches, then everything is let go.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { build, source } from './build.mjs';

const { program, debug } = build();
const sockets = mkdtempSync(join(tmpdir(), 'atto-'));
const env = { ...process.env, ATTO_DEBUG_DIR: sockets };
const children = [];

function mcp(...flags) {
  const child = spawn(debug, ['mcp', `pid:${shop.pid}`, ...flags], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  children.push(child);
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  const ask = async (method, params) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    const { value, done } = await replies.next();
    assert(!done, 'the MCP server closed');
    return JSON.parse(value).result;
  };
  const call = async (name, args = {}) => {
    const result = await ask('tools/call', { name, arguments: args });
    assert(!result.isError, `${name}: ${result.content[0].text}`);
    return result.structuredContent;
  };
  return { ask, call, close: () => child.stdin.end() };
}
const cpu = () => {
  const time = execFileSync('ps', ['-o', 'time=', '-p', shop.pid], { encoding: 'utf8' }).trim();
  return time.split(/[:-]/).reduce((sum, part) => sum * 60 + Number(part), 0);
};
const wait = ms => new Promise(done => setTimeout(done, ms));

const shop = spawn(program, [], { env: { ...env, ATTO_DEBUG: 'auto', ATTO_DEBUG_BREAK: '1', ATTO_DEBUG_INSTANCE: 'checkout' }, stdio: ['ignore', 'pipe', 'pipe'] });
children.push(shop);
try {
  const ready = await new Promise((resolve, reject) => {
    shop.stderr.on('data', chunk => resolve(String(chunk)));
    shop.on('exit', code => reject(new Error('checkout ended early: ' + code)));
  });
  assert.match(ready, /listening on unix:/);

  const agent = mcp('--allow-mutation');
  await agent.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'demo-agent', version: '1' } });

  const lines = readFileSync(source, 'utf8').split('\n');
  const line = lines.findIndex(text => text.trim() === 'return fee;') + 1;
  const shown = await agent.call('debug_source', { from: line, to: line });
  assert.deepEqual([shown.matches_build, shown.lines[0].breakable], [true, true]);

  // Members should never pay the full fee. Stop on one who does.
  const set = await agent.call('debug_break', { sites: [`checkout.atto:${line}`], where: 'member && fee == 500', wait_ms: 15000, hold_secs: 60 });
  const stop = set.stops[0].reply.stops[0];
  assert(stop, 'no order matched');
  assert(stop.fields.member === true && stop.fields.fee === 500, JSON.stringify(stop.fields));
  assert(stop.fields.subtotal >= 4900 && stop.fields.subtotal <= 5000, 'the bug: members pay in full from $49 to $50');
  assert.equal(stop.stack[0].symbol, 'Lane.shipping');
  console.log(`held order: ${JSON.stringify(stop.fields)} at checkout.atto:${stop.line}, ${stop.stack_depth} calls deep`);

  const watcher = mcp('--observe');
  await watcher.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'presenter', version: '1' } });
  const info = (await watcher.call('debug_info')).instances[0].reply;
  assert.equal(info.build.pid, shop.pid);
  assert.equal(info.held_threads, 1);
  assert(info.clients.some(c => c.client === 'demo-agent (MCP)' && c.controls));

  // One lane is held. The process keeps using CPU for the other two.
  const before = cpu();
  await wait(3000);
  const used = cpu() - before;
  assert(used >= 2, `the other lanes used only ${used}s of CPU in 3s`);

  const step = (await agent.call('debug_step', { stop_id: stop.id, mode: 'out' })).reply.stop;
  assert.deepEqual([step.symbol, step.fields.fee], ['Lane.price_batch', 500]);
  agent.close();
  await wait(1000);
  const after = (await watcher.call('debug_info')).instances[0].reply;
  assert.deepEqual([after.held_threads, after.patches, after.build.pid], [0, 0, shop.pid]);
  assert.equal(shop.exitCode, null);
  console.log(`process ${shop.pid} never restarted; the agent left and every lane runs`);
} finally {
  for (const child of children) child.kill();
  rmSync(sockets, { recursive: true, force: true });
}
