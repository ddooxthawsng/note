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

        let settled = false;
        const onAbort = () => {
          if (settled) return;
          settled = true;
          reject(new DOMException('Aborted', 'AbortError'));
        };
        if (init.signal) {
          init.signal.addEventListener('abort', onAbort, { once: true });
        }

        const urlStr = String(url);
        const responseType = init._binary || urlStr.includes('minio.viettelsoftware.com') ? 'base64' : 'text';

        sendRuntimeMessage({
          type: 'JIRA_EXPORTER_PROXY_FETCH',
          url: urlStr,
          method: init.method || 'GET',
          headers: init.headers || {},
          body: typeof init.body === 'string' ? init.body : undefined,
          responseType,
        })
          .then((resp) => {
            if (init.signal) {
              init.signal.removeEventListener('abort', onAbort);
            }
            if (settled) return;
            settled = true;

            if (!resp || resp.status === 0) {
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
            if (init.signal) {
              init.signal.removeEventListener('abort', onAbort);
            }
            if (settled) return;
            settled = true;
            reject(err instanceof Error ? err : new Error(String(err || 'Background proxy fetch failed')));
          });
      });
  }

  async function fetchBinaryViaBackground(url) {
    try {
      const resp = await sendRuntimeMessage({ type: 'JIRA_EXPORTER_FETCH_BINARY', url });
      return resp || { ok: false, error: 'Empty response' };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Background runtime unavailable' };
    }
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
        .modal { width: 580px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px); overflow-y: auto; background: #fff; border-radius: 8px; box-shadow: 0 12px 32px rgba(9, 30, 66, 0.3); color: #172b4d; padding: 20px; box-sizing: border-box; }
        .hdr { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }
        .hdr h2 { margin: 0; font-size: 18px; }
        .close-btn { background: transparent; border: none; font-size: 20px; cursor: pointer; color: #5e6c84; padding: 2px 6px; }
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
        .dir-box { background: #f4f5f7; border: 1px dashed #c1c7d0; border-radius: 6px; padding: 10px 12px; margin-bottom: 12px; font-size: 12px; display: none; }
        .dir-box.active { display: block; }
        .dir-row { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
        .dir-name { font-family: monospace; font-weight: 600; color: #0052cc; word-break: break-all; }
        select { padding: 4px 8px; border: 1px solid #c1c7d0; border-radius: 4px; }
        .progress-box { background: #f4f5f7; border: 1px solid #dfe1e6; border-radius: 6px; padding: 12px; margin-bottom: 14px; display: none; }
        .progress-box.active { display: block; }
        .bar-track { height: 8px; background: #dfe1e6; border-radius: 4px; overflow: hidden; margin: 8px 0; }
        .bar-fill { height: 100%; width: 0%; background: #0052cc; transition: width 0.2s ease; }
        .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; font-size: 12px; text-align: center; margin-top: 8px; }
        .stat-cell { background: #fff; border: 1px solid #ebecf0; border-radius: 4px; padding: 6px 4px; }
        .stat-val { font-weight: 700; font-size: 14px; color: #0052cc; }
        .msg { font-size: 13px; font-weight: 500; }
        .err-box { margin-top: 8px; padding: 8px; background: #ffebe6; border: 1px solid #ffbdad; border-radius: 4px; color: #bf2600; font-size: 12px; display: none; max-height: 120px; overflow-y: auto; }
        .err-box.active { display: block; }
        .ff-warn { background: #fffae6; border: 1px solid #ffe380; border-radius: 6px; padding: 10px 12px; margin-bottom: 12px; font-size: 12px; color: #172b4d; display: none; }
        .ff-warn.active { display: block; }
        .actions { display: flex; justify-content: flex-end; gap: 8px; }
        .btn { padding: 8px 14px; border-radius: 4px; border: 1px solid #c1c7d0; background: #fff; font-size: 13px; font-weight: 600; cursor: pointer; }
        .btn-primary { background: #0052cc; color: #fff; border-color: #0052cc; }
        .btn-primary:disabled { opacity: 0.55; cursor: not-allowed; }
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
          </div>
          <div class="progress-box" id="progressBox">
            <div class="msg" id="progressMsg">Đang chuẩn bị...</div>
            <div class="bar-track"><div class="bar-fill" id="barFill"></div></div>
            <div class="stats">
              <div class="stat-cell"><div class="stat-val" id="stIssues">0/0</div><div>Issues</div></div>
              <div class="stat-cell"><div class="stat-val" id="stComments">0</div><div>Comments</div></div>
              <div class="stat-cell"><div class="stat-val" id="stAtts">0/0</div><div>Files</div></div>
              <div class="stat-cell"><div class="stat-val" id="stMb">0 MB</div><div>Đã tải</div></div>
            </div>
            <div class="err-box" id="errBox"></div>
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

  function computePercent(info) {
    if (info.phase === 'search') {
      return info.issuesTotal ? Math.min(25, Math.round((info.issuesLoaded / info.issuesTotal) * 25)) : 10;
    }
    if (info.phase === 'comments') return 45;
    if (info.phase === 'attachments') {
      if (!info.attachmentsTotal) return 85;
      return 45 + Math.round((info.attachmentsDone / info.attachmentsTotal) * 45);
    }
    if (info.phase === 'zip') return 95;
    if (info.phase === 'done') return 100;
    return 5;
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
    const barFill = shadow.getElementById('barFill');
    const errBox = shadow.getElementById('errBox');
    const stIssues = shadow.getElementById('stIssues');
    const stComments = shadow.getElementById('stComments');
    const stAtts = shadow.getElementById('stAtts');
    const stMb = shadow.getElementById('stMb');

    errBox.classList.remove('active');
    errBox.textContent = '';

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

    progressBox.classList.add('active');
    barFill.style.width = '5%';
    stIssues.textContent = '0/0';
    stComments.textContent = '0';
    stAtts.textContent = '0/0';
    stMb.textContent = '0 MB';

    currentAbortController = new AbortController();
    startBtn.disabled = true;
    cancelBtn.style.display = 'inline-block';

    try {
      let workhubState = null;
      if (effectivePlatform === 'workhub' || effectivePlatform === 'both') {
        progressMsg.textContent = 'Đang đồng bộ bộ lọc & phiên Workhub...';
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
          concurrency: Number(shadow.getElementById('optConcurrency').value || 32),
          fetchFn: (workhubMode || effectivePlatform === 'both') ? proxyFetch : undefined,
          fetchExternalViaBackground: proxyFetch,
          fetchBinaryViaBackground,
        },
        (info) => {
          if (info.message) progressMsg.textContent = info.message;
          barFill.style.width = `${computePercent(info)}%`;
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
        },
        currentAbortController.signal
      );

      const s = result.stats;
      stIssues.textContent = `${s.issuesCount}/${s.totalIssues}`;
      stComments.textContent = String(s.commentsCount);
      stAtts.textContent = `${s.attachmentsOk}/${s.attachmentsOk + s.attachmentsFailed}`;
      stMb.textContent = `${(s.zipSize / (1024 * 1024)).toFixed(2)} MB`;

      const skipNote = s.attachmentsSkipped ? ` | Bỏ qua ${s.attachmentsSkipped} file đã hợp lệ` : '';
      const warnNote = s.warnings && s.warnings.length ? ` | Cảnh báo: ${s.warnings.join('; ')}` : '';
      progressMsg.textContent =
        s.outputMode === 'directory'
          ? `Hoàn tất! Đã ghi vào thư mục "${dirHandle.name}" (${s.projectsCount} dự án${skipNote})${warnNote}.`
          : `Hoàn tất! Tệp ${result.filename} đã được tải xuống (${s.projectsCount} dự án${skipNote})${warnNote}.`;

      if (s.errors && s.errors.length > 0) {
        errBox.classList.add('active');
        errBox.innerHTML =
          `<strong>${s.errors.length} đính kèm tải lỗi (chi tiết trong index.html / issues.json):</strong><br>` +
          s.errors.slice(0, 10).map((e) => `${e.issueKey}: ${e.filename} (${e.reason})`).join('<br>');
      }
    } catch (err) {
      errBox.classList.add('active');
      errBox.textContent = err && err.name === 'AbortError' ? 'Đã hủy quá trình export.' : (err && err.message) || String(err);
      progressMsg.textContent = 'Export dừng lại.';
    } finally {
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
