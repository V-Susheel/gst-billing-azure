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

variable "functions_location" {
  description = "Region for the Flex Consumption Function App (must support Flex Consumption)."
  type        = string
  default     = "centralindia"
}

variable "allowed_user_object_ids" {
  description = "Entra object IDs of the only people allowed to use the app (the owner and the admin). See ADR 0004."
  type        = list(string)

  validation {
    condition     = length(var.allowed_user_object_ids) > 0 && alltrue([for id in var.allowed_user_object_ids : can(regex("^[0-9a-fA-F-]{36}$", id))])
    error_message = "List at least one valid Entra object ID."
  }
}

variable "dev_cors_origins" {
  description = "Extra origins allowed to call the API, e.g. [\"http://localhost:5173\"] while developing the web page locally. Leave empty for normal use."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for o in var.dev_cors_origins : can(regex("^http://localhost:[0-9]+$", o))])
    error_message = "Only http://localhost:<port> origins are allowed here."
  }
}

variable "create_demo_site" {
  description = "Create the public demo Static Web App (ADR 0005). It never talks to the API or the database."
  type        = bool
  default     = true
}

variable "github_repository" {
  description = "owner/repo allowed to deploy this environment from GitHub Actions, e.g. \"your-user/gst-billing-azure\". Leave null to skip the deploy identity."
  type        = string
  default     = null

  validation {
    condition     = var.github_repository == null || can(regex("^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$", var.github_repository))
    error_message = "Use the form owner/repo."
  }
}

variable "github_ids" {
  description = "Numeric GitHub owner and repository IDs. Required when the repository uses immutable OIDC subjects (all repositories created after mid-2026): the deploy log shows them as repo:owner@<owner_id>/repo@<repository_id>."
  type = object({
    owner_id      = number
    repository_id = number
  })
  default = null
}

variable "github_environment" {
  description = "GitHub environment whose jobs may deploy here. Defaults to \"production\" for prod and \"test\" otherwise."
  type        = string
  default     = null
}
