#!/usr/bin/env bash
set -e

# Export openapi.json from Python
python3 -c "import json; from finnapi.main import app; open('openapi.json', 'w').write(json.dumps(app.openapi(), indent=2))"

# Generate TypeScript client types
npx openapi-typescript openapi.json -o packages/api-client/src/schema.d.ts

echo "TypeScript API client generated at packages/api-client/src/schema.d.ts"
