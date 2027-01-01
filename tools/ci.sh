#!/usr/bin/env bash
set -euo pipefail
backend=$1
fetch() {
  local repo=$1 sha
  sha=$(node -p "require('./tools/pins.json')['atto-lang/$repo']")
  git init -q ".build/$repo"
  git -C ".build/$repo" fetch --quiet --depth 1 "https://github.com/atto-lang/$repo.git" "$sha"
  git -C ".build/$repo" checkout -q --detach "$sha"
}
repo=atto-source.$backend
if [[ $backend == rs ]]; then repo=atto-lang.github.io; fi
fetch "$repo"
root=$PWD/.build/$repo
case "$backend" in
  wasmtime)
    fetch atto-lang.github.io
    (cd "$root" && cargo build --locked --manifest-path aot-host/precompile/Cargo.toml --bin oreslang-aot-build && cargo build --locked --manifest-path aot-host/run/Cargo.toml --features insecure-dev-caller-pin) ;;
  llvm|mini|cranelift)
    bin=atto-$backend
    if [[ $backend == cranelift ]]; then bin=orescranelift; fi
    (cd "$root" && cargo build --locked --bin "$bin") ;;
  java) (cd "$root" && mvn -B -q -Dmaven.test.skip=true compile dependency:build-classpath -Dmdep.outputFile=target/classpath.txt) ;;
  net) (cd "$root" && dotnet build compiler/Ores.Net.Compiler -c Release -o compiler-bin && dotnet build runtime/Ores.Net.Runtime.Http -c Release -o runtime-bin) ;;
  forge) (cd "$root" && c++ -std=c++20 -Iinclude tools/forge_scalar.cpp -o forge_scalar) ;;
esac
node tools/build.mjs "$backend" "$root"
git diff --exit-code -- compiled
ATTO_BACKEND=$backend node --test
if [[ $backend == rs ]]; then
  fetch atto-debugger.rs
  (cd .build/atto-debugger.rs && cargo build -p atto-debug --bin atto-debug)
  export DEMO_DIR="$(mktemp -d)" ADP_PORT=17420
  node live.mjs &
  pid=$!
  trap 'kill "$pid" || true' EXIT
  for n in {1..40}; do if node live.mjs status >/dev/null 2>&1; then break; fi; sleep .2; done
  node live.mjs arm
  sleep 1
  printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"demo","version":"1"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"debug_info","arguments":{}}}' '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"debug_sites","arguments":{}}}' '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"debug_events","arguments":{}}}' |
    timeout 20 .build/atto-debugger.rs/target/debug/atto-debug mcp tcp:127.0.0.1:17420 | tee .build/mcp.log
  grep -F 'local-checkout' .build/mcp.log
  grep -F 'checkout.shipping' .build/mcp.log
  grep -F '5000' .build/mcp.log
  node live.mjs resume
fi
if [[ $backend == js ]]; then
  DEMO_DIR="$(mktemp -d)" node live.mjs &
  pid=$!
  trap 'kill "$pid" || true' EXIT
  npm install --prefix .build --no-audit --no-fund playwright-core@1.56.1
  cp tools/browser.cjs .build/
  node .build/browser.cjs
fi
