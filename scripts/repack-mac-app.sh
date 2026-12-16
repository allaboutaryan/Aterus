#!/bin/bash
# Repack the Mac download after anything inside it changes.
#
# The app ships ad-hoc signed: no Apple Developer account, nothing to pay for, and macOS still
# offers the ordinary "unidentified developer -> Open Anyway" path. That signature seals every
# file under Contents/, so replacing one of them without signing again turns a merely
# unidentified app into a damaged one, which macOS refuses outright with no way past it.
#
# This is the only supported way to change what the app ships. It puts this tree's web files
# into the bundle, writes the version from host/VERSION, signs ad-hoc as the last step once
# everything inside is final, and archives with ditto so the signature and the symlinks
# survive. Development only, and only on macOS.
#
# Usage: bash scripts/repack-mac-app.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$(uname)" != Darwin ]; then
  echo "The Mac app can only be repacked on macOS: codesign and ditto live there." >&2
  exit 1
fi

zip=dist/Aterus-mac-arm64.zip
version=$(tr -d '[:space:]' < host/VERSION)
work=$(mktemp -d "${TMPDIR:-/tmp}/aterus-repack.XXXXXX")
trap '/bin/rm -rf "$work"' EXIT

ditto -x -k "$zip" "$work/app"
app="$work/app/Aterus.app"
[ -d "$app" ] || { echo "$zip does not contain Aterus.app." >&2; exit 1; }

# 1. The web files the app serves are this tree's, file for file. Nothing else in the bundle is
#    touched: the Python runtime, the libraries and the connector stay exactly as they were built.
#    The list is `git ls-files host/public`, the same list tests/release.cjs holds the app to.
changed=0
tracked=$(git ls-files host/public)
while IFS= read -r source; do
  [ -n "$source" ] || continue
  target="$app/Contents/Resources/public/${source#host/public/}"
  if [ ! -f "$target" ] || ! cmp -s "$source" "$target"; then
    mkdir -p "$(dirname "$target")"
    cp "$source" "$target"
    echo "  web file updated: ${source#host/public/}"
    changed=$((changed + 1))
  fi
done <<< "$tracked"
# A file this tree no longer has must not linger inside the app either.
while IFS= read -r found; do
  [ -n "$found" ] || continue
  relative="host/public/${found#"$app/Contents/Resources/public/"}"
  if ! grep -qxF "$relative" <<< "$tracked"; then
    /bin/rm -f "$found"
    echo "  web file removed: ${relative#host/public/}"
    changed=$((changed + 1))
  fi
done < <(find "$app/Contents/Resources/public" -type f)
echo "  $changed web file(s) changed"

# 2. The version the app reports is host/VERSION, the same source the website and the spec use.
for key in CFBundleShortVersionString CFBundleVersion; do
  /usr/libexec/PlistBuddy -c "Set :$key $version" "$app/Contents/Info.plist"
done
echo "  version set to $version"

# 3. Sign last, with everything inside final. Ad-hoc (-) needs no certificate and no account.
#    Deliberately not --deep: the nested binaries keep the signatures they were built with, so
#    the connector keeps the exact bytes THIRD_PARTY_NOTICES.md names by SHA-256.
codesign --force --sign - "$app"
codesign --verify --deep --strict --verbose=2 "$app"

# 4. ditto keeps the signature, the symlinks and the file modes that a plain zip drops.
ditto -c -k --sequesterRsrc --keepParent "$app" "$work/repacked.zip"
mv "$work/repacked.zip" "$zip"

# 5. Prove it survived the round trip, reading back the archive we are about to ship rather than
#    the folder we signed. "rejected" from spctl is the expected answer for an unnotarized app;
#    anything about a sealed resource would mean the signature did not survive.
ditto -x -k "$zip" "$work/check"
codesign --verify --deep --strict --verbose=2 "$work/check/Aterus.app"
echo -n "  Gatekeeper: "
spctl --assess --type execute --verbose=4 "$work/check/Aterus.app" 2>&1 | tail -1 || true

echo "Repacked $zip at version $version."
echo "Now update release/releases.json (size_bytes and sha256) and run npm test."
