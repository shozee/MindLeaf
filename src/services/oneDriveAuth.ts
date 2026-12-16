const MICROSOFT_AUTHORIZE_URL =
  'https://login.microsoftonline.com/common/oauth2/v2.0/authorize';
const MICROSOFT_TOKEN_URL =
  'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const GRAPH_ME_URL =
  'https://graph.microsoft.com/v1.0/me?$select=displayName,userPrincipalName,mail';

const ONEDRIVE_SCOPES = [
  'openid',
  'profile',
  'User.Read',
  'Files.ReadWrite.AppFolder',
  'offline_access',
].join(' ');

export interface OneDriveAccount {
  displayName: string;
  email: string;
}

interface OneDriveSession {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  account: OneDriveAccount;
}

const ONEDRIVE_SESSION_STORAGE_KEY = 'mindleaf_onedrive_session_v1';
const ONEDRIVE_LAST_EMAIL_KEY = 'mindleaf_onedrive_last_email_v1';

interface PersistedOneDriveSession extends OneDriveSession {
  clientId: string;
}

let currentSession: OneDriveSession | null = null;
let pendingRefreshPromise: Promise<string> | null = null;

export function getOneDriveClientId(): string {
  const raw = (import.meta.env.VITE_ONEDRIVE_CLIENT_ID as string | undefined) ?? '';
  return raw.trim();
}

export function isOneDriveConfigured(): boolean {
  return getOneDriveClientId().length > 0;
}

export function getOneDriveRedirectUri(): string {
  const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
  const normalizedBase = base.startsWith('/') ? base : `/${base}`;
  return `${window.location.origin}${normalizedBase}auth-callback.html`;
}

function readPersistedSession(): OneDriveSession | null {
  if (typeof window === 'undefined') return null;
  const expectedClientId = getOneDriveClientId();
  if (!expectedClientId) return null;
  try {
    const raw = localStorage.getItem(ONEDRIVE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedOneDriveSession>;
    if (
      parsed.clientId !== expectedClientId ||
      typeof parsed.accessToken !== 'string' ||
      !parsed.accessToken ||
      typeof parsed.expiresAt !== 'number' ||
      !parsed.account ||
      typeof parsed.account.displayName !== 'string'
    ) {
      return null;
    }
    return {
      accessToken: parsed.accessToken,
      refreshToken: typeof parsed.refreshToken === 'string' && parsed.refreshToken ? parsed.refreshToken : null,
      expiresAt: parsed.expiresAt,
      account: {
        displayName: parsed.account.displayName,
        email: typeof parsed.account.email === 'string' ? parsed.account.email : '',
      },
    };
  } catch {
    return null;
  }
}

function persistSession(session: OneDriveSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!session) {
      localStorage.removeItem(ONEDRIVE_SESSION_STORAGE_KEY);
      return;
    }
    const payload: PersistedOneDriveSession = {
      ...session,
      clientId: getOneDriveClientId(),
    };
    localStorage.setItem(ONEDRIVE_SESSION_STORAGE_KEY, JSON.stringify(payload));
    if (session.account.email) {
      localStorage.setItem(ONEDRIVE_LAST_EMAIL_KEY, session.account.email);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function readLastOneDriveEmail(): string {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem(ONEDRIVE_LAST_EMAIL_KEY) ?? '';
  } catch {
    return '';
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key === ONEDRIVE_SESSION_STORAGE_KEY) {
      currentSession = readPersistedSession();
    }
  });
}

export function hasPersistedOneDriveSession(): boolean {
  return readPersistedSession() !== null;
}

export function getOneDriveAccount(): OneDriveAccount | null {
  return currentSession?.account ?? null;
}

export function isOneDriveConnected(): boolean {
  return currentSession !== null;
}

export function disconnectOneDrive(): void {
  currentSession = null;
  pendingRefreshPromise = null;
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(ONEDRIVE_SESSION_STORAGE_KEY);
      localStorage.removeItem(ONEDRIVE_LAST_EMAIL_KEY);
    } catch {
      // Ignore storage errors
    }
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generateRandomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

