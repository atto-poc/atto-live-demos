#!/usr/bin/env bash
set -euo pipefail
backend=$1 root=$2 src=$3 out=$4
debug=false; if [[ $out == */debug ]]; then debug=true; fi
case "$backend" in
  wasmtime)
    builder="$root/aot-host/precompile/target/debug/oreslang-aot-build"
    "$builder" "$out.wasm" "$(sha256sum "$out.wasm" | cut -d " " -f1)" "$out" ;;
  forge)
    "$root/forge_scalar" "$src" -o "$out.cpp"
    if $debug; then
      sed -i -E 's@std::printf\(.*static_cast<long long>\((v[0-9]+\(\))\)\);@checkout_stop(\1); &@' "$out.cpp"
      grep -q checkout_stop "$out.cpp"
    fi
    c++ -include tools/stop.h -std=c++20 -I "$root/include" "$out.cpp" -o "$out" ;;
  java)
    java -cp "$root/target/classes:$(cat "$root/target/classpath.txt")" tools/Emit.java "$src" "$out.c"
    if $debug; then sed -i 's@\*out = .*;@& checkout_stop(*out);@' "$out.c"; grep -q checkout_stop "$out.c"; fi
    cc -include tools/stop.h -std=c11 "$out.c" tools/entry.c -o "$out" ;;
  llvm)
    if $debug; then
      "$root/target/debug/atto-llvm" "$src" -o "$out.ll" --emit-llvm --emit-debug-probes
      grep -q "%code = trunc i64 %answer" "$out.ll"
      sed -i "/%code = trunc i64 %answer/i\  call void @checkout_result(i64 %answer)" "$out.ll"
      echo "declare void @checkout_result(i64)" >> "$out.ll"
      clang -O2 "$out.ll" tools/llvm-stop.c "$root/runtime/debug_probes_v1.c" -pthread -o "$out"
      exit
    fi
    "$root/target/debug/atto-llvm" "$src" -o "$out" --emit-debug-probes ;;
  mini)
    "$root/target/debug/atto-mini" emit-object < "$src" > "$out.o"
    if $debug; then cc -std=c11 "$out.o" tools/mini.c -o "$out"; exit; fi
    cc -nostdlib -static "$root/runtime/linux_x86_64_start.S" "$out.o" -o "$out" ;;
  cranelift)
    "$root/target/debug/orescranelift" emit-object "$src" > "$out.o"
    cc -std=c11 "$out.o" tools/cranelift.c -o "$out" ;;
  net)
    mkdir -p "$out.src"
    cp "$src" "$out.src/main.atto"
    script="$root/scripts/compile-shared-program.sh"
    if $debug; then
      sed 's/System.Console.WriteLine(value);/if (System.Environment.GetEnvironmentVariable("ATTO_DEMO_PROBE") == "1") {System.Console.Error.WriteLine("CHECKOUT " + value); System.Console.ReadLine();} System.Console.WriteLine(value);/' "$script" > "$out.sh"
      script="$out.sh"
    fi
    bash "$script" "$root/compiler-bin" "$root/runtime-bin" "$out.src/main.atto" "$out" ;;
  *) echo "No verified compiler command for $backend" >&2; exit 1 ;;
esac
