#!/usr/bin/env bash
set -euo pipefail

if [ ! -f "package.json" ] || [ ! -f "capacitor.config.json" ]; then
  echo "Error: run this script from the repository root." >&2
  exit 1
fi

APP_VERSION_CODE="${APP_VERSION_CODE:-1}"
APP_VERSION_NAME="${APP_VERSION_NAME:-1.0.0}"

CAPACITOR_BUILD=true npm run build

rm -rf android
npx cap add android
npx cap sync android

node <<'NODE'
const fs = require('fs');
const p = 'android/app/src/main/AndroidManifest.xml';
let s = fs.readFileSync(p, 'utf8');
if (!/android:hardwareAccelerated="true"/.test(s)) {
  s = s.replace(/<application(?=[\s>])/, '<application android:hardwareAccelerated="true"');
  fs.writeFileSync(p, s);
}
NODE

node <<NODE
const fs = require('fs');
const p = 'android/app/build.gradle';
let s = fs.readFileSync(p, 'utf8');
s = s.replace(/versionCode\s+\d+/, 'versionCode ${APP_VERSION_CODE}');
s = s.replace(/versionName\s+"[^"]*"/, 'versionName "${APP_VERSION_NAME}"');
if (!s.includes('dependenciesInfo')) {
  const idx = s.indexOf('android {');
  let depth=0, i=s.indexOf('{', idx), end=-1;
  for (; i < s.length; i++) {
    if (s[i]==='{') depth++;
    else if (s[i]==='}') { depth--; if(depth===0){ end=i; break; } }
  }
  const inject = '\n    dependenciesInfo {\n        includeInApk = false\n        includeInBundle = false\n    }\n';
  s = s.slice(0,end) + inject + s.slice(end);
}
fs.writeFileSync(p, s);
NODE

echo "=== VERIFICATION SUMMARY ==="
grep -E "applicationId|versionCode|versionName|compileSdk|targetSdk" android/app/build.gradle
grep -n "dependenciesInfo" -A3 android/app/build.gradle
grep -n "hardwareAccelerated" android/app/src/main/AndroidManifest.xml
find android/app/src/main/java -name MainActivity.java