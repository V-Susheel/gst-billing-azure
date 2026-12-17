/*
  Lets the Function App's managed identity use the database. No SQL passwords.
  Run once after `terraform apply`, connected as the Entra admin:

    sqlcmd -S <server> -d <db> --authentication-method ActiveDirectoryDefault \
      -v FUNC_APP="func-gstbill-prod-xxxxx" -i db/grants.sql
*/

IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = '$(FUNC_APP)')
    CREATE USER [$(FUNC_APP)] FROM EXTERNAL PROVIDER;

ALTER ROLE db_datareader ADD MEMBER [$(FUNC_APP)];
ALTER ROLE db_datawriter ADD MEMBER [$(FUNC_APP)];
GRANT EXECUTE ON SCHEMA::billing TO [$(FUNC_APP)];

-- The API never needs to change the schema or delete history.
DENY ALTER  ON SCHEMA::billing TO [$(FUNC_APP)];
DENY DELETE ON billing.document_revisions TO [$(FUNC_APP)];
