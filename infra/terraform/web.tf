# Hosts the PWA. Free plan: SSL, custom domain, 100 GB bandwidth / month, no SLA.
resource "azurerm_static_web_app" "app" {
  name                = "swa-${local.name}"
  resource_group_name = azurerm_resource_group.main.name
  location            = var.static_web_app_location
  sku_tier            = "Free"
  sku_size            = "Free"
  tags                = local.tags
}
