$ErrorActionPreference = "Stop"

# Export openapi.json from Python
python -c "import json; from finnapi.main import app; open('openapi.json', 'w').write(json.dumps(app.openapi(), indent=2))"

# Generate TypeScript client types
npx.cmd openapi-typescript openapi.json -o packages/api-client/src/schema.d.ts

Write-Host "TypeScript API client generated at packages/api-client/src/schema.d.ts" -ForegroundColor Green
