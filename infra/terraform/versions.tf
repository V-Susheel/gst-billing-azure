terraform {
  required_version = ">= 1.9.0"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.30" # azurerm_function_app_flex_consumption
    }
    azuread = {
      source  = "hashicorp/azuread"
      version = "~> 3.0"
    }
    # azapi is used where azurerm does not yet expose a property
    # (Azure SQL free offer: useFreeLimit / freeLimitExhaustionBehavior).
    azapi = {
      source  = "Azure/azapi"
      version = "~> 2.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # Remote state in Azure Storage. Values come from backend.hcl
  # (see scripts/bootstrap-tfstate.sh and docs/setup.md).
  backend "azurerm" {}
}
