/**
 * Runs the presentation without a presenter: an MCP client finds the bug in
 * the running process while an observer watches, then everything is let go.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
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
  const open = async name => {
    await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1' } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  };
  return { open, call, close: () => child.stdin.end() };
}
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
  await agent.open('demo-agent');

  const lines = readFileSync(source, 'utf8').split('\n');
  const line = lines.findIndex(text => text.trim() === 'return fee;') + 1;
  const shown = await agent.call('debug_source', { from: line, to: line });
  assert.deepEqual([shown.matches_build, shown.lines[0].breakable], [true, true]);

  const found = await agent.call('debug_resolve_breakpoint', { file: 'checkout.atto', line });
  assert.equal(found.instances[0].status, 'exact');

  // Members should never pay the full fee. Stop on one who does.
  const set = await agent.call('debug_break', { sites: [`checkout.atto:${line}`], where: 'member && fee == 500', wait_ms: 15000, hold_secs: 60 });
  const stop = set.stops[0].reply.stops[0];
  assert(stop, 'no order matched');
  assert(stop.fields.member === true && stop.fields.fee === 500, JSON.stringify(stop.fields));
  assert(stop.fields.subtotal >= 4900 && stop.fields.subtotal <= 5000, 'the bug: members pay in full from $49 to $50');
  assert.equal(stop.stack[0].symbol, 'Lane.shipping');
  console.log(`held order: ${JSON.stringify(stop.fields)} at checkout.atto:${stop.line}, ${stop.stack_depth} calls deep`);

  const watcher = mcp('--observe');
  await watcher.open('presenter');
  const info = (await watcher.call('debug_info')).instances[0].reply;
  assert.equal(info.build.pid, shop.pid);
  assert.equal(info.held_threads, 1);
  assert(info.clients.some(c => c.client === 'demo-agent (MCP)' && c.controls));

  // One lane is held. The others keep pricing orders, and each one is checked on that line.
  const priced = async () => (await watcher.call('debug_patches')).instances[0].reply.patches[0].evaluated;
  const before = await priced();
  let after = before;
  for (const end = Date.now() + 20_000; after < before + 1000 && Date.now() < end;) { await wait(200); after = await priced(); }
  assert((await watcher.call('debug_info')).instances[0].reply.held_threads === 1, 'the order was let go too early');
  assert(after >= before + 1000, `the other lanes priced only ${after - before} orders in 20s`);
  console.log(`${after - before} other orders were priced meanwhile`);

  const step = (await agent.call('debug_step', { stop_id: stop.id, mode: 'out' })).reply.stop;
  assert.deepEqual([step.symbol, step.fields.fee], ['Lane.price_batch', 500]);
  agent.close();
  const state = async () => (await watcher.call('debug_info')).instances[0].reply;
  let left = await state();
  for (const end = Date.now() + 20_000; left.patches + left.held_threads > 0 && Date.now() < end;) { await wait(200); left = await state(); }
  assert.deepEqual([left.held_threads, left.patches, left.build.pid], [0, 0, shop.pid]);
  assert.equal(shop.exitCode, null);
  console.log(`process ${shop.pid} never restarted; the agent left and every lane runs`);
} finally {
  for (const child of children) child.kill();
  rmSync(sockets, { recursive: true, force: true });
}
