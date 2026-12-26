output "resource_group_name" {
  value = azurerm_resource_group.main.name
}

output "sql_server_fqdn" {
  value = azurerm_mssql_server.main.fully_qualified_domain_name
}

output "sql_database_name" {
  value = azapi_resource.sql_database.name
}

output "storage_account_name" {
  value = azurerm_storage_account.docs.name
}

output "invoices_container_name" {
  value = azurerm_storage_container.invoices.name
}

output "static_web_app_hostname" {
  value = azurerm_static_web_app.app.default_host_name
}

output "static_web_app_api_key" {
  description = "Deployment token for the PWA pipeline. Store it as a GitHub secret; never print it in CI logs."
  value       = azurerm_static_web_app.app.api_key
  sensitive   = true
}

output "function_app_name" {
  description = "Use as FUNC_APP when running db/grants.sql."
  value       = azurerm_function_app_flex_consumption.api.name
}

output "api_base_url" {
  value = "https://${azurerm_function_app_flex_consumption.api.default_hostname}/api"
}

output "tenant_id" {
  value = data.azurerm_client_config.current.tenant_id
}

output "api_client_id" {
  value = azuread_application.api.client_id
}

output "spa_client_id" {
  description = "Client ID for MSAL.js in the web app."
  value       = azuread_application.spa.client_id
}

output "demo_site_hostname" {
  value = one(azurerm_static_web_app.demo[*].default_host_name)
}

output "demo_site_api_key" {
  description = "Deployment token for the public demo site."
  value       = one(azurerm_static_web_app.demo[*].api_key)
  sensitive   = true
}

output "static_web_app_name" {
  value = azurerm_static_web_app.app.name
}

output "deploy_client_id" {
  description = "Client ID of the GitHub Actions deploy identity (no secret; GitHub signs in with OIDC)."
  value       = one(azuread_application.deploy[*].client_id)
}

# Everything the deploy workflow needs, as GitHub environment variables. None of these are
# secrets: there is no password or key; the site's deployment token is read at deploy time.
output "github_environment_variables" {
  value = {
    AZURE_CLIENT_ID       = one(azuread_application.deploy[*].client_id)
    AZURE_TENANT_ID       = data.azurerm_client_config.current.tenant_id
    AZURE_SUBSCRIPTION_ID = data.azurerm_client_config.current.subscription_id
    RESOURCE_GROUP        = azurerm_resource_group.main.name
    FUNCTION_APP_NAME     = azurerm_function_app_flex_consumption.api.name
    STATIC_WEB_APP_NAME   = azurerm_static_web_app.app.name
    DEMO_SITE_NAME        = one(azurerm_static_web_app.demo[*].name)
    SITE_URL              = "https://${azurerm_static_web_app.app.default_host_name}"
    API_BASE_URL          = "https://${azurerm_function_app_flex_consumption.api.default_hostname}/api"
    SPA_CLIENT_ID         = azuread_application.spa.client_id
    API_CLIENT_ID         = azuread_application.api.client_id
  }
}
