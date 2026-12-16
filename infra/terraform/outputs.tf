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
