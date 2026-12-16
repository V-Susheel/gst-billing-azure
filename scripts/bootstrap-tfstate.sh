#!/usr/bin/env bash
# Creates the storage account that holds Terraform remote state.
# Run once per subscription, after `az login`.
# Usage: ./scripts/bootstrap-tfstate.sh [location]
set -euo pipefail

LOCATION="${1:-centralindia}"
RG="rg-gstbill-tfstate"
SUFFIX="$(tr -dc 'a-z0-9' </dev/urandom | head -c 5)"
SA="stgstbilltfstate${SUFFIX}"
CONTAINER="tfstate"

ME="$(az ad signed-in-user show --query id -o tsv)"

az group create --name "$RG" --location "$LOCATION" --output none

az storage account create \
  --name "$SA" \
  --resource-group "$RG" \
  --location "$LOCATION" \
  --sku Standard_LRS \
  --kind StorageV2 \
  --min-tls-version TLS1_2 \
  --allow-blob-public-access false \
  --allow-shared-key-access false \
  --output none

az storage account blob-service-properties update \
  --account-name "$SA" \
  --resource-group "$RG" \
  --enable-versioning true \
  --enable-delete-retention true \
  --delete-retention-days 30 \
  --output none

az role assignment create \
  --assignee-object-id "$ME" \
  --assignee-principal-type User \
  --role "Storage Blob Data Contributor" \
  --scope "$(az storage account show -n "$SA" -g "$RG" --query id -o tsv)" \
  --output none

echo "Waiting 60s for the role assignment to propagate..."
sleep 60

az storage container create \
  --name "$CONTAINER" \
  --account-name "$SA" \
  --auth-mode login \
  --output none

cat <<EOF

Done. Put this in infra/terraform/backend.hcl (git-ignored):

resource_group_name  = "$RG"
storage_account_name = "$SA"
container_name       = "$CONTAINER"
key                  = "prod.terraform.tfstate"
use_azuread_auth     = true
EOF
