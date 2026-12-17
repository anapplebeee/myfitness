#!/usr/bin/env bash
# Only builds unsigned simulator products. Never logs in, signs, launches or uploads.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "$(uname -s)" != Darwin ]] || ! command -v xcodebuild >/dev/null; then
  echo "Xcode 26+ on macOS is required; iOS simulator build NOT RUN." >&2
  exit 2
fi
version="$(xcodebuild -version)"
printf '%s\n' "$version"
major="$(awk '/^Xcode / {split($2, p, "."); print p[1]}' <<< "$version")"
[[ "$major" =~ ^[0-9]+$ ]] && (( major >= 26 )) || { echo "Xcode 26+ required." >&2; exit 2; }

derived="$PWD/ios/App/build/DerivedData"
mkdir -p "$derived"
python3 ios/Tests/check_project.py --require-web
xcrun --sdk macosx swiftc -swift-version 5 -warnings-as-errors \
  ios/App/Shared/WorkoutSurface.swift ios/Tests/main.swift -o "$derived/WorkoutSurfaceTests"
"$derived/WorkoutSurfaceTests"

for scheme in WorkoutWidget App; do
  xcodebuild -project ios/App/App.xcodeproj -scheme "$scheme" \
    -configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath "$derived" CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO \
    CODE_SIGN_IDENTITY='' build
done

app="$derived/Build/Products/Debug-iphonesimulator/App.app"
extension="$app/PlugIns/WorkoutWidget.appex"
test -x "$app/App"
test -x "$extension/WorkoutWidget"
test -f "$app/public/index.html"
[[ "$(/usr/libexec/PlistBuddy -c 'Print :NSSupportsLiveActivities' "$app/Info.plist")" == true ]]
[[ "$(/usr/libexec/PlistBuddy -c 'Print :NSExtension:NSExtensionPointIdentifier' "$extension/Info.plist")" == com.apple.widgetkit-extension ]]
echo "Unsigned simulator build passed: App.app with embedded WorkoutWidget.appex. No device test performed."
