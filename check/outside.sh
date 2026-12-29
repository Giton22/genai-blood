#!/bin/sh
# Uses the last commit of this repository the way another project does: as a Git dependency, from a folder outside it.
# Finds a lock that does not fit the compiler, a missing capability, and names that are not public.
set -eu
root=$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))
rev=$(git -C "$root" rev-parse HEAD)
case "$root" in /*) url="file://$root" ;; *) url="file:///$root" ;; esac
dir=$(mktemp -d)
trap 'cd "$root" && rm -rf "$dir"' EXIT
cd "$dir"
# The manifest is the one of the README.
awk '/^Package \{/ { on = 1 } on { print } /^}/ { if (on) exit }' "$root/README.md" |
    sed -e "s|https://github.com/Giton22/genai-blood|$url|" -e "s|COMMIT_ID|$rev|" -e '/toolchain:/d' > package.blood
sed "s/^namespace tool_demo/namespace app/" "$root/examples/tools/main.blood" > main.blood
blood pkg lock
blood check
blood run app.main