async function sha256Base64Url(value: string): Promise<string> {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return bytesToBase64Url(new Uint8Array(digest));
}

function isTrustedOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}

interface MicrosoftTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

async function exchangeCodeForTokens(
  clientId: string,
  code: string,
  codeVerifier: string,
  redirectUri: string
): Promise<{ accessToken: string; refreshToken: string | null; expiresAt: number }> {
  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
    scope: ONEDRIVE_SCOPES,
  });

  const resp = await fetch(MICROSOFT_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  });

  const data = (await resp.json().catch(() => ({}))) as MicrosoftTokenResponse;
  if (!resp.ok || !data.access_token) {
    throw new Error(
      data.error_description || data.error || 'OneDrive のトークン取得に失敗しました。'
    );
  }

  const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 3600;
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresAt: Date.now() + expiresInSec * 1000,
  };
}

async function fetchOneDriveProfile(accessToken: string): Promise<OneDriveAccount> {
  try {
    const resp = await fetch(GRAPH_ME_URL, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!resp.ok) {
      return { displayName: 'OneDrive アカウント', email: '' };
    }
    const data = (await resp.json()) as {
      displayName?: string;
      mail?: string | null;
      userPrincipalName?: string | null;
    };
    return {
      displayName: data.displayName || 'OneDrive アカウント',
      email: data.mail || data.userPrincipalName || '',
    };
  } catch {
    return { displayName: 'OneDrive アカウント', email: '' };
  }
}

export async function getValidOneDriveAccessToken(): Promise<string> {
  if (!currentSession) {
    currentSession = readPersistedSession();
  }
  if (!currentSession) {
    throw new Error('OneDrive にサインインしていません。');
  }

  // Still valid for at least 60 seconds
  if (Date.now() < currentSession.expiresAt - 60_000) {
    return currentSession.accessToken;
  }

  // Check if another tab already rotated and saved a newer access token
  const latestPersisted = readPersistedSession();
  if (latestPersisted && Date.now() < latestPersisted.expiresAt - 60_000) {
    currentSession = latestPersisted;
    return currentSession.accessToken;
  }
  if (latestPersisted && latestPersisted.refreshToken) {
    currentSession = latestPersisted;
  }

  if (!currentSession.refreshToken) {
    currentSession = null;
    persistSession(null);
    throw new Error('OneDrive のセッション期限が切れました。再度サインインしてください。');
  }

  if (pendingRefreshPromise) {
    return pendingRefreshPromise;
  }

  const clientId = getOneDriveClientId();
  const refreshToken = currentSession.refreshToken;
  const account = currentSession.account;

  pendingRefreshPromise = (async () => {
    try {
      const body = new URLSearchParams({
        client_id: clientId,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        scope: ONEDRIVE_SCOPES,
      });

      const resp = await fetch(MICROSOFT_TOKEN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      });

      const data = (await resp.json().catch(() => ({}))) as MicrosoftTokenResponse;
      if (!resp.ok || !data.access_token) {
        // Clear stored session only on permanent auth rejection (expired/revoked), not transient server errors
        if (resp.status === 400 || resp.status === 401) {
          currentSession = null;
          persistSession(null);
        }
        throw new Error('OneDrive の再認証が必要です。再度サインインしてください。');
      }

      const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 3600;
      currentSession = {
        accessToken: data.access_token,
        refreshToken: data.refresh_token ?? refreshToken,
        expiresAt: Date.now() + expiresInSec * 1000,
        account,
      };
      persistSession(currentSession);
      return currentSession.accessToken;
    } finally {
      pendingRefreshPromise = null;
    }
  })();

  return pendingRefreshPromise;
}

export async function restoreOneDriveSession(): Promise<OneDriveAccount | null> {
  if (!isOneDriveConfigured()) return null;

  const session = currentSession ?? readPersistedSession();
  if (!session) return null;

  currentSession = session;

  // Access token still valid — restore immediately without waiting for network
  if (Date.now() < session.expiresAt - 60_000) {
    return session.account;
  }

  // Needs refresh token exchange; if currently offline, keep persisted session intact for later retry
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return null;
  }

  try {
    await getValidOneDriveAccessToken();
    return currentSession?.account ?? null;
  } catch {
    return null;
  }
}

