#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
app=io.github.Geocld.XStreamingDesktop
mkdir -p dist/flatpak
work=$(mktemp -d "$PWD/dist/flatpak/source.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT

# Match a clean CI checkout, including edits to tracked files. In particular,
# do not copy node_modules, local runtimes or a previous native build.
git ls-files -z | tar -cf - --null -T - | tar -xf - -C "$work"
if [[ -n "${YARN_SOURCES:-}" ]]; then
    cp "$YARN_SOURCES" "$work/flatpak/yarn-sources.json"
else
    flatpak-node-generator yarn yarn.lock -o "$work/flatpak/yarn-sources.json"
fi

cd dist/flatpak
flatpak-builder --user --install-deps-from=flathub --force-clean \
    --repo=repo build-dir "$work/flatpak/$app.yml"
flatpak build-bundle repo XStreamingDesktop.flatpak "$app" \
    --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo
