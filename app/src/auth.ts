import {
  InteractionRequiredAuthError,
  PublicClientApplication,
  type AccountInfo,
} from '@azure/msal-browser';
import { apiScope, type LiveConfig } from './config';

/**
 * Sign-in with Microsoft Entra ID (ADR 0004). Redirect flow only (no pop-ups to be blocked),
 * tokens kept in sessionStorage so closing the browser tab signs out of the page.
 */
export interface Auth {
  account: AccountInfo | null;
  /** A message to show when the last sign-in attempt was refused (e.g. user not allowed). */
  error: string | null;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  token(): Promise<string>;
}

export async function startAuth(cfg: LiveConfig): Promise<Auth> {
  const scopes = [apiScope(cfg)];
  const pca = new PublicClientApplication({
    auth: {
      clientId: cfg.spaClientId,
      authority: `https://login.microsoftonline.com/${cfg.tenantId}`,
      redirectUri: `${window.location.origin}/`,
      postLogoutRedirectUri: `${window.location.origin}/`,
    },
    cache: { cacheLocation: 'sessionStorage' },
  });
  await pca.initialize();

  let error: string | null = null;
  try {
    const result = await pca.handleRedirectPromise();
    if (result?.account) pca.setActiveAccount(result.account);
  } catch (err) {
    error = signInMessage(err);
  }
  const account = pca.getActiveAccount() ?? pca.getAllAccounts()[0] ?? null;
  if (account) pca.setActiveAccount(account);

  return {
    account,
    error,
    signIn: () => pca.loginRedirect({ scopes, prompt: 'select_account' }),
    signOut: () => pca.logoutRedirect({ account: pca.getActiveAccount() ?? undefined }),
    async token() {
      const active = pca.getActiveAccount();
      if (!active) {
        await pca.loginRedirect({ scopes });
        throw new Error('Signing in…');
      }
      try {
        return (await pca.acquireTokenSilent({ scopes, account: active })).accessToken;
      } catch (err) {
        if (err instanceof InteractionRequiredAuthError) {
          await pca.acquireTokenRedirect({ scopes, account: active });
          throw new Error('Signing in again…');
        }
        throw err;
      }
    },
  };
}

/** Turns Entra error codes into plain sentences for the sign-in screen. */
export function signInMessage(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  if (/AADSTS50105/.test(text)) return 'This Microsoft account is not allowed to use the billing app.';
  if (/AADSTS50020|AADSTS50034/.test(text)) return 'That account is not part of this organisation. Use the account you were given.';
  if (/user_cancelled|AADSTS65004/.test(text)) return 'Sign-in was cancelled.';
  return 'Sign-in did not work. Please try again.';
}
