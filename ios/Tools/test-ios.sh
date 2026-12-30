#!/bin/bash
# Public runner. No developer account, signing certificate, or API token required.
set -euo pipefail
cd "$(dirname "$0")/.."
out="${RUNNER_TEMP:-$PWD/out}/wasd-$(date +%s)"
mkdir -p "$out"
xcodebuild -version
xcrun --sdk iphoneos --show-sdk-version
common=(-project WASD.xcodeproj -scheme WASD -derivedDataPath "$out/DerivedData")
build() {
  local phase="$1"
  shift
  if ! xcodebuild "${common[@]}" "$@" >"$out/$phase.log" 2>&1; then
    grep -iE 'error:|fatal|BUILD FAILED|TEST FAILED|failed|does not exist|timed out' "$out/$phase.log" | tail -35 || true
    tail -25 "$out/$phase.log"
    return 1
  fi
  grep -E 'warning:|Test Suite .*passed|Executed [0-9]+ test|SUCCEEDED' "$out/$phase.log" | tail -18 || true
}
build Release -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
device=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
devices = json.load(sys.stdin)["devices"]
for version in sorted(devices, reverse=True):
    if ".iOS-" not in version: continue
    phones = [d for d in devices[version] if d["name"].startswith("iPhone")]
    if phones:
        print(next((d for d in phones if "Pro Max" in d["name"]),phones[0])["udid"])
        break
else: sys.exit("Install an iPhone simulator in Xcode.")
')
xcrun simctl boot "$device" || xcrun simctl bootstatus "$device" -b
xcrun simctl status_bar "$device" override --time 09:41 --batteryState charged --batteryLevel 100 || true
trap 'xcrun simctl status_bar "$device" clear || true' EXIT
build Tests -configuration Debug -destination "platform=iOS Simulator,id=$device" -parallel-testing-enabled NO -resultBundlePath "$out/Tests.xcresult" test
mkdir -p out/screens
xcrun xcresulttool export attachments --path "$out/Tests.xcresult" --output-path "$out/attachments" || exit 0
find "$out/attachments" -iname '*.png' -exec cp {} out/screens/ \;
