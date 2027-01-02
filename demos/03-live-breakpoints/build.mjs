/**
 * Builds the compiler, the debugger and the checkout program from pinned public
 * commits. ATTO_LLVM_DIR and ATTO_DEBUGGER_DIR use checkouts you already have.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = fileURLToPath(new URL('../../.build/03/', import.meta.url));
const run = (program, args, cwd) => execFileSync(program, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
/** Cargo output is shown only when the build fails. */
const cargo = (args, cwd) => {
  try { execFileSync('cargo', args, { cwd, stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }); }
  catch (error) { process.stderr.write(error.stderr ?? ''); throw new Error('cargo failed in ' + cwd); }
};

function checkout(repo, override) {
  if (process.env[override]) return process.env[override];
  const commit = JSON.parse(readFileSync(join(here, 'pins.json'), 'utf8'))[repo];
  const dir = join(out, repo.split('/')[1]);
  const at = () => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim(); } catch { return ''; } };
  if (!existsSync(join(dir, '.git'))) { mkdirSync(dir, { recursive: true }); run('git', ['init', '-q'], dir); }
  if (at() !== commit) {
    run('git', ['fetch', '-q', '--depth', '1', `https://github.com/${repo}.git`, commit], dir);
    run('git', ['checkout', '-q', '--detach', commit], dir);
  }
  if (at() !== commit) throw new Error(`${repo} is not at the pinned commit ${commit}`);
  return dir;
}

export const source = join(here, 'checkout.atto');

/** Returns the paths of the program and of the debugger. */
export function build() {
  mkdirSync(out, { recursive: true });
  const llvm = checkout('atto-lang/atto-source.llvm', 'ATTO_LLVM_DIR');
  const debug = checkout('atto-lang/atto-debugger.rs', 'ATTO_DEBUGGER_DIR');
  console.log('Building the compiler, the debugger and the checkout program…');
  cargo(['build', '-q', '--locked', '--bin', 'atto-llvm'], llvm);
  cargo(['build', '-q', '-p', 'atto-debug', '-p', 'atto-debug-native'], debug);
  const compiler = join(llvm, 'target/debug/atto-llvm'), library = join(debug, 'target/debug/libatto_debug_native.a');
  const program = join(out, 'checkout');
  if (process.platform === 'linux') {
    run(compiler, [source, '-o', program, '--emit-debug-probes', `--debug-agent=${library}`]);
  } else {
    // atto-llvm writes Linux executables. Elsewhere, link its LLVM IR with clang.
    run(compiler, [source, '-o', program + '.ll', '--emit-llvm', '--emit-debug-probes']);
    run('clang', ['-O2', '-Wno-override-module', program + '.ll', join(llvm, 'runtime/actor_runtime.c'),
      '-DATTO_DBG_EXTERNAL_AGENT', join(llvm, 'runtime/debug_probes_v1.c'), library, '-lm', '-o', program]);
  }
  return { program, debug: join(debug, 'target/debug/atto-debug') };
}
