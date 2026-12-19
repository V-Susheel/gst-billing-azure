# The API: a standalone Flex Consumption Function App (free monthly grant).
# Standalone because Static Web Apps Free cannot link one, and managed SWA
# functions have no managed identity or timer triggers (ADR 0004).

resource "azurerm_storage_container" "func_deploy" {
  name                  = "func-deploy"
  storage_account_id    = azurerm_storage_account.docs.id
  container_access_type = "private"
  depends_on            = [azurerm_role_assignment.deployer_blob_contributor]
}

resource "azurerm_log_analytics_workspace" "main" {
  name                = "log-${local.name}"
  resource_group_name = azurerm_resource_group.main.name
  location            = var.functions_location
  sku                 = "PerGB2018"
  retention_in_days   = 30
  daily_quota_gb      = 0.1 # hard cap keeps logging inside the free allowance
  tags                = local.tags
}

resource "azurerm_application_insights" "main" {
  name                = "appi-${local.name}"
  resource_group_name = azurerm_resource_group.main.name
  location            = var.functions_location
  workspace_id        = azurerm_log_analytics_workspace.main.id
  application_type    = "Node.JS"
  tags                = local.tags
}

resource "azurerm_service_plan" "func" {
  name                = "asp-${local.name}"
  resource_group_name = azurerm_resource_group.main.name
  location            = var.functions_location
  os_type             = "Linux"
  sku_name            = "FC1"
  tags                = local.tags
}

resource "azurerm_function_app_flex_consumption" "api" {
  name                = "func-${local.name}-${local.suffix}"
  resource_group_name = azurerm_resource_group.main.name
  location            = var.functions_location
  service_plan_id     = azurerm_service_plan.func.id

  storage_container_type      = "blobContainer"
  storage_container_endpoint  = "${azurerm_storage_account.docs.primary_blob_endpoint}${azurerm_storage_container.func_deploy.name}"
  storage_authentication_type = "SystemAssignedIdentity"

  runtime_name           = "node"
  runtime_version        = "22" # mssql 12 / tedious 20 need Node 22+ (Promise.withResolvers)
  maximum_instance_count = 10
  instance_memory_in_mb  = 2048
  https_only             = true

  identity {
    type = "SystemAssigned"
  }

  site_config {
    application_insights_connection_string = azurerm_application_insights.main.connection_string

    cors {
      allowed_origins     = concat(["https://${azurerm_static_web_app.app.default_host_name}"], var.dev_cors_origins)
      support_credentials = false
    }
  }

  app_settings = {
    AzureWebJobsStorage__accountName = azurerm_storage_account.docs.name
    TENANT_ID                        = data.azurerm_client_config.current.tenant_id
    API_CLIENT_ID                    = azuread_application.api.client_id
    REQUIRED_ROLE                    = "Billing.User"
    ALLOWED_USER_OIDS                = join(",", var.allowed_user_object_ids)
    SQL_SERVER                       = azurerm_mssql_server.main.fully_qualified_domain_name
    SQL_DATABASE                     = azapi_resource.sql_database.name
    INVOICES_CONTAINER_URL           = "${azurerm_storage_account.docs.primary_blob_endpoint}${azurerm_storage_container.invoices.name}"
  }

  tags = local.tags

  # Azure adds this tag to link the app to Application Insights
  lifecycle {
    ignore_changes = [tags["hidden-link: /app-insights-resource-id"]]
  }
}

# Managed identity: read/write invoice files and its own deployment package.
resource "azurerm_role_assignment" "func_blob_owner" {
  scope                = azurerm_storage_account.docs.id
  role_definition_name = "Storage Blob Data Owner"
  principal_id         = azurerm_function_app_flex_consumption.api.identity[0].principal_id
}
