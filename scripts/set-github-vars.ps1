<#
  Copies an environment's Terraform outputs into the matching GitHub environment's variables,
  for the deploy workflow. Needs the GitHub CLI (gh auth login once). Nothing secret is copied.

    .\scripts\set-github-vars.ps1 -Env dev                 # -> GitHub environment "test"
    .\scripts\set-github-vars.ps1 -Env prod                # -> GitHub environment "production"

  Without gh: run  .\scripts\tf.ps1 -Env dev output github_environment_variables  and enter the
  values in GitHub -> Settings -> Environments -> test -> Environment variables.
#>
param(
    [Parameter(Mandatory = $true)][ValidateSet('prod', 'dev')][string]$Env,
    [string]$Repo
)
$ErrorActionPreference = 'Stop'
$ghEnv = if ($Env -eq 'prod') { 'production' } else { 'test' }
$json = & (Join-Path $PSScriptRoot 'tf.ps1') -Env $Env output -json github_environment_variables | Out-String
$vars = $json | ConvertFrom-Json
$repoArgs = if ($Repo) { @('--repo', $Repo) } else { @() }
foreach ($p in $vars.PSObject.Properties) {
    if ($null -eq $p.Value -or "$($p.Value)" -eq '') { continue }
    gh variable set $p.Name --env $ghEnv --body "$($p.Value)" @repoArgs
    if ($LASTEXITCODE) { throw "gh variable set $($p.Name) failed" }
    Write-Host "  $ghEnv  $($p.Name)"
}
Write-Host "Done. Check GitHub -> Settings -> Environments -> $ghEnv."
