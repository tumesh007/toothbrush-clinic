#!/usr/bin/env bash
set -euo pipefail

# Build web assets and sync into the committed android/ project, then verify
# F-Droid / IzzyOnDroid compliance settings without overwriting android/.

if [ ! -f "package.json" ] || [ ! -f "capacitor.config.json" ] || [ ! -d "android" ]; then
  echo "Error: run this script from the repository root with android/ present." >&2
  exit 1
fi

export CAPACITOR_BUILD=true
npm run build
npx cap sync android

echo "=== VERIFICATION SUMMARY ==="
grep -E "applicationId|namespace|versionCode|versionName" android/app/build.gradle
grep -n "dependenciesInfo" -A3 android/app/build.gradle
grep -n "vcsInfo" -A2 android/app/build.gradle
grep -n "hardwareAccelerated\|usesCleartextTraffic\|networkSecurityConfig" android/app/src/main/AndroidManifest.xml
grep -n "org.gradle.jvmargs" android/gradle.properties
find android/app/src/main/java -name MainActivity.java
