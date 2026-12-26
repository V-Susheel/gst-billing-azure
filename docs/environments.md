# Test environment and deployment pipeline

How changes reach the owner (ADR 0005):

```
merge to main ─▶ build once ─▶ deploy to TEST ─▶ smoke test ─▶ wait for your approval ─▶ deploy to PRODUCTION ─▶ smoke test
                 (tests run)    (automatic)                    (GitHub "production"        (+ public demo)
                                                                environment)
```

No passwords or keys are stored in GitHub. Each environment has its own deploy identity
(`infra/terraform/deploy.tf`) that Entra ID trusts only for GitHub Actions jobs running in the
matching GitHub environment of this repository.

All commands are PowerShell, from the repository root.

## 1. Create the test environment (once)

GitHub repositories created after mid-2026 sign in to Azure with an ID-based subject
(`repo:<owner>@<owner_id>/<repo>@<repo_id>:environment:test`), so Terraform needs the two numbers:

```powershell
gh api repos/<your-user>/gst-billing-azure --jq "{owner_id: .owner.id, repository_id: .id}"
```

Put them in both `dev.tfvars` and `terraform.tfvars` as
`github_ids = { owner_id = <owner_id>, repository_id = <repository_id> }`.

1. Copy the examples and fill them in:
   ```powershell
   copy infra\terraform\dev.tfvars.example     infra\terraform\dev.tfvars
   copy infra\terraform\backend-dev.hcl.example infra\terraform\backend-dev.hcl
   notepad infra\terraform\dev.tfvars
   notepad infra\terraform\backend-dev.hcl
   ```
   - `backend-dev.hcl`: the same storage account as `backend.hcl`, with `key = "dev.terraform.tfstate"`.
   - `dev.tfvars`: same `location` as production (all free SQL databases in a subscription share one region), your own object ID only, `github_repository = "<your-user>/gst-billing-azure"`, and `github_ids` (below).
2. Create it:
   ```powershell
   .\scripts\tf.ps1 -Env dev plan
   .\scripts\tf.ps1 -Env dev apply
   ```
   This creates `rg-gstbill-dev` with its own database, API, site, sign-in apps, budget and deploy identity.
   On a brand-new environment the first apply may stop with *"Provider produced inconsistent final plan … site_config[0].cors"*. That's a known azurerm quirk: the site's address isn't known until the site exists. Everything else was created and saved in the state, so run `plan` and `apply` again and only the Function App is added.
3. Prepare its database (allow your IP on the new SQL server first, as on Day 1):
   ```powershell
   $S = .\scripts\tf.ps1 -Env dev output -raw sql_server_fqdn
   $D = .\scripts\tf.ps1 -Env dev output -raw sql_database_name
   $F = .\scripts\tf.ps1 -Env dev output -raw function_app_name
   Get-ChildItem db\migrations\V*.sql | Sort-Object Name | ForEach-Object {
     sqlcmd -S $S -d $D --authentication-method ActiveDirectoryDefault -b -i $_.FullName
   }
   sqlcmd -S $S -d $D --authentication-method ActiveDirectoryDefault -b -v FUNC_APP="$F" -i db\grants.sql
   sqlcmd -S $S -d $D --authentication-method ActiveDirectoryDefault -b -i db\seed\sample_data.sql
   ```
   The test database holds sample data only; never load real firm details there.

## 2. Give production its deploy identity (once)

Add to `infra\terraform\terraform.tfvars`:

```hcl
github_repository = "<your-user>/gst-billing-azure"
```

```powershell
.\scripts\tf.ps1 -Env prod plan     # expect 6 to add, 0 to change, 0 to destroy
.\scripts\tf.ps1 -Env prod apply
```

## 3. GitHub environments (once)

In **GitHub → Settings → Environments**:

| Environment | Deployment branches | Protection |
|---|---|---|
| `test` | Selected branches: `main` | none |
| `production` | Selected branches: `main` | **Required reviewers: you** |

Then copy each environment's settings into GitHub (needs the GitHub CLI and `gh auth login` once):

```powershell
.\scripts\set-github-vars.ps1 -Env dev     # -> test
.\scripts\set-github-vars.ps1 -Env prod    # -> production
```

Without the GitHub CLI: run `.\scripts\tf.ps1 -Env dev output github_environment_variables` and
add each value under the environment's **Environment variables** (not secrets; none of them are).

## 4. Every change from now on

1. Open a pull request; CI runs. Merge it.
2. **Actions → deploy** builds once and deploys to **test**, then runs the smoke test.
3. If the run summary lists **new database migrations**, run them on the test database, check the change on the test site, then run them on the production database.
4. Click **Review deployments → production → Approve**. Production and the public demo are deployed with the same build, then smoke-tested.

`api\scripts\publish-api.ps1` and the manual Static Web Apps deploys are no longer needed; keep them for emergencies.

## Storage sign-in

The Function App signs in to its storage with its managed identity (`AzureWebJobsStorage__accountName`),
and key access is turned off on the storage account. If a key-based `AzureWebJobsStorage` setting
appears (some Azure tools add one), the app logs `Unable to access AzureWebJobsStorage …
AuthenticationFailed` and won't start. The deploy step removes that setting before each upload.

## What the smoke test checks

API health; `/me` and `/documents` refuse calls without sign-in (401); the page loads; its
`config.json` points at this environment's API; the Content-Security-Policy header is present.
A failure stops the run, so a broken test deployment never reaches production.
