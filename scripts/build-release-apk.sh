#!/usr/bin/env bash
set -euo pipefail

TAG=""
SKIP_UPLOAD=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --tag)
      TAG="$2"
      shift 2
      ;;
    --skip-upload)
      SKIP_UPLOAD=true
      shift
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MOBILE_DIR="${REPO_ROOT}/apps/mobile"
ARTIFACTS_DIR="${REPO_ROOT}/release-artifacts"

cd "${REPO_ROOT}"

echo "==> Building @finn/api-client..."
npm --prefix packages/api-client run build

echo "==> Typechecking mobile app..."
npm --prefix apps/mobile run typecheck

echo "==> Running Expo prebuild for Android..."
(cd "${MOBILE_DIR}" && CI=1 npx expo prebuild --platform android --clean)

echo "==> Building release APK via Gradle..."
(cd "${MOBILE_DIR}/android" && ./gradlew assembleRelease)

VERSION="$(node -p "require('./apps/mobile/app.json').expo.version")"
SHORT_SHA="$(git rev-parse --short HEAD)"
if [[ -z "${TAG}" ]]; then
  TAG="mobile-v${VERSION}-${SHORT_SHA}"
fi

BUILT_APK="${MOBILE_DIR}/android/app/build/outputs/apk/release/app-release.apk"
if [[ ! -f "${BUILT_APK}" ]]; then
  echo "Expected APK not found at ${BUILT_APK}" >&2
  exit 1
fi

mkdir -p "${ARTIFACTS_DIR}"
OUTPUT_APK="${ARTIFACTS_DIR}/finn-${TAG}.apk"
cp "${BUILT_APK}" "${OUTPUT_APK}"
echo "==> APK built: ${OUTPUT_APK}"

if [[ "${SKIP_UPLOAD}" == "true" ]]; then
  echo "==> Skipping GitHub Release upload (--skip-upload)."
  exit 0
fi

if ! command -v gh >/dev/null 2>&1; then
  echo "GitHub CLI (gh) not found. Install gh and run 'gh auth login', or pass --skip-upload." >&2
  exit 1
fi

if ! git remote get-url origin >/dev/null 2>&1; then
  echo "Git remote 'origin' is not configured. Add a GitHub remote first, or pass --skip-upload." >&2
  exit 1
fi

echo "==> Publishing ${OUTPUT_APK} to GitHub Release ${TAG}..."
if gh release view "${TAG}" >/dev/null 2>&1; then
  gh release upload "${TAG}" "${OUTPUT_APK}" --clobber
else
  gh release create "${TAG}" "${OUTPUT_APK}" \
    --title "Finn Mobile ${TAG}" \
    --notes "Android APK build for Finn Mobile (${VERSION}, commit ${SHORT_SHA})." \
    --latest
fi

echo "==> Published APK to GitHub Release: ${TAG}"
