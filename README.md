# 🦷 Toothbrush Clinic

**A visually guided, step-by-step toothbrushing companion app.**

Toothbrush Clinic leads the user through a complete, medically adequate brushing routine using a live 3D mouth model that highlights the exact surface being brushed. All logic runs locally — no accounts, no cloud, no ads, no tracking.

🌐 **Live Web App**: [https://tumesh007.github.io/toothbrush-clinic/](https://tumesh007.github.io/toothbrush-clinic/)

---

## Table of Contents

- [Live Web App](#live-web-app)
- [Screenshots](#screenshots)
- [Features](#features)
- [Download & Android App](#download)
- [Technology Stack](#technology-stack)
- [Architecture Overview](#architecture-overview)
- [Dental Protocol](#dental-protocol)
- [3D Model](#3d-model)
- [Camera System](#camera-system)
- [Development Setup](#development-setup)
- [Building for Android](#building-for-android)
- [Testing](#testing)
- [Project Structure](#project-structure)
- [Changelog](#changelog)
- [License](#license)

---

## Live Web App

Try Toothbrush Clinic directly in your browser without installing anything:

👉 **[https://tumesh007.github.io/toothbrush-clinic/](https://tumesh007.github.io/toothbrush-clinic/)**

- **Cross-platform**: Runs on any device with a modern browser and WebGL support (Android, iOS, Windows, macOS, Linux).
- **Responsive**: Adapts dynamically to portrait mobile phones, tablets, and desktop displays.
- **Privacy & offline ready**: All 3D rendering and dental timer routines run entirely client-side. No tracking, no cookies, no external API calls.

---

## Screenshots

Visual screenshots are captured during E2E Playwright tests and stored in `screenshots/`.

| View | Description |
|------|-------------|
| `00-initial.png` | Home screen |
| `upper_front_outer.png` | Outer front upper zone highlighted |
| `upper_right_chewing.png` | Chewing surface zone highlighted |
| `lower_right_inner.png` | Inner right lower zone |

---

## Features

| Feature | Detail |
|---------|--------|
| **Guided 3D visuals** | Procedurally generated GLB mouth model — 28 teeth, 72 addressable surfaces |
| **Zone-by-zone guidance** | Active zone highlighted in green; upcoming zone blinks amber |
| **Three-surface posterior** | Outer, inner, and chewing surfaces on all premolars and molars |
| **Smart camera** | Auto-frames the active brushing zone with a smooth 650 ms tween |
| **Manual camera** | Pinch-zoom, drag-rotate, two-finger pan — all clamped to safe limits |
| **Reset View** | One-tap return to the default centred view |
| **Duration presets** | 2, 3, 4, 5, or 6 minutes |
| **Zone modes** | 12-zone (separate left/right/front) or 8-zone (full quadrants) |
| **Chewing surface toggle** | On by default; adds 4 chewing zones to the routine |
| **Voice instructions** | Each zone announced via Web Speech API |
| **Sound effects** | Chime on zone completion, tick during final countdown |
| **Haptics** | 50 ms vibration pulse on zone change |
| **Screen wake lock** | Screen stays on during brushing |
| **Background auto-pause** | Session pauses when the app goes to background |
| **Local persistence** | Settings stored in `localStorage` — no cloud required |
| **Parent gate** | Simple maths gate protects settings from children |
| **Privacy-first** | Zero analytics, zero tracking, zero network requests during use |

---

## Download

[![Get it on Obtainium](https://raw.githubusercontent.com/ImranR98/Obtainium/main/assets/graphics/badge_obtainium.png)](https://apps.obtainium.imranr.dev/redirect?r=obtainium://app/%7B%22id%22%3A%22io.github.tumesh007.toothbrushclinic%22%2C%22url%22%3A%22https%3A%2F%2Fgithub.com%2Ftumesh007%2Ftoothbrush-clinic%22%2C%22author%22%3A%22tumesh007%22%2C%22name%22%3A%22Toothbrush%20Clinic%22%2C%22additionalSettings%22%3A%22%7B%5C%22includePrereleases%5C%22%3Afalse%2C%5C%22fallbackToOlderReleases%5C%22%3Atrue%2C%5C%22filterReleaseTitlesByRegEx%5C%22%3A%5C%22v%5B0-9%5D%2B%5C%5C%5C%5C.%5B0-9%5D%2B%5C%5C%5C%5C.%5B0-9%5D%2B%5C%22%2C%5C%22filterReleaseNotesByRegEx%5C%22%3A%5C%22%5C%22%2C%5C%22verifyLatestTag%5C%22%3Afalse%2C%5C%22dontSortReleasesList%5C%22%3Afalse%2C%5C%22useLatestAssetDateAsReleaseDate%5C%22%3Afalse%2C%5C%22trackOnly%5C%22%3Afalse%2C%5C%22versionExtractionRegEx%5C%22%3A%5C%22%5C%22%2C%5C%22matchGroupToUse%5C%22%3A%5C%22%5C%22%2C%5C%22versionDetection%5C%22%3Atrue%2C%5C%22releaseDateAsVersion%5C%22%3Afalse%2C%5C%22useVersionCodeAsOSVersion%5C%22%3Afalse%2C%5C%22apkFilterRegEx%5C%22%3A%5C%22%5Etoothbrush-clinic-v%5B0-9.%5D%2B%5C%5C%5C%5C.apk%24%5C%22%2C%5C%22invertAPKFilter%5C%22%3Afalse%2C%5C%22autoApkFilterByArch%5C%22%3Atrue%2C%5C%22shizukuPretendToBeGooglePlay%5C%22%3Afalse%2C%5C%22exemptFromBackgroundUpdates%5C%22%3Afalse%2C%5C%22skipUpdateNotifications%5C%22%3Afalse%7D%22%7D)

Tap the badge above to add **Toothbrush Clinic** directly to [Obtainium](https://github.com/ImranR98/Obtainium) for automatic updates from GitHub Releases (pre-configured to track versioned releases and select the signed `toothbrush-clinic-v*.apk` release build, or import [`obtainium.json`](./obtainium.json) manually).

The GitHub Actions workflow builds and verifies Android APKs on every push/PR to `master`, and publishes **signed, versioned GitHub Releases** on `v*` tags (e.g. `v2.1.0`) from the [`tumesh007/toothbrush-clinic` Releases](https://github.com/tumesh007/toothbrush-clinic/releases) page.

| Build | Artifact on `v2.1.0` Release |
|-------|------------------------------|
| Release (signed) | `toothbrush-clinic-v2.1.0.apk` (+ `.sha256`) |
| Debug | `toothbrush-clinic-v2.1.0-debug.apk` |

Release APKs are signed with a private release keystore stored in GitHub Actions Secrets (never committed to git) with APK Signature Schemes v2 & v3, and with Google Play `dependenciesInfo` and `vcsInfo` stripped for F-Droid and IzzyOnDroid compliance. If a previously installed APK was signed with a different key, uninstall it first; Android cannot update across signing keys. Install the APK directly on Android (enable **Install unknown apps** in Settings for your file manager or browser).

> Minimum Android version: **API 24 (Android 7.0)**

---

## Technology Stack

| Layer | Technology |
|-------|-----------|
| Frontend language | TypeScript |
| Bundler | Vite 8 |
| 3D rendering | Three.js 0.186 (`GLTFLoader`) |
| 3D model generation | Python 3 + trimesh (MIT) |
| Unit tests | Vitest 5 |
| E2E / screenshot tests | Playwright 1.64 |
| Android packaging | Capacitor 8 |
| Android build | Gradle 8.14 / AGP, compileSdk 36, minSdk 24 |
| Java toolchain | OpenJDK 21 |

---

## Architecture Overview

```
src/
├── main.ts                  UI bootstrap, screen transitions, settings management
├── MouthView.ts             Three.js renderer + camera system + touch input
├── MouthManifest.ts         Map of 72 surface IDs → GLB mesh names
├── BrushingController.ts    Orchestrates SM events → view + audio + haptics
├── ports.ts                 Interface definitions (voice, sound, haptics, wake, settings)
├── adapters.ts              Web/localStorage implementations of all ports
└── protocol/
    ├── anatomy.ts           28 tooth IDs, arch and posterior groupings
    ├── zones.ts             12-zone, 8-zone, and chewing zone definitions
    ├── allocation.ts        Duration allocation + protocol validation
    └── StateMachine.ts      Deadline-based session state machine
```

### Data flow

```
User taps "Start"
  → createAutoProtocol()          allocates time across zones
  → BrushingController.start()    acquires wake lock, starts 10 Hz tick loop
      → StateMachine.tick()       advances phase deadlines
      → processEvents()           fires zone/completion events
          → MouthView.focusZone() smooth camera tween to zone
          → MouthView.updateState() repaints highlighted teeth
          → VoicePort.speak()     TTS instruction
          → HapticPort.pulse()    vibration on zone change
          → SoundPort.playChime() chime on zone completion
```

---

## Dental Protocol

### Tooth anatomy

28 permanent teeth (no wisdom teeth), identified by position:

```
Upper right → ur_ci  ur_li  ur_c  ur_pm1  ur_pm2  ur_m1  ur_m2
Upper left  → ul_ci  ul_li  ul_c  ul_pm1  ul_pm2  ul_m1  ul_m2
Lower right → lr_ci  lr_li  lr_c  lr_pm1  lr_pm2  lr_m1  lr_m2
Lower left  → ll_ci  ll_li  ll_c  ll_pm1  ll_pm2  ll_m1  ll_m2

Legend: ci=central incisor  li=lateral incisor  c=canine
        pm1/pm2=premolars   m1/m2=molars
```

### Surface coverage

| Surface type | Count | Teeth |
|---|---|---|
| Outer (buccal/labial) | 28 | All teeth |
| Inner (lingual/palatal) | 28 | All teeth |
| Chewing (occlusal) | 16 | Premolars + molars only |
| **Total** | **72** | — |

### Zone modes

**12-zone mode** (default):
```
Zones 1–6   Outer surfaces: upper-right, upper-front, upper-left,
                             lower-right, lower-front, lower-left
Zones 7–12  Inner surfaces: same order
Zones 13–16 Chewing surfaces (when enabled): upper-right, upper-left,
                                              lower-left, lower-right
```

**8-zone mode**:
```
Zones 1–4   Outer surfaces: upper-right quadrant, upper-left,
                             lower-right, lower-left
Zones 5–8   Inner surfaces: same order
Zones 9–12  Chewing surfaces (when enabled)
```

### Duration allocation

Total brushing time is divided evenly across all active zones. Remainder seconds are distributed one-per-zone to the first zones.

Example — 2 minutes, 12-zone + chewing (16 zones):
```
120 s ÷ 16 zones = 7 s base + 8 zones get 8 s = 120 s total ✓
```

Constraints: minimum 5 s per zone, maximum 120 s per zone, maximum 900 s total.

---

## 3D Model

### Generation

The model is **procedurally generated from scratch** using Python + trimesh. No external dental assets are used.

```bash
# Regenerate the model
cd toothbrush-clinic
venv/bin/python scripts/create_mouth_v2.py
# → writes public/mouth.glb
```

Script: [`scripts/create_mouth_v2.py`](./scripts/create_mouth_v2.py)

### Model contents

| Mesh name pattern | Count | Description |
|---|---|---|
| `<tooth_id>_outer` | 28 | Buccal/labial surface half |
| `<tooth_id>_inner` | 28 | Lingual/palatal surface half |
| `<tooth_id>_chewing` | 16 | Occlusal surface (posteriors only) |
| `gum_upper` | 1 | Upper gum arch ribbon (cosmetic) |
| `gum_lower` | 1 | Lower gum arch ribbon (cosmetic) |
| **Total** | **74** | 72 manifest-addressable + 2 cosmetic |

### Tooth shapes

| Type | Shape | Cusps |
|---|---|---|
| Central incisor (`ci`) | Flat rectangular wedge | None |
| Lateral incisor (`li`) | Narrower wedge | None |
| Canine (`c`) | Taller body with pointed tip | 1 (tip) |
| Premolar (`pm1`, `pm2`) | Box with 2 buccal/lingual cusps | 2 |
| Molar (`m1`, `m2`) | Wide rectangular block | 4 (2×2 grid) |

### License

Generated programmatically using trimesh (MIT). No third-party dental model assets. © Toothbrush Clinic project, MIT.

**File:** `public/mouth.glb` — **~291 KB** (298,144 bytes)

---

## Camera System

### Default view

| Property | Value |
|---|---|
| Position | `(0, 0.10, 19.5)` |
| Look-at | `(0, 0, -1.5)` |
| FOV | 40° |
| Background | Dark slate navy `#101726` |

Upper arch is above (`y ≈ +1.4`), lower below (`y ≈ −1.4`). Anatomical right is screen right. Full arch visible without clipping.

### Automatic zone framing

When a new brushing zone starts, the camera smoothly tweens to a predefined `CameraTarget` for that zone:

- **Duration:** 650 ms (0 ms if `reducedMotion` is enabled)
- **Easing:** `easeInOutCubic`
- **Interruption:** A new zone arrival immediately replaces the in-progress tween
- **Protocol timing:** Camera tweens run entirely outside the state machine — they never delay or extend brushing time

Zone camera positions:

| Zone class | Camera angle |
|---|---|
| Outer zones | Frontal-buccal, slightly elevated |
| Inner zones | Palatal/lingual side (behind arch, `z < 0`) |
| Chewing zones | Top-down from above/below (`y = ±8`) |

### Manual controls

| Gesture | Action | Limit |
|---|---|---|
| Single-finger drag | Y-axis rotation | ±10° |
| Two-finger pinch | Zoom in/out | 0.70×–1.50× |
| Two-finger pan | Pan X/Y | ±1.8 / ±1.4 world units |
| Mouse wheel | Zoom | same |
| Reset View button | Restore default | — |

All gestures are captured **only on the Three.js canvas** via `setPointerCapture`. UI buttons (Pause, Resume, Exit) are never hijacked.

---

## Development Setup

### Prerequisites

- Node.js ≥ 18
- Python 3.12 + trimesh (for model regeneration only)
- Java 21 + Android SDK (for Android builds only)

### Web development

```bash
git clone https://github.com/tumesh007/toothbrush-clinic
cd toothbrush-clinic
npm install
npm run dev        # http://localhost:5173
```

### Run unit tests

```bash
npx vitest run     # 166 tests, 9 suites
```

### Run E2E tests (requires running dev server)

```bash
npm run dev &
npx playwright test
```

### Regenerate the 3D mouth model

```bash
python3 -m venv venv
venv/bin/pip install trimesh numpy
venv/bin/python scripts/create_mouth_v2.py
# → public/mouth.glb  (~291 KB, 74 nodes)
```

---

## Building for Android

### Prerequisites

| Tool | Version |
|---|---|
| Java (JDK) | **21** (required — Capacitor uses Java 21 source level) |
| Android SDK | compileSdk **36**, buildTools **36.0.0** |
| Gradle | 8.14.3 (downloaded automatically by wrapper) |

#### Install Android SDK (headless)

```bash
# 1. Download cmdline-tools from https://developer.android.com/studio#command-tools
mkdir -p ~/android-sdk/cmdline-tools
unzip commandlinetools-linux-*.zip
mv cmdline-tools ~/android-sdk/cmdline-tools/latest

# 2. Set environment variables
export ANDROID_HOME=~/android-sdk
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
export PATH=$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH

# 3. Accept licenses and install packages
yes | sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0"
```

### Debug build

```bash
npm run build:mobile
npx cap sync android
cd android
./gradlew assembleDebug -Dorg.gradle.jvmargs="-Xmx4096m -XX:MaxMetaspaceSize=1024m -XX:+UseG1GC"
# Output: android/app/build/outputs/apk/debug/app-debug.apk
```

### Release build (signed via environment variables / GitHub Secrets)

`android/app/build.gradle` reads release signing credentials from environment variables (`ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) and builds cleanly **unsigned** when they are unset (for F-Droid source builds and PR checks).

```bash
# 1. Generate a private release keystore outside the repository (one-time)
keytool -genkeypair \
  -keystore ~/.config/toothbrush-clinic/toothbrush-clinic-release.jks \
  -alias toothbrush-clinic -keyalg RSA -keysize 4096 -validity 10000

# 2. Build & sign locally (4 GB Gradle heap cap)
export ANDROID_KEYSTORE_PATH="$HOME/.config/toothbrush-clinic/toothbrush-clinic-release.jks"
export ANDROID_KEYSTORE_PASSWORD="<YOUR_PASSWORD>"
export ANDROID_KEY_ALIAS="toothbrush-clinic"
export ANDROID_KEY_PASSWORD="<YOUR_PASSWORD>"
./scripts/prepare-android-fdroid.sh
cd android && ./gradlew assembleRelease -Dorg.gradle.jvmargs="-Xmx4096m -XX:MaxMetaspaceSize=1024m -XX:+UseG1GC"
```

To enable signed CI releases on `v*` tags, add these four repository secrets in GitHub:
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

> ⚠️ Back up your keystore and password safely offline. You need the exact same keystore to publish updates to the same Android install and on IzzyOnDroid.

### App identity

| Property | Value |
|---|---|
| Application ID | `io.github.tumesh007.toothbrushclinic` |
| Version name | `2.1.0` |
| Version code | `2` |
| Min SDK | API 24 (Android 7.0) |
| Target SDK | API 36 (Android 16) |

---

## Testing

### Unit tests (Vitest)

9 test files, **166 tests** covering the 72-surface manifest, camera framing & limits, inner-camera mirror verification, sweep clearance & brush path, protocol/rinse configuration, countdown ring, and state machine.

Run:
```bash
npx vitest run
```

### E2E tests (Playwright)

- `test-integration.spec.ts` — app lifecycle, settings, persistence, background pause
- `test-spike.spec.ts` — screenshot capture of all zone views

Run:
```bash
npx playwright test
```

---

## Project Structure

```
toothbrush-clinic/
├── src/
│   ├── main.ts                    App bootstrap + UI screens
│   ├── MouthView.ts               3D renderer, camera, touch input
│   ├── MouthManifest.ts           72 surface ID → mesh name map
│   ├── BrushingController.ts      Session orchestration
│   ├── ports.ts                   Port interfaces + fakes
│   ├── adapters.ts                Web adapter implementations
│   └── protocol/
│       ├── anatomy.ts             Tooth IDs and groupings
│       ├── zones.ts               Zone definitions (12, 8, chewing)
│       ├── allocation.ts          Duration allocation + validation
│       └── StateMachine.ts        Session state machine
├── scripts/
│   ├── create_mouth_v2.py         V2 model generator (anatomic teeth + gums)
│   ├── create_mouth.py            V1 model generator (reference)
│   ├── generate_icons.py          Procedural launcher & Fastlane icon generator
│   └── prepare-android-fdroid.sh  F-Droid / IzzyOnDroid build & compliance check
├── public/
│   └── mouth.glb                  Procedural 3D mouth model (~291 KB)
├── fastlane/metadata/android/     Store metadata, icon, screenshots, and changelog
├── android/                       Committed Capacitor Android project
├── THIRD_PARTY_LICENSES.md        Complete code, asset, and dependency license inventory
├── screenshots/                   E2E test screenshots
├── index.html                     App entry point
├── vite.config.ts                 Vite + Vitest config
├── capacitor.config.json          Capacitor config
├── package.json                   Dependencies
└── README.md                      This file
```

---

## Changelog

### V2.1.0 — current

- F-Droid & IzzyOnDroid readiness: committed `android/` project (`versionCode 2`, `versionName "2.1.0"`), disabled Google Play `dependenciesInfo` and `vcsInfo`, offline-only `network_security_config.xml`, 4 GB Gradle heap cap, custom Toothbrush Clinic icon, Fastlane metadata & fresh screenshots, and `THIRD_PARTY_LICENSES.md`.
- CI signs immutable versioned `v*` GitHub Releases from GitHub Secrets (removing the ephemeral cached debug keystore).
- Brushing screen: removed the top dip/header space, added a compact floating position chip, and replaced the pause control with a compact animated countdown ring (green → yellow → red). Pausing freezes the ring and progress; resuming continues exactly; the ring resets per section.
- Full-region circular brushing: 2:3 Lissajous sweep with a small loop riding the sweep. The brush clock is now measured in seconds, so the toothbrush tracks the path and covers the full highlighted region on mobile and desktop.
- "Get ready before start (apply toothpaste)" adds a 5 second option alongside the existing 0/10/20/30/40/50/60 second choices.
- Repository hygiene: removed `.tmp/` and `test-results/`, fixed `<title>`, guarded external Settings `Home` link on native Android, and corrected README links/counts.

### V2 — `feature/v2-3d-mouth-camera`

**3D Model**
- Regenerated `public/mouth.glb` using `scripts/create_mouth_v2.py`
- Anatomically distinct tooth types: incisors (flat wedge), canines (pointed tip), premolars (2 cusps), molars (4-cusp 2×2 grid)
- Added upper and lower gum arch meshes (pink, cosmetic)
- File size reduced from 603 KB → **79 KB**

**Camera System**
- Replaced no-op `focusZone()` / `resetCamera()` stubs with fully functional implementation
- 24 predefined `CameraTarget` positions (outer, inner, chewing for all zones)
- 650 ms `easeInOutCubic` tween; instant when `reducedMotion` enabled
- Manual pan / zoom / rotation with hard clamping
- "Reset View" button appears only after manual adjustment
- `setCameraMode()` and `setReducedMotion()` now functional

**Touch Interaction**
- Canvas-only pointer capture via `setPointerCapture` — UI buttons never intercepted
- Single-finger rotate, two-finger pinch-zoom and pan
- Desktop mouse wheel zoom

**Tests**
- Added 34 new unit tests (`camera-interaction.test.ts`)
- Fixed pre-existing Vitest issue (Playwright specs excluded via `vite.config.ts`)
- Total: 96 tests, 4 suites, 100% pass

**Build**
- CI builds and signs debug and release APKs on every merge to `master`; they are published to the `apk-latest` GitHub Release.
- Toolchain: Java 21, Android SDK 36, Gradle 8.14

### V1 — `master`

- Initial working release
- Procedural 3D mouth (icosphere-based, 603 KB)
- Full brushing protocol engine (72 surfaces, 12/8 zones, chewing surfaces)
- 2–6 minute presets, voice, sound, haptics, wake lock, persistence
- Fixed camera (no zone framing)

---

## License

MIT — see [LICENSE](./LICENSE) for details.

The 3D mouth model is procedurally generated and is covered by the same MIT license.
No third-party dental model assets are used.
