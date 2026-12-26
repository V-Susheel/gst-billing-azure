# Deployment from GitHub Actions without stored secrets (Day 8).
#
# Each environment gets its own deploy identity. GitHub proves which repository and which
# GitHub environment ("test" or "production") a workflow job runs in (OpenID Connect), and
# Entra ID only issues a token when both match the federated credential below. The identity
# can deploy code to this environment's Function App and sites, and nothing else: it can't
# read the database, the invoices, or change any infrastructure.

locals {
  deploy_enabled     = var.github_repository != null
  # GitHub repositories created after mid-2026 put the owner and repository IDs in the OIDC subject
  # (repo:owner@123/repo@456:...). Those IDs never change or get reused, unlike names.
  github_subject_repo = var.github_ids == null ? var.github_repository : format(
    "%s@%d/%s@%d",
    split("/", var.github_repository)[0], var.github_ids.owner_id,
    split("/", var.github_repository)[1], var.github_ids.repository_id,
  )
  github_environment = coalesce(var.github_environment, var.environment == "prod" ? "production" : "test")
}

resource "azuread_application" "deploy" {
  count            = local.deploy_enabled ? 1 : 0
  display_name     = "gst-billing-deploy-${var.environment}"
  sign_in_audience = "AzureADMyOrg"
}

resource "azuread_service_principal" "deploy" {
  count     = local.deploy_enabled ? 1 : 0
  client_id = azuread_application.deploy[0].client_id
}

# Trusts tokens from GitHub Actions jobs that run in this repository's GitHub environment only
# (not branches, pull requests or forks).
resource "azuread_application_federated_identity_credential" "github" {
  count          = local.deploy_enabled ? 1 : 0
  application_id = azuread_application.deploy[0].id
  display_name   = "github-${local.github_environment}"
  description    = "GitHub Actions, ${var.github_repository}, environment ${local.github_environment}"
  audiences      = ["api://AzureADTokenExchange"]
  issuer         = "https://token.actions.githubusercontent.com"
  subject        = "repo:${local.github_subject_repo}:environment:${local.github_environment}"
}

# Publish code to the Function App (az functionapp deploy).
resource "azurerm_role_assignment" "deploy_function_app" {
  count                = local.deploy_enabled ? 1 : 0
  scope                = azurerm_function_app_flex_consumption.api.id
  role_definition_name = "Website Contributor"
  principal_id         = azuread_service_principal.deploy[0].object_id
}

# Read the Static Web App's deployment token at deploy time, so it is never stored in GitHub.
resource "azurerm_role_assignment" "deploy_site" {
  count                = local.deploy_enabled ? 1 : 0
  scope                = azurerm_static_web_app.app.id
  role_definition_name = "Contributor"
  principal_id         = azuread_service_principal.deploy[0].object_id
}

resource "azurerm_role_assignment" "deploy_demo_site" {
  count                = local.deploy_enabled && length(azurerm_static_web_app.demo) > 0 ? 1 : 0
  scope                = azurerm_static_web_app.demo[0].id
  role_definition_name = "Contributor"
  principal_id         = azuread_service_principal.deploy[0].object_id
}
