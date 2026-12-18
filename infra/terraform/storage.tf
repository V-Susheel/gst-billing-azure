# Stores the Excel copy of each issued invoice.
# No shared keys: apps and Terraform use Entra ID (RBAC) only.
resource "azurerm_storage_account" "docs" {
  name                     = substr("st${var.project}${var.environment}${local.suffix}", 0, 24)
  resource_group_name      = azurerm_resource_group.main.name
  location                 = azurerm_resource_group.main.location
  account_kind             = "StorageV2"
  account_tier             = "Standard"
  account_replication_type = "LRS"
  access_tier              = "Hot"

  min_tls_version                 = "TLS1_2"
  https_traffic_only_enabled      = true
  allow_nested_items_to_be_public = false
  shared_access_key_enabled       = false
  default_to_oauth_authentication = true

  blob_properties {
    # Any change to an issued invoice file keeps the previous version.
    versioning_enabled = true

    delete_retention_policy {
      days = 30
    }

    container_delete_retention_policy {
      days = 30
    }
  }

  tags = local.tags
}

# The identity running Terraform needs data-plane access to create containers.
resource "azurerm_role_assignment" "deployer_blob_contributor" {
  scope                = azurerm_storage_account.docs.id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = data.azurerm_client_config.current.object_id
}

resource "azurerm_storage_container" "invoices" {
  name                  = "invoices"
  storage_account_id    = azurerm_storage_account.docs.id
  container_access_type = "private"

  # Role assignments can take a minute to propagate; re-run apply if this fails once.
  depends_on = [azurerm_role_assignment.deployer_blob_contributor]
}

# Old versions of a file are kept for a year, then removed. Current files are never touched here;
# moving each February-to-January year out is handled by the yearly archive job (ADR 0003).
resource "azurerm_storage_management_policy" "docs" {
  storage_account_id = azurerm_storage_account.docs.id

  rule {
    name    = "expire-old-versions"
    enabled = true

    filters {
      blob_types   = ["blockBlob"]
      prefix_match = ["invoices/"]
    }

    actions {
      version {
        delete_after_days_since_creation = 365
      }
    }
  }
}
