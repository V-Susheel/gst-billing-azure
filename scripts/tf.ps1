<#
  Runs Terraform for one environment, keeping each environment's state and settings apart.

    .\scripts\tf.ps1 -Env prod plan        uses terraform.tfvars + backend.hcl      (as before)
    .\scripts\tf.ps1 -Env dev  plan        uses dev.tfvars       + backend-dev.hcl
    .\scripts\tf.ps1 -Env dev  apply       applies the plan made by "plan"
    .\scripts\tf.ps1 -Env dev  output github_environment_variables

  Each environment gets its own .terraform folder, so switching never mixes up state.
#>
param(
    [Parameter(Mandatory = $true)][ValidateSet('prod', 'dev')][string]$Env,
    [Parameter(Mandatory = $true, Position = 0)][string]$Command,
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest
)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $PSScriptRoot '..\infra\terraform' | Resolve-Path
$varFile = if ($Env -eq 'prod') { 'terraform.tfvars' } else { "$Env.tfvars" }
$backend = if ($Env -eq 'prod') { 'backend.hcl' } else { "backend-$Env.hcl" }
$plan = "tfplan-$Env"

foreach ($f in $varFile, $backend) {
    if (-not (Test-Path (Join-Path $dir $f))) { throw "Missing infra\terraform\$f (copy it from the .example file)" }
}

$env:TF_DATA_DIR = if ($Env -eq 'prod') { '.terraform' } else { ".terraform-$Env" }
Push-Location $dir
try {
    if (-not (Test-Path (Join-Path $env:TF_DATA_DIR 'terraform.tfstate'))) {
        terraform init "-backend-config=$backend"
        if ($LASTEXITCODE) { throw 'terraform init failed' }
    }
    switch ($Command) {
        'plan'  { terraform plan "-var-file=$varFile" "-out=$plan" @Rest }
        'apply' { terraform apply @Rest $plan }
        default { terraform $Command @Rest }
    }
    if ($LASTEXITCODE) { throw "terraform $Command failed" }
}
finally {
    Remove-Item Env:TF_DATA_DIR -ErrorAction SilentlyContinue
    Pop-Location
}
