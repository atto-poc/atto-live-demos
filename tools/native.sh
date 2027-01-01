#!/usr/bin/env bash
set -euo pipefail
backend=$1 root=$2 src=$3 out=$4
case "$backend" in
  wasmtime)
    builder="$root/aot-host/precompile/target/debug/oreslang-aot-build"
    "$builder" "$out.wasm" "$(sha256sum "$out.wasm" | cut -d " " -f1)" "$out" ;;
  forge)
    "$root/forge_scalar" "$src" -o "$out.cpp"
    c++ -std=c++20 -I "$root/include" "$out.cpp" -o "$out" ;;
  java)
    java -cp "$root/target/classes:$(cat "$root/target/classpath.txt")" tools/Emit.java "$src" "$out.c"
    cc -std=c11 "$out.c" tools/entry.c -o "$out" ;;
  llvm)
    "$root/target/debug/atto-llvm" "$src" -o "$out" --emit-debug-probes ;;
  mini)
    "$root/target/debug/atto-mini" emit-object < "$src" > "$out.o"
    cc -nostdlib -static "$root/runtime/linux_x86_64_start.S" "$out.o" -o "$out" ;;
  cranelift)
    "$root/target/debug/orescranelift" emit-object "$src" > "$out.o"
    cc -std=c11 "$out.o" tools/cranelift.c -o "$out" ;;
  net)
    mkdir -p "$out.src"
    cp "$src" "$out.src/main.atto"
    bash "$root/scripts/compile-shared-program.sh" "$root/compiler-bin" "$root/runtime-bin" "$out.src/main.atto" "$out" ;;
  *) echo "No verified compiler command for $backend" >&2; exit 1 ;;
esac
