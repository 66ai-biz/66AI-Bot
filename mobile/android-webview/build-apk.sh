#!/usr/bin/env bash
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
BUILD_ROOT="E:/canvas2/_android_build"
export JAVA_HOME="$BUILD_ROOT/jdk-17.0.2"
export ANDROID_HOME="$BUILD_ROOT/android-sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
export CODEBUDDY_SAFE_DELETE_ENABLED=0

KS_PASS="$(cat "$BUILD_ROOT/_ks_pass.txt")"
printf 'sdk.dir=E\\:\\\\canvas2\\\\_android_build\\\\android-sdk\n' > "$HERE/local.properties"

"$HERE/gradlew" -p "$HERE" --offline --no-daemon \
  -PKEYSTORE_PATH="$BUILD_ROOT/66ai-mobile.keystore" \
  -PKEYSTORE_PASS="$KS_PASS" \
  assembleRelease

OUT="$HERE/../dist"
mkdir -p "$OUT"
APK="$HERE/app/build/outputs/apk/release/app-release.apk"
cp "$APK" "$OUT/66AI-Bot-0.2.25.apk"
echo "APK: $OUT/66AI-Bot-0.2.25.apk"
ls -la "$OUT/66AI-Bot-0.2.25.apk"
