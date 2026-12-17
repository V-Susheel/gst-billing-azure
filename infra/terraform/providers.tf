provider "azurerm" {
  features {
    resource_group {
      prevent_deletion_if_contains_resources = true
    }
  }

  # Use Entra ID (not account keys) for blob data-plane calls.
  storage_use_azuread = true

  # Null falls back to the ARM_SUBSCRIPTION_ID environment variable (used in CI).
  subscription_id = var.subscription_id
}

provider "azapi" {}

# App registrations and role assignments in the same Entra tenant.
provider "azuread" {}

data "azurerm_client_config" "current" {}
