# Logical SQL server: Entra ID authentication only, no SQL passwords.
resource "azurerm_mssql_server" "main" {
  name                          = "sql-${local.name}-${local.suffix}"
  resource_group_name           = azurerm_resource_group.main.name
  location                      = azurerm_resource_group.main.location
  version                       = "12.0"
  minimum_tls_version           = "1.2"
  public_network_access_enabled = true

  azuread_administrator {
    login_username              = var.sql_admin_login
    object_id                   = var.sql_admin_object_id
    azuread_authentication_only = true
  }

  identity {
    type = "SystemAssigned"
  }

  tags = local.tags
}

# Lets Azure services (the Functions app) reach the server.
# Tightened to the Functions outbound IPs or a private endpoint later.
resource "azurerm_mssql_firewall_rule" "allow_azure_services" {
  name             = "AllowAzureServices"
  server_id        = azurerm_mssql_server.main.id
  start_ip_address = "0.0.0.0"
  end_ip_address   = "0.0.0.0"
}

# Azure SQL Database free offer: serverless General Purpose,
# 100,000 vCore-seconds + 32 GB data free every month.
# AutoPause means it pauses until next month instead of ever billing.
# Created with azapi because azurerm_mssql_database does not expose
# useFreeLimit / freeLimitExhaustionBehavior.
resource "azapi_resource" "sql_database" {
  type      = "Microsoft.Sql/servers/databases@2023-08-01-preview"
  name      = "sqldb-${local.name}"
  parent_id = azurerm_mssql_server.main.id
  location  = azurerm_resource_group.main.location
  tags      = local.tags

  body = {
    sku = {
      name     = "GP_S_Gen5" # Azure stores capacity separately; "_2" here causes a permanent diff
      tier     = "GeneralPurpose"
      family   = "Gen5"
      capacity = 2
    }
    properties = {
      useFreeLimit                = true
      freeLimitExhaustionBehavior = "AutoPause"
      minCapacity                 = 0.5
      maxSizeBytes                = 34359738368 # 32 GB, the free-offer limit
      collation                   = "SQL_Latin1_General_CP1_CI_AS"
      zoneRedundant               = false
    }
  }

  response_export_values = ["properties.currentServiceObjectiveName", "properties.status"]
}
