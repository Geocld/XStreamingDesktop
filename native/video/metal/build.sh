#!/bin/bash
# Build the Apple Silicon backend without any proprietary inputs.
set -euo pipefail
cd "$(dirname "$0")"
rev=80499f96bf27e9a34e0a29ae20217a4e14c6178d
src="$PWD/../build/lsfg-metal"
out="$PWD/../build/metal"
mkdir -p "$out"
# Pin the upstream sources for repeatable builds and offline rebuilds.
if [[ ! -d "$src/.git" ]]; then git init -q "$src"; fi
if ! git -C "$src" cat-file -e "$rev^{commit}" 2>/dev/null; then
  git -C "$src" fetch --depth=1 https://github.com/MaximKotliar/lsfg-metal.git "$rev"
fi
git -C "$src" checkout -q --detach "$rev"
swift build --package-path "$src" --arch arm64 -c release
bin=$(swift build --package-path "$src" --arch arm64 -c release --show-bin-path)
cp "$bin/libLSFGBridge.dylib" "$bin/lsfg-metal" "$out/"
cp "$src/LICENSE" "$out/LICENSE-lsfg-metal"
# Use the bundled CLI instead of building Swift sources on the user's Mac.
sed 's|swift run --package-path "$ROOT" -q lsfg-metal|"$CLI"|g' \
  "$src/scripts/translate-shaders.sh" > "$out/translate.sh"
headers=$(node -p 'require("path").resolve(process.execPath,"../../include/node")')
xcrun clang -arch arm64 -mmacosx-version-min=15.0 -O3 -fobjc-arc -bundle \
  -undefined dynamic_lookup -I"$headers" -framework Metal -framework Foundation \
  bridge.m -L"$out" -lLSFGBridge -Wl,-rpath,@loader_path -o "$out/effects.node"
