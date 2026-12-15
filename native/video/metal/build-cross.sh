#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
src=../build/spirv-cross
obj=../build/cross-objects
mkdir -p "$obj"
pids=()
for file in "$src"/{spirv_cross,spirv_parser,spirv_cross_parsed_ir,spirv_cfg,spirv_glsl,spirv_msl}.cpp translate.cpp; do
  target="$obj/$(basename "$file" .cpp).o"
  if [[ "$file" -nt "$target" || translate.h -nt "$target" || "$0" -nt "$target" ]]; then
    xcrun clang++ -std=c++17 -arch arm64 -mmacosx-version-min=15.0 -O2 -DNDEBUG -I"$src" -c "$file" -o "$target" &
    pids+=($!)
  fi
done
for pid in "${pids[@]:-}"; do if [[ -n "$pid" ]]; then wait "$pid"; fi; done
