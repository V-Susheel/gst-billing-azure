<#
  Publishes the API with production packages only (no test tools).
  Usage, from the repo root:  .\api\scripts\publish-api.ps1 -FunctionApp <your-function-app-name>
  Day 8 replaces this with the GitHub Actions pipeline.
#>
param([Parameter(Mandatory = $true)][string]$FunctionApp)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    npm ci;                   if ($LASTEXITCODE) { throw 'npm ci failed' }
    npm test;                 if ($LASTEXITCODE) { throw 'tests failed' }
    npm run build;            if ($LASTEXITCODE) { throw 'build failed' }
    npm prune --omit=dev;     if ($LASTEXITCODE) { throw 'npm prune failed' }
    # Already built, so publish the JavaScript as-is (no local or remote build).
    func azure functionapp publish $FunctionApp --javascript
    if ($LASTEXITCODE) { throw 'publish failed' }
}
finally {
    # Put the test tools back for local development.
    npm ci | Out-Null
    Pop-Location
}
