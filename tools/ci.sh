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
  llvm|mini|cranelift)
    if [[ $backend == cranelift ]]; then fetch atto-source.llvm; fi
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
