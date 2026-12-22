'use strict';

const extApi = typeof browser !== 'undefined' ? browser : chrome;
const IS_FIREFOX =
  typeof browser !== 'undefined' &&
  typeof browser.runtime?.getURL === 'function' &&
  browser.runtime.getURL('').startsWith('moz-extension://');

const REQUIRED_FIREFOX_ORIGINS = [
  'https://jira.viettelsoftware.com/*',
  'https://dpm.viettelsoftware.com/*',
  'https://api-dpm.viettelsoftware.com/*',
  'https://minio.viettelsoftware.com/*',
  'https://*/*',
];

const CORE_FIREFOX_ORIGINS = [
  'https://jira.viettelsoftware.com/*',
  'https://dpm.viettelsoftware.com/*',
  'https://api-dpm.viettelsoftware.com/*',
  'https://minio.viettelsoftware.com/*',
];

const RESTRICTED_PREFIXES = [
  'chrome://',
  'edge://',
  'about:',
  'chrome-extension://',
  'moz-extension://',
  'view-source:',
  'devtools://',
];
const activeControllers = new Map();
const INTERNAL_HOSTS = new Set([
  'api-dpm.viettelsoftware.com',
  'minio.viettelsoftware.com',
  'dpm.viettelsoftware.com',
  'jira.viettelsoftware.com',
]);

function isPrivateOrLocalHost(host) {
  if (!host) return true;
  if (host === 'localhost' || host === '::1' || host === '[::1]' || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

function classifyProxyUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'https:') return { allowed: false, external: true, host: parsed.hostname || '' };
    const host = parsed.hostname.toLowerCase();
    if (isPrivateOrLocalHost(host)) {
      return { allowed: false, external: true, host };
    }
    if (INTERNAL_HOSTS.has(host)) {
      return { allowed: true, external: host === 'minio.viettelsoftware.com', host };
    }
    return { allowed: true, external: true, host };
  } catch (_err) {
    return { allowed: false, external: true, host: '' };
  }
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function sanitizeProxyHeaders(rawHeaders, stripAuth) {
  const out = {};
  if (!rawHeaders || typeof rawHeaders !== 'object') return out;
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (v === undefined || v === null || v === '') continue;
    const lower = String(k).toLowerCase();
    if (stripAuth && (lower === 'authorization' || lower === 'cookie')) continue;
    if (
      lower === 'authorization' ||
      lower === 'content-type' ||
      lower === 'accept' ||
      lower === 'accept-language' ||
      lower.startsWith('x-')
    ) {
      out[k] = String(v);
    }
  }
  return out;
}

extApi.action.onClicked.addListener(async (tab) => {
  // Firefox requires permissions.request() synchronously inside the user-gesture handler before any await.
  const permReq =
    IS_FIREFOX && extApi.permissions?.request
      ? extApi.permissions.request({ origins: REQUIRED_FIREFOX_ORIGINS }).catch(() => false)
      : null;

  if (!tab || !tab.id || !tab.url) return;
  if (RESTRICTED_PREFIXES.some((prefix) => tab.url.startsWith(prefix))) return;

  if (permReq) {
    await permReq;
  }

  try {
    await extApi.tabs.sendMessage(tab.id, { type: 'JIRA_EXPORTER_TOGGLE' });
  } catch (_err) {
    try {
      if (tab.url.startsWith('https://dpm.viettelsoftware.com/')) {
        try {
          await extApi.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['page-hook.js'],
            world: 'MAIN',
          });
        } catch (hookErr) {
          console.warn('[Jira Full Exporter] MAIN-world page-hook skipped:', hookErr);
        }
      }
      await extApi.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['zip.js', 'exporter.js', 'content.js'],
      });
      await extApi.tabs.sendMessage(tab.id, { type: 'JIRA_EXPORTER_TOGGLE' });
    } catch (injectErr) {
      console.error('[Jira Full Exporter] Failed to inject scripts:', injectErr);
    }
  }
});

