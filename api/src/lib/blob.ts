import { DefaultAzureCredential } from '@azure/identity';
import { ContainerClient, RestError } from '@azure/storage-blob';

/**
 * Invoice files in Blob Storage, accessed with the Function App's managed identity
 * (Storage Blob Data Owner, set by Terraform). Shared keys are disabled on the account.
 * Blob versioning keeps every earlier copy if a file is ever rewritten.
 */

let container: ContainerClient | undefined;

export function invoicesContainer(env: NodeJS.ProcessEnv = process.env): ContainerClient {
  if (!container) {
    const url = env.INVOICES_CONTAINER_URL;
    if (!url) throw new Error('Missing app setting INVOICES_CONTAINER_URL');
    container = new ContainerClient(url, new DefaultAzureCredential());
  }
  return container;
}

/** firm-code/2026-27/INV-0101.xlsx */
export function invoiceBlobPath(firmCode: string, fiscalYear: string, fileName: string): string {
  if (!/^[a-z0-9-]+$/.test(firmCode)) throw new RangeError(`Unexpected firm code "${firmCode}"`);
  if (!/^\d{4}-\d{2}$/.test(fiscalYear)) throw new RangeError(`Unexpected fiscal year "${fiscalYear}"`);
  if (!/^[A-Z]{3}-\d{4,}\.xlsx$/.test(fileName)) throw new RangeError(`Unexpected file name "${fileName}"`);
  return `${firmCode}/${fiscalYear}/${fileName}`;
}

export async function uploadFile(
  path: string,
  data: Uint8Array,
  contentType: string,
  metadata: Record<string, string>,
): Promise<void> {
  await invoicesContainer()
    .getBlockBlobClient(path)
    .uploadData(data, {
      blobHTTPHeaders: { blobContentType: contentType },
      metadata,
    });
}

export async function downloadFile(path: string): Promise<Buffer | null> {
  try {
    return await invoicesContainer().getBlockBlobClient(path).downloadToBuffer();
  } catch (err) {
    if (err instanceof RestError && err.statusCode === 404) return null;
    throw err;
  }
}
