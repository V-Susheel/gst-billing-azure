variable "subscription_id" {
  description = "Azure subscription ID. Leave null to use ARM_SUBSCRIPTION_ID."
  type        = string
  default     = null
}

variable "project" {
  description = "Short project name used in resource names."
  type        = string
  default     = "gstbill"

  validation {
    condition     = can(regex("^[a-z0-9]{3,10}$", var.project))
    error_message = "project must be 3-10 lowercase letters or digits."
  }
}

variable "environment" {
  description = "Environment name, e.g. dev or prod."
  type        = string
  default     = "prod"

  validation {
    condition     = contains(["dev", "prod"], var.environment)
    error_message = "environment must be dev or prod."
  }
}

variable "location" {
  description = "Primary region for data resources (SQL, storage, functions)."
  type        = string
  default     = "centralindia"
}

variable "static_web_app_location" {
  description = "Static Web Apps is only offered in a few regions; content is served globally anyway."
  type        = string
  default     = "eastasia"
}

variable "sql_admin_login" {
  description = "Display name or UPN of the Entra ID user or group that administers the SQL server."
  type        = string
}

variable "sql_admin_object_id" {
  description = "Object ID of that Entra ID user or group."
  type        = string
}

variable "budget_amount" {
  description = "Monthly budget for the resource group, in the subscription's billing currency."
  type        = number
  default     = 500
}

variable "budget_start_date" {
  description = "First day of the month the budget starts, RFC3339, e.g. 2026-12-01T00:00:00Z."
  type        = string
}

variable "alert_emails" {
  description = "Email addresses that receive budget alerts."
  type        = list(string)

  validation {
    condition     = length(var.alert_emails) > 0
    error_message = "Provide at least one alert email."
  }
}

variable "tags" {
  description = "Extra tags applied to every resource."
  type        = map(string)
  default     = {}
}
