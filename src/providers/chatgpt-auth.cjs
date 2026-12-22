const { errorCode } = require('../errors.cjs');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { createServer } = require('node:http');
const { mkdir } = require('node:fs/promises');
const { lock } = require('proper-lockfile');
const { setTimeout: delay } = require('node:timers/promises');

const issuer = 'https://auth.openai.com';
const resource = 'https://api.openai.com/v1';
const planScope = 'chatgpt.tokens.use.direct';
const scope = ['openid', 'profile', 'email', 'offline_access', 'resource.invoke', planScope].join(' ');
const sessionKey = 'chatgpt.assessment.session';
const hostKey = 'chatgpt.assessment.host';
const dynamicClientId = 'dynamic_agent_client';

function hasPlan(scopes) {
  return typeof scopes === 'string' && scopes.split(/\s+/).includes(planScope);
}

function randomValue() {
  return randomBytes(32).toString('base64url');
}

function browserSignIn({ profile, hostId, openExternal, signal }) {
  const state = randomValue();
  const nonce = randomValue();
  const verifier = randomValue();
  const callbackPath = '/auth/callback';
  let redirectUri;
  let accepted = false;
  let cancel;
  const server = createServer();
  const callback = new Promise((resolve, reject) => {
    cancel = () => reject(signal.reason);
    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel, { once: true });
    server.on('error', reject);
    server.on('request', (request, response) => {
      const url = request.url && URL.canParse(request.url, 'http://127.0.0.1')
        ? new URL(request.url, 'http://127.0.0.1') : null;
      if (request.method !== 'GET' || url?.pathname !== callbackPath ||
          request.headers.host !== new URL(redirectUri).host || url.searchParams.get('state') !== state || accepted) {
        response.writeHead(404).end();
        return;
      }
      accepted = true;
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
        .end('Conatus received the browser response. Return to VS Code to finish connecting.');
      resolve(url.searchParams);
    });
    server.listen(0, '127.0.0.1', () => {
      if (signal.aborted) return;
      redirectUri = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}${callbackPath}`;
      const url = new URL(issuer + '/api/accounts/authorize');
      url.search = new URLSearchParams({
        client_id: profile?.clientId ?? dynamicClientId,
        ext_agent_host_id: hostId,
        response_type: 'code',
        redirect_uri: redirectUri,
        resource,
        scope,
        state,
        nonce,
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      }).toString();
      if (!profile) url.searchParams.set('agent_name_hint', 'Conatus');
      if (profile?.idToken) url.searchParams.set('id_token_hint', profile.idToken);
      Promise.resolve().then(() => openExternal(url.toString())).then(opened => {
        if (!opened) reject(new Error('The browser did not open for ChatGPT sign-in.'));
      }, reject);
    });
  });

  return callback.then(params => {
    if (params.has('error')) throw new Error('ChatGPT sign-in was declined or could not finish.');
    const clientId = params.get('client_id') ?? profile?.clientId;
    const code = params.get('code');
    if (!clientId?.startsWith('oaiapp_') || !code || (profile && clientId !== profile.clientId)) {
      throw new Error('ChatGPT sent an incomplete sign-in response.');
    }
    return { clientId, code, redirectUri, verifier, nonce };
  }).finally(() => {
    signal.removeEventListener('abort', cancel);
    server.close();
    if (signal.aborted) server.closeAllConnections();
  });
}

async function exchange(params, signal) {
  const response = await fetch(issuer + '/api/accounts/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({ ...params, resource }),
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (!response.ok) {
    const error = new Error('ChatGPT could not authorise this connection.');
    const result = await response.json().catch(() => ({}));
    throw Object.assign(error, {code: result.error});
  }
  return response.json();
}

async function verifyIdentity(token, clientId, nonce, signal) {
  const [{ createLocalJWKSet }, { jwtVerify }, response] = await Promise.all([
    import('jose/jwks/local'),
    import('jose/jwt/verify'),
    fetch(issuer + '/.well-known/jwks.json', {
      redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    }),
  ]);
  if (!response.ok) throw Error('Could not load the keys to verify ChatGPT sign-in. Try connecting again.');
  const keys = createLocalJWKSet(await response.json());
  signal.throwIfAborted();
  const { payload } = await jwtVerify(token, keys, {
    issuer,
    audience: clientId,
    algorithms: ['RS256'],
    requiredClaims: ['exp', 'sub', 'nonce'],
  });
  if (payload.nonce !== nonce || !payload.sub || (payload.azp && payload.azp !== clientId) ||
      (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== clientId)) {
    throw new Error('ChatGPT returned an invalid sign-in identity.');
  }
  return payload;
}

function updateCredentials(profile, tokens) {
  const scopes = tokens.scope ?? profile.scopes;
  if (!hasPlan(scopes)) throw new Error('Allow ChatGPT plan usage to enable model-based Effort Check.');
  if (!tokens.access_token || !tokens.refresh_token || !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0 ||
      tokens.token_type?.toLowerCase() !== 'bearer') {
    throw new Error('ChatGPT did not provide a renewable session.');
  }
  return {
    ...profile,
    scopes,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: Date.now() + tokens.expires_in * 1000,
  };
}

function registrationOnly(profile) {
  const { clientId, subject, email } = profile;
  return { clientId, subject, email };
}

async function revoke(profile) {
  if (!profile.refreshToken) return true;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await delay(400);
    /** @type {RequestInit} */
    const options = { signal: AbortSignal.timeout(4000), redirect: 'error' };
    try {
      const discovery = await fetch(issuer + '/.well-known/openid-configuration', options);
      if (discovery.status >= 500) continue;
      if (!discovery.ok) return false;
      const metadata = await discovery.json();
      const endpoint = new URL(metadata.revocation_endpoint);
      if (metadata.issuer !== issuer || endpoint.origin !== issuer) return false;
      const response = await fetch(endpoint, {
        ...options,
        method: 'POST',
        body: new URLSearchParams({
          token: profile.refreshToken,
          token_type_hint: 'refresh_token',
          client_id: profile.clientId,
        }),
      });
      if (response.status < 500) return response.status === 200;
    } catch {
      // Retry transient failures while the refresh token is available.
    }
  }
  return false;
}

class ChatGptAuth {
  /** @param {{secrets:Pick<import('vscode').SecretStorage,'get'|'store'|'onDidChange'>, storagePath:string, openExternal?:(url:string)=>PromiseLike<boolean>, prepare?:()=>Promise<void>, allowRegistration?:boolean}} options */
  constructor({ secrets, storagePath, openExternal, prepare, allowRegistration = true }) {
    this.secrets = secrets;
    this.storagePath = storagePath;
    this.openExternal = openExternal;
    this.prepare = prepare;
    this.allowRegistration = allowRegistration;
  }

  async load() {
    const stored = await this.secrets.get(sessionKey);
    return stored ? JSON.parse(stored) : undefined;
  }

  async signOut() {
    await this.prepare?.();
    return this.withCredentials(async () => {
      const profile = await this.load();
      if (!profile) return true;
      const confirmed = await revoke(profile);
      await this.secrets.store(sessionKey, JSON.stringify(registrationOnly(profile)));
      return confirmed;
    });
  }

  onSignOut(listener) {
    return this.secrets.onDidChange(async event => {
      if (event.key !== sessionKey) return;
      const profile = await this.load();
      if (profile?.subject && !profile.refreshToken) listener();
    });
  }

  async withCredentials(operation) {
    return withChatGptCredentials(this.storagePath, operation);
  }

  async signIn(signal, onCallback = () => {}) {
    await this.prepare?.();
    const { profile, hostId, firstSignIn } = await this.withCredentials(async () => {
      signal.throwIfAborted();
      const profile = await this.load();
      if (!profile && !this.allowRegistration)
        throw Error('No saved Conatus ChatGPT registration. Connect in VS Code or import an existing CLI registration.');
      let hostId = await this.secrets.get(hostKey);
      if (!hostId) {
        hostId = 'urn:uuid:' + randomUUID();
        await this.secrets.store(hostKey, hostId);
      }
      if (profile) return { profile, hostId };
      // Keep the host lock until the issued client ID is saved so another
      // window cannot start first-time registration in parallel.
      const firstSignIn = await browserSignIn({ profile, hostId, openExternal: this.openExternal, signal });
      await this.secrets.store(sessionKey, JSON.stringify({ clientId: firstSignIn.clientId }));
      signal.throwIfAborted();
      return { profile, hostId, firstSignIn };
    });
    const attempt = firstSignIn ?? await browserSignIn({ profile, hostId, openExternal: this.openExternal, signal });
    signal.throwIfAborted();
    onCallback();
    const tokens = await exchange({
      grant_type: 'authorization_code',
      client_id: attempt.clientId,
      code: attempt.code,
      code_verifier: attempt.verifier,
      redirect_uri: attempt.redirectUri,
    }, signal);
    const identity = await verifyIdentity(tokens.id_token, attempt.clientId, attempt.nonce, signal);
    if (profile?.subject && profile.subject !== identity.sub) {
      throw new Error('Select the original ChatGPT account when reconnecting.');
    }
    const credentials = updateCredentials({
      clientId: attempt.clientId,
      subject: identity.sub,
      email: typeof identity.email === 'string' ? identity.email : '',
      idToken: tokens.id_token,
    }, tokens);
    signal.throwIfAborted();
    await this.withCredentials(async () => {
      signal.throwIfAborted();
      const saved = await this.load();
      if (saved?.clientId !== attempt.clientId || (saved.subject && saved.subject !== credentials.subject))
        throw new Error('ChatGPT was connected in another window. Try again.');
      await this.secrets.store(sessionKey, JSON.stringify(credentials));
    });
    return credentials;
  }

  async current(signal) {
    await this.prepare?.();
    const profile = await this.load();
    if (!profile || !hasPlan(profile.scopes) || !profile.refreshToken) return undefined;
    if (profile.expiresAt > Date.now() + 60000) return profile;
    return this.withCredentials(async () => {
      signal.throwIfAborted();
      const latest = await this.load();
      if (!latest || !hasPlan(latest.scopes) || !latest.refreshToken) return undefined;
      if (latest.expiresAt > Date.now() + 60000) return latest;
      let tokens;
      try {
        // Finish saving a rotating refresh token even if its initiating draft was edited.
        tokens = await exchange({
          grant_type: 'refresh_token',
          client_id: latest.clientId,
          refresh_token: latest.refreshToken,
        }, AbortSignal.timeout(15000));
      } catch (error) {
        if (errorCode(error) !== 'invalid_grant') throw error;
        await this.secrets.store(sessionKey, JSON.stringify(registrationOnly(latest)));
        return undefined;
      }
      const renewed = updateCredentials(latest, tokens);
      await this.secrets.store(sessionKey, JSON.stringify(renewed));
      return renewed;
    });
  }

  async invalidate(profile) {
    await this.withCredentials(async () => {
      const saved = await this.load();
      if (saved?.accessToken === profile.accessToken) {
        await this.secrets.store(sessionKey, JSON.stringify(registrationOnly(saved)));
      }
    });
  }
}

async function withChatGptCredentials(storagePath, operation) {
  await mkdir(storagePath, { recursive: true, mode: 0o700 });
  const release = await lock(storagePath, {
    stale: 20000,
    retries: { retries: 12, factor: 1.4, minTimeout: 100, maxTimeout: 800 },
  });
  try { return await operation(); }
  finally { await release(); }
}

module.exports = { ChatGptAuth, withChatGptCredentials, resource, sessionKey, hostKey };
