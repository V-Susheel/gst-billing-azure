import { useCallback, useEffect, useMemo, useState } from 'react';
import { DEMO, loadLiveConfig } from './config';
import type { Auth } from './auth';
import { demoBackend } from './backend/demo';
import { ApiError, liveBackend } from './backend/live';
import { InvoiceEditor, type EditorStart } from './pages/InvoiceEditor';
import { InvoiceList } from './pages/InvoiceList';
import { Ledger } from './pages/Ledger';
import type { Backend, Firm, Item, Party } from './types';

type Boot =
  | { state: 'loading' }
  | { state: 'signed-out'; auth: Auth; message: string | null }
  | { state: 'blocked'; auth: Auth | null; message: string }
  | { state: 'ready'; backend: Backend; auth: Auth | null; user: string };

type View = { page: 'editor'; start: EditorStart } | { page: 'list' } | { page: 'ledger' };

export function App() {
  const [boot, setBoot] = useState<Boot>({ state: 'loading' });
  const [waking, setWaking] = useState(false);

  useEffect(() => {
    (async () => {
      if (DEMO) {
        setBoot({ state: 'ready', backend: demoBackend(), auth: null, user: 'Demo visitor' });
        return;
      }
      let auth: Auth | null = null;
      try {
        const cfg = await loadLiveConfig();
        const { startAuth } = await import('./auth'); // not needed (or downloaded) by the demo
        auth = await startAuth(cfg);
        if (!auth.account) {
          setBoot({ state: 'signed-out', auth, message: auth.error });
          return;
        }
        const backend = liveBackend({ baseUrl: cfg.apiBaseUrl, token: auth.token, onWaking: setWaking });
        const me = await backend.me();
        setBoot({ state: 'ready', backend, auth, user: me.name || me.username });
      } catch (err) {
        const message =
          err instanceof ApiError && err.status === 403
            ? 'This account is signed in, but it is not allowed to use the billing app.'
            : err instanceof Error
              ? err.message
              : 'The page could not start.';
        setBoot({ state: 'blocked', auth, message });
      }
    })();
  }, []);

  if (boot.state === 'loading') return <Centered>Loading…</Centered>;
  if (boot.state === 'signed-out') {
    return (
      <Centered>
        <h1>GST Billing</h1>
        <p>Sign in with the Microsoft account you were given.</p>
        {boot.message && <p className="error">{boot.message}</p>}
        <button className="primary" onClick={() => boot.auth.signIn()}>Sign in</button>
      </Centered>
    );
  }
  if (boot.state === 'blocked') {
    return (
      <Centered>
        <h1>GST Billing</h1>
        <p className="error">{boot.message}</p>
        {boot.auth?.account && <button onClick={() => boot.auth!.signOut()}>Sign out</button>}
      </Centered>
    );
  }
  return <Shell backend={boot.backend} auth={boot.auth} user={boot.user} waking={waking} />;
}

function Shell({ backend, auth, user, waking }: { backend: Backend; auth: Auth | null; user: string; waking: boolean }) {
  const [firms, setFirms] = useState<Firm[]>([]);
  const [firmId, setFirmId] = useState<number | null>(null);
  const [parties, setParties] = useState<Party[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [slow, setSlow] = useState(false);
  const [view, setView] = useState<View>({ page: 'editor', start: { kind: 'new' } });
  const [editorKey, setEditorKey] = useState(0);

  const reloadParties = useCallback(async () => setParties(await backend.parties()), [backend]);

  useEffect(() => {
    // The API waits for a paused database before it answers, so the first load of the day can be slow.
    const timer = setTimeout(() => setSlow(true), 4000);
    (async () => {
      try {
        const [f, p, i] = await Promise.all([backend.firms(), backend.parties(), backend.items()]);
        setFirms(f);
        setParties(p);
        setItems(i);
        const remembered = Number(sessionStorage.getItem('firmId'));
        setFirmId(f.find((x) => x.firm_id === remembered)?.firm_id ?? f[0]?.firm_id ?? null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load the firms and customers.');
      } finally {
        clearTimeout(timer);
        setLoaded(true);
      }
    })();
    return () => clearTimeout(timer);
  }, [backend]);

  const firm = useMemo(() => firms.find((f) => f.firm_id === firmId) ?? null, [firms, firmId]);
  const open = (v: View) => {
    setView(v);
    setEditorKey((k) => k + 1); // a fresh editor for each new/opened document
  };

  return (
    <div className="app">
      {backend.demo && (
        <div className="banner demo">
          Public demo with made-up data. Try anything: nothing is saved, and refreshing the page starts over.
        </div>
      )}
      {waking && <div className="banner waking">Waking up the database (first use today). This can take up to a minute…</div>}
      <header className="topbar">
        <strong className="brand">GST Billing</strong>
        <label className="firm">
          Firm{' '}
          <select
            value={firmId ?? ''}
            onChange={(e) => {
              setFirmId(Number(e.target.value));
              sessionStorage.setItem('firmId', e.target.value);
              open(view.page === 'editor' ? { page: 'editor', start: { kind: 'new' } } : view);
            }}
          >
            {firms.map((f) => (
              <option key={f.firm_id} value={f.firm_id}>{f.legal_name}</option>
            ))}
          </select>
        </label>
        <nav>
          <button className={view.page === 'editor' ? 'tab active' : 'tab'} onClick={() => open({ page: 'editor', start: { kind: 'new' } })}>
            New invoice
          </button>
          <button className={view.page === 'list' ? 'tab active' : 'tab'} onClick={() => open({ page: 'list' })}>
            Invoices
          </button>
          <button className={view.page === 'ledger' ? 'tab active' : 'tab'} onClick={() => open({ page: 'ledger' })}>
            Ledger
          </button>
        </nav>
        <span className="user">
          {user}
          {auth && <button className="link" onClick={() => auth.signOut()}>Sign out</button>}
        </span>
      </header>

      <main>
        {error && <p className="error">{error}</p>}
        {!loaded && (
          <p className="loading">
            Loading firms and customers…
            {slow && ' The database is waking up after being idle; this can take up to a minute the first time each day.'}
          </p>
        )}
        {loaded && !error && firms.length === 0 && <p className="error">No firms are set up yet. Add the firm details to the database first.</p>}
        {firm && view.page === 'editor' && (
          <InvoiceEditor
            key={`${editorKey}-${firm.firm_id}`}
            backend={backend}
            firm={firm}
            parties={parties}
            items={items}
            start={view.start}
            onPartiesChanged={reloadParties}
            onNew={() => open({ page: 'editor', start: { kind: 'new' } })}
            onCopy={(doc) => open({ page: 'editor', start: { kind: 'copy', doc } })}
            onConvert={(doc, to) => open({ page: 'editor', start: { kind: 'convert', doc, to } })}
          />
        )}
        {firm && view.page === 'ledger' && (
          <Ledger key={`${editorKey}-${firm.firm_id}`} backend={backend} firm={firm} parties={parties} onPartiesChanged={reloadParties} />
        )}
        {firm && view.page === 'list' && (
          <InvoiceList
            key={`${editorKey}-${firm.firm_id}`}
            backend={backend}
            firm={firm}
            onOpen={(doc) => open({ page: 'editor', start: { kind: 'view', doc } })}
          />
        )}
      </main>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="centered">{children}</div>;
}
