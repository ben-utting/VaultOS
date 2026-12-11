'use strict';
// The glue for connector-service.js behind every connector that signs in through an app the person registers
// (Teams transcripts, Teams chats, Outlook; Microsoft IT Admin and Work IQ): the app sign-in (device code), the saved
// refresh token, and the fold that follows a finished sign-in. A built-in connector has its own MCP server over Graph
// (createServer); a relayed one has none: the relay asks authorization() for the Bearer value to send upstream, and
// test() runs the probe it is given. One service per connector, each with its own
// record, so two of them never share a token even when they use the same app registration.
// Tokens live in the store record (refresh) and in memory (access); neither reaches a view, a log or an agent.
const { createMsApp, isGuid, MsAppError } = require('./connector-msapp');
const { serialised } = require('./connector-relay');

// id: the connector's id; label: its name in logs; scopes: the delegated scopes it asks for (space-separated);
// consent: the permissions to name when a tenant blocks consent; createServer: its MCP server factory
// ({ fetch, now, graph, token, forget } -> { handle, probe }), or none for a relayed connector, which gives probe
// (async () -> { ok, tools, error, account? }) instead. Tests point it at a fake Microsoft with
// CONNECTOR_UPSTREAM_<ID>_LOGIN and CONNECTOR_UPSTREAM_<ID>_GRAPH.
function createMsAppService({ id: ID, label, scopes, consent, createServer, probe, store, env, fetch, now, sleep, ConnectorError, stamp, sync }) {
  const UP = `CONNECTOR_UPSTREAM_${ID.toUpperCase()}`;
  const rec = () => store.get().connectors[ID];
  const patch = (fn) => store.update((d) => { if (d.connectors[ID]) fn(d.connectors[ID]); });
  const sameIds = (r, ids) => !!r && r.tenantId === ids.tenantId && r.clientId === ids.clientId;

  let active = null; // signed in (or restored): the one tools use
  let candidate = null; // a sign-in in progress; it replaces `active` only once it completes
  let inFold = false;
  const cur = () => active;

  function makeApp(ids) {
    const app = createMsApp({
      fetch, now, ...(sleep ? { sleep } : {}), ...(scopes ? { scopes } : {}), ...(consent ? { consent } : {}),
      authority: env[`${UP}_LOGIN`] || undefined,
      onRefreshToken: async (refreshToken, used) => {
        if (candidate === app) {
          // the new sign-in's first token: it replaces whatever was saved. "Allow changes" is the person's setting and
          // stays, but only for the same tenant and app: signing in somewhere else starts read-only again
          await store.update((d) => {
            const keep = sameIds(d.connectors[ID], ids) && d.connectors[ID].allowChanges === true;
            d.connectors[ID] = { method: 'msapp', tenantId: ids.tenantId, clientId: ids.clientId, refreshToken, ...(keep ? { allowChanges: true } : {}) };
          });
        } else {
          // a refresh of the saved sign-in: only while the record still holds the token this refresh spent
          // (compare-and-swap: a newer sign-in with the same IDs must not be overwritten by the old session)
          await store.update((d) => {
            const r = d.connectors[ID];
            if (sameIds(r, ids) && r.refreshToken && r.refreshToken === used) r.refreshToken = refreshToken;
          });
        }
      },
    });
    return app;
  }

  async function token() {
    if (!inFold) await fold(); // (not from inside the fold itself: it would wait on its own promise) a finished sign-in nobody polled for is picked up here
    const app = cur();
    try {
      if (!app) throw new MsAppError('signed-out', 'Not signed in.');
      return await app.accessToken();
    } catch (e) {
      // refused, or the app itself is wrong now (deleted, public client flows off, tenant gone): the person must act
      if (e && (e.kind === 'refused' || e.kind === 'config')) await patch((r) => { r.needsSignIn = true; });
      throw e;
    }
  }
  const forget = () => { const app = cur(); if (app) app.forget(); };

  const server = createServer ? createServer({ fetch, now, graph: (env[`${UP}_GRAPH`] || 'https://graph.microsoft.com') + '/v1.0', token, forget }) : null;

  // For the relay (relayed connectors): the Authorization value, or null while there is no usable sign-in (signed out,
  // or one that needs signing in again). A blip on the way to Microsoft throws, so the sign-in is never lost to it.
  async function authorization() {
    const r = rec();
    if (!r || !r.refreshToken || r.needsSignIn) return null;
    try {
      return `Bearer ${await token()}`;
    } catch (e) {
      if (e && (e.kind === 'refused' || e.kind === 'config' || e.kind === 'signed-out')) return null;
      throw e;
    }
  }
  // The upstream refused `rejected`: hand back a newer value when there already is one (another call refreshed first),
  // otherwise drop the access token and refresh. Refreshes are single-flight in the app.
  async function renew(rejected) {
    const now = await authorization();
    if (now === null || now !== rejected) return now;
    forget();
    return authorization();
  }
  const missing = () => (rec() && rec().refreshToken ? 'expired' : 'not-connected');

  const connected = () => !!(rec() && rec().refreshToken);

  function restore() {
    const r = rec();
    if (!r || !r.refreshToken || !r.tenantId || !r.clientId) return;
    active = makeApp({ tenantId: r.tenantId, clientId: r.clientId });
    active.restore({ tenantId: r.tenantId, clientId: r.clientId, refreshToken: r.refreshToken });
  }

  async function test() {
    const res = server ? await server.probe() : await probe();
    const lastTest = stamp({ ok: res.ok, tools: res.tools, error: res.error });
    await patch((r) => {
      if (!r.refreshToken) return; // signed out while the probe ran: the record keeps only the IDs
      r.lastTest = lastTest;
      if (res.ok) { delete r.needsSignIn; if (res.account) r.account = res.account; }
    });
    return lastTest;
  }

  async function start({ tenantId, clientId } = {}) {
    if (!isGuid(tenantId)) throw new ConnectorError("That doesn't look like a Directory (tenant) ID.");
    if (!isGuid(clientId)) throw new ConnectorError("That doesn't look like an Application (client) ID.");
    await fold(); // a finished sign-in not picked up yet is kept, not thrown away with the candidate
    if (candidate) candidate.cancel();
    const app = makeApp({ tenantId, clientId });
    app.ids = { tenantId, clientId }; // shown on the card until a record is saved
    candidate = app;
    try {
      return await app.start({ tenantId, clientId });
    } catch (e) {
      if (e instanceof MsAppError) throw new ConnectorError(e.message); // kept as candidate: status shows the failure
      candidate = null;
      throw e;
    }
  }

  // A completed sign-in becomes the active one, then its account is read and the agents are synced.
  const fold = serialised(async () => {
    if (!candidate || candidate.status().status !== 'done') return;
    inFold = true;
    const old = active;
    active = candidate; candidate = null;
    if (old) old.signOut(); // a refresh it has in flight must not reach the store
    try {
      await test();
      try { await sync(); } catch (e) { console.error(`connectors sync failed after the ${label} sign-in:`, e && e.message); }
    } catch (e) {
      console.error(`${label} sign-in follow-up failed:`, e && e.message);
    } finally {
      inFold = false;
    }
  });

  async function status() {
    await fold();
    if (candidate) {
      const s = candidate.status();
      if (s.status === 'done') return { status: 'done' };
      return s;
    }
    return { status: connected() ? 'done' : 'idle' };
  }

  // Cancel folds first: a sign-in that already finished (its token is saved) becomes the active one rather than
  // being dropped while the store holds it. One still being saved can't be stopped; the next fold picks it up.
  async function cancel() {
    await fold();
    if (candidate && candidate.cancel() !== false) candidate = null;
  }

  async function signOut() {
    if (active) active.signOut();
    if (candidate) candidate.signOut(); // stops it even mid-save
    candidate = null;
    active = null;
    const r = rec();
    if (r) {
      const { tenantId, clientId, allowChanges } = r;
      await store.update((d) => {
        d.connectors[ID] = { method: 'msapp', ...(tenantId ? { tenantId } : {}), ...(clientId ? { clientId } : {}), ...(allowChanges === true ? { allowChanges } : {}) };
      });
    }
    await sync();
  }

  // Fields for the view row: the saved IDs (also when signed out; a first sign-in's own IDs before anything is saved),
  // and the sign-in in progress: waiting (also over a saved one, e.g. Sign in again) or failed with its reason.
  function viewFields() {
    const r = rec() || (candidate && candidate.ids) || {};
    const out = {};
    if (r.tenantId) out.tenantId = r.tenantId;
    if (r.clientId) out.clientId = r.clientId;
    const s = candidate ? candidate.status() : null;
    return { fields: out, waiting: !!s && s.status === 'waiting', failed: s && s.status === 'failed' ? s.error : undefined };
  }

  return {
    handle: (rpc) => server.handle(rpc), authorization, renew, missing,
    connected, restore, test, start, status, cancel, signOut, fold, viewFields,
  };
}

// The account name in a Microsoft access token, for the card only: the payload is decoded, never checked or kept.
function accountFromToken(token) {
  try {
    const part = String(token).split('.')[1];
    if (!part) return null;
    const claims = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    const name = claims && (claims.upn || claims.preferred_username || claims.unique_name);
    return typeof name === 'string' && name ? name : null;
  } catch { return null; }
}

module.exports = { createMsAppService, accountFromToken };