export async function connectOneDrivePopup(): Promise<OneDriveAccount> {
  const clientId = getOneDriveClientId();
  if (!clientId) {
    throw new Error('VITE_ONEDRIVE_CLIENT_ID が設定されていません。');
  }

  const state = generateRandomBase64Url(32);
  const codeVerifier = generateRandomBase64Url(48);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  const redirectUri = getOneDriveRedirectUri();
  const lastEmail = readLastOneDriveEmail();

  const authParams = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    response_mode: 'query',
    scope: ONEDRIVE_SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    ...(lastEmail ? { login_hint: lastEmail } : { prompt: 'select_account' }),
  });

  const authorizeUrl = `${MICROSOFT_AUTHORIZE_URL}?${authParams.toString()}`;

  // Open Microsoft's authorization URL directly in a popup (never a container route)
  const popup = window.open(
    authorizeUrl,
    'mindleaf_onedrive_oauth',
    'width=540,height=700,resizable=yes,scrollbars=yes'
  );

  if (!popup) {
    throw new Error('ポップアップがブロックされました。このサイトのポップアップを許可して再試行してください。');
  }

  const code = await new Promise<string>((resolve, reject) => {
    let settled = false;
    let expectedState: string | null = state;
    let pollTimer: number | null = null;
    let closeGraceTimer: number | null = null;
    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel('mindleaf_onedrive_oauth')
        : null;

    const cleanup = () => {
      window.removeEventListener('message', handleWindowMessage);
      if (channel) {
        channel.onmessage = null;
        try {
          channel.close();
        } catch {
          // ignore
        }
      }
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
      if (closeGraceTimer !== null) {
        window.clearTimeout(closeGraceTimer);
        closeGraceTimer = null;
      }
    };

    const handlePayload = (
      data: { type?: string; code?: string; state?: string; error?: string } | null | undefined
    ) => {
      if (settled || !data || typeof data.type !== 'string') return;

      if (data.type === 'OAUTH_AUTH_ERROR') {
        settled = true;
        expectedState = null;
        cleanup();
        reject(new Error(data.error || 'OneDrive サインインに失敗しました。'));
        return;
      }

      if (data.type === 'OAUTH_PKCE_CODE') {
        const incomingState = typeof data.state === 'string' ? data.state : '';
        const incomingCode = typeof data.code === 'string' ? data.code : '';
        const savedState = expectedState;
        if (!savedState || incomingState !== savedState || !incomingCode) {
          return;
        }
        expectedState = null; // Single-use state consumption
        settled = true;
        cleanup();
        resolve(incomingCode);
      }
    };

    const handleWindowMessage = (event: MessageEvent) => {
      if (settled) return;
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (event.source !== popup) return;
      handlePayload(event.data);
    };

    window.addEventListener('message', handleWindowMessage);

    if (channel) {
      channel.onmessage = (event: MessageEvent) => {
        if (settled) return;
        handlePayload(event.data);
      };
    }

    pollTimer = window.setInterval(() => {
      if (settled) return;
      let isClosed = false;
      try {
        isClosed = popup.closed;
      } catch {
        isClosed = false;
      }
      if (isClosed) {
        if (pollTimer !== null) {
          window.clearInterval(pollTimer);
          pollTimer = null;
        }
        // Grace period so BroadcastChannel message from a closing COOP popup still arrives
        closeGraceTimer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          expectedState = null;
          cleanup();
          reject(new Error('OneDrive サインインがキャンセルされました。'));
        }, 1200);
      }
    }, 500);
  });

  const tokens = await exchangeCodeForTokens(clientId, code, codeVerifier, redirectUri);
  const account = await fetchOneDriveProfile(tokens.accessToken);

  currentSession = {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: tokens.expiresAt,
    account,
  };
  persistSession(currentSession);

  return account;
}
