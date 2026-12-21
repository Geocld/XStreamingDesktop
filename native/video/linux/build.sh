#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
rev=ff1a0f72a7d6d08b84d58b7b4dc5f05c9f904f98
sha=a17df3d09c7f41d38ca5c6564ef692e0cb3956810c0203c6c977231746863d47
mkdir -p ../build/linux
archive=../build/lsfg-vk.tar.gz
if [[ ! -f "$archive" ]]; then
  curl -fsSL --retry 3 "https://codeload.github.com/PancakeTAS/lsfg-vk/tar.gz/$rev" -o "$archive.tmp"
  mv "$archive.tmp" "$archive"
fi
echo "$sha  $archive" | sha256sum -c -
src=../build/lsfg-vk-mit
mkdir -p "$src"
tar -xzf "$archive" --strip-components=1 -C "$src"
patch -s -d "$src" -p1 < stream.patch
rev4=a99dd2faa08751df7bf56b4657cbdeedb8dfc9ef
sha4=1b196837f9291d3083caeb6960fadb14bc12c9ce31d2813e07ad3e8b0993702e
archive4=../build/lsfg4.tar.gz
if [[ ! -f "$archive4" ]]; then
  curl -fsSL --retry 3 "https://codeload.github.com/AreChen/LSFG4-VK/tar.gz/$rev4" -o "$archive4.tmp"
  mv "$archive4.tmp" "$archive4"
fi
echo "$sha4  $archive4" | sha256sum -c -
mkdir -p ../build/lsfg4-vk
tar -xzf "$archive4" --strip-components=1 -C ../build/lsfg4-vk
patch -s -d ../build/lsfg4-vk -p1 < model.patch
dma=${XS_DMABUF:-AUTO}
if [[ "$dma" = AUTO ]]; then
    dma=OFF
    if command -v glslangValidator >/dev/null && command -v pkg-config >/dev/null &&
        pkg-config --exists 'gstreamer-va-1.0 >= 1.24' gstreamer-app-1.0 gstreamer-video-1.0 libva libdrm xcb xcb-shape; then
        dma=ON
    fi
fi
case "$dma" in
    1|ON) dma=ON ;;
    0|OFF) dma=OFF ;;
    *) echo "Expected XS_DMABUF=AUTO, ON or OFF" >&2; exit 1 ;;
esac
echo "Linux VA-API / DMA-BUF presenter: $dma"
if [[ "$dma" = ON ]]; then
    patch -s -d "$src" -p1 < dmabuf.patch
fi
cmake -S . -B ../build/vk-objects -DCMAKE_BUILD_TYPE=Release -DXS_DMABUF="$dma"
cmake --build ../build/vk-objects --parallel "${CMAKE_BUILD_PARALLEL_LEVEL:-4}"
cp ../build/vk-objects/lsfg-worker ../build/linux/
if [[ "$dma" = ON ]]; then
    cp ../build/vk-objects/lsfg-dmabuf ../build/linux/
else
    rm -f ../build/linux/lsfg-dmabuf
fi
cp "$src/framegen/LICENSE.md" ../build/linux/LICENSE-lsfg-vk.md
sed -n '/Copyright (c) 2018-2025 Arseny/,$p' "$src/framegen/include/thirdparty/volk.h" > ../build/linux/LICENSE-volk
