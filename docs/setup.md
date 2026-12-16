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

## 2. Variables

```bash
cd infra/terraform
cp terraform.tfvars.example terraform.tfvars
az ad signed-in-user show --query "{name:userPrincipalName, id:id}"
# put those into sql_admin_login / sql_admin_object_id
```

## 3. Deploy

```bash
terraform init -backend-config=backend.hcl
terraform plan -out tfplan
terraform apply tfplan
```

If creating the `invoices` container fails with a 403 the first time, the role assignment is still propagating. Wait a minute and run `terraform apply` again.

## 4. Create the schema

```bash
SERVER=$(terraform output -raw sql_server_fqdn)
DB=$(terraform output -raw sql_database_name)

# Allow your current IP for this session (remove afterwards)
MYIP=$(curl -s https://api.ipify.org)
az sql server firewall-rule create -g $(terraform output -raw resource_group_name) \
  -s ${SERVER%%.*} -n my-ip --start-ip-address $MYIP --end-ip-address $MYIP

sqlcmd -S $SERVER -d $DB --authentication-method ActiveDirectoryDefault -i ../../db/migrations/V001__initial_schema.sql
sqlcmd -S $SERVER -d $DB --authentication-method ActiveDirectoryDefault -i ../../db/seed/sample_data.sql   # dev only
```

The first connection may take up to a minute while the serverless database resumes.

## 5. Check free-tier settings

In the portal: SQL database → Overview should show **Free offer applied**, and Compute + storage should say **Auto-pause the database until next month** when the free limit is reached.

## Tear down

```bash
terraform destroy
```
