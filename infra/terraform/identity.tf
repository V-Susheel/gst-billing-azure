# Sign-in setup (ADR 0004): single-tenant app registrations, an app role,
# "assignment required", and only the listed users assigned.

resource "random_uuid" "scope_id" {}
resource "random_uuid" "role_id" {}

# The API. Tokens for it carry the Billing.User role only for assigned users.
resource "azuread_application" "api" {
  display_name     = "gst-billing-api-${var.environment}"
  sign_in_audience = "AzureADMyOrg" # this tenant only

  api {
    requested_access_token_version = 2

    oauth2_permission_scope {
      id                         = random_uuid.scope_id.result
      value                      = "Invoices.ReadWrite"
      type                       = "User"
      enabled                    = true
      admin_consent_display_name = "Read and write invoices"
      admin_consent_description  = "Create, read and update invoices and ledger entries."
      user_consent_display_name  = "Read and write invoices"
      user_consent_description   = "Create, read and update invoices and ledger entries."
    }
  }

  app_role {
    id                   = random_uuid.role_id.result
    value                = "Billing.User"
    display_name         = "Billing user"
    description          = "Can use the billing app."
    allowed_member_types = ["User"]
    enabled              = true
  }

  # The URI is managed by azuread_application_identifier_uri.api below
  lifecycle {
    ignore_changes = [identifier_uris]
  }
}

resource "azuread_application_identifier_uri" "api" {
  application_id = azuread_application.api.id
  identifier_uri = "api://${azuread_application.api.client_id}"
}

resource "azuread_service_principal" "api" {
  client_id                    = azuread_application.api.client_id
  app_role_assignment_required = true
}

# The browser app (MSAL.js, auth code + PKCE). No secret.
resource "azuread_application" "spa" {
  display_name     = "gst-billing-web-${var.environment}"
  sign_in_audience = "AzureADMyOrg"

  single_page_application {
    redirect_uris = [
      "https://${azurerm_static_web_app.app.default_host_name}/",
      "http://localhost:5173/",
    ]
  }

  required_resource_access {
    resource_app_id = azuread_application.api.client_id

    resource_access {
      id   = random_uuid.scope_id.result
      type = "Scope"
    }
  }
}

resource "azuread_service_principal" "spa" {
  client_id                    = azuread_application.spa.client_id
  app_role_assignment_required = true
}

# Pre-consent so the owner never sees a permissions prompt.
resource "azuread_service_principal_delegated_permission_grant" "spa_to_api" {
  service_principal_object_id          = azuread_service_principal.spa.object_id
  resource_service_principal_object_id = azuread_service_principal.api.object_id
  claim_values                         = ["Invoices.ReadWrite"]
}

# Only these people get the role (owner + admin).
resource "azuread_app_role_assignment" "api_users" {
  for_each            = toset(var.allowed_user_object_ids)
  app_role_id         = random_uuid.role_id.result
  principal_object_id = each.value
  resource_object_id  = azuread_service_principal.api.object_id
}

# Assignment is also required to sign in to the web app itself.
resource "azuread_app_role_assignment" "spa_users" {
  for_each            = toset(var.allowed_user_object_ids)
  app_role_id         = "00000000-0000-0000-0000-000000000000" # default access
  principal_object_id = each.value
  resource_object_id  = azuread_service_principal.spa.object_id
}
