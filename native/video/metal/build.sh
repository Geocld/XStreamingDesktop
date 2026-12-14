#!/bin/bash
# All development tools run here, never on the player's Mac.
set -euo pipefail
cd "$(dirname "$0")"
src="$PWD/../build/lsfg-metal"
out="$PWD/../build/metal"
work="$PWD/../build/metal-objects"
mkdir -p "$out" "$work"
fetch() {
  local repo=$1 dir=$2 rev=$3
  if [[ ! -d "$dir/.git" ]]; then git init -q "$dir"; fi
  if ! git -C "$dir" cat-file -e "$rev^{commit}" 2>/dev/null; then
    git -C "$dir" fetch --depth=1 "https://github.com/$repo.git" "$rev"
  fi
  git -C "$dir" checkout -q --detach "$rev"
}
fetch MaximKotliar/lsfg-metal "$src" 80499f96bf27e9a34e0a29ae20217a4e14c6178d
fetch KhronosGroup/SPIRV-Cross ../build/spirv-cross f11ba9f0b21ba8fc15153d50a2a1ae31ab1cf8f7
bash build-cross.sh

# Add the runtime-source loader to the pinned module without editing its checkout.
cp "$src"/Sources/LSFGCore/*.swift "$work/"
cat RuntimeKernels.swift >> "$work/MetalKernels.swift"
sed -e '/^import LSFGCore$/d' -e 's/LSFGKernels(cacheDirectory:/LSFGKernels(runtimeDirectory:/' \
  "$src/Sources/LSFGBridge/Bridge.swift" > "$work/Bridge.swift"
grep -q 'LSFGKernels(runtimeDirectory:' "$work/Bridge.swift"
swift=(xcrun swiftc -swift-version 6 -target arm64-apple-macos15.0 -O -whole-module-optimization)
"${swift[@]}" -emit-library -module-name LSFGCore -emit-module-path "$work/LSFGCore.swiftmodule" \
  "$work"/*.swift -Xlinker -install_name -Xlinker @rpath/libLSFGBridge.dylib -o "$out/libLSFGBridge.dylib"
"${swift[@]}" main.swift -import-objc-header translate.h ../build/cross-objects/*.o \
  -I "$work" -L "$out" -lLSFGBridge -lc++ -Xlinker -rpath -Xlinker @executable_path -o "$out/lsfg-metal"

cp "$src/LICENSE" "$out/LICENSE-lsfg-metal"
{
  echo "SPIRV-Cross (https://github.com/KhronosGroup/SPIRV-Cross)"
  grep -h 'Copyright ' ../build/spirv-cross/*.{cpp,h,hpp} | grep -E 'Copyright [0-9]' | sort -u
  cat ../build/spirv-cross/LICENSE
} > "$out/LICENSE-SPIRV-Cross"
rm -f "$out/translate.sh"
headers=$(node -p 'require("path").resolve(process.execPath,"../../include/node")')
xcrun clang -arch arm64 -mmacosx-version-min=15.0 -O3 -fobjc-arc -bundle \
  -undefined dynamic_lookup -I"$headers" -framework Metal -framework Foundation \
  bridge.m -L"$out" -lLSFGBridge -Wl,-rpath,@loader_path -o "$out/effects.node"
