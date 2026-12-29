(function () {
  'use strict';

  if (window.__JiraExporterContentLoaded) return;
  window.__JiraExporterContentLoaded = true;

  const BTN_ID = 'jira-full-exporter-toolbar-btn';
  const HOST_ID = 'jira-full-exporter-host';

  let shadowRootRef = null;
  let currentAbortController = null;
  let injectTimer = null;
  let selectedDirHandle = null;
  let proxyReqSeq = 0;

  const SUPPORTS_DIR_PICKER = typeof window.showDirectoryPicker === 'function';

  function getRuntimeApi() {
    if (typeof browser !== 'undefined' && browser.runtime) return browser;
    if (typeof chrome !== 'undefined' && chrome.runtime) return chrome;
    return null;
  }

  function sendRuntimeMessage(payload) {
    return new Promise((resolve, reject) => {
      const api = getRuntimeApi();
      if (!api || !api.runtime || !api.runtime.sendMessage) {
        reject(new Error('Background runtime unavailable'));
        return;
      }
      if (typeof browser !== 'undefined' && api === browser) {
        Promise.resolve(api.runtime.sendMessage(payload)).then(resolve, reject);
        return;
      }
      api.runtime.sendMessage(payload, (resp) => {
        if (api.runtime.lastError) {
          reject(new Error(api.runtime.lastError.message));
          return;
        }
        resolve(resp);
      });
    });
  }

  async function checkExtensionPermissions() {
    try {
      const resp = await sendRuntimeMessage({ type: 'JIRA_EXPORTER_CHECK_PERMISSIONS' });
      return resp && typeof resp === 'object' ? resp : { isFirefox: false, granted: true };
    } catch (_err) {
      return { isFirefox: false, granted: true };
    }
  }

  function getExporter() {
    return window.__JiraExporter;
  }

  function isWorkhub() {
    const exp = getExporter();
    return exp ? exp.detectPlatform(window) === 'workhub' : window.location.hostname.includes('dpm.viettelsoftware.com');
  }

  function getBaseUrl() {
    const exp = getExporter();
    const ctx = exp ? exp.getContextPath(document) : '';
    return `${window.location.origin}${ctx}`;
  }

  /** Request captured Workhub auth & filter state from MAIN-world page-hook.js. */
  function requestHookState() {
    return new Promise((resolve) => {
      const requestId = `wh_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      let settled = false;

      const onMsg = (event) => {
        if (event.source !== window) return;
        const data = event.data;
        if (!data || data.type !== 'WORKHUB_EXPORTER_HOOK_STATE' || data.requestId !== requestId) return;
        settled = true;
        window.removeEventListener('message', onMsg);
        resolve(data.state || null);
      };

      window.addEventListener('message', onMsg);
      window.postMessage({ type: 'WORKHUB_EXPORTER_GET_HOOK_STATE', requestId }, '*');

      setTimeout(() => {
        if (settled) return;
        window.removeEventListener('message', onMsg);
        resolve(null);
      }, 500);
    });
  }

  /** Ensure Workhub hook has captured authHeaders and filterBody (triggers filter button once if needed). */
  async function ensureWorkhubState(forceRefresh = false) {
    let state = await requestHookState();
    const hasAuth = state && state.authHeaders && state.authHeaders.authorization;
    const hasFilter = state && state.filterBody;

    if (!forceRefresh && hasAuth && hasFilter) {
      return state;
    }

    const filterBtn = document.querySelector('button.ifb__filter-btn');
    if (filterBtn) {
      filterBtn.click();
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 250));
        state = await requestHookState();
        if (state && state.authHeaders && state.authHeaders.authorization && state.filterBody) {
          return state;
        }
      }
    }

    return state || { authHeaders: {}, filterBody: null };
  }

  function base64ToArrayBuffer(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes.buffer;
  }

  function createTimeoutErr(msg) {
    const err = new Error(msg || 'Request timeout');
    err.name = 'TimeoutError';
    err.isTimeout = true;
    return err;
  }

  function sendAbortToBackground(requestId) {
    const api = getRuntimeApi();
    if (!requestId || !api || !api.runtime || !api.runtime.sendMessage) return;
    sendRuntimeMessage({ type: 'JIRA_EXPORTER_ABORT_FETCH', requestId }).catch(() => {});
  }

  /** Proxy fetch through MV3 background service worker/script to bypass page CORS restrictions cleanly. */
  function createBackgroundProxyFetch() {
    return (url, init = {}) =>
      new Promise((resolve, reject) => {
        if (init.signal && init.signal.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        const api = getRuntimeApi();
        if (!api || !api.runtime || !api.runtime.sendMessage) {
          reject(new Error('Background runtime unavailable'));
          return;
        }

        const urlStr = String(url);
        const responseType = init._binary || urlStr.includes('minio.viettelsoftware.com') ? 'base64' : 'text';
        const requestId = `whreq_${Date.now()}_${++proxyReqSeq}`;
        const rawTimeout = Number(init._timeoutMs);
        const timeoutMs = rawTimeout > 0 ? rawTimeout : (responseType === 'base64' ? 45000 : 25000);

        let settled = false;
        let watchdog = null;

        const cleanup = () => {
          if (watchdog) {
            clearTimeout(watchdog);
            watchdog = null;
          }
          if (init.signal) {
            init.signal.removeEventListener('abort', onAbort);
          }
        };

        const onAbort = () => {
          if (settled) return;
          settled = true;
          cleanup();
          sendAbortToBackground(requestId);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        if (init.signal) {
          init.signal.addEventListener('abort', onAbort, { once: true });
        }

        watchdog = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          sendAbortToBackground(requestId);
          reject(createTimeoutErr(`Proxy watchdog timeout (${Math.round(timeoutMs / 1000)}s)`));
        }, timeoutMs + 5000);

        sendRuntimeMessage({
          type: 'JIRA_EXPORTER_PROXY_FETCH',
          requestId,
          timeoutMs,
          url: urlStr,
          method: init.method || 'GET',
          headers: init.headers || {},
          body: typeof init.body === 'string' ? init.body : undefined,
          responseType,
        })
          .then((resp) => {
            if (settled) return;
            settled = true;
            cleanup();

            if (!resp || resp.status === 0) {
              if (resp && resp.timedOut) {
                reject(createTimeoutErr(resp.error || `Request timeout (${Math.round(timeoutMs / 1000)}s)`));
                return;
              }
              if (resp && resp.aborted) {
                reject(new DOMException('Aborted', 'AbortError'));
                return;
              }
              reject(new Error((resp && resp.error) || 'Background proxy fetch failed'));
              return;
            }

            const respHeaders = {
              get(name) {
                const lower = String(name || '').toLowerCase();
                if (lower === 'content-type') return resp.contentType || null;
                if (lower === 'retry-after') return resp.retryAfter || null;
                return null;
              },
            };

            resolve({
              ok: Boolean(resp.ok),
              status: Number(resp.status),
              headers: respHeaders,
              text: async () => resp.text || '',
              json: async () => JSON.parse(resp.text || 'null'),
              arrayBuffer: async () => (resp.base64 ? base64ToArrayBuffer(resp.base64) : new TextEncoder().encode(resp.text || '').buffer),
            });
          })
          .catch((err) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err instanceof Error ? err : new Error(String(err || 'Background proxy fetch failed')));
          });
      });
  }

  function fetchBinaryViaBackground(url, timeoutMs = 45000, signal = null) {
    return new Promise((resolve) => {
      if (signal && signal.aborted) {
        resolve({ ok: false, aborted: true, error: 'Aborted' });
        return;
      }
      const api = getRuntimeApi();
      if (!api || !api.runtime || !api.runtime.sendMessage) {
        resolve({ ok: false, error: 'Background runtime unavailable' });
        return;
      }

      const requestId = `whbin_${Date.now()}_${++proxyReqSeq}`;
      const effectiveTimeout = Number(timeoutMs) > 0 ? Number(timeoutMs) : 45000;
      let settled = false;
      let watchdog = null;

      const cleanup = () => {
        if (watchdog) {
          clearTimeout(watchdog);
          watchdog = null;
        }
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        sendAbortToBackground(requestId);
        resolve({ ok: false, aborted: true, error: 'Aborted' });
      };
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      watchdog = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        sendAbortToBackground(requestId);
        resolve({ ok: false, timedOut: true, error: `Background binary timeout (${Math.round(effectiveTimeout / 1000)}s)` });
      }, effectiveTimeout + 5000);

      sendRuntimeMessage({ type: 'JIRA_EXPORTER_FETCH_BINARY', url, requestId, timeoutMs: effectiveTimeout })
        .then((resp) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(resp || { ok: false, error: 'Empty response' });
        })
        .catch((err) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({ ok: false, error: err instanceof Error ? err.message : 'Background runtime unavailable' });
        });
    });
  }

  /** Inject "Export Full (ZIP)" button into Workhub or Jira Issue Navigator toolbar. */
  function injectToolbarButton() {
    if (!document.body || document.getElementById(BTN_ID)) return;

    const workhubToolbar =
      document.querySelector('.isr-toolbar > div.d-flex.align-items-center.gap-2') ||
      document.querySelector('.isr-toolbar .d-flex.align-items-center');

    const jiraToolbar =
      document.querySelector('.saved-search-operations') ||
      document.querySelector('.header-operations') ||
      document.querySelector('#issuenav-header-operations') ||
      document.querySelector('.aui-page-header-actions');

    const toolbar = workhubToolbar || jiraToolbar;
    if (!toolbar) return;

    const btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.textContent = 'Export Full (ZIP)';
    btn.title = 'Export toàn bộ Issues kèm Comments (sắp xếp theo thời gian) và Attachments theo dự án';

    if (workhubToolbar) {
      btn.className = 'ant-btn ant-btn-primary ant-btn-background-ghost';
      btn.style.cssText = 'font-weight:600;';
    } else {
      btn.style.cssText =
        'margin-left:8px;padding:5px 10px;background:#0052cc;color:#fff;border:none;border-radius:3px;font-size:13px;font-weight:600;cursor:pointer;line-height:1.4;vertical-align:middle;';
    }

    btn.addEventListener('click', () => openModal());
    toolbar.appendChild(btn);
  }

  function scheduleInject() {
    if (injectTimer) return;
    injectTimer = setTimeout(() => {
      injectTimer = null;
      injectToolbarButton();
    }, 250);
  }

  /** Build isolated Shadow DOM modal UI on first open. */
  function ensureModal() {
    let host = document.getElementById(HOST_ID);
    if (host && shadowRootRef) return shadowRootRef;

    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.appendChild(host);

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        .backdrop { position: fixed; inset: 0; background: rgba(9, 30, 66, 0.54); z-index: 999999; display: none; align-items: center; justify-content: center; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        .backdrop.open { display: flex; }
        .modal { width: 1120px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px); display: flex; flex-direction: column; overflow: hidden; background: #fff; border-radius: 8px; box-shadow: 0 12px 32px rgba(9, 30, 66, 0.3); color: #172b4d; padding: 20px; box-sizing: border-box; }
        .hdr { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; flex-shrink: 0; }
        .hdr h2 { margin: 0; font-size: 18px; }
        .close-btn { background: transparent; border: none; font-size: 20px; cursor: pointer; color: #5e6c84; padding: 2px 6px; }
        .modal-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; flex: 1; min-height: 0; overflow: hidden; }
        .col-left { overflow-y: auto; min-width: 0; padding-right: 4px; }
        .col-right { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: #f4f5f7; border: 1px solid #dfe1e6; border-radius: 6px; padding: 12px; gap: 8px; }
        @media (max-width: 860px) {
          .modal-grid { grid-template-columns: 1fr; overflow-y: auto; }
          .col-left { overflow-y: visible; padding-right: 0; }
          .col-right { min-height: 320px; }
        }
        .wh-box { background: #e6fcff; border: 1px solid #b3f5ff; border-radius: 6px; padding: 10px 12px; margin-bottom: 12px; font-size: 12px; display: none; }
        .wh-box.active { display: block; }
        .wh-hdr { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; font-weight: 600; color: #006644; }
        .wh-meta { font-family: monospace; color: #172b4d; word-break: break-all; }
        .field { margin-bottom: 12px; }
        .field-hdr { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; font-size: 13px; font-weight: 600; }
        textarea { width: 100%; min-height: 70px; box-sizing: border-box; padding: 8px; border: 1px solid #c1c7d0; border-radius: 4px; font-family: monospace; font-size: 12px; resize: vertical; }
        .link-btn { background: none; border: none; color: #0052cc; cursor: pointer; font-size: 12px; font-weight: 600; padding: 0; }
        .opts-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-bottom: 12px; font-size: 13px; }
        .opts-grid label { display: flex; align-items: center; gap: 6px; cursor: pointer; }
        .row { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; font-size: 13px; flex-wrap: wrap; }
        .hint { font-size: 11px; color: #5e6c84; }
        .dir-box { background: #f4f5f7; border: 1px dashed #c1c7d0; border-radius: 6px; padding: 10px 12px; margin-bottom: 12px; font-size: 12px; display: none; }
        .dir-box.active { display: block; }
        .dir-row { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
        .dir-name { font-family: monospace; font-weight: 600; color: #0052cc; word-break: break-all; }
        select { padding: 4px 8px; border: 1px solid #c1c7d0; border-radius: 4px; }
        .progress-box { background: #f4f5f7; border: 1px solid #dfe1e6; border-radius: 6px; padding: 12px; margin-bottom: 14px; display: none; }
        .progress-box.active { display: block; }
        .prog-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
        .prog-title { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; }
        .live-dot { width: 9px; height: 9px; border-radius: 50%; background: #36b37e; flex: 0 0 auto; }
        .live-dot.running { animation: whPulse 1.2s ease-in-out infinite; }
        .live-dot.slow { background: #ff991f; }
        .live-dot.paused { background: #ff991f; animation: whPulse 1.8s ease-in-out infinite; }
        .live-dot.done { background: #00875a; animation: none; }
        .live-dot.error { background: #de350b; animation: none; }
        @keyframes whPulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.35; transform: scale(0.8); } }
        .prog-right { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; font-variant-numeric: tabular-nums; }
        .pct-badge { font-weight: 700; font-size: 13px; color: #0052cc; background: #deebff; padding: 2px 7px; border-radius: 10px; }
        .elapsed-badge { font-family: monospace; font-size: 12px; color: #42526e; background: #ebecf0; padding: 2px 6px; border-radius: 4px; }
        .bar-track { height: 9px; background: #dfe1e6; border-radius: 5px; overflow: hidden; margin: 8px 0 6px; }
        .bar-fill { height: 100%; width: 0%; background: #0052cc; transition: width 0.2s ease; }
        .bar-fill.paused { background: #ff991f; animation: none; }
        .bar-fill.running { background-image: linear-gradient(45deg, rgba(255,255,255,0.22) 25%, transparent 25%, transparent 50%, rgba(255,255,255,0.22) 50%, rgba(255,255,255,0.22) 75%, transparent 75%, transparent); background-size: 18px 18px; animation: whStripes 0.9s linear infinite; }
        @keyframes whStripes { 0% { background-position: 0 0; } 100% { background-position: 18px 0; } }
        .phase-meta { font-size: 11.5px; color: #42526e; margin-bottom: 6px; font-variant-numeric: tabular-nums; }
        .path-box { background: #fff; border: 1px solid #dfe1e6; border-radius: 4px; padding: 6px 8px; margin-bottom: 8px; font-size: 11.5px; display: flex; align-items: baseline; gap: 6px; }
        .path-lbl { color: #5e6c84; font-weight: 600; flex: 0 0 auto; }
        .path-val { font-family: monospace; color: #172b4d; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; min-width: 0; }
        .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; font-size: 12px; text-align: center; margin-top: 6px; }
        .stat-cell { background: #fff; border: 1px solid #ebecf0; border-radius: 4px; padding: 6px 4px; }
        .stat-val { font-weight: 700; font-size: 14px; color: #0052cc; font-variant-numeric: tabular-nums; }
        .msg { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .detail-hdr { display: flex; justify-content: space-between; align-items: center; font-size: 12.5px; font-weight: 700; color: #172b4d; flex-shrink: 0; }
        .threads-badge { font-size: 11px; font-weight: 600; color: #0052cc; background: #deebff; padding: 2px 8px; border-radius: 10px; font-variant-numeric: tabular-nums; }
        .threads-badge.slow { color: #b65c02; background: #fffae6; border: 1px solid #ffe380; }
        .pane-sub { font-size: 11px; font-weight: 600; color: #5e6c84; text-transform: uppercase; letter-spacing: 0.3px; flex-shrink: 0; }
        .tasks-list { flex: 1 1 55%; min-height: 160px; overflow-y: auto; background: #fff; border: 1px solid #ebecf0; border-radius: 4px; padding: 4px; }
        .task-row { display: flex; align-items: center; gap: 6px; padding: 3px 5px; font-size: 11px; border-bottom: 1px solid #f4f5f7; font-variant-numeric: tabular-nums; }
        .task-row:last-child { border-bottom: none; }
        .task-badge { font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 3px; flex: 0 0 auto; background: #deebff; color: #0747a6; }
        .task-badge.slow { background: #fffae6; color: #b65c02; border: 1px solid #ffe380; }
        .task-badge.paused { background: #fffae6; color: #b65c02; border: 1px solid #ffe380; }
        .task-badge.retry { background: #ffebe6; color: #bf2600; }
        .task-key { font-weight: 600; flex: 0 0 auto; max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .task-path { font-family: monospace; color: #5e6c84; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .task-age { font-family: monospace; color: #42526e; flex: 0 0 auto; }
        .log-box { flex: 1 1 45%; min-height: 140px; overflow-y: auto; background: #091e42; color: #ebecf0; border-radius: 4px; padding: 6px 8px; font-family: monospace; font-size: 11px; line-height: 1.4; }
        .log-line { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .log-line.warn { color: #ffab00; }
        .log-line.error { color: #ff8f73; }
        .empty-note { color: #6b778c; font-size: 11px; padding: 4px 6px; font-style: italic; }
        .pause-box { margin-top: 10px; padding: 10px 12px; background: #fff7e6; border: 1px solid #ffbb55; border-radius: 6px; color: #172b4d; font-size: 12.5px; display: none; }
        .pause-box.active { display: block; }
        .pause-title { font-weight: 700; color: #974f0c; margin-bottom: 4px; font-size: 13px; }
        .pause-desc { margin-bottom: 8px; line-height: 1.45; color: #42526e; }
        .pause-actions { display: flex; flex-wrap: wrap; gap: 8px; }
        .err-box { margin-top: 8px; padding: 8px; background: #ffebe6; border: 1px solid #ffbdad; border-radius: 4px; color: #bf2600; font-size: 12px; display: none; max-height: 120px; overflow-y: auto; }
        .err-box.active { display: block; }
        .ff-warn { background: #fffae6; border: 1px solid #ffe380; border-radius: 6px; padding: 10px 12px; margin-bottom: 12px; font-size: 12px; color: #172b4d; display: none; flex-shrink: 0; }
        .ff-warn.active { display: block; }
        .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; padding-top: 10px; border-top: 1px solid #ebecf0; flex-shrink: 0; }
        .btn { padding: 8px 14px; border-radius: 4px; border: 1px solid #c1c7d0; background: #fff; color: #172b4d; font-size: 13px; font-weight: 600; cursor: pointer; }
        .btn-primary { background: #0052cc; color: #fff; border-color: #0052cc; }
        .btn-primary:disabled { opacity: 0.55; cursor: not-allowed; }
        .btn-success { background: #00875a; color: #fff; border-color: #00875a; }
        .btn-success:hover { background: #006644; border-color: #006644; }
        .btn-danger { background: #de350b; color: #fff; border-color: #de350b; display: none; }
      </style>
      <div class="backdrop" id="backdrop">
        <div class="modal" role="dialog" aria-modal="true" aria-label="Jira Full Exporter">
          <div class="hdr">
            <h2>Jira / Workhub Full Exporter (ZIP)</h2>
            <button class="close-btn" id="closeBtn" title="Đóng">&times;</button>
          </div>
          <div class="ff-warn" id="ffPermWarn">
            <strong>Firefox chưa cấp đủ quyền truy cập trang web:</strong> hãy bấm trực tiếp biểu tượng <strong>Jira Full Exporter</strong> trên thanh công cụ Firefox để cấp quyền nhanh, hoặc mở <code>about:addons</code> &rarr; <strong>Jira Full Exporter</strong> &rarr; tab <strong>Quyền hạn (Permissions)</strong> để bật quyền truy cập.
          </div>
          <div class="modal-grid">
            <div class="col-left">
              <div class="row">
                <label for="optSourceMode">Nguồn export:</label>
                <select id="optSourceMode">
                  <option value="auto" selected>Tự động theo trang hiện tại</option>
                  <option value="both">Cả Workhub + Jira Server cùng lúc (Gộp &amp; cứu chéo)</option>
                </select>
              </div>
              <div class="wh-box" id="whBox">
                <div class="wh-hdr">
                  <span id="whStatus">Workhub API — tự động lấy bộ lọc &amp; phiên đăng nhập hiện tại</span>
                  <button class="link-btn" id="syncWhBtn" type="button">Đồng bộ lại bộ lọc</button>
                </div>
                <div class="wh-meta" id="whMeta"></div>
              </div>
              <div class="field" id="jqlField">
                <div class="field-hdr">
                  <span id="jqlLabel">JQL Query</span>
                  <button class="link-btn" id="detectBtn" type="button">Detect lại JQL</button>
                </div>
                <textarea id="jqlInput" placeholder="Nhập hoặc kiểm tra JQL..."></textarea>
              </div>
              <div class="row">
                <label for="optOutputMode">Đích xuất dữ liệu:</label>
                <select id="optOutputMode">
                  <option value="zip" selected>Tải 1 tệp .ZIP</option>
                  <option value="directory"${SUPPORTS_DIR_PICKER ? '' : ' disabled'}>${SUPPORTS_DIR_PICKER ? 'Ghi trực tiếp vào thư mục (tự ghi đè file thiếu/lỗi)' : 'Ghi trực tiếp vào thư mục (Chỉ hỗ trợ Chrome/Edge — Firefox dùng .ZIP)'}</option>
                </select>
              </div>
              <div class="dir-box" id="dirBox">
                <div class="dir-row">
                  <button class="btn" id="pickDirBtn" type="button" style="padding:4px 10px;font-size:12px;">Chọn thư mục...</button>
                  <span class="dir-name" id="dirName">Chưa chọn thư mục</span>
                </div>
                <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                  <input type="checkbox" id="optSkipValid" checked /> Bỏ qua ảnh/đính kèm đã có &amp; hợp lệ (chỉ tải lại file lỗi/thiếu)
                </label>
              </div>
              <div class="opts-grid">
                <label><input type="checkbox" id="optAtt" checked /> Đính kèm (Attachments)</label>
                <label><input type="checkbox" id="optCmt" checked /> Toàn bộ Comments</label>
                <label><input type="checkbox" id="optCustom" checked /> Custom Fields</label>
                <label><input type="checkbox" id="optHtml" checked /> Báo cáo HTML (index.html)</label>
                <label><input type="checkbox" id="optCsv" checked /> Bảng CSV (issues.csv)</label>
                <label><input type="checkbox" id="optJson" checked /> Dữ liệu JSON (issues.json)</label>
                <label><input type="checkbox" id="optPerIssue" checked /> Tách lẻ từng issue (HTML/MD/JSON)</label>
                <label><input type="checkbox" id="optGroupProject" checked /> Chia thư mục theo từng dự án</label>
                <label style="grid-column: 1 / -1;"><input type="checkbox" id="optPauseLightshot" checked /> Tạm dừng trước khi tải Lightshot (chờ tắt VPN rồi bấm tiếp)</label>
              </div>
              <div class="row">
                <label for="optConcurrency">Luồng tải chi tiết &amp; đính kèm:</label>
                <select id="optConcurrency">
                  <option value="4">4</option>
                  <option value="8">8</option>
                  <option value="16">16</option>
                  <option value="32" selected>32</option>
                  <option value="48">48</option>
                  <option value="64">64</option>
                </select>
                <span class="hint">(tự mở thêm luồng song song khi chờ lâu &gt;5s)</span>
              </div>
              <div class="progress-box" id="progressBox">
                <div class="prog-top">
                  <div class="prog-title">
                    <span class="live-dot" id="liveDot"></span>
                    <div class="msg" id="progressMsg">Đang chuẩn bị...</div>
                  </div>
                  <div class="prog-right">
                    <span class="pct-badge" id="progressPct">0.0%</span>
                    <span class="elapsed-badge" id="elapsedTime">00:00</span>
                  </div>
                </div>
                <div class="bar-track"><div class="bar-fill" id="barFill"></div></div>
                <div class="phase-meta" id="phaseMeta">Đang khởi tạo...</div>
                <div class="path-box" id="currentPathBox">
                  <span class="path-lbl">Đang thao tác:</span>
                  <span class="path-val" id="currentPathVal">-</span>
                </div>
                <div class="stats">
                  <div class="stat-cell"><div class="stat-val" id="stIssues">0/0</div><div>Issues</div></div>
                  <div class="stat-cell"><div class="stat-val" id="stComments">0</div><div>Comments</div></div>
                  <div class="stat-cell"><div class="stat-val" id="stAtts">0/0</div><div>Files</div></div>
                  <div class="stat-cell"><div class="stat-val" id="stMb">0 MB</div><div>Đã tải</div></div>
                </div>
                <div class="pause-box" id="pauseBox">
                  <div class="pause-title" id="pauseTitle">Chờ tắt VPN để tải ảnh Lightshot</div>
                  <div class="pause-desc" id="pauseDesc"></div>
                  <div class="pause-actions">
                    <button class="btn btn-success" id="resumeLightshotBtn" type="button">Đã tắt VPN — Tiếp tục tải Lightshot</button>
                    <button class="btn" id="skipLightshotBtn" type="button">Bỏ qua Lightshot &amp; Xuất ngay</button>
                  </div>
                </div>
                <div class="err-box" id="errBox"></div>
              </div>
            </div>
            <div class="col-right">
              <div class="detail-hdr">
                <span>Chi tiết luồng &amp; nhật ký trực tiếp</span>
                <span class="threads-badge" id="activeThreadsBadge">0 luồng</span>
              </div>
              <div class="pane-sub">Luồng đang thao tác</div>
              <div class="tasks-list" id="activeTasksList"><div class="empty-note">Chưa có luồng đang chạy...</div></div>
              <div class="pane-sub">Nhật ký trực tiếp</div>
              <div class="log-box" id="activityLog"><div class="log-line">Sẵn sàng export...</div></div>
            </div>
          </div>
          <div class="actions">
            <button class="btn btn-danger" id="cancelBtn" type="button">Hủy</button>
            <button class="btn" id="closeFooterBtn" type="button">Đóng</button>
            <button class="btn btn-primary" id="startBtn" type="button">Bắt đầu Export</button>
          </div>
        </div>
      </div>
    `;

    shadow.getElementById('closeBtn').addEventListener('click', closeModal);
    shadow.getElementById('closeFooterBtn').addEventListener('click', closeModal);
    shadow.getElementById('detectBtn').addEventListener('click', refreshSourceState);
    shadow.getElementById('syncWhBtn').addEventListener('click', () => refreshWorkhubUi(true));
    shadow.getElementById('optSourceMode').addEventListener('change', refreshSourceState);
    shadow.getElementById('optOutputMode').addEventListener('change', refreshOutputUi);
    shadow.getElementById('pickDirBtn').addEventListener('click', pickDirectory);
    shadow.getElementById('jqlInput').addEventListener('change', () => {
      const exp = getExporter();
      const el = shadow.getElementById('jqlInput');
      if (exp && typeof exp.normalizeJqlInput === 'function' && el) {
        const norm = exp.normalizeJqlInput(el.value);
        if (norm !== el.value) el.value = norm;
      }
    });
    shadow.getElementById('startBtn').addEventListener('click', handleStartExport);
    shadow.getElementById('cancelBtn').addEventListener('click', () => {
      if (currentAbortController) currentAbortController.abort();
    });

    shadowRootRef = shadow;
    return shadow;
  }

  function refreshOutputUi() {
    if (!shadowRootRef) return;
    const mode = shadowRootRef.getElementById('optOutputMode').value;
    const dirBox = shadowRootRef.getElementById('dirBox');
    const dirName = shadowRootRef.getElementById('dirName');
    dirBox.classList.toggle('active', mode === 'directory');
    dirName.textContent = selectedDirHandle ? `Đã chọn: ${selectedDirHandle.name}` : 'Chưa chọn thư mục (bấm để chọn hoặc bấm Export)';
  }

  async function pickDirectory() {
    if (typeof window.showDirectoryPicker !== 'function') {
      throw new Error('Trình duyệt hiện tại không hỗ trợ chọn thư mục trực tiếp (showDirectoryPicker). Hãy chọn chế độ ZIP.');
    }
    const handle = await window.showDirectoryPicker({ id: 'jira-workhub-export', mode: 'readwrite' });
    selectedDirHandle = handle;
    refreshOutputUi();
    return handle;
  }

  async function refreshWorkhubUi(forceRefresh = false) {
    const shadow = ensureModal();
    const whBox = shadow.getElementById('whBox');
    const whMeta = shadow.getElementById('whMeta');
    const whStatus = shadow.getElementById('whStatus');

    whBox.classList.add('active');

    const state = forceRefresh ? await ensureWorkhubState(true) : await requestHookState();
    const hasAuth = Boolean(state && state.authHeaders && state.authHeaders.authorization);
    const hasFilter = Boolean(state && state.filterBody);
    const params = window.location.search || '(bộ lọc hiện tại)';
    whStatus.textContent = !isWorkhub()
      ? 'Chế độ Workhub + Jira: nên mở từ tab Workhub để tự động lấy bộ lọc & token Workhub'
      : hasAuth && hasFilter
      ? 'Workhub API — đã bắt được phiên & bộ lọc hiện tại'
      : 'Workhub API — tự động lấy bộ lọc & phiên khi bấm Export';
    whMeta.textContent = `Filter: ${params}`;
  }

  async function refreshSourceState() {
    const shadow = ensureModal();
    const exp = getExporter();
    if (!exp) return;

    const sourceMode = shadow.getElementById('optSourceMode').value;
    const whMode = isWorkhub();
    const jqlField = shadow.getElementById('jqlField');
    const jqlInput = shadow.getElementById('jqlInput');
    const jqlLabel = shadow.getElementById('jqlLabel');
    const detectBtn = shadow.getElementById('detectBtn');

    if (whMode || sourceMode === 'both') {
      await refreshWorkhubUi(false);
    } else {
      shadow.getElementById('whBox').classList.remove('active');
    }

    if (sourceMode === 'both') {
      jqlField.style.display = '';
      jqlLabel.textContent = 'Jira JQL bổ sung (tùy chọn)';
      jqlInput.placeholder = 'Để trống = tự động đối chiếu các ticket Workhub sang Jira cũ để gộp comment & cứu ảnh; hoặc nhập JQL Jira cụ thể...';
      detectBtn.style.display = whMode ? 'none' : '';
      if (!whMode) {
        const detected = await exp.detectJql(getBaseUrl(), window, document);
        if (detected) jqlInput.value = detected;
      } else if (!jqlInput.value.trim()) {
        try {
          const saved = localStorage.getItem('__jiraExporterLastJql');
          if (saved) {
            jqlInput.value = typeof exp.normalizeJqlInput === 'function' ? exp.normalizeJqlInput(saved) : saved;
          }
        } catch (_e) {}
      }
    } else if (whMode) {
      jqlField.style.display = 'none';
    } else {
      jqlField.style.display = '';
      jqlLabel.textContent = 'JQL Query';
      jqlInput.placeholder = 'Nhập hoặc kiểm tra JQL...';
      detectBtn.style.display = '';
      const detected = await exp.detectJql(getBaseUrl(), window, document);
      if (detected) jqlInput.value = detected;
    }

    refreshOutputUi();
  }

  async function openModal() {
    const shadow = ensureModal();
    shadow.getElementById('backdrop').classList.add('open');
    const permWarn = shadow.getElementById('ffPermWarn');
    if (permWarn) {
      const permState = await checkExtensionPermissions();
      permWarn.classList.toggle('active', Boolean(permState.isFirefox && !permState.granted));
    }
    await refreshSourceState();
  }

  function closeModal() {
    if (currentAbortController) return;
    if (!shadowRootRef) return;
    shadowRootRef.getElementById('backdrop').classList.remove('open');
  }

  function toggleModal() {
    const shadow = ensureModal();
    if (shadow.getElementById('backdrop').classList.contains('open')) {
      closeModal();
    } else {
      openModal();
    }
  }

  function escapeHtmlText(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDurationMmSs(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  function computePercent(info) {
    if (typeof info.overallPercent === 'number' && Number.isFinite(info.overallPercent)) {
      return Math.max(0, Math.min(100, info.overallPercent));
    }
    if (info.phase === 'search') {
      return info.issuesTotal ? Math.min(10, Math.round((info.issuesLoaded / info.issuesTotal) * 100) / 10) : 5;
    }
    if (info.phase === 'comments') {
      if (info.phaseTotal) {
        return 10 + Math.round(((info.phaseDone || 0) / info.phaseTotal) * 350) / 10;
      }
      return 25;
    }
    if (info.phase === 'attachments') {
      if (!info.attachmentsTotal) return 90;
      return 45 + Math.round((info.attachmentsDone / info.attachmentsTotal) * 450) / 10;
    }
    if (info.phase === 'zip') {
      if (info.phaseTotal) {
        return 90 + Math.round(((info.phaseDone || 0) / info.phaseTotal) * 90) / 10;
      }
      return 95;
    }
    if (info.phase === 'done') return 100;
    return 2;
  }

  async function handleStartExport() {
    const shadow = ensureModal();
    const exp = getExporter();
    if (!exp) return;

    const workhubMode = isWorkhub();
    const sourceMode = shadow.getElementById('optSourceMode').value;
    const effectivePlatform = sourceMode === 'both' ? 'both' : (workhubMode ? 'workhub' : 'jira');
    const outputMode = shadow.getElementById('optOutputMode').value;
    const jqlEl = shadow.getElementById('jqlInput');
    const rawJql = jqlEl.value.trim();
    const jql = typeof exp.normalizeJqlInput === 'function' ? exp.normalizeJqlInput(rawJql) : rawJql;
    if (jql !== rawJql) jqlEl.value = jql;

    if (sourceMode === 'both' && workhubMode) {
      try {
        localStorage.setItem('__jiraExporterLastJql', jql);
      } catch (_e) {}
    }

    const startBtn = shadow.getElementById('startBtn');
    const cancelBtn = shadow.getElementById('cancelBtn');
    const progressBox = shadow.getElementById('progressBox');
    const progressMsg = shadow.getElementById('progressMsg');
    const progressPct = shadow.getElementById('progressPct');
    const elapsedTimeEl = shadow.getElementById('elapsedTime');
    const liveDot = shadow.getElementById('liveDot');
    const barFill = shadow.getElementById('barFill');
    const phaseMeta = shadow.getElementById('phaseMeta');
    const currentPathVal = shadow.getElementById('currentPathVal');
    const activeThreadsBadge = shadow.getElementById('activeThreadsBadge');
    const activeTasksList = shadow.getElementById('activeTasksList');
    const activityLogEl = shadow.getElementById('activityLog');
    const pauseBox = shadow.getElementById('pauseBox');
    const pauseTitle = shadow.getElementById('pauseTitle');
    const pauseDesc = shadow.getElementById('pauseDesc');
    const resumeLightshotBtn = shadow.getElementById('resumeLightshotBtn');
    const skipLightshotBtn = shadow.getElementById('skipLightshotBtn');
    const optPauseLightshot = shadow.getElementById('optPauseLightshot');
    const errBox = shadow.getElementById('errBox');
    const stIssues = shadow.getElementById('stIssues');
    const stComments = shadow.getElementById('stComments');
    const stAtts = shadow.getElementById('stAtts');
    const stMb = shadow.getElementById('stMb');

    errBox.classList.remove('active');
    errBox.textContent = '';
    pauseBox.classList.remove('active');

    let dirHandle = null;
    if (outputMode === 'directory') {
      try {
        dirHandle = selectedDirHandle || (await pickDirectory());
        if (dirHandle && typeof dirHandle.requestPermission === 'function') {
          const perm = await dirHandle.requestPermission({ mode: 'readwrite' });
          if (perm !== 'granted') {
            throw new Error('Chưa được cấp quyền ghi vào thư mục đã chọn.');
          }
        }
      } catch (pickErr) {
        if (pickErr && pickErr.name === 'AbortError') return;
        progressBox.classList.add('active');
        errBox.classList.add('active');
        errBox.textContent = (pickErr && pickErr.message) || String(pickErr);
        return;
      }
    }

    const startedAtMs = Date.now();
    const concurrencyCfg = Number(shadow.getElementById('optConcurrency').value || 32);
    const liveState = {
      phaseLabel: 'Khởi tạo',
      phaseDone: 0,
      phaseTotal: 0,
      phasePercent: 0,
      activeCount: 0,
      concurrencyLimit: concurrencyCfg,
      overflowWorkers: 0,
      slowCount: 0,
      retryCount: 0,
      paused: false,
      activeTasks: [],
      lastUpdateAt: startedAtMs,
      logs: [],
      lastLogText: '',
    };

    function appendLog(level, text) {
      if (!text) return;
      if (text === liveState.lastLogText) return;
      liveState.lastLogText = text;
      const elapsedStr = formatDurationMmSs(Date.now() - startedAtMs);
      liveState.logs.unshift({ level: level || 'info', text: `[${elapsedStr}] ${text}` });
      if (liveState.logs.length > 40) liveState.logs.length = 40;
      activityLogEl.innerHTML = liveState.logs
        .map((entry) => {
          const cls = entry.level === 'error' ? 'log-line error' : entry.level === 'warn' ? 'log-line warn' : 'log-line';
          return `<div class="${cls}" title="${escapeHtmlText(entry.text)}">${escapeHtmlText(entry.text)}</div>`;
        })
        .join('');
    }

    function renderLiveTelemetry() {
      const now = Date.now();
      elapsedTimeEl.textContent = formatDurationMmSs(now - startedAtMs);
      const staleSec = Math.max(0, Math.floor((now - liveState.lastUpdateAt) / 1000));

      const phasePart = liveState.phaseTotal
        ? `${liveState.phaseLabel}: ${liveState.phaseDone}/${liveState.phaseTotal} (${liveState.phasePercent.toFixed(1)}%)`
        : `${liveState.phaseLabel}`;
      const overflowPart = liveState.overflowWorkers > 0 ? ` (+${liveState.overflowWorkers} song song)` : '';
      const threadPart = `Luồng: ${liveState.activeCount}/${liveState.concurrencyLimit}${overflowPart}`;
      const slowPart = liveState.slowCount > 0 ? ` • Chờ lâu: ${liveState.slowCount}` : '';
      const retryPart = liveState.retryCount > 0 ? ` • Retry: ${liveState.retryCount}` : '';
      phaseMeta.textContent = liveState.paused
        ? `${phasePart} • Đang tạm dừng chờ tắt VPN`
        : `${phasePart} • ${threadPart}${slowPart}${retryPart} • Cập nhật: ${staleSec}s trước`;

      if (!liveDot.classList.contains('done') && !liveDot.classList.contains('error')) {
        if (liveState.paused) {
          liveDot.className = 'live-dot paused';
          barFill.className = 'bar-fill paused';
        } else {
          liveDot.className = liveState.slowCount > 0 ? 'live-dot running slow' : 'live-dot running';
          barFill.className = 'bar-fill running';
        }
      }

      if (activeThreadsBadge) {
        if (liveState.paused) {
          activeThreadsBadge.textContent = 'Đang chờ tắt VPN';
          activeThreadsBadge.classList.add('slow');
        } else {
          activeThreadsBadge.textContent =
            liveState.slowCount > 0
              ? `${liveState.activeCount} luồng (${liveState.slowCount} chờ lâu)`
              : `${liveState.activeCount} luồng`;
          activeThreadsBadge.classList.toggle('slow', liveState.slowCount > 0);
        }
      }

      if (liveState.activeTasks.length === 0) {
        activeTasksList.innerHTML = '<div class="empty-note">Không có luồng nào đang chờ...</div>';
        return;
      }

      activeTasksList.innerHTML = liveState.activeTasks
        .map((t) => {
          const isPausedTask = t.status === 'paused';
          const ageTxt = isPausedTask ? '-' : `${((now - (t.startedAt || now)) / 1000).toFixed(1)}s`;
          const isSlow = !isPausedTask && (t.isSlow || now - (t.startedAt || now) >= 5000);
          const badgeCls = isPausedTask ? 'task-badge paused' : t.retries > 0 ? 'task-badge retry' : isSlow ? 'task-badge slow' : 'task-badge';
          const badgeTxt = isPausedTask ? 'Chờ VPN' : t.retries > 0 ? `Retry #${t.retries}` : isSlow ? 'Chờ lâu' : 'Chạy';
          const pathText = t.path || t.detail || '-';
          return `<div class="task-row">
            <span class="${badgeCls}">${badgeTxt}</span>
            <span class="task-key" title="${escapeHtmlText(t.label)}">${escapeHtmlText(t.label)}</span>
            <span class="task-path" title="${escapeHtmlText(pathText)}">${escapeHtmlText(pathText)}</span>
            <span class="task-age">${ageTxt}</span>
          </div>`;
        })
        .join('');
    }

    progressBox.classList.add('active');
    liveDot.className = 'live-dot running';
    barFill.className = 'bar-fill running';
    barFill.style.width = '2%';
    progressPct.textContent = '2.0%';
    elapsedTimeEl.textContent = '00:00';
    currentPathVal.textContent = '-';
    currentPathVal.title = '';
    stIssues.textContent = '0/0';
    stComments.textContent = '0';
    stAtts.textContent = '0/0';
    stMb.textContent = '0 MB';
    activityLogEl.innerHTML = '';
    appendLog('info', `Bắt đầu export (${effectivePlatform}, ${concurrencyCfg} luồng)...`);

    const uiTickTimer = setInterval(renderLiveTelemetry, 500);

    currentAbortController = new AbortController();
    startBtn.disabled = true;
    cancelBtn.style.display = 'inline-block';

    try {
      let workhubState = null;
      if (effectivePlatform === 'workhub' || effectivePlatform === 'both') {
        progressMsg.textContent = 'Đang đồng bộ bộ lọc & phiên Workhub...';
        liveState.phaseLabel = 'Đồng bộ phiên Workhub';
        currentPathVal.textContent = window.location.pathname + window.location.search;
        renderLiveTelemetry();
        workhubState = await ensureWorkhubState(false);
      }

      const proxyFetch = createBackgroundProxyFetch();
      const result = await exp.runExport(
        {
          platform: effectivePlatform,
          jql,
          jiraBaseUrl: 'https://jira.viettelsoftware.com',
          workhubState,
          directoryHandle: dirHandle,
          skipExistingValid: shadow.getElementById('optSkipValid').checked,
          includeAttachments: shadow.getElementById('optAtt').checked,
          includeComments: shadow.getElementById('optCmt').checked,
          includeCustomFields: shadow.getElementById('optCustom').checked,
          includeHtml: shadow.getElementById('optHtml').checked,
          includeCsv: shadow.getElementById('optCsv').checked,
          includeJson: shadow.getElementById('optJson').checked,
          includePerIssueFiles: shadow.getElementById('optPerIssue').checked,
          groupByProject: shadow.getElementById('optGroupProject').checked,
          pauseForLightshot: optPauseLightshot.checked,
          onWaitForLightshot: (ctx) =>
            new Promise((resolve, reject) => {
              const signal = currentAbortController && currentAbortController.signal;
              if (signal && signal.aborted) {
                reject(new DOMException('Aborted', 'AbortError'));
                return;
              }
              liveState.paused = true;
              if (ctx.stage === 'retry') {
                pauseTitle.textContent = `Còn ${ctx.pendingCount} ảnh Lightshot tải lỗi`;
                const sample = ctx.sampleErrors && ctx.sampleErrors.length ? ` (${ctx.sampleErrors[0]})` : '';
                pauseDesc.textContent = `Một số ảnh Lightshot chưa tải được${sample}. Hãy kiểm tra VPN đã tắt hẳn chưa rồi bấm thử lại, hoặc bỏ qua để xuất báo cáo ngay.`;
                resumeLightshotBtn.textContent = `Thử tải lại ảnh Lightshot (${ctx.pendingCount})`;
                skipLightshotBtn.textContent = 'Bỏ qua lỗi & Xuất ngay';
              } else {
                pauseTitle.textContent = `Tạm dừng: Chờ tắt VPN để tải ${ctx.pendingCount} ảnh Lightshot`;
                pauseDesc.textContent = `Đã kéo xong toàn bộ dữ liệu issue, comment và đính kèm nội bộ (${ctx.internalOk} file). Vui lòng tắt VPN rồi bấm "Tiếp tục" để tải nốt ${ctx.pendingCount} ảnh Lightshot và hoàn tất đóng gói.`;
                resumeLightshotBtn.textContent = `Đã tắt VPN — Tiếp tục tải Lightshot (${ctx.pendingCount})`;
                skipLightshotBtn.textContent = 'Bỏ qua Lightshot & Xuất ngay';
              }
              pauseBox.classList.add('active');
              renderLiveTelemetry();
              if (typeof pauseBox.scrollIntoView === 'function') {
                try {
                  pauseBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                } catch (_e) {}
              }

              let settled = false;
              const cleanup = () => {
                resumeLightshotBtn.removeEventListener('click', onResume);
                skipLightshotBtn.removeEventListener('click', onSkip);
                if (signal) signal.removeEventListener('abort', onAbort);
                pauseBox.classList.remove('active');
                liveState.paused = false;
                renderLiveTelemetry();
              };
              const onResume = () => {
                if (settled) return;
                settled = true;
                cleanup();
                resolve('continue');
              };
              const onSkip = () => {
                if (settled) return;
                settled = true;
                cleanup();
                resolve('skip');
              };
              const onAbort = () => {
                if (settled) return;
                settled = true;
                cleanup();
                reject(new DOMException('Aborted', 'AbortError'));
              };

              resumeLightshotBtn.addEventListener('click', onResume);
              skipLightshotBtn.addEventListener('click', onSkip);
              if (signal) signal.addEventListener('abort', onAbort, { once: true });
            }),
          concurrency: concurrencyCfg,
          fetchFn: (workhubMode || effectivePlatform === 'both') ? proxyFetch : undefined,
          fetchExternalViaBackground: proxyFetch,
          fetchBinaryViaBackground,
        },
        (info) => {
          liveState.lastUpdateAt = Date.now();
          if (info.message) progressMsg.textContent = info.message;

          const pct = computePercent(info);
          barFill.style.width = `${pct}%`;
          progressPct.textContent = `${pct.toFixed(1)}%`;

          if (info.phaseLabel) liveState.phaseLabel = info.phaseLabel;
          if (info.phaseDone !== undefined) liveState.phaseDone = info.phaseDone;
          if (info.phaseTotal !== undefined) liveState.phaseTotal = info.phaseTotal;
          if (typeof info.phasePercent === 'number') {
            liveState.phasePercent = info.phasePercent;
          } else if (liveState.phaseTotal > 0) {
            liveState.phasePercent = Math.min(100, (liveState.phaseDone / liveState.phaseTotal) * 100);
          }

          if (info.currentPath) {
            currentPathVal.textContent = info.currentPath;
            currentPathVal.title = info.currentPath;
          }

          if (info.activeCount !== undefined) liveState.activeCount = info.activeCount;
          if (info.concurrencyLimit !== undefined) liveState.concurrencyLimit = info.concurrencyLimit;
          if (info.overflowWorkers !== undefined) liveState.overflowWorkers = info.overflowWorkers;
          if (info.slowCount !== undefined) liveState.slowCount = info.slowCount;
          if (info.retryCount !== undefined) liveState.retryCount = info.retryCount;
          if (info.paused !== undefined) liveState.paused = Boolean(info.paused);
          if (Array.isArray(info.activeTasks)) liveState.activeTasks = info.activeTasks;

          if (info.lastLog && info.lastLog.text) {
            appendLog(info.lastLog.level, info.lastLog.text);
          }

          if (info.issuesLoaded !== undefined) {
            stIssues.textContent = `${info.issuesLoaded}/${info.issuesTotal || info.issuesLoaded}`;
          }
          if (info.commentsLoaded !== undefined) {
            stComments.textContent = String(info.commentsLoaded);
          }
          if (info.attachmentsDone !== undefined) {
            stAtts.textContent = `${info.attachmentsDone}/${info.attachmentsTotal}`;
          }
          if (info.bytesDownloaded !== undefined) {
            stMb.textContent = `${(info.bytesDownloaded / (1024 * 1024)).toFixed(2)} MB`;
          }

          renderLiveTelemetry();
        },
        currentAbortController.signal
      );

      const s = result.stats;
      liveState.activeCount = 0;
      liveState.slowCount = 0;
      liveState.activeTasks = [];
      liveDot.className = 'live-dot done';
      barFill.className = 'bar-fill';
      barFill.style.width = '100%';
      progressPct.textContent = '100.0%';

      stIssues.textContent = `${s.issuesCount}/${s.totalIssues}`;
      stComments.textContent = String(s.commentsCount);
      stAtts.textContent = `${s.attachmentsOk}/${s.attachmentsOk + s.attachmentsFailed}`;
      stMb.textContent = `${(s.zipSize / (1024 * 1024)).toFixed(2)} MB`;

      const skipNote = s.attachmentsSkipped ? ` | Bỏ qua ${s.attachmentsSkipped} file đã hợp lệ` : '';
      const warnNote = s.warnings && s.warnings.length ? ` | Cảnh báo: ${s.warnings.join('; ')}` : '';
      const doneText =
        s.outputMode === 'directory'
          ? `Hoàn tất! Đã ghi vào thư mục "${dirHandle.name}" (${s.projectsCount} dự án${skipNote})${warnNote}.`
          : `Hoàn tất! Tệp ${result.filename} đã được tải xuống (${s.projectsCount} dự án${skipNote})${warnNote}.`;
      progressMsg.textContent = doneText;
      appendLog('info', doneText);
      renderLiveTelemetry();

      if (s.errors && s.errors.length > 0) {
        errBox.classList.add('active');
        errBox.innerHTML =
          `<strong>${s.errors.length} đính kèm tải lỗi (chi tiết trong index.html / issues.json):</strong><br>` +
          s.errors
            .slice(0, 10)
            .map((e) => `${escapeHtmlText(e.issueKey)}: ${escapeHtmlText(e.filename)} (${escapeHtmlText(e.reason)})`)
            .join('<br>');
      }
    } catch (err) {
      liveState.activeCount = 0;
      liveState.slowCount = 0;
      liveState.activeTasks = [];
      liveDot.className = 'live-dot error';
      barFill.className = 'bar-fill';
      const errText = err && err.name === 'AbortError' ? 'Đã hủy quá trình export.' : (err && err.message) || String(err);
      errBox.classList.add('active');
      errBox.textContent = errText;
      progressMsg.textContent = 'Export dừng lại.';
      appendLog('error', errText);
      renderLiveTelemetry();
    } finally {
      clearInterval(uiTickTimer);
      liveState.paused = false;
      pauseBox.classList.remove('active');
      currentAbortController = null;
      startBtn.disabled = false;
      cancelBtn.style.display = 'none';
    }
  }

  const runtimeApi = getRuntimeApi();
  if (runtimeApi && runtimeApi.runtime && runtimeApi.runtime.onMessage) {
    runtimeApi.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === 'JIRA_EXPORTER_TOGGLE') {
        toggleModal();
      }
    });
  }

  injectToolbarButton();
  if (document.body && typeof MutationObserver !== 'undefined') {
    const observer = new MutationObserver(scheduleInject);
    observer.observe(document.body, { childList: true, subtree: true });
  }
})();
