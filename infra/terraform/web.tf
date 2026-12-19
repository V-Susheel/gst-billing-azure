# Hosts the PWA. Free plan: SSL, custom domain, 100 GB bandwidth / month, no SLA.
resource "azurerm_static_web_app" "app" {
  name                = "swa-${local.name}"
  resource_group_name = azurerm_resource_group.main.name
  location            = var.static_web_app_location
  sku_tier            = "Free"
  sku_size            = "Free"
  tags                = local.tags
}

# Public demo for the resume link (ADR 0005): a second free Static Web App serving the web
# page built in demo mode. No sign-in, no API, no database; sample data lives in the browser.
resource "azurerm_static_web_app" "demo" {
  count               = var.create_demo_site && var.environment == "prod" ? 1 : 0
  name                = "swa-${local.name}-demo"
  resource_group_name = azurerm_resource_group.main.name
  location            = var.static_web_app_location
  sku_tier            = "Free"
  sku_size            = "Free"
  tags                = merge(local.tags, { purpose = "public-demo" })
}
