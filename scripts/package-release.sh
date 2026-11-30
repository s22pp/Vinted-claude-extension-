#!/usr/bin/env bash
# The release archive, as the seller installs it: ERA-Intelligence-vX.Y.Z.zip with the extension's files at its root
# (unzipped, the folder holds manifest.json and loads as is in chrome://extensions). Builds, packs, then checks the
# archive itself, not the build folder: unzipped into a fresh folder, audited by check-build.mjs (MV3, this version,
# icons, CSP, every file the manifest names). Prints the SHA-256. Usage: scripts/package-release.sh [out-dir]
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
out_dir=${1:-.output}
zip_name="ERA-Intelligence-v${version}.zip"

npm run release >/dev/null
mkdir -p "$out_dir"
out="$(cd "$out_dir" && pwd)/$zip_name"
rm -f "$out"
(cd .output/chrome-mv3 && zip -qrX "$out" .)

check=$(mktemp -d)
trap 'rm -rf "$check"' EXIT
unzip -q "$out" -d "$check"
[ -f "$check/manifest.json" ] || { echo "✗ manifest.json n'est pas à la racine de $zip_name" >&2; exit 1; }
node scripts/check-build.mjs "$check"
echo "files: $(unzip -Z1 "$out" | grep -vc '/$')"
echo "zip: $out"
echo "sha256: $(sha256sum "$out" | cut -d' ' -f1)"
