# Finn Mobile (`apps/mobile`)

Offline-first React Native + Expo mobile app for Finn using `expo-sqlite` (raw SQL, no ORM) and `@finn/api-client` for single-active-device cloud sync.

See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the AI-focused technical reference covering SQLite schema, account/category prediction rules, SMS parsing/dedup/GPS capture, and recurring schedules, and [`UI_UX.md`](./UI_UX.md) for design tokens, shared component contracts, gesture/keyboard invariants, and screen layout rules.

## Local Development

From the repository root:

```bash
npm install
npm --prefix packages/api-client run build
```

Then run from `apps/mobile`:

```bash
npm run web       # Browser preview
npm run android   # Android emulator or device
npm run ios       # iOS simulator (macOS)
npm run typecheck # TypeScript check
```

## Building & Releasing Android `.apk`

Every rebuild of `apps/mobile` must produce a release Android `.apk` and attach it to GitHub Releases.

### Automated (GitHub Actions)

`.github/workflows/android-apk-release.yml` runs automatically on every push to `master`/`main` touching `apps/mobile/**` or `packages/api-client/**` (and via manual `workflow_dispatch`):

1. Builds `@finn/api-client` and typechecks `apps/mobile`.
2. Runs `CI=1 npx expo prebuild --platform android --clean`.
3. Builds `apps/mobile/android/app/build/outputs/apk/release/app-release.apk` with Gradle.
4. Creates a GitHub Release tagged `mobile-v<version>-<short-sha>` and attaches `finn-<tag>.apk`.

### Local Script

Build and publish locally (requires Android SDK, JDK 17+, `gh` CLI authenticated, and `origin` GitHub remote):

```powershell
# Windows (build + upload to GitHub Release)
powershell -ExecutionPolicy Bypass -File scripts/build-release-apk.ps1

# Windows (build .apk locally only)
powershell -ExecutionPolicy Bypass -File scripts/build-release-apk.ps1 -SkipUpload
```

```bash
# macOS / Linux
./scripts/build-release-apk.sh
./scripts/build-release-apk.sh --skip-upload
```

Output `.apk` files are saved to `release-artifacts/finn-<tag>.apk` (gitignored).
