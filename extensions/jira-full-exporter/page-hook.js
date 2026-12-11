(function () {
  'use strict';

  if (window.__WorkhubExporterHooked) return;
  window.__WorkhubExporterHooked = true;

  const API_HOST_KEYWORD = 'api-dpm.viettelsoftware.com';
  const FILTER_PATH = '/api/v1/vtit-workhub/issue-search/filter';

  const state = {
    apiOrigin: 'https://api-dpm.viettelsoftware.com',
    authHeaders: {},
    filterUrl: 'https://api-dpm.viettelsoftware.com/api/v1/vtit-workhub/issue-search/filter',
    filterBody: null,
    filterResponseMeta: null,
    lastCapturedAt: null,
  };

  function isApiUrl(url) {
    return typeof url === 'string' && url.includes(API_HOST_KEYWORD);
  }

  function recordAuthHeader(name, value) {
    if (!name || value === undefined || value === null) return;
    const lower = String(name).toLowerCase();
    if (lower === 'authorization' || lower.startsWith('x-') || lower === 'accept-language') {
      state.authHeaders[lower] = String(value);
      state.lastCapturedAt = Date.now();
    }
  }

  function extractHeaders(rawHeaders) {
    if (!rawHeaders) return;
    if (typeof Headers !== 'undefined' && rawHeaders instanceof Headers) {
      rawHeaders.forEach((val, key) => recordAuthHeader(key, val));
      return;
    }
    if (Array.isArray(rawHeaders)) {
      for (const pair of rawHeaders) {
        if (Array.isArray(pair) && pair.length >= 2) recordAuthHeader(pair[0], pair[1]);
      }
      return;
    }
    if (typeof rawHeaders === 'object') {
      for (const [k, v] of Object.entries(rawHeaders)) {
        recordAuthHeader(k, v);
      }
    }
  }

  function safeCloneJson(obj) {
    try {
      return JSON.parse(JSON.stringify(obj));
    } catch (_err) {
      return null;
    }
  }

  function inspectFilterRequest(url, bodyText) {
    try {
      const parsedUrl = new URL(url, window.location.origin);
      state.apiOrigin = parsedUrl.origin;
      if (parsedUrl.pathname.endsWith(FILTER_PATH)) {
        state.filterUrl = parsedUrl.toString();
        if (typeof bodyText === 'string' && bodyText.trim()) {
          const parsedBody = JSON.parse(bodyText);
          if (parsedBody && typeof parsedBody === 'object') {
            state.filterBody = parsedBody;
            state.lastCapturedAt = Date.now();
          }
        }
      }
    } catch (_err) {
      // Ignore non-JSON bodies
    }
  }

  function inspectFilterResponse(url, jsonData) {
    if (!url || !url.includes(FILTER_PATH) || !jsonData || typeof jsonData !== 'object') return;
    const payload = jsonData.data && typeof jsonData.data === 'object' ? jsonData.data : jsonData;
    const listKeys = ['content', 'items', 'issues', 'records', 'list', 'rows', 'data'];
    let itemsKey = null;
    for (const k of listKeys) {
      if (Array.isArray(payload[k])) {
        itemsKey = k;
        break;
      }
    }
    const reqBody = state.filterBody || {};
    let pageKey = null;
    for (const k of ['page', 'pageNumber', 'pageIndex']) {
      if (reqBody[k] !== undefined) {
        pageKey = k;
        break;
      }
    }
    let sizeKey = null;
    for (const k of ['size', 'pageSize', 'limit']) {
      if (reqBody[k] !== undefined) {
        sizeKey = k;
        break;
      }
    }
    const totalCount =
      typeof payload.total === 'number'
        ? payload.total
        : typeof payload.totalElements === 'number'
        ? payload.totalElements
        : typeof payload.totalCount === 'number'
        ? payload.totalCount
        : null;

    const reqPage = pageKey ? Number(reqBody[pageKey]) : null;
    const respZero =
      payload.number === 0 || payload.page === 0 || payload.pageIndex === 0 || payload.first === true && reqPage === 0;
    const isZeroBased = respZero || reqPage === 0;

    state.filterResponseMeta = {
      itemsKey,
      pageKey,
      sizeKey,
      totalCount,
      isZeroBased,
    };
  }

  // Wrap fetch non-invasively
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      let url = '';
      let method = 'GET';
      let bodyText = null;

      try {
        if (typeof input === 'string') {
          url = input;
        } else if (input && typeof input.url === 'string') {
          url = input.url;
          method = input.method || 'GET';
          extractHeaders(input.headers);
        }
        if (init) {
          if (init.method) method = init.method;
          if (init.headers) extractHeaders(init.headers);
          if (typeof init.body === 'string') bodyText = init.body;
        }
        if (isApiUrl(url)) {
          try {
            state.apiOrigin = new URL(url, window.location.origin).origin;
          } catch (_e) {}
          if (url.includes(FILTER_PATH) && String(method).toUpperCase() === 'POST') {
            inspectFilterRequest(url, bodyText);
          }
        }
      } catch (_err) {
        // Never interfere with host app fetch
      }

      const promise = origFetch.apply(this, arguments);
      if (isApiUrl(url) && url.includes(FILTER_PATH)) {
        promise
          .then((res) => {
            if (!res || !res.ok || typeof res.clone !== 'function') return;
            return res
              .clone()
              .json()
              .then((json) => inspectFilterResponse(url, json))
              .catch(() => {});
          })
          .catch(() => {});
      }
      return promise;
    };
  }

  // Wrap XMLHttpRequest non-invasively
  if (typeof XMLHttpRequest !== 'undefined') {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
    const origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (method, url) {
      this.__whMeta = { method: String(method || 'GET').toUpperCase(), url: String(url || '') };
      return origOpen.apply(this, arguments);
    };

    XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
      try {
        if (this.__whMeta && isApiUrl(this.__whMeta.url)) {
          recordAuthHeader(name, value);
        }
      } catch (_err) {}
      return origSetHeader.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function (body) {
      try {
        const meta = this.__whMeta;
        if (meta && isApiUrl(meta.url)) {
          try {
            state.apiOrigin = new URL(meta.url, window.location.origin).origin;
          } catch (_e) {}
          if (meta.url.includes(FILTER_PATH) && meta.method === 'POST') {
            inspectFilterRequest(meta.url, typeof body === 'string' ? body : null);
            this.addEventListener('load', () => {
              try {
                if (this.status >= 200 && this.status < 300) {
                  const text = this.responseType === '' || this.responseType === 'text' ? this.responseText : null;
                  if (text) {
                    inspectFilterResponse(meta.url, JSON.parse(text));
                  } else if (this.responseType === 'json' && this.response) {
                    inspectFilterResponse(meta.url, this.response);
                  }
                }
              } catch (_e) {}
            });
          }
        }
      } catch (_err) {}
      return origSend.apply(this, arguments);
    };
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.type !== 'WORKHUB_EXPORTER_GET_HOOK_STATE') return;
    window.postMessage(
      {
        type: 'WORKHUB_EXPORTER_HOOK_STATE',
        requestId: msg.requestId,
        state: safeCloneJson(state),
      },
      '*'
    );
  });
})();
