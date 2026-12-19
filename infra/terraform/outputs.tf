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