extApi.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return false;

  if (msg.type === 'JIRA_EXPORTER_CHECK_PERMISSIONS') {
    if (!IS_FIREFOX || !extApi.permissions?.contains) {
      sendResponse({ isFirefox: IS_FIREFOX, granted: true });
      return false;
    }
    extApi.permissions
      .contains({ origins: CORE_FIREFOX_ORIGINS })
      .then((granted) => sendResponse({ isFirefox: true, granted: Boolean(granted) }))
      .catch(() => sendResponse({ isFirefox: true, granted: false }));
    return true;
  }

  if (msg.type === 'JIRA_EXPORTER_ABORT_FETCH') {
    const reqId = msg.requestId ? String(msg.requestId) : '';
    const ctrl = reqId ? activeControllers.get(reqId) : null;
    if (ctrl) {
      activeControllers.delete(reqId);
      try {
        ctrl.abort();
      } catch (_e) {}
    }
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type !== 'JIRA_EXPORTER_PROXY_FETCH' && msg.type !== 'JIRA_EXPORTER_FETCH_BINARY') {
    return false;
  }

  let responded = false;
  const safeRespond = (payload) => {
    if (responded) return;
    responded = true;
    try {
      sendResponse(payload);
    } catch (_e) {}
  };

  const url = String(msg.url || '');
  const info = classifyProxyUrl(url);
  if (!info.allowed) {
    safeRespond({
      ok: false,
      status: 403,
      error: `Origin not allowed (${info.host || url})`,
    });
    return false;
  }

  const responseType = msg.type === 'JIRA_EXPORTER_FETCH_BINARY' ? 'base64' : (msg.responseType || 'text');
  const reqId = msg.requestId ? String(msg.requestId) : '';
  const rawTimeout = Number(msg.timeoutMs);
  const timeoutMs = rawTimeout > 0 ? Math.min(rawTimeout, 180000) : (responseType === 'base64' ? 45000 : 25000);

  const controller = new AbortController();
  if (reqId) {
    activeControllers.set(reqId, controller);
  }
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      controller.abort();
    } catch (_e) {}
  }, timeoutMs);

  (async () => {
    try {
      const fetchOpts = {
        method: String(msg.method || 'GET').toUpperCase(),
        credentials: info.external ? 'omit' : 'include',
        signal: controller.signal,
      };
      const cleanHeaders = sanitizeProxyHeaders(msg.headers, info.external);
      if (Object.keys(cleanHeaders).length > 0) {
        fetchOpts.headers = cleanHeaders;
      }
      if (msg.body !== undefined && fetchOpts.method !== 'GET' && fetchOpts.method !== 'HEAD') {
        fetchOpts.body = msg.body;
      }

      const res = await fetch(url, fetchOpts);
      const contentType = res.headers.get('content-type') || '';
      const retryAfter = res.headers.get('retry-after') || '';

      if (responseType === 'base64') {
        if (!res.ok) {
          safeRespond({ ok: false, status: res.status, contentType, retryAfter, error: `HTTP ${res.status} (${info.host})` });
          return;
        }
        const buf = await res.arrayBuffer();
        // ponytail: sendMessage limit ~48MB binary; stream via Port chunks only if files >45MB fail
        safeRespond({
          ok: true,
          status: res.status,
          contentType: contentType || 'application/octet-stream',
          retryAfter,
          base64: arrayBufferToBase64(buf),
        });
        return;
      }

      const text = await res.text();
      safeRespond({
        ok: res.ok,
        status: res.status,
        contentType,
        retryAfter,
        text,
      });
    } catch (err) {
      if (timedOut) {
        safeRespond({
          ok: false,
          status: 0,
          timedOut: true,
          error: `Request timeout after ${Math.round(timeoutMs / 1000)}s (${info.host})`,
        });
      } else if (err && err.name === 'AbortError') {
        safeRespond({ ok: false, status: 0, aborted: true, error: 'Request aborted' });
      } else {
        if (IS_FIREFOX && extApi.permissions?.contains && info.host) {
          try {
            const originAllowed = await extApi.permissions.contains({
              origins: [`https://${info.host}/*`],
            });
            if (!originAllowed) {
              safeRespond({
                ok: false,
                status: 403,
                error: `Firefox chưa cấp quyền truy cập ${info.host}. Hãy bấm biểu tượng Extension trên thanh công cụ Firefox hoặc vào about:addons -> Jira Full Exporter -> Quyền hạn (Permissions) để bật quyền truy cập trang web.`,
              });
              return;
            }
          } catch (_permErr) {
            // Fall through to original network error.
          }
        }
        safeRespond({ ok: false, status: 0, error: err ? err.message : 'Background proxy fetch failed' });
      }
    } finally {
      clearTimeout(timer);
      if (reqId) activeControllers.delete(reqId);
    }
  })();

  return true;
});
