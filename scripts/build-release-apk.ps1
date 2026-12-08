param(
    [string]$Tag = "",
    [switch]$SkipUpload,
    [switch]$SkipPrebuild
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$MobileDir = Join-Path $RepoRoot "apps\mobile"
$ArtifactsDir = Join-Path $RepoRoot "release-artifacts"

# Resolve ANDROID_HOME
if (-not $env:ANDROID_HOME) {
    $DefaultSdk = Join-Path $env:LOCALAPPDATA "Android\Sdk"
    if (Test-Path $DefaultSdk) {
        $env:ANDROID_HOME = $DefaultSdk
        $env:ANDROID_SDK_ROOT = $DefaultSdk
    } else {
        throw "ANDROID_HOME is not set and default SDK path ($DefaultSdk) was not found."
    }
}

# Resolve JAVA_HOME (prefer JDK 17+ over legacy JRE 1.8)
function Test-ValidJdk([string]$JdkPath) {
    if (-not $JdkPath) { return $false }
    $JavaExe = Join-Path $JdkPath "bin\java.exe"
    if (-not (Test-Path $JavaExe)) { return $false }
    return $true
}

if (-not (Test-ValidJdk $env:JAVA_HOME)) {
    $Candidates = @(
        "C:\Program Files\Eclipse Adoptium\jdk-21*",
        "C:\Program Files\Eclipse Adoptium\jdk-17*",
        "C:\Program Files\Java\jdk-21*",
        "C:\Program Files\Java\jdk-17*",
        "C:\Program Files\Microsoft\jdk-21*",
        "C:\Program Files\Microsoft\jdk-17*",
        "C:\Program Files\Android\Android Studio\jbr"
    )
    foreach ($Pattern in $Candidates) {
        $Match = Get-Item $Pattern -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($Match -and (Test-ValidJdk $Match.FullName)) {
            $env:JAVA_HOME = $Match.FullName
            break
        }
    }
}

if (-not (Test-ValidJdk $env:JAVA_HOME)) {
    throw "JAVA_HOME is not set to a valid JDK (17+ required)."
}

$env:PATH = "$(Join-Path $env:JAVA_HOME 'bin');$(Join-Path $env:ANDROID_HOME 'platform-tools');$env:PATH"
$env:CI = "1"

Write-Host "==> Using JAVA_HOME: $env:JAVA_HOME" -ForegroundColor Cyan
Write-Host "==> Using ANDROID_HOME: $env:ANDROID_HOME" -ForegroundColor Cyan

# Ensure Android SDK CMake 3.31.6 (ships Ninja 1.12.1 with Windows long-path support)
$Cmake331Dir = Join-Path $env:ANDROID_HOME "cmake\3.31.6"
if (-not (Test-Path (Join-Path $Cmake331Dir "bin\cmake.exe"))) {
    Write-Host "==> Installing Android SDK CMake 3.31.6..." -ForegroundColor Cyan
    $CmakeZip = Join-Path $env:TEMP "cmake-3.31.6-windows.zip"
    curl.exe -fSL "https://dl.google.com/android/repository/cmake-3.31.6-windows.zip" -o $CmakeZip
    if ($LASTEXITCODE -ne 0) { throw "Failed to download CMake 3.31.6" }
    New-Item -ItemType Directory -Force -Path $Cmake331Dir | Out-Null
    tar.exe -xf $CmakeZip -C $Cmake331Dir
    Remove-Item -Force $CmakeZip -ErrorAction SilentlyContinue
}

# Use CMake 3.31.6 (Ninja 1.12+ with Windows long-path support) + short staging dir under ~/.cx
$InitScript = Join-Path $env:TEMP "finn-short-cxx.init.gradle"
$InitContent = @'
allprojects { p ->
    def applyCxxConfig = { boolean forceApp ->
        def ac = p.extensions.findByName("androidComponents")
        if (ac != null) {
            ac.finalizeDsl { ext ->
                if (forceApp || ext.externalNativeBuild?.cmake?.path != null) {
                    def shortHash = Integer.toHexString(p.name.hashCode())
                    ext.externalNativeBuild.cmake.version = "3.31.6"
                    ext.externalNativeBuild.cmake.buildStagingDirectory = new File(System.getProperty("user.home"), ".cx/${shortHash}")
                }
            }
        }
    }
    p.plugins.withId("com.android.library") { applyCxxConfig(false) }
    p.plugins.withId("com.facebook.react") { applyCxxConfig(true) }
}
'@
[System.IO.File]::WriteAllText($InitScript, $InitContent, (New-Object System.Text.UTF8Encoding($false)))

Push-Location $RepoRoot
try {
    Write-Host "==> Building @finn/api-client..." -ForegroundColor Cyan
    npm.cmd --prefix packages/api-client run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "==> Typechecking mobile app..." -ForegroundColor Cyan
    npm.cmd --prefix apps/mobile run typecheck
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Push-Location $MobileDir
    try {
        if (-not $SkipPrebuild -or -not (Test-Path (Join-Path $MobileDir "android"))) {
            Write-Host "==> Running Expo prebuild for Android..." -ForegroundColor Cyan
            npx.cmd expo prebuild --platform android --clean
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        } else {
            Write-Host "==> Skipping Expo prebuild (-SkipPrebuild)." -ForegroundColor Yellow
        }

        Push-Location (Join-Path $MobileDir "android")
        try {
            Write-Host "==> Building release APK via Gradle..." -ForegroundColor Cyan
            .\gradlew.bat --init-script $InitScript assembleRelease
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        } finally {
            Pop-Location
        }
    } finally {
        Pop-Location
    }

    $AppJson = Get-Content (Join-Path $MobileDir "app.json") -Raw | ConvertFrom-Json
    $Version = $AppJson.expo.version
    $ShortSha = (git rev-parse --short HEAD).Trim()
    if (-not $Tag) {
        $Tag = "mobile-v$Version-$ShortSha"
    }

    New-Item -ItemType Directory -Force -Path $ArtifactsDir | Out-Null
    $BuiltApk = Join-Path $MobileDir "android\app\build\outputs\apk\release\app-release.apk"
    if (-not (Test-Path $BuiltApk)) {
        throw "Expected APK not found at $BuiltApk"
    }

    $OutputApk = Join-Path $ArtifactsDir "finn-$Tag.apk"
    Copy-Item -Force $BuiltApk $OutputApk
    Write-Host "==> APK built: $OutputApk" -ForegroundColor Green

    if ($SkipUpload) {
        Write-Host "==> Skipping GitHub Release upload (-SkipUpload)." -ForegroundColor Yellow
        exit 0
    }

    $GhCmd = (Get-Command gh -ErrorAction SilentlyContinue).Source
    if (-not $GhCmd -and (Test-Path "C:\Program Files\GitHub CLI\gh.exe")) {
        $GhCmd = "C:\Program Files\GitHub CLI\gh.exe"
    }
    if (-not $GhCmd) {
        throw "GitHub CLI (gh) not found. Install gh and run 'gh auth login', or pass -SkipUpload to build locally only."
    }

    $RemoteUrl = (git remote get-url origin 2>$null)
    if (-not $RemoteUrl) {
        throw "Git remote 'origin' is not configured. Add a GitHub remote first, or pass -SkipUpload."
    }

    Write-Host "==> Publishing $OutputApk to GitHub Release $Tag..." -ForegroundColor Cyan
    $PrevEAP = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $null = & $GhCmd release view $Tag 2>$null
    $ReleaseExists = ($LASTEXITCODE -eq 0)
    $ErrorActionPreference = $PrevEAP

    if ($ReleaseExists) {
        & $GhCmd release upload $Tag $OutputApk --clobber
    } else {
        & $GhCmd release create $Tag $OutputApk --title "Finn Mobile $Tag" --notes "Android APK build for Finn Mobile ($Version, commit $ShortSha)." --latest
    }
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "==> Published APK to GitHub Release: $Tag" -ForegroundColor Green
} finally {
    Pop-Location
    Remove-Item -Force $InitScript -ErrorAction SilentlyContinue
}
