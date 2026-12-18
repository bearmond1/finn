$ErrorActionPreference = "Stop"

Write-Host "==> Running ruff check..." -ForegroundColor Cyan
ruff check .
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> Running ruff format check..." -ForegroundColor Cyan
ruff format --check .
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> Running pytest test suite..." -ForegroundColor Cyan
pytest
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> Checking API client build..." -ForegroundColor Cyan
npm.cmd --prefix packages/api-client run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> Checking mobile TypeScript..." -ForegroundColor Cyan
npm.cmd --prefix apps/mobile run typecheck
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> Running mobile unit tests..." -ForegroundColor Cyan
npm.cmd --prefix apps/mobile run test
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> All checks passed!" -ForegroundColor Green
