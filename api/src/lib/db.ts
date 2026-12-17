import sql from 'mssql';

/**
 * Connects to Azure SQL with the Function App's managed identity
 * (DefaultAzureCredential under the hood). No password anywhere.
 * Locally, `az login` provides the identity.
 */

let pool: Promise<sql.ConnectionPool> | undefined;

export function getPool(env: NodeJS.ProcessEnv = process.env): Promise<sql.ConnectionPool> {
  if (!pool) {
    const server = env.SQL_SERVER;
    const database = env.SQL_DATABASE;
    if (!server || !database) throw new Error('Missing app settings SQL_SERVER / SQL_DATABASE');

    const config = {
      server,
      database,
      authentication: { type: 'azure-active-directory-default', options: {} },
      options: { encrypt: true, trustServerCertificate: false },
      pool: { max: 5, min: 0, idleTimeoutMillis: 30_000 },
      // The serverless free-offer database may be paused; resuming can take up to a minute.
      connectionTimeout: 90_000,
      requestTimeout: 30_000,
    } as unknown as sql.config;

    pool = new sql.ConnectionPool(config).connect().catch((err: unknown) => {
      pool = undefined; // retry on the next request
      throw err;
    });
  }
  return pool;
}

export { sql };
