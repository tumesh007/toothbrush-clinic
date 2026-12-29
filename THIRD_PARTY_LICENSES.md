# Third-Party Licenses

## Project Code
- Toothbrush Clinic source code: MIT License (see [LICENSE](./LICENSE)).

## Bundled Assets
- `public/mouth.glb`: Procedurally generated from scratch by `scripts/create_mouth_v2.py` using `trimesh` (MIT) and `numpy` (BSD-3-Clause). No third-party dental models are used. Released under the MIT License (Copyright (c) 2026 Toothbrush Clinic contributors).
- `fastlane/metadata/android/en-US/images/icon.png` and `android/app/src/main/res/mipmap-*/ic_launcher*.png`: Procedurally generated original artwork by `scripts/generate_icons.py` using Pillow (MIT-CMU). Released under the MIT License (Copyright (c) 2026 Toothbrush Clinic contributors).
- `fastlane/metadata/android/en-US/images/phoneScreenshots/*.png`: Original screenshots captured from Toothbrush Clinic running locally. Released under the MIT License (Copyright (c) 2026 Toothbrush Clinic contributors).

## Runtime Dependencies
All runtime dependencies are Free/Libre and Open Source Software (no Google Play Services, Firebase, ads, or analytics SDKs):

- `@capacitor/core` — MIT
- `@capacitor/android` — MIT
- `@capacitor-community/text-to-speech` — MIT
- `three` — MIT
- `canvas-confetti` — ISC
- `org.apache.cordova:framework` — Apache-2.0
- AndroidX libraries (`appcompat`, `coordinatorlayout`, `core-splashscreen`, `core`, `activity`, `fragment`, `webkit`) — Apache-2.0

See `package.json` and `package-lock.json` for exact versions and the full dependency tree.
