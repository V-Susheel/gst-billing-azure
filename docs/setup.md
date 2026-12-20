# Setup

How to deploy your own copy. Everything stays inside Azure free allowances.

## Prerequisites

- An Azure **pay-as-you-go** subscription (the SQL free offer needs a paid subscription; it still costs ₹0 within limits)
- Azure CLI 2.60+ and Terraform 1.9+
- `sqlcmd` (go-sqlcmd) for running migrations

## 1. Remote state (once)

```bash
az login
./scripts/bootstrap-tfstate.sh centralindia
# copy the printed block into infra/terraform/backend.hcl
```

## 2. Create the owner's sign-in (once)

Only people in your own Entra tenant who are on the allow-list can use the app (ADR 0004).

1. Portal → **Microsoft Entra ID → Users → New user**: e.g. `owner@<tenant>.onmicrosoft.com`, with a temporary password.
2. **Entra ID → Properties → Manage security defaults**: make sure they are **Enabled** (forces Microsoft Authenticator MFA).
3. Sign in once as the owner at https://myapps.microsoft.com to set the permanent password and register Authenticator on his phone.
4. Get the object IDs for the allow-list:
   ```bash
   az ad user show --id owner@<tenant>.onmicrosoft.com --query id -o tsv
   az ad signed-in-user show --query id -o tsv   # you, the admin
   ```

## 3. Variables

```bash
cd infra/terraform
cp terraform.tfvars.example terraform.tfvars
az ad signed-in-user show --query "{name:userPrincipalName, id:id}"
# put those into sql_admin_login / sql_admin_object_id
# put the owner and admin object IDs into allowed_user_object_ids
```

## 4. Deploy

```bash
terraform init -backend-config=backend.hcl
terraform plan -out tfplan
terraform apply tfplan
```

If creating the `invoices` container fails with a 403 the first time, the role assignment is still propagating. Wait a minute and run `terraform apply` again.

## 5. Create the schema

```bash
SERVER=$(terraform output -raw sql_server_fqdn)
DB=$(terraform output -raw sql_database_name)

# Allow your current IP for this session (remove afterwards)
MYIP=$(curl -s https://api.ipify.org)
az sql server firewall-rule create -g $(terraform output -raw resource_group_name) \
  -s ${SERVER%%.*} -n my-ip --start-ip-address $MYIP --end-ip-address $MYIP

sqlcmd -S $SERVER -d $DB --authentication-method ActiveDirectoryDefault -i ../../db/migrations/V001__initial_schema.sql
sqlcmd -S $SERVER -d $DB --authentication-method ActiveDirectoryDefault -i ../../db/migrations/V002__invoice_layout_and_revisions.sql
sqlcmd -S $SERVER -d $DB --authentication-method ActiveDirectoryDefault -b -i ../../db/migrations/V003__yearly_feb_archive.sql
sqlcmd -S $SERVER -d $DB --authentication-method ActiveDirectoryDefault -b -i ../../db/migrations/V004__firm_bank_accounts.sql
sqlcmd -S $SERVER -d $DB --authentication-method ActiveDirectoryDefault -b -i ../../db/migrations/V005__letterhead_snapshot_and_cancel.sql
sqlcmd -S $SERVER -d $DB --authentication-method ActiveDirectoryDefault -b -i ../../db/migrations/V006__ledger_allocations.sql
sqlcmd -S $SERVER -d $DB --authentication-method ActiveDirectoryDefault -i ../../db/seed/sample_data.sql   # dev only

# Let the Function App's managed identity use the database (no passwords)
sqlcmd -S $SERVER -d $DB --authentication-method ActiveDirectoryDefault \
  -v FUNC_APP="$(terraform output -raw function_app_name)" -i ../../db/grants.sql
```

The first connection may take up to a minute while the serverless database resumes.

## 5b. Load the real firm details

Copy `db/firm-details.example.sql` to `db/local/firm-details.sql` (git-ignored), fill in each firm's
name, address, mobile, GSTIN, its bank accounts (one marked as default) and the next invoice numbers, then run:

```powershell
sqlcmd -S $SERVER -d $DB --authentication-method ActiveDirectoryDefault -b -i ..\..\db\local\firm-details.sql
```

It prints the firms the web page will show. Run it again whenever a detail changes.

## 6. Check free-tier settings

In the portal: SQL database → Overview should show **Free offer applied**, and Compute + storage should say **Auto-pause the database until next month** when the free limit is reached.

## 7. Deploy and test the API

Publish with production packages only (no test tools). From the repo root, in PowerShell:

```powershell
.\api\scripts\publish-api.ps1 -FunctionApp (terraform "-chdir=infra\terraform" output -raw function_app_name)
```

Then check it:

```bash
cd api

API=$(terraform -chdir=../infra/terraform output -raw api_base_url)
curl -s $API/health                 # {"status":"ok"}
curl -s -o /dev/null -w "%{http_code}\n" $API/me   # 401: no sign-in, no data
```

## 8. Build and deploy the web page

Create `app/.env.production.local` (git-ignored) from `app/.env.example`, using `terraform output`
for `tenant_id`, `spa_client_id`, `api_client_id` and `api_base_url`. Then, from `app/`:

```powershell
npm ci; npm test; npm run build
$token = terraform "-chdir=..\infra\terraform" output -raw static_web_app_api_key
npx @azure/static-web-apps-cli deploy .\dist --deployment-token $token --env production
Remove-Variable token
```

The public demo goes to its own site and needs no settings:

```powershell
npm run build:demo
$token = terraform "-chdir=..\infra\terraform" output -raw demo_site_api_key
npx @azure/static-web-apps-cli deploy .\dist --deployment-token $token --env production
Remove-Variable token
```

To run the page on your PC against the real API, put the same values in `app/.env.development.local`,
add `dev_cors_origins = ["http://localhost:5173"]` to `terraform.tfvars`, apply, and run `npm run dev`.
Remove the origin again when you're done.

## Known gotchas (Windows / PowerShell)

- Quote Terraform options whose value contains a dot: `terraform init "-backend-config=backend.hcl"`, `terraform "-chdir=..\infra\terraform" output`.
- `az ... --query` with brackets and parentheses breaks under `cmd.exe`; use simple queries like `--query "[].name"`.
- If your account belongs to several directories, pass `--tenant <tenant_id>` to `az login`.
- After any apply that changes Function App settings, check `AzureWebJobsStorage` (plain, without `__`) hasn't reappeared; delete it if so.
- The first SQL connection after idle may fail with "not currently available" while the database resumes. The API answers `503` with `code: DB_WAKING` and the web page retries by itself; from PowerShell, retry after a minute.
- `Invoke-RestMethod` in Windows PowerShell 5 passes a JSON list down the pipe as one object: save it to a variable first (`$docs = Invoke-RestMethod …; $docs | Select-Object …`).
- `/api/documents/{id}` takes the document ID (the row number), not the invoice number.

## Tear down

```bash
terraform destroy
```
