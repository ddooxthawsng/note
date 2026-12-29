(function (globalObj) {
  'use strict';

  const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']);
  const DEFAULT_WORKHUB_API = 'https://api-dpm.viettelsoftware.com';
  const DEFAULT_WORKHUB_WEB = 'https://dpm.viettelsoftware.com';

  function getZipWriterClass(customClass) {
    if (customClass) return customClass;
    if (globalObj && globalObj.__JiraZipWriter) return globalObj.__JiraZipWriter;
    if (typeof require === 'function') {
      return require('./zip.js').ZipWriter;
    }
    throw new Error('ZipWriter is not loaded.');
  }

  /** Detect active platform ('workhub' vs 'jira'). */
  function detectPlatform(win) {
    const loc = win && win.location ? win.location : null;
    if (!loc) return 'jira';
    const host = String(loc.hostname || '').toLowerCase();
    const path = String(loc.pathname || '').toLowerCase();
    if (host.includes('dpm.viettelsoftware.com') || path.startsWith('/pms/workhub')) {
      return 'workhub';
    }
    return 'jira';
  }

  /** Extract Jira context path from <meta name="ajs-context-path">, stripping trailing slash. */
  function getContextPath(doc) {
    if (!doc || !doc.querySelector) return '';
    const meta = doc.querySelector('meta[name="ajs-context-path"]');
    const raw = meta ? (meta.getAttribute('content') || '') : '';
    return raw.trim().replace(/\/+$/, '');
  }

  function isElementVisible(el) {
    if (!el) return false;
    if (el.type === 'hidden' || el.hidden) return false;
    if (typeof el.offsetParent !== 'undefined' && el.offsetParent === null) {
      return el.getClientRects ? el.getClientRects().length > 0 : false;
    }
    return true;
  }

  /** Rewrite URL origin to target origin to prevent mixed-content blocks behind HTTPS reverse proxy. */
  function normalizeSameOriginUrl(rawUrl, origin) {
    if (!rawUrl) return '';
    try {
      const base = origin || 'https://localhost';
      const parsed = new URL(rawUrl, base);
      return `${base.replace(/\/+$/, '')}${parsed.pathname}${parsed.search}`;
    } catch (_err) {
      return rawUrl;
    }
  }

  /** Sanitize filename/folder segment for cross-platform ZIP safety while preserving extension. */
  function sanitizeFilename(name) {
    const raw = String(name || 'file').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
    const trimmed = raw.replace(/[. ]+$/g, '').trim() || 'file';
    if (trimmed.length <= 180) return trimmed;
    const dotIdx = trimmed.lastIndexOf('.');
    if (dotIdx > 0 && trimmed.length - dotIdx <= 20) {
      const ext = trimmed.slice(dotIdx);
      return `${trimmed.slice(0, 180 - ext.length)}${ext}`;
    }
    return trimmed.slice(0, 180);
  }

  /** Format arbitrary Jira/Workhub field value into readable string. */
  function formatFieldValue(val) {
    if (val === null || val === undefined) return '';
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      return String(val);
    }
    if (Array.isArray(val)) {
      return val.map(formatFieldValue).filter(Boolean).join(', ');
    }
    if (typeof val === 'object') {
      if (val.fullName) return String(val.fullName);
      if (val.displayName) return String(val.displayName);
      if (val.username && val.name) return `${val.name} (${val.username})`;
      if (val.name) return String(val.name);
      if (val.title) return String(val.title);
      if (val.value !== undefined) return String(val.value);
      if (val.key) return String(val.key);
      if (val.label) return String(val.label);
      if (val.username) return String(val.username);
      if (val.total !== undefined && typeof val.progress === 'number') {
        return `${val.progress}/${val.total}`;
      }
      try {
        return JSON.stringify(val);
      } catch (_err) {
        return String(val);
      }
    }
    return String(val);
  }

  /** Parse numeric epoch, ISO 8601, SQL YYYY-MM-DD HH:mm(:ss), or Vietnamese DD/MM/YYYY HH:mm(:ss) to epoch ms. */
  function parseTimestampMs(raw) {
    if (raw === null || raw === undefined || raw === '') return Number.MAX_SAFE_INTEGER;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return raw < 1e12 ? raw * 1000 : raw;
    }
    const str = String(raw).trim();
    if (!str) return Number.MAX_SAFE_INTEGER;

    if (/^\d{10,13}$/.test(str)) {
      const num = Number(str);
      return num < 1e12 ? num * 1000 : num;
    }

    const vnMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (vnMatch) {
      const day = Number(vnMatch[1]);
      const month = Number(vnMatch[2]) - 1;
      const year = Number(vnMatch[3]);
      const hh = Number(vnMatch[4] || 0);
      const mm = Number(vnMatch[5] || 0);
      const ss = Number(vnMatch[6] || 0);
      const dt = new Date(year, month, day, hh, mm, ss);
      return Number.isNaN(dt.getTime()) ? Number.MAX_SAFE_INTEGER : dt.getTime();
    }

    const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(str) ? str.replace(' ', 'T') : str;
    const parsed = Date.parse(normalized);
    return Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
  }

  /** Format timestamp string/epoch as readable YYYY-MM-DD HH:mm:ss (local time). */
  function formatReadableDate(raw) {
    if (raw === null || raw === undefined || raw === '') return '';
    const ms = parseTimestampMs(raw);
    if (ms === Number.MAX_SAFE_INTEGER) return String(raw);
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  /** Strictly sort comments chronologically (oldest first), tie-breaking by numeric ID then original index. */
  function sortCommentsChronologically(comments) {
    return (Array.isArray(comments) ? comments : [])
      .map((c, idx) => ({ c, idx, ts: parseTimestampMs(c && c.created) }))
      .sort((a, b) => {
        if (a.ts !== b.ts) return a.ts - b.ts;
        const idA = Number(a.c && a.c.id);
        const idB = Number(b.c && b.c.id);
        if (Number.isFinite(idA) && Number.isFinite(idB) && idA !== idB) return idA - idB;
        return a.idx - b.idx;
      })
      .map((x) => x.c);
  }

  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const timer = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          },
          { once: true }
        );
      }
    });
  }

  function formatUrlForDisplay(rawUrl) {
    const raw = String(rawUrl || '').trim();
    if (!raw) return '';
    if (raw.startsWith('data:')) return 'data:image/...';
    try {
      const u = new URL(raw, 'https://placeholder.local');
      if (u.origin === 'https://placeholder.local') return `${u.pathname}${u.search}`.slice(0, 140);
      const isWorkhubOrJira =
        u.hostname.includes('viettelsoftware.com') && !u.hostname.includes('minio.');
      if (isWorkhubOrJira) {
        const pathAndSearch = `${u.pathname}${u.search}`;
        return pathAndSearch.length > 140 ? `${pathAndSearch.slice(0, 137)}...` : pathAndSearch;
      }
      const clean = `${u.hostname}${u.pathname}`;
      return clean.length > 140 ? `${clean.slice(0, 137)}...` : clean;
    } catch (_e) {
      return raw.length > 140 ? `${raw.slice(0, 137)}...` : raw;
    }
  }

  function createTimeoutError(msg) {
    const err = new Error(msg || 'Request timeout');
    err.name = 'TimeoutError';
    err.isTimeout = true;
    return err;
  }

  function createLinkedAbortController(parentSignal, timeoutMs) {
    const controller = new AbortController();
    let timedOut = false;
    let timer = null;

    const onParentAbort = () => {
      try {
        controller.abort();
      } catch (_e) {}
    };

    if (parentSignal) {
      if (parentSignal.aborted) {
        onParentAbort();
      } else {
        parentSignal.addEventListener('abort', onParentAbort, { once: true });
      }
    }

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        try {
          controller.abort();
        } catch (_e) {}
      }, timeoutMs);
    }

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    };

    return {
      controller,
      isTimedOut: () => timedOut,
      cleanup,
    };
  }

  /** Fetch with per-attempt timeout, hedged GET race for slow stragglers, and retries on 429/5xx/network errors. */
  async function fetchWithRetry(url, init = {}, retries = 2, signal, customFetch) {
    const fetchFn = customFetch || globalObj.fetch;
    const hdrs = init.headers || {};
    const hasAuth = Object.keys(hdrs).some((k) => k.toLowerCase() === 'authorization' && hdrs[k]);
    const defaultCreds = hasAuth ? 'omit' : 'include';
    const method = String(init.method || 'GET').toUpperCase();
    const isBinary = Boolean(init._binary);
    const skipAuthCheck = Boolean(init._skipAuthCheck);
    const timeoutMs = Number(init._timeoutMs) > 0 ? Number(init._timeoutMs) : (isBinary ? 45000 : 20000);
    const rawHedge = init._hedgeAfterMs;
    const hedgeAfterMs =
      method === 'GET' && retries > 0
        ? (rawHedge !== undefined ? Math.max(0, Number(rawHedge) || 0) : (isBinary ? 15000 : 8000))
        : 0;
    const onEvent = typeof init._onEvent === 'function' ? init._onEvent : null;

    const baseInit = Object.assign({ credentials: defaultCreds }, init);
    delete baseInit._onEvent;
    delete baseInit._hedgeAfterMs;
    delete baseInit._skipAuthCheck;

    async function runSingleAttempt(attemptTimeoutMs, linked) {
      const reqInit = Object.assign({}, baseInit, {
        signal: linked.controller.signal,
        _timeoutMs: attemptTimeoutMs,
      });

      let hardTimer = null;
      try {
        const timeoutPromise =
          attemptTimeoutMs > 0
            ? new Promise((_, reject) => {
                hardTimer = setTimeout(() => {
                  reject(createTimeoutError(`Request timeout after ${Math.round(attemptTimeoutMs / 1000)}s`));
                }, attemptTimeoutMs + 50);
              })
            : null;

        const fetchPromise = Promise.resolve().then(() => fetchFn(url, reqInit));
        const res = timeoutPromise ? await Promise.race([fetchPromise, timeoutPromise]) : await fetchPromise;
        return res;
      } catch (err) {
        if (signal && signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        if (linked.isTimedOut() || (err && (err.name === 'TimeoutError' || err.isTimeout))) {
          throw createTimeoutError((err && err.message) || `Request timeout after ${Math.round(attemptTimeoutMs / 1000)}s`);
        }
        if (err && err.name === 'AbortError') {
          throw new Error('Kết nối bị ngắt (Aborted)');
        }
        throw err;
      } finally {
        if (hardTimer) clearTimeout(hardTimer);
        linked.cleanup();
      }
    }

    function isFinalResponse(res) {
      if (!res) return false;
      if (res.status === 401 || res.status === 403) return true;
      return res.status !== 429 && res.status < 500;
    }

    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (signal && signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const canHedge = attempt === 0 && hedgeAfterMs > 0 && hedgeAfterMs < timeoutMs;

      if (canHedge) {
        try {
          const outcome = await new Promise((resolve, reject) => {
            let done = false;
            let hedgeStarted = false;
            let hedgeTimer = null;
            let settledCount = 0;
            let bestRetryRes = null;
            let lastAttemptErr = null;

            const primaryLinked = createLinkedAbortController(signal, timeoutMs);
            let hedgeLinked = null;

            const finish = (fn, val) => {
              if (done) return;
              done = true;
              if (hedgeTimer) {
                clearTimeout(hedgeTimer);
                hedgeTimer = null;
              }
              primaryLinked.cleanup();
              if (hedgeLinked) hedgeLinked.cleanup();
              fn(val);
            };

            const abortOther = (otherLinked) => {
              if (!otherLinked) return;
              try {
                otherLinked.controller.abort();
              } catch (_e) {}
              otherLinked.cleanup();
            };

            const handleResult = (res, otherLinked) => {
              if (done) return;
              settledCount++;
              if (isFinalResponse(res)) {
                abortOther(otherLinked);
                finish(resolve, { kind: 'response', res });
                return;
              }
              bestRetryRes = res;
              if (!hedgeStarted || settledCount >= 2) {
                finish(resolve, { kind: 'retry_response', res: bestRetryRes });
              }
            };

            const handleError = (err) => {
              if (done) return;
              if (signal && signal.aborted) {
                abortOther(primaryLinked);
                abortOther(hedgeLinked);
                finish(reject, new DOMException('Aborted', 'AbortError'));
                return;
              }
              settledCount++;
              lastAttemptErr = err;
              if (!hedgeStarted || settledCount >= 2) {
                if (bestRetryRes) {
                  finish(resolve, { kind: 'retry_response', res: bestRetryRes });
                } else {
                  finish(reject, lastAttemptErr);
                }
              }
            };

            runSingleAttempt(timeoutMs, primaryLinked).then(
              (res) => handleResult(res, hedgeLinked),
              (err) => handleError(err)
            );

            hedgeTimer = setTimeout(() => {
              if (done || (signal && signal.aborted)) return;
              hedgeStarted = true;
              if (onEvent) {
                try {
                  onEvent({ type: 'hedge', url, waitMs: hedgeAfterMs });
                } catch (_e) {}
              }
              hedgeLinked = createLinkedAbortController(signal, timeoutMs);
              runSingleAttempt(timeoutMs, hedgeLinked).then(
                (res) => handleResult(res, primaryLinked),
                (err) => handleError(err)
              );
            }, hedgeAfterMs);
          });

          if (outcome.kind === 'response') {
            const res = outcome.res;
            if (!skipAuthCheck && (res.status === 401 || res.status === 403)) {
              throw new Error(`Phiên đăng nhập hết hạn hoặc không đủ quyền (HTTP ${res.status}). Hãy tải lại trang và đăng nhập lại.`);
            }
            return res;
          }

          if (outcome.kind === 'retry_response') {
            const res = outcome.res;
            if (attempt < retries) {
              const retryAfter = Number(res.headers && res.headers.get && res.headers.get('Retry-After'));
              const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 500 * Math.pow(2, attempt);
              if (onEvent) {
                try {
                  onEvent({ type: 'retry', attempt: attempt + 1, retries, reason: `HTTP ${res.status}`, url });
                } catch (_e) {}
              }
              await sleep(waitMs, signal);
              continue;
            }
            return res;
          }
        } catch (err) {
          if (signal && signal.aborted && err && err.name === 'AbortError') throw err;
          if (String((err && err.message) || '').includes('Phiên đăng nhập')) throw err;
          lastErr = err;
          if (attempt < retries) {
            if (onEvent) {
              try {
                onEvent({ type: 'retry', attempt: attempt + 1, retries, reason: (err && err.message) || 'Network error', url });
              } catch (_e) {}
            }
            await sleep(500 * Math.pow(2, attempt), signal);
            continue;
          }
          throw err;
        }
      }

      const linked = createLinkedAbortController(signal, timeoutMs);
      try {
        const res = await runSingleAttempt(timeoutMs, linked);
        if (!skipAuthCheck && (res.status === 401 || res.status === 403)) {
          throw new Error(`Phiên đăng nhập hết hạn hoặc không đủ quyền (HTTP ${res.status}). Hãy tải lại trang và đăng nhập lại.`);
        }
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          const retryAfter = Number(res.headers && res.headers.get && res.headers.get('Retry-After'));
          const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 500 * Math.pow(2, attempt);
          if (onEvent) {
            try {
              onEvent({ type: 'retry', attempt: attempt + 1, retries, reason: `HTTP ${res.status}`, url });
            } catch (_e) {}
          }
          await sleep(waitMs, signal);
          continue;
        }
        return res;
      } catch (err) {
        if (signal && signal.aborted && err && err.name === 'AbortError') throw err;
        lastErr = err;
        if (attempt < retries && !String(err.message || '').includes('Phiên đăng nhập')) {
          if (onEvent) {
            try {
              onEvent({ type: 'retry', attempt: attempt + 1, retries, reason: (err && err.message) || 'Network error', url });
            } catch (_e) {}
          }
          await sleep(500 * Math.pow(2, attempt), signal);
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  /** Run async worker pool with elastic overflow workers when active slots wait too long. */
  async function runPool(items, concurrency, worker, signal, poolOptions = {}) {
    if (!items || items.length === 0) return;

    let cursor = 0;
    const baseCount = Math.max(1, Math.min(concurrency || 4, items.length || 1));
    const slowThresholdMs = Number(poolOptions.slowThresholdMs) > 0 ? Number(poolOptions.slowThresholdMs) : 5000;
    const maxExtra =
      poolOptions.maxExtraWorkers !== undefined
        ? Math.max(0, Number(poolOptions.maxExtraWorkers) || 0)
        : Math.min(Math.max(4, Math.ceil(baseCount / 2)), 16);
    const maxTotalWorkers = Math.min(items.length || 1, Math.min(baseCount + maxExtra, 80));

    const activeTasks = new Map();
    const runners = [];
    let spawnedExtra = 0;
    let totalRetries = 0;
    let fatalError = null;
    let nextTaskSeq = 0;

    function buildActiveSnapshot() {
      const now = Date.now();
      const list = [];
      let slowCount = 0;
      for (const t of activeTasks.values()) {
        const elapsedMs = Math.max(0, now - t.startedAt);
        if (elapsedMs >= slowThresholdMs) t.isSlow = true;
        if (t.isSlow) slowCount++;
        list.push({
          id: t.id,
          label: t.label,
          path: t.path,
          detail: t.detail,
          startedAt: t.startedAt,
          elapsedMs,
          isSlow: t.isSlow,
          retries: t.retries,
          status: t.status,
        });
      }
      list.sort((a, b) => b.elapsedMs - a.elapsedMs);
      return {
        activeCount: activeTasks.size,
        concurrencyLimit: baseCount,
        overflowWorkers: spawnedExtra,
        slowCount,
        retryCount: totalRetries,
        activeTasks: list.slice(0, 12),
      };
    }

    function spawnWorker() {
      const p = (async () => {
        while (true) {
          if (fatalError) return;
          if (signal && signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          const idx = cursor++;
          if (idx >= items.length) return;

          const taskId = ++nextTaskSeq;
          const taskEntry = {
            id: taskId,
            label: `#${idx + 1}`,
            path: '',
            detail: 'Đang xử lý',
            startedAt: Date.now(),
            isSlow: false,
            retries: 0,
            status: 'running',
          };
          activeTasks.set(taskId, taskEntry);

          const taskHandle = {
            update(patch) {
              if (!patch || typeof patch !== 'object') return;
              if (patch.label !== undefined) taskEntry.label = String(patch.label);
              if (patch.path !== undefined) taskEntry.path = String(patch.path);
              if (patch.detail !== undefined) taskEntry.detail = String(patch.detail);
              if (patch.status !== undefined) taskEntry.status = String(patch.status);
            },
            addRetry(detail) {
              taskEntry.retries++;
              totalRetries++;
              taskEntry.status = 'retrying';
              if (detail) taskEntry.detail = String(detail);
            },
            getSnapshot: buildActiveSnapshot,
          };

          try {
            await worker(items[idx], idx, taskHandle);
          } catch (err) {
            if (!fatalError) fatalError = err;
            throw err;
          } finally {
            activeTasks.delete(taskId);
          }
        }
      })();
      runners.push(p);
      return p;
    }

    for (let i = 0; i < baseCount; i++) {
      spawnWorker();
    }

    const monitorIntervalMs = Number(poolOptions.heartbeatMs) > 0 ? Number(poolOptions.heartbeatMs) : 500;
    const monitorTimer = setInterval(() => {
      if (fatalError || (signal && signal.aborted)) return;
      const snap = buildActiveSnapshot();

      if (cursor < items.length) {
        while (snap.slowCount > spawnedExtra && runners.length < maxTotalWorkers && cursor < items.length) {
          spawnedExtra++;
          spawnWorker();
          if (typeof poolOptions.onEvent === 'function') {
            const slowest = snap.activeTasks[0];
            try {
              poolOptions.onEvent({
                type: 'overflow',
                overflowWorkers: spawnedExtra,
                slowLabel: slowest ? slowest.label : '',
                slowMs: slowest ? slowest.elapsedMs : slowThresholdMs,
                message: `Luồng ${slowest ? slowest.label : ''} chờ >${Math.round(slowThresholdMs / 1000)}s -> mở thêm luồng song song (+${spawnedExtra})`,
              });
            } catch (_e) {}
          }
        }
      }

      if (typeof poolOptions.onHeartbeat === 'function') {
        try {
          poolOptions.onHeartbeat(buildActiveSnapshot());
        } catch (_e) {}
      }
    }, monitorIntervalMs);

    try {
      while (true) {
        const snapshot = runners.slice();
        await Promise.all(snapshot);
        if (runners.length === snapshot.length) break;
      }
    } finally {
      clearInterval(monitorTimer);
    }
  }

  // -------------------- Classic Jira Server Adapter --------------------

  /** Decode full Jira URLs, jql=... query fragments, or URL-encoded JQL strings into raw JQL. */
  function normalizeJqlInput(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';

    if (/^https?:\/\//i.test(s)) {
      try {
        const parsed = new URL(s);
        const q = parsed.searchParams.get('jql');
        if (q !== null) s = q;
      } catch (_err) {}
    } else if (/^[?&]?jql=/i.test(s)) {
      try {
        const q = new URLSearchParams(s.replace(/^[?&]+/, '')).get('jql');
        if (q !== null) s = q;
      } catch (_err) {}
    }

    for (let i = 0; i < 2; i++) {
      if (!/%(?:20|22|27|28|29|2C|3D|3C|3E|3A|21|7E|2B|2F|25)/i.test(s)) break;
      try {
        const dec = decodeURIComponent(s);
        if (dec === s) break;
        s = dec;
      } catch (_err) {
        break;
      }
    }
    return s.trim();
  }

  /** Detect active JQL from Jira Search UI, URL params, saved filter, single issue, or DOM issue keys. */
  async function detectJql(baseUrl, win, doc, customFetch) {
    const searchInput = doc ? (doc.querySelector('#advanced-search') || doc.querySelector('textarea.search-entry')) : null;
    if (searchInput && isElementVisible(searchInput) && searchInput.value && searchInput.value.trim()) {
      return searchInput.value.trim();
    }

    const href = win && win.location ? win.location.href : '';
    let urlObj = null;
    try {
      urlObj = href ? new URL(href) : null;
    } catch (_err) {
      urlObj = null;
    }

    if (urlObj) {
      const jqlParam = urlObj.searchParams.get('jql');
      if (jqlParam !== null && jqlParam.trim()) {
        return jqlParam.trim();
      }
      const filterId = urlObj.searchParams.get('filter');
      if (filterId && /^\d+$/.test(filterId.trim())) {
        try {
          const res = await fetchWithRetry(
            `${baseUrl}/rest/api/2/filter/${filterId.trim()}`,
            { headers: { 'X-Atlassian-Token': 'no-check' } },
            1,
            undefined,
            customFetch
          );
          if (res.ok) {
            const filterData = await res.json();
            if (filterData && filterData.jql) return String(filterData.jql).trim();
          }
        } catch (_err) {
          // Fall through to DOM fallbacks
        }
      }
    }

    if (searchInput && searchInput.value && searchInput.value.trim()) {
      return searchInput.value.trim();
    }

    if (urlObj) {
      const browseMatch = urlObj.pathname.match(/\/browse\/([A-Z][A-Z0-9_]+-\d+)/i);
      if (browseMatch) {
        return `key = ${browseMatch[1].toUpperCase()}`;
      }
    }

    if (doc && doc.querySelectorAll) {
      const keys = [];
      const seen = new Set();
      doc.querySelectorAll('[data-issue-key]').forEach((el) => {
        const key = (el.getAttribute('data-issue-key') || '').trim();
        if (key && !seen.has(key)) {
          seen.add(key);
          keys.push(key);
        }
      });
      if (keys.length > 0) {
        return `key in (${keys.join(', ')})`;
      }
    }

    return '';
  }

  /** Fetch all issues matching JQL via paginated /rest/api/2/search (POST with GET fallback on 405). */
  async function fetchAllIssues(baseUrl, jql, onProgress, signal, customFetch) {
    const issues = [];
    const fieldNames = {};
    let startAt = 0;
    const maxResults = 100;
    let total = null;
    let useGetFallback = false;

    while (total === null || startAt < total) {
      let res;
      if (!useGetFallback) {
        res = await fetchWithRetry(
          `${baseUrl}/rest/api/2/search`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Atlassian-Token': 'no-check' },
            body: JSON.stringify({
              jql,
              startAt,
              maxResults,
              fields: ['*all'],
              expand: ['renderedFields', 'names'],
            }),
          },
          2,
          signal,
          customFetch
        );
        if (res.status === 405) {
          useGetFallback = true;
        }
      }

      if (useGetFallback) {
        const qs = new URLSearchParams({
          jql,
          startAt: String(startAt),
          maxResults: String(maxResults),
          fields: '*all',
          expand: 'renderedFields,names',
        });
        res = await fetchWithRetry(
          `${baseUrl}/rest/api/2/search?${qs.toString()}`,
          { method: 'GET', headers: { 'X-Atlassian-Token': 'no-check' } },
          2,
          signal,
          customFetch
        );
      }

      if (!res.ok) {
        let msg = `Lỗi truy vấn Jira Search (HTTP ${res.status})`;
        try {
          const errJson = await res.json();
          if (errJson && Array.isArray(errJson.errorMessages) && errJson.errorMessages.length > 0) {
            msg = `${msg}: ${errJson.errorMessages.join('; ')}`;
          }
        } catch (_err) {}
        throw new Error(msg);
      }

      const data = await res.json();
      if (data.names && typeof data.names === 'object') {
        Object.assign(fieldNames, data.names);
      }

      const batch = Array.isArray(data.issues) ? data.issues : [];
      issues.push(...batch);
      total = typeof data.total === 'number' ? data.total : issues.length;

      if (onProgress) {
        onProgress({
          phase: 'search',
          phaseLabel: 'Truy vấn Jira',
          phaseDone: issues.length,
          phaseTotal: total || issues.length,
          currentPath: useGetFallback
            ? formatUrlForDisplay(`${baseUrl}/rest/api/2/search?jql=...&startAt=${startAt}`)
            : '/rest/api/2/search',
          message: `Đang tải danh sách issue (${issues.length}/${total})...`,
          issuesLoaded: issues.length,
          issuesTotal: total,
        });
      }

      if (batch.length === 0) break;
      startAt += batch.length;
    }

    return { issues, fieldNames, total: total || issues.length };
  }

  /** Ensure 100% of Jira Server comments are fetched in parallel and sorted strictly chronologically. */
  async function ensureAllComments(baseUrl, issues, onProgress, signal, customFetch, concurrency = 32, warningsOut = null) {
    let totalComments = 0;
    let doneCount = 0;
    let lastCurrentPath = '';

    await runPool(
      issues,
      concurrency || 32,
      async (issue, _idx, taskHandle) => {
        const key = issue.key || '';
        const commentContainer = issue.fields && issue.fields.comment;
        const initialComments = commentContainer && Array.isArray(commentContainer.comments) ? commentContainer.comments : [];
        const expectedTotal = commentContainer && typeof commentContainer.total === 'number' ? commentContainer.total : initialComments.length;

        const renderedList =
          issue.renderedFields && issue.renderedFields.comment && Array.isArray(issue.renderedFields.comment.comments)
            ? issue.renderedFields.comment.comments
            : [];
        const renderedById = {};
        for (const rc of renderedList) {
          if (rc && rc.id !== undefined) {
            renderedById[String(rc.id)] = rc.body || '';
          }
        }

        let fullComments = initialComments.map((c) => ({
          ...c,
          renderedBody: c.renderedBody || (c.id !== undefined ? renderedById[String(c.id)] || '' : ''),
        }));

        if (expectedTotal > initialComments.length) {
          let startAt = initialComments.length;
          const maxResults = 100;
          try {
            while (fullComments.length < expectedTotal) {
              const url = `${baseUrl}/rest/api/2/issue/${encodeURIComponent(key)}/comment?expand=renderedBody&startAt=${startAt}&maxResults=${maxResults}`;
              const displayPath = formatUrlForDisplay(url);
              lastCurrentPath = displayPath;
              if (taskHandle) {
                taskHandle.update({ label: key, path: displayPath, detail: `Tải comment (${fullComments.length}/${expectedTotal})` });
              }
              const res = await fetchWithRetry(
                url,
                {
                  method: 'GET',
                  headers: { 'X-Atlassian-Token': 'no-check' },
                  _onEvent: (ev) => {
                    if (taskHandle) {
                      taskHandle.addRetry(ev.type === 'hedge' ? 'Chờ lâu -> gửi luồng song song' : `Retry ${ev.attempt}/${ev.retries}`);
                    }
                    if (onProgress) {
                      onProgress({
                        phase: 'comments',
                        phaseLabel: 'Đồng bộ Comment Jira',
                        lastLog: {
                          level: 'warn',
                          text: `${key}: ${ev.type === 'hedge' ? 'chờ lâu, gửi request song song' : `retry (${ev.reason})`} -> ${displayPath}`,
                        },
                      });
                    }
                  },
                },
                2,
                signal,
                customFetch
              );
              if (!res.ok) {
                throw new Error(`Không tải được comment cho ${key} (HTTP ${res.status})`);
              }
              const page = await res.json();
              const batch = Array.isArray(page.comments) ? page.comments : [];
              if (batch.length === 0) break;
              fullComments.push(
                ...batch.map((c) => ({
                  ...c,
                  renderedBody: c.renderedBody || (c.id !== undefined ? renderedById[String(c.id)] || '' : ''),
                }))
              );
              startAt += batch.length;
            }
          } catch (err) {
            if (err && err.name === 'AbortError') throw err;
            const errMsg = (err && err.message) || String(err);
            if (errMsg.includes('Phiên đăng nhập')) throw err;
            const warnMsg = `${key}: lỗi tải thêm comment (${errMsg}), giữ ${fullComments.length}/${expectedTotal} comment đã có`;
            if (Array.isArray(warningsOut)) warningsOut.push(warnMsg);
            if (onProgress) {
              onProgress({
                phase: 'comments',
                phaseLabel: 'Đồng bộ Comment Jira',
                lastLog: { level: 'error', text: warnMsg },
              });
            }
          }
        }

        issue.__fullComments = sortCommentsChronologically(fullComments);
        totalComments += issue.__fullComments.length;
        doneCount++;

        if (onProgress) {
          onProgress({
            phase: 'comments',
            phaseLabel: 'Đồng bộ Comment Jira',
            phaseDone: doneCount,
            phaseTotal: issues.length,
            currentPath: lastCurrentPath || `/rest/api/2/issue/${key}/comment`,
            message: `Đang đồng bộ comment (${doneCount}/${issues.length} issue)...`,
            commentsLoaded: totalComments,
            issuesLoaded: issues.length,
            issuesTotal: issues.length,
            ...(taskHandle ? taskHandle.getSnapshot() : {}),
          });
        }
      },
      signal,
      {
        slowThresholdMs: 5000,
        onHeartbeat: (snap) => {
          if (onProgress) {
            onProgress({
              phase: 'comments',
              phaseLabel: 'Đồng bộ Comment Jira',
              phaseDone: doneCount,
              phaseTotal: issues.length,
              currentPath: (snap.activeTasks[0] && snap.activeTasks[0].path) || lastCurrentPath,
              commentsLoaded: totalComments,
              issuesLoaded: issues.length,
              issuesTotal: issues.length,
              ...snap,
            });
          }
        },
        onEvent: (ev) => {
          if (onProgress && ev.message) {
            onProgress({
              phase: 'comments',
              phaseLabel: 'Đồng bộ Comment Jira',
              lastLog: { level: 'warn', text: ev.message },
            });
          }
        },
      }
    );

    return totalComments;
  }

  // -------------------- Workhub Adapter --------------------

  function unwrapApiData(json) {
    if (!json || typeof json !== 'object' || Array.isArray(json)) return json;
    if (json.data !== undefined && !Array.isArray(json.content) && !Array.isArray(json.items) && !Array.isArray(json.issues) && !json.key) {
      return json.data;
    }
    return json;
  }

  function extractPagedList(rawJson) {
    const json = unwrapApiData(rawJson);
    if (Array.isArray(json)) {
      return { items: json, total: json.length, page: null, size: json.length };
    }
    if (!json || typeof json !== 'object') {
      return { items: [], total: 0, page: null, size: 0 };
    }
    let items = [];
    for (const k of ['content', 'items', 'issues', 'records', 'list', 'rows', 'results']) {
      if (Array.isArray(json[k])) {
        items = json[k];
        break;
      }
    }
    const total =
      typeof json.total === 'number'
        ? json.total
        : typeof json.totalElements === 'number'
        ? json.totalElements
        : typeof json.totalCount === 'number'
        ? json.totalCount
        : typeof json.totalItems === 'number'
        ? json.totalItems
        : items.length;
    const page = typeof json.page === 'number' ? json.page : typeof json.number === 'number' ? json.number : null;
    const size = typeof json.size === 'number' ? json.size : typeof json.pageSize === 'number' ? json.pageSize : items.length;
    return { items, total, page, size };
  }

  /** Build fallback Workhub filter POST body from URL query params when live hook body isn't captured. */
  function buildFallbackWorkhubFilterBody(win) {
    const body = { page: 1, size: 50 };
    const href = win && win.location ? win.location.href : '';
    try {
      const url = new URL(href);
      const parseNumList = (key) =>
        (url.searchParams.get(key) || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => (/^\d+$/.test(s) ? Number(s) : s));
      const parseStrList = (key) =>
        (url.searchParams.get(key) || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

      const projectIds = parseNumList('projectIds');
      const issueTypeIds = parseNumList('issueTypeIds');
      const statusCategories = parseStrList('statusCategories');
      const statusIds = parseNumList('statusIds');
      const assigneeUsernames = parseStrList('assigneeUsernames');

      if (projectIds.length) body.projectIds = projectIds;
      if (issueTypeIds.length) body.issueTypeIds = issueTypeIds;
      if (statusCategories.length) body.statusCategories = statusCategories;
      if (statusIds.length) body.statusIds = statusIds;
      if (assigneeUsernames.length) body.assigneeUsernames = assigneeUsernames;
    } catch (_err) {}
    return body;
  }

  /** Scan sessionStorage / localStorage for a JWT token if hook missed Authorization header. */
  function findFallbackJwtToken(win) {
    if (!win) return null;
    const jwtRe = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;
    for (const storageName of ['sessionStorage', 'localStorage']) {
      try {
        const st = win[storageName];
        if (!st) continue;
        for (let i = 0; i < st.length; i++) {
          const val = st.getItem(st.key(i));
          if (!val) continue;
          const m = val.match(jwtRe);
          if (m) return m[0];
        }
      } catch (_err) {}
    }
    return null;
  }

  /** Paginate Workhub POST /api/v1/vtit-workhub/issue-search/filter (page 1 then parallel remaining pages). */
  async function fetchWorkhubAllIssues(apiBase, filterUrl, filterBody, authHeaders, onProgress, signal, customFetch, filterMeta, concurrency = 32) {
    const endpoint = filterUrl || `${apiBase}/api/v1/vtit-workhub/issue-search/filter`;
    const baseBody = Object.assign({}, filterBody || {});
    const pageKey = (filterMeta && filterMeta.pageKey) || (baseBody.pageNumber !== undefined ? 'pageNumber' : baseBody.pageIndex !== undefined ? 'pageIndex' : 'page');
    const sizeKey = (filterMeta && filterMeta.sizeKey) || (baseBody.pageSize !== undefined ? 'pageSize' : baseBody.limit !== undefined ? 'limit' : 'size');
    const isZeroBased = Boolean(filterMeta && filterMeta.isZeroBased);
    const pageSize = Number(baseBody[sizeKey] || 50);
    const startPage = isZeroBased ? 0 : 1;

    const headers = Object.assign({ 'Content-Type': 'application/json' }, authHeaders || {});

    async function fetchPage(pageNum) {
      const reqBody = Object.assign({}, baseBody, { [pageKey]: pageNum, [sizeKey]: pageSize });
      const res = await fetchWithRetry(
        endpoint,
        { method: 'POST', headers, body: JSON.stringify(reqBody) },
        2,
        signal,
        customFetch
      );
      if (!res.ok) {
        throw new Error(`Lỗi truy vấn Workhub Search (HTTP ${res.status})`);
      }
      return extractPagedList(await res.json());
    }

    const firstPaged = await fetchPage(startPage);
    const total = firstPaged.total || firstPaged.items.length;
    const items = [];
    const seenKeys = new Set();

    const addItems = (list) => {
      for (const item of list) {
        const key = (item && (item.key || item.issueKey || item.code)) || String((item && item.id) || '');
        if (key && seenKeys.has(key)) continue;
        if (key) seenKeys.add(key);
        items.push(item);
      }
    };

    addItems(firstPaged.items);
    const endpointDisplay = formatUrlForDisplay(endpoint);
    if (onProgress) {
      onProgress({
        phase: 'search',
        phaseLabel: 'Truy vấn Workhub',
        phaseDone: items.length,
        phaseTotal: total || items.length,
        currentPath: `${endpointDisplay} (page=${startPage})`,
        message: `Đang tải danh sách issue Workhub (${items.length}/${total})...`,
        issuesLoaded: items.length,
        issuesTotal: total,
      });
    }

    if (total > items.length && firstPaged.items.length > 0) {
      const effectiveSize = Math.max(firstPaged.items.length, pageSize);
      const totalPages = Math.ceil(total / effectiveSize);
      const remainingPages = [];
      for (let idx = 1; idx < totalPages; idx++) {
        remainingPages.push(startPage + idx);
      }
      const pageBuckets = new Array(remainingPages.length);
      let loadedCount = items.length;

      await runPool(
        remainingPages,
        Math.min(concurrency || 32, 16),
        async (pNum, idx, taskHandle) => {
          const pagePath = `${endpointDisplay} (page=${pNum})`;
          if (taskHandle) {
            taskHandle.update({ label: `Page ${pNum}`, path: pagePath, detail: 'Đang tải danh sách' });
          }
          const paged = await fetchPage(pNum);
          pageBuckets[idx] = paged.items;
          loadedCount += paged.items.length;
          if (onProgress) {
            onProgress({
              phase: 'search',
              phaseLabel: 'Truy vấn Workhub',
              phaseDone: Math.min(loadedCount, total),
              phaseTotal: total,
              currentPath: pagePath,
              message: `Đang tải danh sách issue Workhub (${Math.min(loadedCount, total)}/${total})...`,
              issuesLoaded: Math.min(loadedCount, total),
              issuesTotal: total,
              ...(taskHandle ? taskHandle.getSnapshot() : {}),
            });
          }
        },
        signal,
        {
          slowThresholdMs: 5000,
          onHeartbeat: (snap) => {
            if (onProgress) {
              onProgress({
                phase: 'search',
                phaseLabel: 'Truy vấn Workhub',
                phaseDone: Math.min(loadedCount, total),
                phaseTotal: total,
                currentPath: (snap.activeTasks[0] && snap.activeTasks[0].path) || endpointDisplay,
                issuesLoaded: Math.min(loadedCount, total),
                issuesTotal: total,
                ...snap,
              });
            }
          },
          onEvent: (ev) => {
            if (onProgress && ev.message) {
              onProgress({
                phase: 'search',
                phaseLabel: 'Truy vấn Workhub',
                lastLog: { level: 'warn', text: ev.message },
              });
            }
          },
        }
      );

      for (const bucket of pageBuckets) {
        if (Array.isArray(bucket)) addItems(bucket);
      }
    }

    return { issues: items, total: total || items.length };
  }

  function normalizeWorkhubComment(c) {
    const bodyText = c.contentText || c.plainText || c.text || c.body || c.content || '';
    const htmlBody = c.renderedBody || c.contentHtml || c.html || (typeof c.content === 'string' && /<[a-z][\s\S]*>/i.test(c.content) ? c.content : '') || (typeof c.body === 'string' && /<[a-z][\s\S]*>/i.test(c.body) ? c.body : '');
    return {
      id: c.id !== undefined ? String(c.id) : '',
      author: c.author || c.createdBy || c.user || c.creator || { displayName: c.authorName || c.createdByName || 'Unknown' },
      created: c.createdAt || c.createdDate || c.created || c.createTime || '',
      updated: c.updatedAt || c.updatedDate || c.updated || '',
      body: bodyText,
      renderedBody: htmlBody,
    };
  }

  function extractWorkhubProject(detail, rawItem) {
    const p = detail.project || rawItem.project || {};
    const key = p.key || p.code || detail.projectKey || rawItem.projectKey || String((detail.key || rawItem.key || '').split('-')[0] || 'UNKNOWN');
    const name = p.name || detail.projectName || rawItem.projectName || key;
    return { id: p.id || detail.projectId || rawItem.projectId || '', key, name };
  }

  function mergeWorkhubDetail(detailRaw, rawItem) {
    const top = unwrapApiData(detailRaw);
    const merged = Object.assign({}, rawItem && typeof rawItem === 'object' ? rawItem : {});
    if (top && typeof top === 'object' && !Array.isArray(top)) {
      for (const nestedKey of ['general', 'header', 'basicInfo', 'issueInfo', 'issueDetail', 'issue']) {
        if (top[nestedKey] && typeof top[nestedKey] === 'object' && !Array.isArray(top[nestedKey])) {
          Object.assign(merged, top[nestedKey]);
        }
      }
      Object.assign(merged, top);
    }
    return { top: top && typeof top === 'object' ? top : {}, detail: merged };
  }

  function extractWorkhubIssueId(detailObj, rawItem, topObj) {
    const candidates = [
      detailObj && detailObj.id,
      detailObj && detailObj.issueId,
      topObj && topObj.id,
      topObj && topObj.issueId,
      topObj && topObj.issue && topObj.issue.id,
      topObj && topObj.issue && topObj.issue.issueId,
      topObj && topObj.issueDetail && topObj.issueDetail.id,
      topObj && topObj.issueInfo && topObj.issueInfo.id,
      topObj && topObj.basicInfo && topObj.basicInfo.id,
      topObj && topObj.header && topObj.header.id,
      rawItem && rawItem.id,
      rawItem && rawItem.issueId,
      rawItem && rawItem.issue && rawItem.issue.id,
    ];
    for (const c of candidates) {
      if (c !== undefined && c !== null && c !== '') return String(c);
    }
    return '';
  }

  function extractWorkhubAttachmentId(att) {
    if (!att || typeof att !== 'object') return '';
    for (const k of ['id', 'attachmentId', 'fileId', 'attachId', 'fileAttachmentId', 'docId', 'mediaId', 'objectId', 'uid']) {
      if (att[k] !== undefined && att[k] !== null && att[k] !== '') {
        return String(att[k]);
      }
    }
    const skipKeys = new Set(['issueid', 'projectid', 'userid', 'createdby', 'authorid', 'uploaderid']);
    for (const [k, v] of Object.entries(att)) {
      const lower = k.toLowerCase();
      if (skipKeys.has(lower) || !lower.endsWith('id')) continue;
      if ((typeof v === 'number' && Number.isInteger(v) && v > 0) || (typeof v === 'string' && /^\d+$/.test(v.trim()))) {
        return String(v).trim();
      }
    }
    return '';
  }

  function normalizeWorkhubIssue(rawItem, detailRaw, comments, webOrigin, workhubApiBase = DEFAULT_WORKHUB_API) {
    const { top, detail } = mergeWorkhubDetail(detailRaw, rawItem);
    const key = detail.key || detail.issueKey || rawItem.key || rawItem.issueKey || String(detail.id || rawItem.id);
    const issueId = extractWorkhubIssueId(detail, rawItem, top);
    const project = extractWorkhubProject(detail, rawItem);
    const rawDetailKeys = Object.keys(top).slice(0, 20).join(',');

    const rawDesc = detail.descriptionHtml || detail.renderedDescription || detail.description || rawItem.description || '';
    const descIsHtml = typeof rawDesc === 'string' && /<[a-z][\s\S]*>/i.test(rawDesc);

    const rawAttachments = Array.isArray(detail.attachments)
      ? detail.attachments
      : Array.isArray(detail.attachment)
      ? detail.attachment
      : Array.isArray(detail.attachmentList)
      ? detail.attachmentList
      : Array.isArray(detail.issueAttachments)
      ? detail.issueAttachments
      : Array.isArray(detail.files)
      ? detail.files
      : Array.isArray(detail.fileList)
      ? detail.fileList
      : Array.isArray(detail.media)
      ? detail.media
      : top.issue && Array.isArray(top.issue.attachments)
      ? top.issue.attachments
      : Array.isArray(rawItem.attachments)
      ? rawItem.attachments
      : [];

    const normalizedAtts = rawAttachments.map((a) => {
      const attId = extractWorkhubAttachmentId(a);
      const rawAttKeys = a && typeof a === 'object' ? Object.keys(a).slice(0, 20).join(',') : '';
      const directUrl = findFirstUrl(a, workhubApiBase);
      return {
        id: attId,
        isWorkhub: true,
        workhubAttachmentId: attId,
        workhubIssueId: issueId,
        rawAttKeys,
        rawDetailKeys,
        filename: a.fileName || a.filename || a.originalName || a.originalFileName || a.name || a.title || `attachment_${attId || 'file'}`,
        mimeType: a.mimeType || a.contentType || 'application/octet-stream',
        size: Number(a.size || a.fileSize || 0),
        author: a.createdBy || a.author || a.uploader || '',
        created: a.createdAt || a.createdDate || a.created || '',
        content: directUrl,
      };
    });

    const extraFields = {};
    const fieldNames = {};
    const addExtra = (k, label, val) => {
      const formatted = formatFieldValue(val);
      if (formatted !== '') {
        extraFields[k] = formatted;
        fieldNames[k] = label;
      }
    };

    addExtra('wh_epic', 'Epic', detail.epic || detail.epicName || detail.parent);
    addExtra('wh_sprint', 'Sprint', detail.sprint || detail.sprintName || detail.sprints);
    addExtra('wh_storyPoint', 'Story Point', detail.storyPoint || detail.storyPoints);
    addExtra('wh_dueDate', 'Due Date', detail.dueDate || detail.endDate || detail.actualEndDate);
    addExtra('wh_startDate', 'Start Date', detail.startDate);
    addExtra('wh_estimate', 'Original Estimate', detail.originalEstimate || detail.estimate);
    addExtra('wh_spent', 'Time Spent', detail.timeSpent || detail.spentTime);

    const customList = Array.isArray(detail.customFields) ? detail.customFields : [];
    for (const cf of customList) {
      if (!cf) continue;
      const cfKey = `customfield_${cf.fieldId || cf.id || cf.code || sanitizeFilename(cf.name || 'cf')}`;
      const cfName = cf.fieldName || cf.name || cf.label || cfKey;
      const cfVal = cf.value !== undefined ? cf.value : cf.displayValue;
      addExtra(cfKey, cfName, cfVal);
    }
    if (detail.customFields && !Array.isArray(detail.customFields) && typeof detail.customFields === 'object') {
      for (const [k, v] of Object.entries(detail.customFields)) {
        addExtra(`customfield_${k}`, k, v);
      }
    }

    const fields = {
      summary: detail.summary || detail.title || rawItem.summary || '',
      issuetype: detail.issueType || detail.issuetype || rawItem.issueType || detail.type || '',
      status: detail.status || rawItem.status || '',
      priority: detail.priority || rawItem.priority || '',
      assignee: detail.assignee || rawItem.assignee || '',
      reporter: detail.reporter || detail.createdBy || rawItem.reporter || '',
      created: detail.createdAt || detail.createdDate || detail.created || rawItem.createdAt || '',
      updated: detail.updatedAt || detail.updatedDate || detail.updated || rawItem.updatedAt || '',
      resolution: detail.resolution || '',
      labels: Array.isArray(detail.labels) ? detail.labels.map(formatFieldValue).filter(Boolean) : [],
      components: detail.components || [],
      description: descIsHtml ? '' : rawDesc,
      project,
      attachment: normalizedAtts,
      ...extraFields,
    };

    return {
      key,
      id: String(issueId || key),
      project,
      fields,
      renderedFields: {
        description: descIsHtml ? rawDesc : '',
      },
      __fullComments: sortCommentsChronologically(comments),
      __workhubExtraFieldNames: fieldNames,
      __webUrl: `${(webOrigin || DEFAULT_WORKHUB_WEB).replace(/\/+$/, '')}/pms/workhub/issues/${encodeURIComponent(key)}`,
    };
  }

  /** Fetch detail & paginated chronologically sorted comments for every Workhub issue. */
  async function fetchWorkhubIssueDetailsAndComments(apiBase, rawItems, authHeaders, options, onProgress, signal, customFetch, webOrigin) {
    const normalizedIssues = new Array(rawItems.length);
    const mergedFieldNames = {};
    const warnings = [];
    let completed = 0;
    let totalComments = 0;
    let lastCurrentPath = '';

    await runPool(
      rawItems,
      options.concurrency || 32,
      async (rawItem, idx, taskHandle) => {
        const key = rawItem.key || rawItem.issueKey || rawItem.code;
        if (!key) {
          normalizedIssues[idx] = normalizeWorkhubIssue(rawItem, rawItem, [], webOrigin);
          completed++;
          if (onProgress) {
            onProgress({
              phase: 'comments',
              phaseLabel: 'Chi tiết & Comment Workhub',
              phaseDone: completed,
              phaseTotal: rawItems.length,
              message: `Đang tải chi tiết & comment Workhub (${completed}/${rawItems.length})...`,
              commentsLoaded: totalComments,
              issuesLoaded: rawItems.length,
              issuesTotal: rawItems.length,
            });
          }
          return;
        }

        let detailJson = null;
        const comments = [];
        const seenCommentIds = new Set();
        const detailUrl = `${apiBase}/api/v1/vtit-workhub/issues/detail?key=${encodeURIComponent(key)}`;
        const detailDisplayPath = formatUrlForDisplay(detailUrl);
        lastCurrentPath = detailDisplayPath;

        try {
          if (taskHandle) {
            taskHandle.update({ label: key, path: detailDisplayPath, detail: 'Đang tải chi tiết' });
          }

          const detailRes = await fetchWithRetry(
            detailUrl,
            {
              method: 'GET',
              headers: authHeaders,
              _onEvent: (ev) => {
                if (taskHandle) {
                  taskHandle.addRetry(ev.type === 'hedge' ? 'Chờ lâu -> gửi luồng song song' : `Retry ${ev.attempt}/${ev.retries}`);
                }
                if (onProgress) {
                  onProgress({
                    phase: 'comments',
                    phaseLabel: 'Chi tiết & Comment Workhub',
                    lastLog: {
                      level: 'warn',
                      text: `${key}: ${ev.type === 'hedge' ? 'chờ lâu, gửi request song song' : `retry (${ev.reason})`} -> ${detailDisplayPath}`,
                    },
                  });
                }
              },
            },
            2,
            signal,
            customFetch
          );
          if (!detailRes.ok) {
            throw new Error(`Không tải được chi tiết issue ${key} (HTTP ${detailRes.status})`);
          }
          detailJson = await detailRes.json();
          const { top: topDetail, detail: detailObj } = mergeWorkhubDetail(detailJson, rawItem);
          const issueId = extractWorkhubIssueId(detailObj, rawItem, topDetail);

          if (options.includeComments !== false && issueId) {
            let page = 1;
            const size = 50;
            let expectedTotal = null;

            while (expectedTotal === null || comments.length < expectedTotal) {
              const commentUrl = `${apiBase}/api/v1/vtit-workhub/issues/${encodeURIComponent(issueId)}/comments/list?page=${page}&size=${size}`;
              const commentDisplayPath = formatUrlForDisplay(commentUrl);
              lastCurrentPath = commentDisplayPath;
              if (taskHandle) {
                taskHandle.update({
                  label: key,
                  path: commentDisplayPath,
                  detail: `Tải comment trang ${page}`,
                });
              }

              const cRes = await fetchWithRetry(
                commentUrl,
                {
                  method: 'GET',
                  headers: authHeaders,
                  _onEvent: (ev) => {
                    if (taskHandle) {
                      taskHandle.addRetry(ev.type === 'hedge' ? 'Chờ lâu -> gửi luồng song song' : `Retry ${ev.attempt}/${ev.retries}`);
                    }
                    if (onProgress) {
                      onProgress({
                        phase: 'comments',
                        phaseLabel: 'Chi tiết & Comment Workhub',
                        lastLog: {
                          level: 'warn',
                          text: `${key}: ${ev.type === 'hedge' ? 'chờ lâu, gửi request song song' : `retry (${ev.reason})`} -> ${commentDisplayPath}`,
                        },
                      });
                    }
                  },
                },
                2,
                signal,
                customFetch
              );
              if (!cRes.ok) {
                throw new Error(`Không tải được comment cho ${key} (HTTP ${cRes.status})`);
              }
              const cJson = await cRes.json();
              const paged = extractPagedList(cJson);
              expectedTotal = paged.total;

              let added = 0;
              for (const rawC of paged.items) {
                const norm = normalizeWorkhubComment(rawC);
                if (norm.id && seenCommentIds.has(norm.id)) continue;
                if (norm.id) seenCommentIds.add(norm.id);
                comments.push(norm);
                added++;
              }

              if (paged.items.length === 0 || added === 0) break;
              page++;
            }
          }
        } catch (issueErr) {
          if (issueErr && issueErr.name === 'AbortError') throw issueErr;
          const errMsg = (issueErr && issueErr.message) || String(issueErr);
          if (errMsg.includes('Phiên đăng nhập')) throw issueErr;
          const warnMsg = `${key}: ${errMsg} (bỏ qua chi tiết/comment bị lỗi, dùng dữ liệu tóm tắt)`;
          warnings.push(warnMsg);
          if (onProgress) {
            onProgress({
              phase: 'comments',
              phaseLabel: 'Chi tiết & Comment Workhub',
              lastLog: { level: 'error', text: warnMsg },
            });
          }
        }

        const normalized = normalizeWorkhubIssue(rawItem, detailJson || rawItem, comments, webOrigin, apiBase);
        Object.assign(mergedFieldNames, normalized.__workhubExtraFieldNames || {});
        normalizedIssues[idx] = normalized;
        totalComments += normalized.__fullComments.length;
        completed++;

        if (onProgress) {
          onProgress({
            phase: 'comments',
            phaseLabel: 'Chi tiết & Comment Workhub',
            phaseDone: completed,
            phaseTotal: rawItems.length,
            currentPath: lastCurrentPath || detailDisplayPath,
            message: `Đang tải chi tiết & comment Workhub (${completed}/${rawItems.length})...`,
            commentsLoaded: totalComments,
            issuesLoaded: rawItems.length,
            issuesTotal: rawItems.length,
            ...(taskHandle ? taskHandle.getSnapshot() : {}),
          });
        }
      },
      signal,
      {
        slowThresholdMs: 5000,
        onHeartbeat: (snap) => {
          if (onProgress) {
            onProgress({
              phase: 'comments',
              phaseLabel: 'Chi tiết & Comment Workhub',
              phaseDone: completed,
              phaseTotal: rawItems.length,
              currentPath: (snap.activeTasks[0] && snap.activeTasks[0].path) || lastCurrentPath,
              commentsLoaded: totalComments,
              issuesLoaded: rawItems.length,
              issuesTotal: rawItems.length,
              ...snap,
            });
          }
        },
        onEvent: (ev) => {
          if (onProgress && ev.message) {
            onProgress({
              phase: 'comments',
              phaseLabel: 'Chi tiết & Comment Workhub',
              lastLog: { level: 'warn', text: ev.message },
            });
          }
        },
      }
    );

    return {
      issues: normalizedIssues.filter(Boolean),
      fieldNames: mergedFieldNames,
      totalComments,
      warnings,
    };
  }

  // -------------------- Project & Path Helpers --------------------

  function getIssueProjectInfo(issue) {
    const p = (issue && issue.project) || (issue && issue.fields && issue.fields.project) || {};
    const fallbackKey = String((issue && issue.key) || '').split('-')[0] || 'UNKNOWN';
    const projectKey = String(p.key || fallbackKey).trim() || 'UNKNOWN';
    const projectName = String(p.name || projectKey).trim() || projectKey;
    return {
      projectKey,
      projectName,
      projectFolder: sanitizeFilename(projectKey),
    };
  }

  function getIssueBaseDir(issue, groupByProject) {
    if (groupByProject === false) {
      return `issues/${issue.key}`;
    }
    const { projectFolder } = getIssueProjectInfo(issue);
    return `projects/${projectFolder}/${issue.key}`;
  }

  function encodePathSegments(p) {
    return String(p || '')
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  }

  function applyAttachmentPrefix(rel, prefix = './') {
    if (!rel) return rel;
    if (rel.startsWith('./') || rel.startsWith('/')) return rel;
    return `${prefix}${encodePathSegments(rel)}`;
  }

  function stripUuidPrefix(name) {
    return String(name || '').replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i, '');
  }

  function lookupAttachmentByName(name, attByName) {
    if (!name || !attByName) return null;
    const trimmed = String(name).trim();
    if (attByName[trimmed]) return attByName[trimmed];
    const stripped = stripUuidPrefix(trimmed);
    if (stripped !== trimmed && attByName[stripped]) return attByName[stripped];
    const lower = trimmed.toLowerCase();
    const strippedLower = stripped.toLowerCase();
    for (const [k, v] of Object.entries(attByName)) {
      const kl = k.toLowerCase();
      if (kl === lower || kl === strippedLower) return v;
    }
    return null;
  }

  function resolveLocalAttachmentPath(rawUrl, attById, attByName, prefix = './', attByUrl = null) {
    if (!rawUrl) return null;
    const cleanUrl = rawUrl.split('?')[0].split('#')[0];
    if (attByUrl) {
      if (attByUrl[rawUrl]) return applyAttachmentPrefix(attByUrl[rawUrl], prefix);
      if (attByUrl[cleanUrl]) return applyAttachmentPrefix(attByUrl[cleanUrl], prefix);
    }
    const idMatch = cleanUrl.match(/\/secure\/(?:attachment|thumbnail)\/(\d+)\//i) || cleanUrl.match(/\/attachments\/(\d+)\//i);
    if (idMatch && attById && attById[idMatch[1]]) {
      return applyAttachmentPrefix(attById[idMatch[1]], prefix);
    }
    const lastSeg = cleanUrl.split('/').pop();
    if (lastSeg && attByName) {
      let decoded = lastSeg;
      try {
        decoded = decodeURIComponent(lastSeg);
      } catch (_err) {
        decoded = lastSeg;
      }
      const matched = lookupAttachmentByName(decoded, attByName) || lookupAttachmentByName(lastSeg, attByName);
      if (matched) return applyAttachmentPrefix(matched, prefix);
    }
    return null;
  }

  // -------------------- Attachment Downloading --------------------

  function base64ToUint8Array(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  /** Detect image format via magic bytes so extensionless/misnamed image files render cleanly. */
  function detectImageFormatFromBytes(bytes) {
    if (!bytes || bytes.length < 12) return null;
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return { ext: 'png', mimeType: 'image/png' };
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return { ext: 'jpg', mimeType: 'image/jpeg' };
    }
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
      return { ext: 'gif', mimeType: 'image/gif' };
    }
    if (
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return { ext: 'webp', mimeType: 'image/webp' };
    }
    return null;
  }

  function looksLikeHtmlOrJson(bytes) {
    if (!bytes || bytes.length === 0) return false;
    let i = 0;
    while (i < bytes.length && i < 64 && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) {
      i++;
    }
    const sample = String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + 32))).toLowerCase();
    return sample.startsWith('<!doctype') || sample.startsWith('<html') || sample.startsWith('{"') || sample.startsWith('[');
  }

  /** Recursively extract first http(s) or Workhub/MinIO relative URL from string/array/object. */
  function findFirstUrl(val, apiBase = DEFAULT_WORKHUB_API, depth = 0) {
    if (!val || depth > 5) return '';
    if (typeof val === 'string') {
      const s = val.trim();
      if (/^https?:\/\//i.test(s)) return s;
      if (s.startsWith('//')) return `https:${s}`;
      if (s.startsWith('/api/')) return `${apiBase.replace(/\/+$/, '')}${s}`;
      if (s.startsWith('/workhub/')) return `https://minio.viettelsoftware.com${s}`;
      if (s.startsWith('{') || s.startsWith('[') || s.startsWith('"')) {
        try {
          return findFirstUrl(JSON.parse(s), apiBase, depth + 1);
        } catch (_err) {
          return '';
        }
      }
      return '';
    }
    if (Array.isArray(val)) {
      for (const item of val) {
        const found = findFirstUrl(item, apiBase, depth + 1);
        if (found) return found;
      }
      return '';
    }
    if (typeof val === 'object') {
      for (const k of [
        'url',
        'downloadUrl',
        'download_url',
        'presignedUrl',
        'presigned_url',
        'signedUrl',
        'fileUrl',
        'previewUrl',
        'objectUrl',
        'minioUrl',
        'link',
        'path',
        'filePath',
        'src',
        'content',
      ]) {
        if (val[k]) {
          const found = findFirstUrl(val[k], apiBase, depth + 1);
          if (found) return found;
        }
      }
      for (const v of Object.values(val)) {
        const found = findFirstUrl(v, apiBase, depth + 1);
        if (found) return found;
      }
    }
    return '';
  }

  /** Extract direct image URL from Lightshot HTML page, guarding against Cloudflare & removed placeholders. */
  function extractLightshotImageUrl(html) {
    const raw = String(html || '');
    if (/Just a moment|cf-browser-verification|Attention Required! \| Cloudflare/i.test(raw)) {
      return { error: 'Lightshot bị chặn bởi Cloudflare verification' };
    }
    const metaMatch =
      raw.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
      raw.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    const imgMatch =
      raw.match(/<img[^>]+class=["'][^"']*screenshot-image[^"']*["'][^>]+src=["']([^"']+)["']/i) ||
      raw.match(/<img[^>]+id=["']screenshot-image["'][^>]+src=["']([^"']+)["']/i);

    let imgUrl = (metaMatch && metaMatch[1]) || (imgMatch && imgMatch[1]) || '';
    imgUrl = imgUrl.replace(/&amp;/g, '&').trim();
    if (!imgUrl) {
      return { error: 'Không tìm thấy link ảnh trên trang Lightshot' };
    }
    if (imgUrl.startsWith('//')) {
      imgUrl = `https:${imgUrl}`;
    } else if (/^http:\/\//i.test(imgUrl)) {
      imgUrl = imgUrl.replace(/^http:\/\//i, 'https://');
    }
    if (/st\.prntscr\.com|0_173a7b_211be8ff\.png|removed\.png/i.test(imgUrl)) {
      return { error: 'Ảnh Lightshot đã bị xóa hoặc không tồn tại' };
    }
    return { url: imgUrl };
  }

  function isLightshotPageUrl(rawUrl) {
    return /^https?:\/\/(?:www\.)?(?:prnt\.sc|prntscr\.com)\/[a-zA-Z0-9_-]{3,20}(?:[/?#]|$)/i.test(String(rawUrl || ''));
  }

  function canonicalIssueKey(key) {
    return String(key || '')
      .trim()
      .replace(/-JIRA$/i, '')
      .toUpperCase();
  }

  /** Fetch Jira issues for a list of canonical keys (chunked search with per-issue fallback if a chunk contains non-Jira keys). */
  async function fetchJiraIssuesByKeys(jiraBaseUrl, keys, onProgress, signal, customFetch, concurrency = 32) {
    const cleanKeys = Array.from(new Set((keys || []).map(canonicalIssueKey).filter(Boolean)));
    if (cleanKeys.length === 0) return { issues: [], fieldNames: {}, warnings: [] };

    const issues = [];
    const fieldNames = {};
    const warnings = [];
    const seen = new Set();
    const chunkSize = 50;

    for (let i = 0; i < cleanKeys.length; i += chunkSize) {
      const chunk = cleanKeys.slice(i, i + chunkSize);
      const jql = `key in (${chunk.join(', ')})`;
      try {
        const res = await fetchWithRetry(
          `${jiraBaseUrl}/rest/api/2/search`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Atlassian-Token': 'no-check' },
            body: JSON.stringify({
              jql,
              validateQuery: 'none',
              startAt: 0,
              maxResults: 100,
              fields: ['*all'],
              expand: ['renderedFields', 'names'],
            }),
          },
          1,
          signal,
          customFetch
        );

        if (res.ok) {
          const data = await res.json();
          if (data.names) Object.assign(fieldNames, data.names);
          for (const issue of Array.isArray(data.issues) ? data.issues : []) {
            if (issue && issue.key && !seen.has(issue.key)) {
              seen.add(issue.key);
              issues.push(issue);
            }
          }
        } else if (res.status === 400) {
          // Chunk likely includes Workhub-only keys that don't exist in Jira Server; probe individually in parallel
          await runPool(
            chunk,
            Math.min(concurrency || 32, 16),
            async (k, _idx, taskHandle) => {
              const probeUrl = `${jiraBaseUrl}/rest/api/2/issue/${encodeURIComponent(k)}?expand=renderedFields,names`;
              if (taskHandle) {
                taskHandle.update({ label: k, path: formatUrlForDisplay(probeUrl), detail: 'Đối chiếu Jira cũ' });
              }
              try {
                const iRes = await fetchWithRetry(
                  probeUrl,
                  { method: 'GET', headers: { 'X-Atlassian-Token': 'no-check' } },
                  1,
                  signal,
                  customFetch
                );
                if (!iRes.ok) return;
                const issue = await iRes.json();
                if (issue && issue.names) Object.assign(fieldNames, issue.names);
                if (issue && issue.key && !seen.has(issue.key)) {
                  seen.add(issue.key);
                  issues.push(issue);
                }
              } catch (singleErr) {
                if (singleErr && singleErr.name === 'AbortError') throw singleErr;
              }
            },
            signal,
            {
              slowThresholdMs: 5000,
              onHeartbeat: (snap) => {
                if (onProgress) {
                  onProgress({
                    phase: 'search',
                    phaseLabel: 'Đối chiếu Jira cũ',
                    currentPath: snap.activeTasks[0] && snap.activeTasks[0].path,
                    ...snap,
                  });
                }
              },
            }
          );
        } else {
          warnings.push(`Không đồng bộ được Jira Server (HTTP ${res.status})`);
          break;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') throw err;
        warnings.push(`Jira Server: ${(err && err.message) || String(err)}`);
        break;
      }

      if (onProgress) {
        const synced = Math.min(i + chunk.length, cleanKeys.length);
        onProgress({
          phase: 'search',
          phaseLabel: 'Đối chiếu Jira cũ',
          phaseDone: synced,
          phaseTotal: cleanKeys.length,
          currentPath: `/rest/api/2/search (${synced}/${cleanKeys.length} keys)`,
          message: `Đang đối chiếu dữ liệu từ Jira cũ (${synced}/${cleanKeys.length} keys)...`,
        });
      }
    }

    return { issues, fieldNames, warnings };
  }

  /** Merge Workhub and Jira Server issue lists by canonical key, combining comments, custom fields, and attachments. */
  function mergeWorkhubAndJiraIssues(whIssues = [], jiraIssues = [], whFieldNames = {}, jiraFieldNames = {}) {
    const jiraByCanon = new Map();
    for (const ji of jiraIssues) {
      if (!ji || !ji.key) continue;
      jiraByCanon.set(canonicalIssueKey(ji.key), ji);
    }

    const consumedJiraCanon = new Set();
    const merged = [];

    for (const wh of whIssues) {
      const canon = canonicalIssueKey(wh.key);
      const ji = jiraByCanon.get(canon);
      if (!ji) {
        wh.__source = 'workhub';
        merged.push(wh);
        continue;
      }

      consumedJiraCanon.add(canon);
      const wf = wh.fields || {};
      const jf = ji.fields || {};
      const wrf = wh.renderedFields || {};
      const jrf = ji.renderedFields || {};

      const mergedFields = Object.assign({}, wf);
      for (const [k, v] of Object.entries(jf)) {
        if (k.startsWith('customfield_') && formatFieldValue(v) !== '' && formatFieldValue(mergedFields[k]) === '') {
          mergedFields[k] = v;
        }
      }
      if (!formatFieldValue(mergedFields.reporter) && jf.reporter) mergedFields.reporter = jf.reporter;
      if (!mergedFields.created && jf.created) mergedFields.created = jf.created;
      if (!mergedFields.updated && jf.updated) mergedFields.updated = jf.updated;
      if (!formatFieldValue(mergedFields.resolution) && jf.resolution) mergedFields.resolution = jf.resolution;
      if ((!mergedFields.labels || mergedFields.labels.length === 0) && Array.isArray(jf.labels)) mergedFields.labels = jf.labels;
      if (!formatFieldValue(mergedFields.components) && jf.components) mergedFields.components = jf.components;
      if (!mergedFields.description && !wrf.description && jf.description) mergedFields.description = jf.description;

      const mergedRendered = Object.assign({}, wrf);
      if (!mergedRendered.description && jrf.description) {
        mergedRendered.description = jrf.description;
      }

      // Pair attachments by filename (and UUID-stripped filename) & add Jira-only attachments
      const jiraAttByName = new Map();
      for (const ja of Array.isArray(jf.attachment) ? jf.attachment : []) {
        if (ja && ja.filename) {
          const lower = String(ja.filename).toLowerCase();
          jiraAttByName.set(lower, ja);
          const stripped = stripUuidPrefix(ja.filename).toLowerCase();
          if (stripped && !jiraAttByName.has(stripped)) {
            jiraAttByName.set(stripped, ja);
          }
        }
      }

      const whAtts = Array.isArray(wf.attachment) ? wf.attachment : [];
      const seenAttNames = new Set();
      const combinedAtts = whAtts.map((wa) => {
        const lower = String(wa.filename || '').toLowerCase();
        seenAttNames.add(lower);
        const matchJira = jiraAttByName.get(lower) || jiraAttByName.get(stripUuidPrefix(wa.filename || '').toLowerCase());
        return matchJira && matchJira.content ? Object.assign({}, wa, { fallbackJiraUrl: matchJira.content }) : wa;
      });
      for (const ja of Array.isArray(jf.attachment) ? jf.attachment : []) {
        const lower = String(ja && ja.filename || '').toLowerCase();
        if (lower && seenAttNames.has(lower)) continue;
        combinedAtts.push(ja);
      }
      mergedFields.attachment = combinedAtts;

      // Merge & deduplicate comments chronologically
      const combinedComments = [];
      const seenCommentSig = new Set();
      const pushComment = (c) => {
        if (!c) return;
        const author = formatFieldValue(c.author).toLowerCase();
        const ts = parseTimestampMs(c.created);
        const bodyNorm = (formatFieldValue(c.body) || htmlToMarkdown(c.renderedBody || '')).replace(/\s+/g, ' ').trim().slice(0, 120);
        const sig = `${author}|${ts === Number.MAX_SAFE_INTEGER ? c.created || '' : Math.floor(ts / 1000)}|${bodyNorm}`;
        if (seenCommentSig.has(sig)) return;
        seenCommentSig.add(sig);
        combinedComments.push(c);
      };
      for (const c of Array.isArray(wh.__fullComments) ? wh.__fullComments : []) pushComment(c);
      for (const c of Array.isArray(ji.__fullComments) ? ji.__fullComments : []) pushComment(c);

      merged.push(
        Object.assign({}, wh, {
          fields: mergedFields,
          renderedFields: mergedRendered,
          __fullComments: sortCommentsChronologically(combinedComments),
          __source: 'workhub+jira',
          __jiraKey: ji.key,
        })
      );
    }

    for (const ji of jiraIssues) {
      if (!ji || !ji.key) continue;
      if (consumedJiraCanon.has(canonicalIssueKey(ji.key))) continue;
      ji.__source = 'jira';
      merged.push(ji);
    }

    return {
      issues: merged,
      fieldNames: Object.assign({}, jiraFieldNames, whFieldNames),
    };
  }

  // -------------------- Output Sinks (ZIP / Local Directory) --------------------

  function createZipSink(ZipWriterCls) {
    const zw = new ZipWriterCls();
    return {
      mode: 'zip',
      hasValidFile: async () => ({ valid: false }),
      writeFile: async (path, data, mtime) => {
        zw.addFile(path, data, mtime);
      },
      finalize: async () => {
        const blob = zw.buildBlob();
        return { blob, totalBytes: blob.size };
      },
    };
  }

  /** File System Access API sink supporting concurrent folder writes & smart valid-file skipping. */
  function createDirectorySink(rootDirHandle) {
    const dirPromiseCache = new Map();
    let totalBytes = 0;

    function normalizeParts(rawPath) {
      return String(rawPath || '')
        .replace(/\\/g, '/')
        .replace(/^\/+/, '')
        .split('/')
        .filter(Boolean);
    }

    function ensureDir(dirParts) {
      if (dirParts.length === 0) return Promise.resolve(rootDirHandle);
      const fullKey = dirParts.join('/');
      if (dirPromiseCache.has(fullKey)) return dirPromiseCache.get(fullKey);

      const p = (async () => {
        const parentParts = dirParts.slice(0, -1);
        const parentHandle = await ensureDir(parentParts);
        return parentHandle.getDirectoryHandle(dirParts[dirParts.length - 1], { create: true });
      })();
      dirPromiseCache.set(fullKey, p);
      return p;
    }

    async function tryGetFile(parts) {
      if (parts.length === 0) return null;
      try {
        let dir = rootDirHandle;
        for (let i = 0; i < parts.length - 1; i++) {
          dir = await dir.getDirectoryHandle(parts[i], { create: false });
        }
        const fh = await dir.getFileHandle(parts[parts.length - 1], { create: false });
        return await fh.getFile();
      } catch (_err) {
        return null;
      }
    }

    return {
      mode: 'directory',
      hasValidFile: async (rawPath, expectedSize, expectImage) => {
        const parts = normalizeParts(rawPath);
        const file = await tryGetFile(parts);
        if (!file || file.size <= 0) return { valid: false };

        if (expectImage) {
          try {
            const headBuf = await file.slice(0, 32).arrayBuffer();
            const head = new Uint8Array(headBuf);
            if (detectImageFormatFromBytes(head) !== null && !looksLikeHtmlOrJson(head)) {
              return { valid: true, size: file.size };
            }
          } catch (_err) {}
          return { valid: false };
        }

        if (expectedSize && expectedSize > 0 && file.size !== expectedSize) {
          return { valid: false };
        }
        return { valid: true, size: file.size };
      },
      writeFile: async (rawPath, data) => {
        const parts = normalizeParts(rawPath);
        if (parts.length === 0) throw new Error('Invalid empty output path');
        const dirParts = parts.slice(0, -1);
        const fileName = parts[parts.length - 1];
        const dirHandle = await ensureDir(dirParts);
        const fh = await dirHandle.getFileHandle(fileName, { create: true });
        const writable = await fh.createWritable();
        try {
          await writable.write(data);
        } finally {
          await writable.close();
        }
        const byteLen = typeof data === 'string' ? new TextEncoder().encode(data).byteLength : (data && data.byteLength) || 0;
        totalBytes += byteLen;
      },
      finalize: async () => ({ blob: null, totalBytes }),
    };
  }

  /** Download all attachments (Jira, Workhub MinIO, Workhub API inline, data-URIs, & Lightshot) into output sink. */
  async function downloadAllAttachments(origin, issues, outputSink, options, onProgress, signal, customFetch) {
    const sink =
      outputSink && typeof outputSink.writeFile === 'function'
        ? outputSink
        : {
            hasValidFile: async () => ({ valid: false }),
            writeFile: async (p, d, m) => outputSink.addFile(p, d, m),
          };
    const attachmentRecordsByKey = {};
    const attPathByIdByKey = {};
    const attPathByNameByKey = {};
    const attPathByUrlByKey = {};
    const attRelByIdByKey = {};
    const attRelByNameByKey = {};
    const attRelByUrlByKey = {};
    const tasks = [];

    const groupByProject = options.groupByProject !== false;
    const workhubApiBase = options.workhubApiBase || DEFAULT_WORKHUB_API;
    const workhubAuthHeaders = options.workhubAuthHeaders || {};
    const skipExistingValid = options.skipExistingValid !== false;

    function updatePathMappings(issueKey, record) {
      if (record.id) {
        attPathByIdByKey[issueKey][record.id] = record.localPath;
        attRelByIdByKey[issueKey][record.id] = record.relativeToIssuePath;
      }
      if (record.filename) {
        attPathByNameByKey[issueKey][record.filename] = record.localPath;
        attRelByNameByKey[issueKey][record.filename] = record.relativeToIssuePath;
      }
      attPathByNameByKey[issueKey][record.uniqueName] = record.localPath;
      attRelByNameByKey[issueKey][record.uniqueName] = record.relativeToIssuePath;

      for (const u of record.aliasUrls || []) {
        if (!u) continue;
        const clean = u.split('?')[0].split('#')[0];
        attPathByUrlByKey[issueKey][u] = record.localPath;
        attPathByUrlByKey[issueKey][clean] = record.localPath;
        attRelByUrlByKey[issueKey][u] = record.relativeToIssuePath;
        attRelByUrlByKey[issueKey][clean] = record.relativeToIssuePath;
      }
    }

    function registerAttachment(issueKey, issueBaseDir, usedNames, registeredUrls, item) {
      const safeBase = sanitizeFilename(item.filename || `attachment_${item.id || 'file'}`);
      let uniqueName = safeBase;
      if (usedNames.has(uniqueName.toLowerCase())) {
        uniqueName = sanitizeFilename(`${item.id || Date.now()}_${safeBase}`);
      }
      usedNames.add(uniqueName.toLowerCase());

      const relativeToIssuePath = `attachments/${uniqueName}`;
      const localPath = `${issueBaseDir}/${relativeToIssuePath}`;
      const aliasUrls = [];
      if (item.sourceUrl) aliasUrls.push(item.sourceUrl);
      if (item.rawMatchUrl && item.rawMatchUrl !== item.sourceUrl) aliasUrls.push(item.rawMatchUrl);

      const record = {
        id: item.id ? String(item.id) : '',
        workhubAttachmentId: item.workhubAttachmentId ? String(item.workhubAttachmentId) : '',
        workhubIssueId: item.workhubIssueId ? String(item.workhubIssueId) : '',
        fallbackJiraUrl: item.fallbackJiraUrl || '',
        rawAttKeys: item.rawAttKeys || '',
        rawDetailKeys: item.rawDetailKeys || '',
        filename: item.filename || uniqueName,
        uniqueName,
        issueBaseDir,
        localPath,
        relativeToIssuePath,
        mimeType: item.mimeType || 'application/octet-stream',
        size: Number(item.size || 0),
        author: item.author || '',
        created: item.created || '',
        sourceUrl: item.sourceUrl || '',
        aliasUrls,
        inlineRef: Boolean(item.inlineRef),
        needsWorkhubAuth: Boolean(item.needsWorkhubAuth),
        isLightshot: Boolean(item.isLightshot),
        isLightshotPage: Boolean(item.isLightshotPage),
        inlineBytes: item.inlineBytes || null,
        downloadStatus: 'pending',
        error: null,
      };

      attachmentRecordsByKey[issueKey].push(record);
      updatePathMappings(issueKey, record);

      for (const u of aliasUrls) {
        registeredUrls.add(u.split('?')[0].split('#')[0]);
      }

      tasks.push({ issueKey, record, usedNames });
    }

    for (const issue of issues) {
      const issueBaseDir = getIssueBaseDir(issue, groupByProject);
      const rawAtts = issue.fields && Array.isArray(issue.fields.attachment) ? issue.fields.attachment : [];
      const usedNames = new Set();
      const registeredUrls = new Set();

      attachmentRecordsByKey[issue.key] = [];
      attPathByIdByKey[issue.key] = {};
      attPathByNameByKey[issue.key] = {};
      attPathByUrlByKey[issue.key] = {};
      attRelByIdByKey[issue.key] = {};
      attRelByNameByKey[issue.key] = {};
      attRelByUrlByKey[issue.key] = {};

      for (const att of rawAtts) {
        const isWh = Boolean(att.isWorkhub || att.workhubAttachmentId || att.workhubIssueId);
        let srcUrl = isWh ? att.content || '' : normalizeSameOriginUrl(att.content, origin);
        let needsAuth = false;
        if (srcUrl.startsWith('/api/')) {
          srcUrl = `${workhubApiBase.replace(/\/+$/, '')}${srcUrl}`;
          needsAuth = true;
        } else if (isWh && srcUrl.includes('api-dpm.viettelsoftware.com')) {
          needsAuth = true;
        }
        registerAttachment(issue.key, issueBaseDir, usedNames, registeredUrls, {
          id: att.id,
          workhubAttachmentId: att.workhubAttachmentId,
          workhubIssueId: att.workhubIssueId,
          fallbackJiraUrl: att.fallbackJiraUrl || '',
          rawAttKeys: att.rawAttKeys,
          rawDetailKeys: att.rawDetailKeys,
          filename: att.filename,
          mimeType: att.mimeType,
          size: att.size,
          author: formatFieldValue(att.author),
          created: att.created,
          sourceUrl: srcUrl,
          needsWorkhubAuth: needsAuth,
          inlineRef: false,
        });
      }

      // Discover inline Jira, MinIO, Workhub API, base64 data-URI, and Lightshot images
      const textSources = [
        issue.renderedFields && issue.renderedFields.description,
        issue.fields && issue.fields.description,
      ];
      for (const c of Array.isArray(issue.__fullComments) ? issue.__fullComments : []) {
        textSources.push(c.renderedBody, c.body);
      }

      const jiraInlineRe = /\/secure\/attachment\/(\d+)\/([^"'<>\s?#)]+)/gi;
      const minioInlineRe = /https?:\/\/minio\.viettelsoftware\.com\/[^"'<>\s)]+/gi;
      const workhubInlineRe = /(?:https?:\/\/api-dpm\.viettelsoftware\.com)?(\/api\/v1\/vtit-workhub\/[^"'<>\s)]*(?:attachment|file|image|download|media)[^"'<>\s)]*)/gi;
      const dataUriRe = /data:image\/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=]+)/gi;
      const lightshotPageRe = /https?:\/\/(?:www\.)?(?:prnt\.sc|prntscr\.com)\/([a-zA-Z0-9_-]{3,20})(?:[/?#][^"'<>\s)]*)?/gi;
      const lightshotDirectRe = /https?:\/\/(?:image|img\d+)\.prntscr\.com\/[^"'<>\s)]+/gi;

      let inlineDataCount = 0;
      const jiraInlineOrigin = String(origin || '').includes('dpm.viettelsoftware.com')
        ? 'https://jira.viettelsoftware.com'
        : origin;

      for (const srcText of textSources) {
        if (!srcText || typeof srcText !== 'string') continue;

        jiraInlineRe.lastIndex = 0;
        let m;
        while ((m = jiraInlineRe.exec(srcText)) !== null) {
          const attId = String(m[1]);
          if (attPathByIdByKey[issue.key][attId]) continue;
          const rawName = m[2];
          let decodedName = rawName;
          try {
            decodedName = decodeURIComponent(rawName);
          } catch (_err) {}

          // Migrated Jira-on-Workhub issues keep old /secure/attachment/<oldId>/<name>; reuse Workhub attachment with same filename
          const existingPath = lookupAttachmentByName(decodedName, attPathByNameByKey[issue.key]);
          if (existingPath) {
            const existingRel = lookupAttachmentByName(decodedName, attRelByNameByKey[issue.key]);
            attPathByIdByKey[issue.key][attId] = existingPath;
            attPathByUrlByKey[issue.key][m[0]] = existingPath;
            if (existingRel) {
              attRelByIdByKey[issue.key][attId] = existingRel;
              attRelByUrlByKey[issue.key][m[0]] = existingRel;
            }
            continue;
          }

          registerAttachment(issue.key, issueBaseDir, usedNames, registeredUrls, {
            id: attId,
            filename: decodedName,
            sourceUrl: normalizeSameOriginUrl(`/secure/attachment/${attId}/${rawName}`, jiraInlineOrigin),
            rawMatchUrl: m[0],
            inlineRef: true,
          });
        }

        minioInlineRe.lastIndex = 0;
        while ((m = minioInlineRe.exec(srcText)) !== null) {
          const fullUrl = m[0].replace(/&amp;/g, '&');
          const cleanUrl = fullUrl.split('?')[0].split('#')[0];
          if (registeredUrls.has(cleanUrl)) continue;
          const lastSeg = cleanUrl.split('/').pop() || 'inline_image.png';
          let decodedName = lastSeg;
          try {
            decodedName = decodeURIComponent(lastSeg);
          } catch (_err) {}
          decodedName = stripUuidPrefix(decodedName);

          const existing = lookupAttachmentByName(decodedName, attPathByNameByKey[issue.key]);
          if (existing) {
            const relExisting = lookupAttachmentByName(decodedName, attRelByNameByKey[issue.key]);
            attPathByUrlByKey[issue.key][fullUrl] = existing;
            attPathByUrlByKey[issue.key][cleanUrl] = existing;
            if (relExisting) {
              attRelByUrlByKey[issue.key][fullUrl] = relExisting;
              attRelByUrlByKey[issue.key][cleanUrl] = relExisting;
            }
            registeredUrls.add(cleanUrl);
            continue;
          }

          registerAttachment(issue.key, issueBaseDir, usedNames, registeredUrls, {
            filename: decodedName,
            sourceUrl: fullUrl,
            inlineRef: true,
          });
        }

        workhubInlineRe.lastIndex = 0;
        while ((m = workhubInlineRe.exec(srcText)) !== null) {
          const relApiPath = m[1].replace(/&amp;/g, '&');
          const fullUrl = `${workhubApiBase}${relApiPath}`;
          const cleanUrl = fullUrl.split('?')[0].split('#')[0];
          if (registeredUrls.has(cleanUrl)) continue;
          const attMatch = relApiPath.match(/\/attachments\/(\d+)/i);
          if (attMatch && attPathByIdByKey[issue.key][attMatch[1]]) {
            attPathByUrlByKey[issue.key][fullUrl] = attPathByIdByKey[issue.key][attMatch[1]];
            attPathByUrlByKey[issue.key][m[0]] = attPathByIdByKey[issue.key][attMatch[1]];
            attRelByUrlByKey[issue.key][fullUrl] = attRelByIdByKey[issue.key][attMatch[1]];
            attRelByUrlByKey[issue.key][m[0]] = attRelByIdByKey[issue.key][attMatch[1]];
            registeredUrls.add(cleanUrl);
            continue;
          }
          const lastSeg = cleanUrl.split('/').pop() || 'workhub_inline.png';
          registerAttachment(issue.key, issueBaseDir, usedNames, registeredUrls, {
            filename: lastSeg,
            sourceUrl: fullUrl,
            rawMatchUrl: m[0],
            inlineRef: true,
            needsWorkhubAuth: true,
          });
        }

        dataUriRe.lastIndex = 0;
        while ((m = dataUriRe.exec(srcText)) !== null) {
          const fullDataUri = m[0];
          if (registeredUrls.has(fullDataUri)) continue;
          inlineDataCount++;
          const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
          try {
            const bytes = base64ToUint8Array(m[2]);
            registerAttachment(issue.key, issueBaseDir, usedNames, registeredUrls, {
              filename: `inline_${inlineDataCount}.${ext}`,
              mimeType: `image/${ext === 'jpg' ? 'jpeg' : ext}`,
              size: bytes.byteLength,
              sourceUrl: fullDataUri,
              inlineRef: true,
              inlineBytes: bytes,
            });
          } catch (_err) {}
        }

        lightshotDirectRe.lastIndex = 0;
        while ((m = lightshotDirectRe.exec(srcText)) !== null) {
          const fullUrl = m[0].replace(/&amp;/g, '&').replace(/[.,;:!?)]+$/, '');
          const cleanUrl = fullUrl.split('?')[0].split('#')[0];
          if (registeredUrls.has(cleanUrl)) continue;
          const lastSeg = cleanUrl.split('/').pop() || 'lightshot_image.png';
          registerAttachment(issue.key, issueBaseDir, usedNames, registeredUrls, {
            filename: lastSeg,
            sourceUrl: fullUrl,
            inlineRef: true,
            isLightshot: true,
          });
        }

        lightshotPageRe.lastIndex = 0;
        while ((m = lightshotPageRe.exec(srcText)) !== null) {
          const fullUrl = m[0].replace(/&amp;/g, '&').replace(/[.,;:!?)]+$/, '');
          const cleanUrl = fullUrl.split('?')[0].split('#')[0];
          if (registeredUrls.has(cleanUrl)) continue;
          const code = m[1];
          registerAttachment(issue.key, issueBaseDir, usedNames, registeredUrls, {
            filename: `lightshot_${code}.png`,
            mimeType: 'image/png',
            sourceUrl: fullUrl,
            inlineRef: true,
            isLightshot: true,
            isLightshotPage: true,
          });
        }
      }
    }

    let completed = 0;
    let okCount = 0;
    let skippedCount = 0;
    let failCount = 0;
    let bytesDownloaded = 0;
    const errors = [];
    const totalCount = tasks.length;
    const externalFetch = options.fetchExternalViaBackground || customFetch;
    let lastCurrentPath = '';
    const internalTasks = tasks.filter((t) => !t.record.isLightshot);
    const lightshotTasks = tasks.filter((t) => t.record.isLightshot);
    const shouldPauseForLightshot =
      options.pauseForLightshot !== false && typeof options.onWaitForLightshot === 'function';
    const lightshotConcurrency = Math.max(1, Math.min(options.concurrency || 32, 6));

    function isPermanentLightshotError(msg) {
      return /đã bị xóa hoặc không tồn tại/i.test(String(msg || ''));
    }

    class HttpDownloadError extends Error {
      constructor(status, host) {
        super(`HTTP ${status}${host ? ` (${host})` : ''}`);
        this.status = status;
        this.host = host;
      }
    }

    async function downloadBinary(url, fetchOpts, fetchImpl, allowBgFallback, taskHandle, label, phaseLabel = 'Tải tệp đính kèm') {
      const displayUrl = formatUrlForDisplay(url);
      try {
        const optsWithEv = Object.assign({}, fetchOpts, {
          _onEvent: (ev) => {
            if (taskHandle) {
              taskHandle.addRetry(ev.type === 'hedge' ? 'Chờ lâu -> tải song song' : `Retry ${ev.attempt}/${ev.retries}`);
            }
            if (onProgress) {
              onProgress({
                phase: 'attachments',
                phaseLabel,
                lastLog: {
                  level: 'warn',
                  text: `${label}: ${ev.type === 'hedge' ? 'chờ lâu, tải song song' : `retry (${ev.reason})`} -> ${displayUrl}`,
                },
              });
            }
          },
        });
        const res = await fetchWithRetry(url, optsWithEv, 2, signal, fetchImpl);
        if (!res.ok) {
          let host = '';
          try {
            host = new URL(url).hostname;
          } catch (_e) {}
          throw new HttpDownloadError(res.status, host);
        }
        const contentType = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
        const buf = await res.arrayBuffer();
        return { bytes: new Uint8Array(buf), contentType };
      } catch (err) {
        if (signal && signal.aborted && err && err.name === 'AbortError') throw err;
        if (!(err instanceof HttpDownloadError) && options.fetchBinaryViaBackground && allowBgFallback) {
          const bgRes = await options.fetchBinaryViaBackground(url, 45000, signal);
          if (bgRes && bgRes.aborted) {
            if (signal && signal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            throw new Error((bgRes && bgRes.error) || 'Kết nối bị ngắt (Aborted)');
          }
          if (!bgRes || !bgRes.ok || !bgRes.base64) {
            throw new Error((bgRes && bgRes.error) || err.message || 'Download failed');
          }
          return { bytes: base64ToUint8Array(bgRes.base64), contentType: bgRes.contentType || '' };
        }
        throw err;
      }
    }

    async function trySkipExistingValid(task, taskHandle) {
      if (!skipExistingValid) return false;
      const { issueKey, record } = task;
      const label = `${issueKey}/${record.filename}`;
      if (taskHandle) {
        taskHandle.update({ label, path: record.localPath, detail: 'Kiểm tra file có sẵn' });
      }
      const expectImg = isImageAttachment(record) || record.isLightshot;
      const candidates = [{ path: record.localPath, fixedName: null }];
      if (!isImageFilename(record.uniqueName)) {
        for (const ext of ['png', 'jpg', 'gif', 'webp']) {
          const candidateName = sanitizeFilename(`${record.uniqueName}.${ext}`);
          candidates.push({
            path: `${record.issueBaseDir}/attachments/${candidateName}`,
            fixedName: candidateName,
          });
        }
      }
      for (const cand of candidates) {
        const check = await sink.hasValidFile(cand.path, record.size, expectImg);
        if (check && check.valid) {
          if (cand.fixedName) {
            record.uniqueName = cand.fixedName;
            record.relativeToIssuePath = `attachments/${cand.fixedName}`;
            record.localPath = cand.path;
            updatePathMappings(issueKey, record);
          }
          if (!record.size && check.size) record.size = check.size;
          record.downloadStatus = 'ok';
          record.skippedExisting = true;
          bytesDownloaded += check.size || 0;
          okCount++;
          skippedCount++;
          return true;
        }
      }
      return false;
    }

    async function processTask(task, _idx, taskHandle, phaseLabel = 'Tải tệp đính kèm') {
      const { issueKey, record, usedNames } = task;
      const label = `${issueKey}/${record.filename}`;
      lastCurrentPath = record.localPath;
      if (taskHandle) {
        taskHandle.update({ label, path: record.localPath, detail: 'Chuẩn bị tải' });
      }
      try {
        if (await trySkipExistingValid(task, taskHandle)) {
          return;
        }

        let bytes;
        let contentType = '';

        if (record.inlineBytes) {
          bytes = record.inlineBytes;
          contentType = record.mimeType;
        } else {
          let targetUrl = record.sourceUrl;
          let isWorkhubPresigned = false;
          let dlDebugSample = '';

          if (record.workhubAttachmentId && record.workhubIssueId) {
            const dlMetaUrl = `${workhubApiBase}/api/v1/vtit-workhub/issues/${encodeURIComponent(record.workhubIssueId)}/attachments/${encodeURIComponent(record.workhubAttachmentId)}/download-url`;
            const dlMetaDisplay = formatUrlForDisplay(dlMetaUrl);
            lastCurrentPath = dlMetaDisplay;
            if (taskHandle) {
              taskHandle.update({ label, path: dlMetaDisplay, detail: 'Lấy link tải Workhub' });
            }
            const dlMetaRes = await fetchWithRetry(
              dlMetaUrl,
              {
                method: 'GET',
                headers: workhubAuthHeaders,
                _onEvent: (ev) => {
                  if (taskHandle) {
                    taskHandle.addRetry(ev.type === 'hedge' ? 'Chờ lâu -> gửi song song' : `Retry ${ev.attempt}/${ev.retries}`);
                  }
                  if (onProgress) {
                    onProgress({
                      phase: 'attachments',
                      phaseLabel,
                      lastLog: {
                        level: 'warn',
                        text: `${label}: ${ev.type === 'hedge' ? 'chờ lâu, lấy link song song' : `retry (${ev.reason})`} -> ${dlMetaDisplay}`,
                      },
                    });
                  }
                },
              },
              2,
              signal,
              customFetch
            );
            if (!dlMetaRes.ok) {
              throw new Error(`Không lấy được link tải Workhub (HTTP ${dlMetaRes.status})`);
            }
            const rawDlText = await dlMetaRes.text();
            dlDebugSample = rawDlText.slice(0, 120);
            const resolvedUrl = findFirstUrl(rawDlText, workhubApiBase);
            targetUrl = resolvedUrl || record.sourceUrl;
            isWorkhubPresigned = Boolean(resolvedUrl);
          } else if (record.isLightshotPage) {
            const lsDisplay = formatUrlForDisplay(record.sourceUrl);
            lastCurrentPath = lsDisplay;
            if (taskHandle) {
              taskHandle.update({ label, path: lsDisplay, detail: 'Mở trang Lightshot' });
            }
            const pageRes = await fetchWithRetry(
              record.sourceUrl,
              { method: 'GET', credentials: 'omit', _skipAuthCheck: true },
              1,
              signal,
              externalFetch
            );
            if (!pageRes.ok) {
              const pageHtml = typeof pageRes.text === 'function' ? await pageRes.text().catch(() => '') : '';
              if (/Just a moment|cf-browser-verification|Attention Required! \| Cloudflare/i.test(String(pageHtml || ''))) {
                throw new Error(`Lightshot bị chặn bởi Cloudflare verification (HTTP ${pageRes.status})`);
              }
              throw new Error(`Không mở được trang Lightshot (HTTP ${pageRes.status})`);
            }
            const pageHtml = await pageRes.text();
            const extracted = extractLightshotImageUrl(pageHtml);
            if (extracted.error) {
              throw new Error(extracted.error);
            }
            targetUrl = extracted.url;
          }

          if (!targetUrl) {
            throw new Error(
              `Missing attachment URL (issueId=${record.workhubIssueId || 'NONE'}, attId=${record.workhubAttachmentId || 'NONE'}, attKeys=${record.rawAttKeys || '-'}, detailKeys=${record.rawDetailKeys || '-'}, dl=${dlDebugSample || 'NOT_CALLED'})`
            );
          }

          const isMinio = isWorkhubPresigned || targetUrl.includes('minio.viettelsoftware.com');
          const useExternalFetch = record.isLightshot;
          const fetchImpl = useExternalFetch ? externalFetch : customFetch;
          const fetchOpts = useExternalFetch
            ? { method: 'GET', credentials: 'omit', _binary: true, _skipAuthCheck: true }
            : isMinio
            ? { method: 'GET', credentials: 'omit', _binary: true }
            : record.needsWorkhubAuth
            ? { method: 'GET', headers: workhubAuthHeaders, _binary: true }
            : { method: 'GET', headers: { 'X-Atlassian-Token': 'no-check' }, _binary: true };

          const targetDisplay = formatUrlForDisplay(targetUrl);
          lastCurrentPath = `${record.localPath} <- ${targetDisplay}`;
          if (taskHandle) {
            taskHandle.update({ label, path: `${record.localPath} <- ${targetDisplay}`, detail: 'Đang tải file' });
          }

          try {
            const dl = await downloadBinary(targetUrl, fetchOpts, fetchImpl, isMinio || useExternalFetch, taskHandle, label, phaseLabel);
            bytes = dl.bytes;
            contentType = dl.contentType;
          } catch (primaryErr) {
            const fallbackUrls = [];
            if (record.fallbackJiraUrl) fallbackUrls.push(record.fallbackJiraUrl);
            if (isMinio && record.workhubAttachmentId) {
              const guessed = `https://jira.viettelsoftware.com/secure/attachment/${encodeURIComponent(record.workhubAttachmentId)}/${encodeURIComponent(record.filename)}`;
              if (!fallbackUrls.includes(guessed)) fallbackUrls.push(guessed);
            }

            if (primaryErr instanceof HttpDownloadError && primaryErr.status === 404 && fallbackUrls.length > 0) {
              let rescuedOk = false;
              let needsJiraLogin = false;

              for (const fallbackUrl of fallbackUrls) {
                try {
                  if (taskHandle) {
                    taskHandle.update({ label, path: formatUrlForDisplay(fallbackUrl), detail: 'Cứu file từ Jira cũ' });
                  }
                  const rescued = await downloadBinary(
                    fallbackUrl,
                    { method: 'GET', headers: { 'X-Atlassian-Token': 'no-check' }, _binary: true },
                    customFetch,
                    false,
                    taskHandle,
                    label,
                    phaseLabel
                  );
                  if (/text\/html/i.test(rescued.contentType) || looksLikeHtmlOrJson(rescued.bytes)) {
                    needsJiraLogin = true;
                    continue;
                  }
                  bytes = rescued.bytes;
                  contentType = rescued.contentType;
                  rescuedOk = true;
                  break;
                } catch (rescueErr) {
                  if (signal && signal.aborted && rescueErr && rescueErr.name === 'AbortError') throw rescueErr;
                  const msg = String((rescueErr && rescueErr.message) || '');
                  if (msg.includes('Phiên đăng nhập') || msg.includes('cần đăng nhập Jira cũ')) {
                    needsJiraLogin = true;
                  }
                }
              }

              if (!rescuedOk) {
                if (needsJiraLogin) {
                  throw new Error('MinIO 404; thử cứu từ jira.viettelsoftware.com cần đăng nhập Jira cũ (hoặc file đã xóa)');
                }
                if (isMinio) {
                  throw new Error('HTTP 404 (minio.viettelsoftware.com — đã thử cứu từ Jira cũ nhưng cũng 404/không có file)');
                }
                throw primaryErr;
              }
            } else {
              throw primaryErr;
            }
          }
        }

        // Sniff image magic bytes; auto-fix extensionless names & reject HTML/JSON error pages
        const sniffed = detectImageFormatFromBytes(bytes);
        if (sniffed) {
          record.mimeType = sniffed.mimeType;
          if (!isImageFilename(record.uniqueName)) {
            let fixedName = sanitizeFilename(`${record.uniqueName}.${sniffed.ext}`);
            if (usedNames.has(fixedName.toLowerCase())) {
              fixedName = sanitizeFilename(`${record.id || Date.now()}_${fixedName}`);
            }
            usedNames.add(fixedName.toLowerCase());
            record.uniqueName = fixedName;
            record.relativeToIssuePath = `attachments/${fixedName}`;
            record.localPath = `${record.issueBaseDir}/${record.relativeToIssuePath}`;
            updatePathMappings(issueKey, record);
          }
        } else if (
          (isImageAttachment(record) || record.isLightshot) &&
          (/text\/html|application\/json/i.test(contentType) || looksLikeHtmlOrJson(bytes))
        ) {
          throw new Error('File tải về là HTML/JSON lỗi, không phải ảnh hợp lệ');
        }

        if (taskHandle) {
          taskHandle.update({ label, path: record.localPath, detail: 'Đang ghi file' });
        }
        const mtime = record.created ? new Date(record.created) : new Date();
        await sink.writeFile(record.localPath, bytes, mtime);
        if (!record.size) record.size = bytes.byteLength;
        record.downloadStatus = 'ok';
        bytesDownloaded += bytes.byteLength;
        okCount++;
      } catch (err) {
        if (signal && signal.aborted && err && err.name === 'AbortError') throw err;
        record.downloadStatus = 'error';
        record.error = err ? err.message : 'Download failed';
        failCount++;
        const errEntry = {
          issueKey,
          filename: record.filename,
          url: record.sourceUrl,
          reason: record.error,
        };
        task._lastErrorEntry = errEntry;
        errors.push(errEntry);
        if (onProgress) {
          onProgress({
            phase: 'attachments',
            phaseLabel,
            lastLog: { level: 'error', text: `${label}: ${record.error}` },
          });
        }
      } finally {
        completed++;
        if (onProgress) {
          onProgress({
            phase: 'attachments',
            phaseLabel,
            phaseDone: completed,
            phaseTotal: totalCount,
            currentPath: record.localPath,
            message: `${phaseLabel === 'Tải ảnh Lightshot' ? 'Đang tải ảnh Lightshot' : 'Đang tải đính kèm'} (${completed}/${totalCount}${skippedCount ? `, bỏ qua ${skippedCount} đã hợp lệ` : ''})...`,
            attachmentsDone: completed,
            attachmentsTotal: totalCount,
            attachmentsSkipped: skippedCount,
            bytesDownloaded,
            ...(taskHandle ? taskHandle.getSnapshot() : {}),
          });
        }
      }
    }

    function createPoolOptions(phaseLabel, extra = {}) {
      return Object.assign(
        {
          slowThresholdMs: 5000,
          onHeartbeat: (snap) => {
            if (onProgress) {
              onProgress({
                phase: 'attachments',
                phaseLabel,
                phaseDone: completed,
                phaseTotal: totalCount,
                currentPath: (snap.activeTasks[0] && snap.activeTasks[0].path) || lastCurrentPath,
                attachmentsDone: completed,
                attachmentsTotal: totalCount,
                attachmentsSkipped: skippedCount,
                bytesDownloaded,
                ...snap,
              });
            }
          },
          onEvent: (ev) => {
            if (onProgress && ev.message) {
              onProgress({
                phase: 'attachments',
                phaseLabel,
                lastLog: { level: 'warn', text: ev.message },
              });
            }
          },
        },
        extra
      );
    }

    // Stage 1: Internal attachments (Jira, Workhub MinIO, Workhub API, inline data-URIs)
    if (internalTasks.length > 0) {
      await runPool(
        internalTasks,
        options.concurrency || 32,
        (t, idx, h) => processTask(t, idx, h, 'Tải tệp đính kèm'),
        signal,
        createPoolOptions('Tải tệp đính kèm')
      );
    }

    // Stage 2: Lightshot attachments (optional pause so user can turn off VPN before downloading)
    if (lightshotTasks.length > 0) {
      let pendingLightshot = lightshotTasks.slice();

      if (skipExistingValid && sink.mode === 'directory') {
        const remaining = [];
        let preSkipped = 0;
        for (const task of lightshotTasks) {
          if (signal && signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          if (await trySkipExistingValid(task, null)) {
            completed++;
            preSkipped++;
          } else {
            remaining.push(task);
          }
        }
        pendingLightshot = remaining;
        if (preSkipped > 0 && onProgress) {
          onProgress({
            phase: 'attachments',
            phaseLabel: 'Kiểm tra ảnh Lightshot có sẵn',
            phaseDone: completed,
            phaseTotal: totalCount,
            attachmentsDone: completed,
            attachmentsTotal: totalCount,
            attachmentsSkipped: skippedCount,
            bytesDownloaded,
            lastLog: { level: 'info', text: `Đã bỏ qua ${preSkipped} ảnh Lightshot đã có & hợp lệ.` },
          });
        }
      }

      let lightshotRound = 0;
      while (pendingLightshot.length > 0) {
        if (signal && signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }

        if (shouldPauseForLightshot) {
          const stage = lightshotRound === 0 ? 'initial' : 'retry';
          const pauseLabel = stage === 'initial' ? 'Chờ tắt VPN để tải Lightshot' : 'Chờ thử lại ảnh Lightshot lỗi';
          const pauseMessage =
            stage === 'initial'
              ? `Đã tải xong đính kèm nội bộ. Hãy tắt VPN rồi bấm tiếp để tải ${pendingLightshot.length} ảnh Lightshot.`
              : `Còn ${pendingLightshot.length} ảnh Lightshot bị lỗi. Kiểm tra VPN đã tắt hẳn rồi thử lại hoặc bỏ qua.`;
          const queuedTasksPreview = pendingLightshot.slice(0, 12).map((t, i) => ({
            id: `ls_${i}`,
            label: `${t.issueKey}/${t.record.filename}`,
            path: formatUrlForDisplay(t.record.sourceUrl),
            detail: 'Chờ tắt VPN',
            startedAt: Date.now(),
            elapsedMs: 0,
            isSlow: false,
            retries: 0,
            status: 'paused',
          }));

          if (onProgress) {
            onProgress({
              phase: 'attachments',
              paused: true,
              pauseStage: stage,
              phaseLabel: pauseLabel,
              phaseDone: completed,
              phaseTotal: totalCount,
              attachmentsDone: completed,
              attachmentsTotal: totalCount,
              attachmentsSkipped: skippedCount,
              bytesDownloaded,
              activeCount: 0,
              slowCount: 0,
              activeTasks: queuedTasksPreview,
              currentPath: `Chờ tắt VPN (${pendingLightshot.length} ảnh Lightshot)`,
              message: pauseMessage,
              lastLog: { level: 'warn', text: pauseMessage },
            });
          }

          const action = await options.onWaitForLightshot({
            stage,
            pendingCount: pendingLightshot.length,
            totalLightshot: lightshotTasks.length,
            internalOk: okCount,
            internalFailed: failCount,
            sampleErrors:
              stage === 'retry'
                ? pendingLightshot.slice(0, 5).map((t) => `${t.issueKey}/${t.record.filename}: ${t.record.error || ''}`)
                : [],
          });

          if (signal && signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }

          if (action === 'skip') {
            if (stage === 'initial') {
              for (const task of pendingLightshot) {
                task.record.downloadStatus = 'error';
                task.record.error = 'Đã bỏ qua tải Lightshot theo lựa chọn người dùng';
                failCount++;
                completed++;
                const skipErr = {
                  issueKey: task.issueKey,
                  filename: task.record.filename,
                  url: task.record.sourceUrl,
                  reason: task.record.error,
                };
                task._lastErrorEntry = skipErr;
                errors.push(skipErr);
              }
            }
            if (onProgress) {
              onProgress({
                phase: 'attachments',
                paused: false,
                phaseLabel: 'Bỏ qua ảnh Lightshot',
                phaseDone: completed,
                phaseTotal: totalCount,
                attachmentsDone: completed,
                attachmentsTotal: totalCount,
                attachmentsSkipped: skippedCount,
                bytesDownloaded,
                activeCount: 0,
                slowCount: 0,
                activeTasks: [],
                lastLog: {
                  level: 'warn',
                  text: `Đã bỏ qua ${pendingLightshot.length} ảnh Lightshot, chuyển sang đóng gói báo cáo...`,
                },
              });
            }
            break;
          }

          if (stage === 'retry') {
            const toRemove = new Set(pendingLightshot.map((t) => t._lastErrorEntry).filter(Boolean));
            if (toRemove.size > 0) {
              for (let i = errors.length - 1; i >= 0; i--) {
                if (toRemove.has(errors[i])) errors.splice(i, 1);
              }
            }
            failCount = Math.max(0, failCount - pendingLightshot.length);
            completed = Math.max(0, completed - pendingLightshot.length);
            for (const task of pendingLightshot) {
              task.record.downloadStatus = 'pending';
              task.record.error = null;
              task._lastErrorEntry = null;
            }
          }
        }

        if (onProgress) {
          onProgress({
            phase: 'attachments',
            paused: false,
            phaseLabel: 'Tải ảnh Lightshot',
            phaseDone: completed,
            phaseTotal: totalCount,
            attachmentsDone: completed,
            attachmentsTotal: totalCount,
            attachmentsSkipped: skippedCount,
            bytesDownloaded,
            lastLog: {
              level: 'info',
              text: `Bắt đầu tải ${pendingLightshot.length} ảnh Lightshot (${lightshotConcurrency} luồng)...`,
            },
          });
        }

        await runPool(
          pendingLightshot,
          lightshotConcurrency,
          (t, idx, h) => processTask(t, idx, h, 'Tải ảnh Lightshot'),
          signal,
          createPoolOptions('Tải ảnh Lightshot', { maxExtraWorkers: 2 })
        );

        lightshotRound++;
        const retryable = pendingLightshot.filter(
          (t) => t.record.downloadStatus === 'error' && !isPermanentLightshotError(t.record.error)
        );
        if (!shouldPauseForLightshot || retryable.length === 0) {
          break;
        }
        pendingLightshot = retryable;
      }
    }

    return {
      attachmentRecordsByKey,
      attPathByIdByKey,
      attPathByNameByKey,
      attPathByUrlByKey,
      attRelByIdByKey,
      attRelByNameByKey,
      attRelByUrlByKey,
      okCount,
      skippedCount,
      failCount,
      bytesDownloaded,
      errors,
    };
  }

  // -------------------- HTML & Markdown Conversion --------------------

  function rewriteTextSegmentLightshotHtml(segment, attByUrl, prefix) {
    if (!segment || !attByUrl) return segment;
    return String(segment).replace(
      /https?:\/\/(?:www\.)?(?:prnt\.sc|prntscr\.com)\/[a-zA-Z0-9_-]{3,20}(?:[/?#][^\s<)]*)?|https?:\/\/(?:image|img\d+)\.prntscr\.com\/[^\s<)]+/gi,
      (rawUrl) => {
        const cleanTrailing = rawUrl.replace(/[.,;:!?)]+$/, '');
        const suffix = rawUrl.slice(cleanTrailing.length);
        const clean = cleanTrailing.split('?')[0].split('#')[0];
        const matched = attByUrl[cleanTrailing] || attByUrl[clean];
        if (!matched) return rawUrl;
        const href = applyAttachmentPrefix(matched, prefix);
        return `<a href="${href}" target="_blank">${escapeHtml(cleanTrailing)}</a><img src="${href}" alt="Lightshot" loading="lazy" style="display:block;margin-top:6px;" />${suffix}`;
      }
    );
  }

  /** Strip unsafe tags/attributes/javascript: URLs and rewrite attachment URLs to local ZIP paths. */
  function sanitizeAndRewriteHtml(html, attById = {}, attByName = {}, prefix = './', attByUrl = null) {
    if (!html) return '';
    const raw = String(html);

    if (typeof DOMParser !== 'undefined') {
      const parser = new DOMParser();
      const doc = parser.parseFromString(`<div>${raw}</div>`, 'text/html');
      const root = doc.body.firstElementChild;
      if (!root) return '';

      root.querySelectorAll('script, iframe, object, embed, style').forEach((el) => el.remove());
      root.querySelectorAll('*').forEach((el) => {
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          const val = attr.value || '';
          if (name.startsWith('on')) {
            el.removeAttribute(attr.name);
            continue;
          }
          if ((name === 'href' || name === 'src') && /^\s*javascript:/i.test(val)) {
            el.removeAttribute(attr.name);
            continue;
          }
          if (name === 'href' || name === 'src') {
            const rewritten = resolveLocalAttachmentPath(val, attById, attByName, prefix, attByUrl);
            if (rewritten) {
              el.setAttribute(attr.name, rewritten);
              if (name === 'href' && el.tagName === 'A' && isLightshotPageUrl(val) && !el.querySelector('img')) {
                const imgEl = doc.createElement('img');
                imgEl.setAttribute('src', rewritten);
                imgEl.setAttribute('alt', 'Lightshot');
                imgEl.setAttribute('loading', 'lazy');
                imgEl.style.display = 'block';
                imgEl.style.marginTop = '6px';
                el.insertAdjacentElement('afterend', imgEl);
              }
            }
          }
        }
      });

      if (attByUrl && typeof doc.createTreeWalker === 'function' && typeof NodeFilter !== 'undefined') {
        const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const textNodes = [];
        let node;
        while ((node = walker.nextNode())) {
          const parentTag = node.parentElement ? node.parentElement.tagName : '';
          if (parentTag === 'A' || parentTag === 'SCRIPT' || parentTag === 'STYLE' || parentTag === 'CODE' || parentTag === 'PRE') continue;
          if (/prnt\.sc|prntscr\.com/i.test(node.nodeValue || '')) {
            textNodes.push(node);
          }
        }
        for (const tNode of textNodes) {
          const replacedHtml = rewriteTextSegmentLightshotHtml(escapeHtml(tNode.nodeValue), attByUrl, prefix);
          if (replacedHtml !== escapeHtml(tNode.nodeValue)) {
            const span = doc.createElement('span');
            span.innerHTML = replacedHtml;
            tNode.replaceWith(...Array.from(span.childNodes));
          }
        }
      }

      return root.innerHTML;
    }

    // Node test fallback when DOMParser is absent
    let cleaned = raw
      .replace(/<\s*(script|iframe|object|embed|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s(href|src)\s*=\s*(["'])\s*javascript:[\s\S]*?\2/gi, '');

    cleaned = cleaned.replace(/<a\b([^>]*)\bhref\s*=\s*(["'])([^"']+)\2([^>]*)>([\s\S]*?)<\/a>/gi, (full, pre, quote, val, post, inner) => {
      const decodedAttr = val.replace(/&amp;/g, '&');
      const rewritten = resolveLocalAttachmentPath(decodedAttr, attById, attByName, prefix, attByUrl);
      if (!rewritten) return full;
      const anchor = `<a${pre} href=${quote}${rewritten}${quote}${post}>${inner}</a>`;
      if (isLightshotPageUrl(decodedAttr) && !/<img\b/i.test(inner)) {
        return `${anchor}<img src="${rewritten}" alt="Lightshot" loading="lazy" style="display:block;margin-top:6px;" />`;
      }
      return anchor;
    });

    cleaned = cleaned.replace(/\s(src)\s*=\s*(["'])([^"']+)\2/gi, (match, attr, quote, val) => {
      const decodedAttr = val.replace(/&amp;/g, '&');
      const rewritten = resolveLocalAttachmentPath(decodedAttr, attById, attByName, prefix, attByUrl);
      return rewritten ? ` ${attr}=${quote}${rewritten}${quote}` : match;
    });

    if (attByUrl) {
      let inAnchor = false;
      cleaned = cleaned
        .split(/(<[^>]+>)/g)
        .map((part) => {
          if (part.startsWith('<')) {
            if (/^<a\b/i.test(part)) inAnchor = true;
            else if (/^<\/a>/i.test(part)) inAnchor = false;
            return part;
          }
          if (inAnchor) return part;
          return rewriteTextSegmentLightshotHtml(part, attByUrl, prefix);
        })
        .join('');
    }
    return cleaned;
  }

  function decodeHtmlEntities(str) {
    return String(str || '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
      .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)));
  }

  /** Convert Workhub/Jira rich HTML into readable Markdown with local attachment links. */
  function htmlToMarkdown(html, attById = {}, attByName = {}, attByUrl = null) {
    if (!html) return '';
    let text = String(html)
      .replace(/<\s*(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
      .replace(/<img\b[^>]*>/gi, (tag) => {
        const srcMatch = tag.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        const altMatch = tag.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        const src = srcMatch ? (srcMatch[1] || srcMatch[2] || '').replace(/&amp;/g, '&') : '';
        if (!src) return '';
        const alt = decodeHtmlEntities(altMatch ? altMatch[1] || altMatch[2] || 'image' : 'image');
        const local = resolveLocalAttachmentPath(src, attById, attByName, './', attByUrl) || src;
        return `\n![${alt}](${local})\n`;
      })
      .replace(/<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi, (_m, h1, h2, inner) => {
        const href = (h1 || h2 || '').replace(/&amp;/g, '&');
        const label = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim() || href;
        const local = resolveLocalAttachmentPath(href, attById, attByName, './', attByUrl);
        if (local && isLightshotPageUrl(href)) {
          return `[${label}](${local})\n\n![Lightshot](${local})\n`;
        }
        return `[${label}](${local || href})`;
      })
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '\n- ')
      .replace(/<\/li>/gi, '')
      .replace(/<\/(?:p|div|h[1-6]|tr|blockquote|ul|ol)>/gi, '\n\n')
      .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, '**$1**')
      .replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, '*$1*')
      .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, '\n```\n$1\n```\n')
      .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
      .replace(/<[^>]+>/g, '');

    text = decodeHtmlEntities(text).replace(/\n{3,}/g, '\n\n').trim();
    if (attByUrl) {
      text = text.replace(
        /https?:\/\/(?:www\.)?(?:prnt\.sc|prntscr\.com)\/[a-zA-Z0-9_-]{3,20}(?:[/?#][^\s)]*)?|https?:\/\/(?:image|img\d+)\.prntscr\.com\/[^\s)]+/gi,
        (rawUrl, offset, fullStr) => {
          if (offset >= 2 && fullStr.slice(offset - 2, offset) === '](') return rawUrl;
          if (offset >= 1 && fullStr[offset - 1] === '[') return rawUrl;
          const cleanTrailing = rawUrl.replace(/[.,;:!?)]+$/, '');
          const suffix = rawUrl.slice(cleanTrailing.length);
          const clean = cleanTrailing.split('?')[0].split('#')[0];
          const matched = attByUrl[cleanTrailing] || attByUrl[clean];
          if (!matched) return rawUrl;
          const href = applyAttachmentPrefix(matched, './');
          return `[${cleanTrailing}](${href})\n\n![Lightshot](${href})${suffix}`;
        }
      );
    }
    return text;
  }

  function escapeCsvCell(val) {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  /** Collect sorted customfield_* and wh_* keys that have at least one non-empty value across issues. */
  function collectCustomFieldKeys(issues) {
    const keys = new Set();
    for (const issue of issues) {
      const fields = issue.fields || {};
      for (const [k, v] of Object.entries(fields)) {
        if (!k.startsWith('customfield_') && !k.startsWith('wh_')) continue;
        if (formatFieldValue(v) !== '') {
          keys.add(k);
        }
      }
    }
    return Array.from(keys).sort();
  }

  /** Build UTF-8 BOM CSV with Project columns + standard columns + non-empty custom fields. */
  function buildCsv(issues, fieldNames, attachmentRecordsByKey, options, origin, contextPath) {
    const base = `${(origin || '').replace(/\/+$/, '')}${contextPath || ''}`;
    const customKeys = options.includeCustomFields === false ? [] : collectCustomFieldKeys(issues);
    const customHeaders = customKeys.map((k) => {
      const label = fieldNames && fieldNames[k];
      if (!label) return k;
      return k.startsWith('wh_') ? label : `${label} (${k})`;
    });

    const headers = [
      'Project Key',
      'Project Name',
      'Key',
      'Source',
      'Summary',
      'Issue Type',
      'Status',
      'Priority',
      'Assignee',
      'Reporter',
      'Created',
      'Updated',
      'Resolution',
      'Labels',
      'Components',
      'Description',
      'Comments',
      'Attachments',
      'Issue URL',
      ...customHeaders,
    ];

    const rows = [headers.map(escapeCsvCell).join(',')];

    for (const issue of issues) {
      const f = issue.fields || {};
      const rf = issue.renderedFields || {};
      const proj = getIssueProjectInfo(issue);
      const comments = Array.isArray(issue.__fullComments) ? issue.__fullComments : [];
      const commentsText =
        options.includeComments === false
          ? ''
          : comments
              .map((c) => {
                const bodyTxt = formatFieldValue(c.body) || (c.renderedBody ? htmlToMarkdown(c.renderedBody) : '');
                return `[${formatReadableDate(c.created)}] ${formatFieldValue(c.author)}: ${bodyTxt}`;
              })
              .join('\n---\n');

      const atts = attachmentRecordsByKey[issue.key] || [];
      const attsText = atts
        .map((a) => `${a.localPath}${a.downloadStatus === 'error' ? ` [ERROR: ${a.error}]` : ''}`)
        .join('\n');

      const descText = formatFieldValue(f.description) || (rf.description ? htmlToMarkdown(rf.description) : '');
      const issueUrl = issue.__webUrl || `${base}/browse/${issue.key}`;

      const row = [
        proj.projectKey,
        proj.projectName,
        issue.key,
        issue.__source || '',
        f.summary || '',
        formatFieldValue(f.issuetype),
        formatFieldValue(f.status),
        formatFieldValue(f.priority),
        formatFieldValue(f.assignee),
        formatFieldValue(f.reporter),
        formatReadableDate(f.created),
        formatReadableDate(f.updated),
        formatFieldValue(f.resolution),
        Array.isArray(f.labels) ? f.labels.join(', ') : '',
        formatFieldValue(f.components),
        descText,
        commentsText,
        attsText,
        issueUrl,
        ...customKeys.map((k) => formatFieldValue(f[k])),
      ];

      rows.push(row.map(escapeCsvCell).join(','));
    }

    return `\uFEFF${rows.join('\r\n')}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isImageFilename(name) {
    const ext = String(name || '').split('.').pop().toLowerCase();
    return IMAGE_EXTENSIONS.has(ext);
  }

  function isImageAttachment(att) {
    if (att.mimeType && att.mimeType.startsWith('image/')) return true;
    return isImageFilename(att.filename);
  }

  /** Rewrite Jira wiki !image.png|thumbnail!, [^file], and Lightshot URLs to local Markdown links. */
  function rewriteJiraWikiToMarkdown(text, attRelByName = {}, attRelByUrl = null) {
    if (!text) return '';
    let out = String(text).replace(/!([^!\r\n|]+?)(?:\|[^!\r\n]*)?!|\[\^([^\]\r\n]+)\]/g, (full, imgName, fileName) => {
      const targetName = (imgName || fileName || '').trim();
      const matched = lookupAttachmentByName(targetName, attRelByName);
      if (!matched) return full;
      const href = `./${encodePathSegments(matched)}`;
      if (imgName && isImageFilename(targetName)) {
        return `![${targetName}](${href})`;
      }
      return `[${targetName}](${href})`;
    });

    if (attRelByUrl) {
      out = out.replace(/https?:\/\/(?:www\.)?(?:prnt\.sc|prntscr\.com)\/[a-zA-Z0-9_-]{3,20}(?:[/?#][^\s)]*)?|https?:\/\/(?:image|img\d+)\.prntscr\.com\/[^\s)]+/gi, (fullUrl) => {
        const clean = fullUrl.split('?')[0].split('#')[0];
        const matched = attRelByUrl[fullUrl] || attRelByUrl[clean];
        if (!matched) return fullUrl;
        const href = `./${encodePathSegments(matched)}`;
        return `[${fullUrl}](${href})\n\n![Lightshot](${href})`;
      });
    }
    return out;
  }

  /** Escape plain text while upgrading Jira wiki !image!, [^file], and Lightshot URLs to local HTML tags. */
  function renderPlainWithWikiFallback(text, attByName = {}, prefix = './', attByUrl = null) {
    if (!text) return '';
    const str = String(text);
    const re = /!([^!\r\n|]+?)(?:\|[^!\r\n]*)?!|\[\^([^\]\r\n]+)\]|(https?:\/\/(?:www\.)?(?:prnt\.sc|prntscr\.com)\/[a-zA-Z0-9_-]{3,20}(?:[/?#][^\s<>]*)?|https?:\/\/(?:image|img\d+)\.prntscr\.com\/[^\s<>]+)/gi;
    let out = '';
    let lastIndex = 0;
    let m;
    while ((m = re.exec(str)) !== null) {
      out += escapeHtml(str.slice(lastIndex, m.index));
      if (m[3]) {
        const url = m[3];
        const clean = url.split('?')[0].split('#')[0];
        const matchedUrl = attByUrl && (attByUrl[url] || attByUrl[clean]);
        if (matchedUrl) {
          const href = applyAttachmentPrefix(matchedUrl, prefix);
          out += `<a href="${href}" target="_blank">${escapeHtml(url)}</a><img src="${href}" alt="Lightshot" loading="lazy" style="display:block;margin-top:6px;" />`;
        } else {
          out += `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${escapeHtml(url)}</a>`;
        }
      } else {
        const targetName = (m[1] || m[2] || '').trim();
        const matched = lookupAttachmentByName(targetName, attByName);
        if (matched) {
          const href = applyAttachmentPrefix(matched, prefix);
          if (m[1] && isImageFilename(targetName)) {
            out += `<a href="${href}" target="_blank"><img src="${href}" alt="${escapeHtml(targetName)}" loading="lazy" /></a>`;
          } else {
            out += `<a href="${href}">${escapeHtml(targetName)}</a>`;
          }
        } else {
          out += escapeHtml(m[0]);
        }
      }
      lastIndex = re.lastIndex;
    }
    out += escapeHtml(str.slice(lastIndex));
    return `<div style="white-space:pre-wrap">${out}</div>`;
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  const REPORT_CSS = `
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 20px; background: #f4f5f7; color: #172b4d; }
  .top-bar { background: #fff; border: 1px solid #dfe1e6; border-radius: 6px; padding: 16px; margin-bottom: 16px; }
  .top-bar h1 { margin: 0 0 8px; font-size: 20px; }
  .jql-box { font-family: monospace; background: #f4f5f7; padding: 8px; border-radius: 4px; font-size: 12px; word-break: break-all; margin-bottom: 12px; }
  .proj-nav { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
  .proj-chip { display: inline-flex; align-items: center; gap: 6px; background: #deebff; color: #0747a6; text-decoration: none; padding: 4px 10px; border-radius: 14px; font-size: 12px; font-weight: 600; }
  .filters { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  .filters input[type="text"], .filters select { padding: 6px 10px; border: 1px solid #c1c7d0; border-radius: 4px; font-size: 13px; }
  .filters button { padding: 6px 10px; border: 1px solid #c1c7d0; background: #fff; border-radius: 4px; cursor: pointer; }
  .issue-card { background: #fff; border: 1px solid #dfe1e6; border-radius: 6px; margin-bottom: 10px; }
  .issue-hdr { padding: 12px 16px; cursor: pointer; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; list-style: none; }
  .key-badge { font-weight: 700; color: #0052cc; }
  .summary-txt { font-weight: 600; flex: 1; min-width: 240px; }
  .pill { background: #ebecf0; padding: 2px 8px; border-radius: 12px; font-size: 12px; }
  .proj-pill { background: #eae6ff; color: #403294; font-weight: 600; }
  .status-pill { background: #deebff; color: #0747a6; font-weight: 600; }
  .issue-body { padding: 0 16px 16px; border-top: 1px solid #ebecf0; }
  .meta-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 6px 14px; padding: 12px 0; font-size: 13px; }
  .lbl { font-weight: 600; color: #5e6c84; }
  .desc-box { background: #fafbfc; border: 1px solid #ebecf0; border-radius: 4px; padding: 10px; overflow-x: auto; }
  .desc-box img, .comment-body img { max-width: 100%; height: auto; border: 1px solid #dfe1e6; border-radius: 4px; cursor: zoom-in; }
  .att-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 10px; }
  .att-card { border: 1px solid #dfe1e6; border-radius: 4px; padding: 8px; background: #fafbfc; font-size: 12px; }
  .att-card img { width: 100%; max-height: 140px; object-fit: contain; display: block; margin-bottom: 6px; cursor: zoom-in; background: #fff; }
  .att-meta { display: flex; flex-direction: column; gap: 3px; word-break: break-all; }
  .att-sub { display: flex; justify-content: space-between; align-items: center; color: #5e6c84; font-size: 11px; }
  .img-hint { display: none; color: #bf2600; font-size: 11px; background: #ffebe6; padding: 4px; border-radius: 3px; margin-bottom: 4px; }
  .lb-overlay { position: fixed; inset: 0; background: rgba(9, 30, 66, 0.86); z-index: 99999; display: none; align-items: center; justify-content: center; flex-direction: column; padding: 24px; }
  .lb-overlay.open { display: flex; }
  .lb-overlay img { max-width: 92vw; max-height: 82vh; object-fit: contain; border-radius: 4px; background: #fff; box-shadow: 0 8px 32px rgba(0,0,0,0.45); }
  .lb-bar { margin-top: 12px; display: flex; gap: 12px; align-items: center; color: #fff; font-size: 13px; }
  .lb-bar a, .lb-bar button { color: #fff; background: rgba(255,255,255,0.16); border: 1px solid rgba(255,255,255,0.35); border-radius: 4px; padding: 5px 12px; text-decoration: none; cursor: pointer; font-size: 12px; }
  .err-tag { color: #bf2600; font-weight: 600; }
  .comment { border: 1px solid #ebecf0; border-radius: 4px; padding: 10px; margin-bottom: 8px; background: #fff; }
  .comment-hdr { display: flex; justify-content: space-between; font-size: 12px; color: #5e6c84; margin-bottom: 6px; border-bottom: 1px solid #f4f5f7; padding-bottom: 4px; }
  .err-section { background: #fff; border: 1px solid #ffbdad; border-radius: 6px; padding: 16px; margin-top: 16px; }
  .back-links { display: flex; gap: 16px; margin-bottom: 10px; }
  .back-link { color: #0052cc; text-decoration: none; font-weight: 600; font-size: 13px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { border: 1px solid #dfe1e6; padding: 6px 8px; text-align: left; }
`;

  function computePathMode(mode, issue, groupByProject) {
    if (mode === 'issue') return { attMapMode: 'rel', prefix: './', issuePrefix: './' };
    if (mode === 'project') return { attMapMode: 'rel', prefix: `./${encodeURIComponent(issue.key)}/`, issuePrefix: `./${encodeURIComponent(issue.key)}/` };
    const baseDir = getIssueBaseDir(issue, groupByProject);
    return { attMapMode: 'root', prefix: './', issuePrefix: `./${encodePathSegments(baseDir)}/` };
  }

  function renderIssueBodyHtml(issue, fieldNames, customKeys, attachmentData, options, base, mode) {
    const f = issue.fields || {};
    const rf = issue.renderedFields || {};
    const proj = getIssueProjectInfo(issue);
    const groupByProject = options.groupByProject !== false;
    const { attMapMode, prefix, issuePrefix } = computePathMode(mode, issue, groupByProject);

    const priority = formatFieldValue(f.priority);
    const issueType = formatFieldValue(f.issuetype);
    const reporter = formatFieldValue(f.reporter);
    const attById = ((attMapMode === 'rel' ? attachmentData.attRelByIdByKey : attachmentData.attPathByIdByKey) || {})[issue.key] || {};
    const attByName = ((attMapMode === 'rel' ? attachmentData.attRelByNameByKey : attachmentData.attPathByNameByKey) || {})[issue.key] || {};
    const attByUrl = ((attMapMode === 'rel' ? attachmentData.attRelByUrlByKey : attachmentData.attPathByUrlByKey) || {})[issue.key] || {};
    const atts = (attachmentData.attachmentRecordsByKey && attachmentData.attachmentRecordsByKey[issue.key]) || [];
    const comments = Array.isArray(issue.__fullComments) ? issue.__fullComments : [];

    const rawDesc = rf.description || '';
    const descHtml = rawDesc
      ? sanitizeAndRewriteHtml(rawDesc, attById, attByName, prefix, attByUrl)
      : f.description
      ? renderPlainWithWikiFallback(f.description, attByName, prefix, attByUrl)
      : '<em>Không có mô tả</em>';

    const customRows = customKeys
      .map((k) => {
        const val = formatFieldValue(f[k]);
        if (!val) return '';
        const label = (fieldNames && fieldNames[k]) || k;
        return `<div><span class="lbl">${escapeHtml(label)}:</span> ${escapeHtml(val)}</div>`;
      })
      .filter(Boolean)
      .join('');

    const attHtml = atts.length
      ? `<div class="att-grid">${atts
          .map((a) => {
            const rawRel = attMapMode === 'rel' ? (a.relativeToIssuePath || `attachments/${a.uniqueName}`) : a.localPath;
            const href = applyAttachmentPrefix(rawRel, attMapMode === 'rel' ? prefix : './');
            const statusTag = a.downloadStatus === 'error' ? `<div class="err-tag">Lỗi: ${escapeHtml(a.error)}</div>` : '';
            const isImg = a.downloadStatus === 'ok' && isImageAttachment(a);
            const preview = isImg
              ? `<a href="${href}" target="_blank" class="lb-trigger"><img src="${href}" alt="${escapeHtml(a.filename)}" loading="lazy" onerror="this.style.display='none';if(this.parentElement&&this.parentElement.nextElementSibling)this.parentElement.nextElementSibling.style.display='block';" /></a><div class="img-hint">Không load được ảnh — hãy giải nén (Extract All) file ZIP trước khi mở HTML.</div>`
              : '';
            const primaryLink = `<a href="${href}" target="_blank"${isImg ? ' class="lb-trigger"' : ''}>${escapeHtml(a.filename)}</a>`;
            const dlLink = a.downloadStatus === 'ok' ? `<a href="${href}" download="${escapeHtml(a.uniqueName)}">Tải về</a>` : '';
            return `<div class="att-card">${preview}<div class="att-meta">${primaryLink}<div class="att-sub"><span>${formatBytes(a.size)}</span>${dlLink}</div>${statusTag}</div></div>`;
          })
          .join('')}</div>`
      : '<em>Không có đính kèm</em>';

    const commentsHtml =
      options.includeComments === false
        ? '<em>Đã bỏ qua comment theo tùy chọn</em>'
        : comments.length
        ? comments
            .map((c) => {
              const bodySafe = c.renderedBody
                ? sanitizeAndRewriteHtml(c.renderedBody, attById, attByName, prefix, attByUrl)
                : c.body
                ? renderPlainWithWikiFallback(c.body, attByName, prefix, attByUrl)
                : '';
              return `<div class="comment"><div class="comment-hdr"><strong>${escapeHtml(formatFieldValue(c.author) || 'Unknown')}</strong><span>${escapeHtml(formatReadableDate(c.created))}</span></div><div class="comment-body">${bodySafe}</div></div>`;
            })
            .join('')
        : '<em>Không có comment</em>';

    const perIssueLinks =
      mode !== 'issue' && options.includePerIssueFiles !== false
        ? `<div><span class="lbl">File riêng:</span> <a href="${issuePrefix}issue.html">Trang riêng</a> · <a href="${issuePrefix}issue.md">Markdown</a></div>`
        : '';

    const webUrl = issue.__webUrl || `${base}/browse/${issue.key}`;

    return `<div class="issue-body">
    <div class="meta-grid">
      <div><span class="lbl">Project:</span> ${escapeHtml(proj.projectName)} (${escapeHtml(proj.projectKey)})</div>
      ${issue.__source ? `<div><span class="lbl">Source:</span> ${escapeHtml(issue.__source)}</div>` : ''}
      <div><span class="lbl">Type:</span> ${escapeHtml(issueType)}</div>
      <div><span class="lbl">Priority:</span> ${escapeHtml(priority)}</div>
      <div><span class="lbl">Reporter:</span> ${escapeHtml(reporter)}</div>
      <div><span class="lbl">Created:</span> ${escapeHtml(formatReadableDate(f.created))}</div>
      <div><span class="lbl">Updated:</span> ${escapeHtml(formatReadableDate(f.updated))}</div>
      <div><span class="lbl">Link gốc:</span> <a href="${escapeHtml(webUrl)}" target="_blank" rel="noreferrer">${escapeHtml(issue.key)}</a></div>
      ${perIssueLinks}
      ${customRows}
    </div>
    <h4>Mô tả</h4>
    <div class="desc-box">${descHtml}</div>
    <h4>Đính kèm (${atts.length})</h4>
    ${attHtml}
    <h4>Comments (${comments.length})</h4>
    <div class="comments-list">${commentsHtml}</div>
  </div>`;
  }

  const LIGHTBOX_HTML_AND_JS = `
<div id="lbOverlay" class="lb-overlay" role="dialog" aria-modal="true">
  <img id="lbImg" src="" alt="" />
  <div class="lb-bar">
    <span id="lbCaption"></span>
    <a id="lbOpenTab" href="#" target="_blank">Mở tab mới</a>
    <button id="lbClose" type="button">Đóng (Esc)</button>
  </div>
</div>
<script>
(function() {
  var ov = document.getElementById('lbOverlay'), lbImg = document.getElementById('lbImg');
  var lbCap = document.getElementById('lbCaption'), lbOpen = document.getElementById('lbOpenTab');
  function openLb(src, alt) {
    lbImg.src = src; lbCap.textContent = alt || ''; lbOpen.href = src; ov.classList.add('open');
  }
  function closeLb() { ov.classList.remove('open'); lbImg.src = ''; }
  document.addEventListener('click', function(e) {
    var img = e.target.closest ? e.target.closest('.att-card img, .desc-box img, .comment-body img') : null;
    if (img) { e.preventDefault(); openLb(img.getAttribute('src'), img.getAttribute('alt') || ''); return; }
    var trig = e.target.closest ? e.target.closest('a.lb-trigger') : null;
    if (trig) { e.preventDefault(); openLb(trig.getAttribute('href'), trig.textContent || ''); }
  });
  ov.addEventListener('click', function(e) { if (e.target === ov) closeLb(); });
  document.getElementById('lbClose').addEventListener('click', closeLb);
  document.addEventListener('keydown', function(e) { if (e.key === 'Escape') closeLb(); });
})();
</script>`;

  /** Build standalone offline HTML page for a single issue. */
  function buildSingleIssueHtml(issue, fieldNames, customKeys, attachmentData, options, meta, origin, contextPath) {
    const base = `${(origin || '').replace(/\/+$/, '')}${contextPath || ''}`;
    const f = issue.fields || {};
    const proj = getIssueProjectInfo(issue);
    const status = formatFieldValue(f.status);
    const assignee = formatFieldValue(f.assignee) || 'Unassigned';
    const atts = (attachmentData.attachmentRecordsByKey && attachmentData.attachmentRecordsByKey[issue.key]) || [];
    const comments = Array.isArray(issue.__fullComments) ? issue.__fullComments : [];
    const groupByProject = options.groupByProject !== false;

    const backLinks = [];
    if (options.includeHtml !== false) {
      if (groupByProject) {
        backLinks.push(`<a class="back-link" href="../index.html">&larr; Dự án ${escapeHtml(proj.projectKey)}</a>`);
      }
      backLinks.push(`<a class="back-link" href="../../index.html">&larr; Tất cả dự án</a>`);
    }

    const bodyHtml = renderIssueBodyHtml(issue, fieldNames, customKeys, attachmentData, options, base, 'issue');

    return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(issue.key)} — ${escapeHtml(f.summary || '')}</title>
<style>${REPORT_CSS}</style>
</head>
<body>
${backLinks.length ? `<div class="back-links">${backLinks.join('')}</div>` : ''}
<div class="top-bar">
  <div class="issue-hdr" style="padding:0">
    <span class="pill proj-pill">${escapeHtml(proj.projectKey)}</span>
    <span class="key-badge">${escapeHtml(issue.key)}</span>
    <span class="summary-txt">${escapeHtml(f.summary || '')}</span>
    <span class="pill status-pill">${escapeHtml(status)}</span>
    <span class="pill">${escapeHtml(assignee)}</span>
    <span class="pill">${atts.length} files · ${comments.length} cmt</span>
  </div>
  <div style="font-size:12px;color:#5e6c84;margin-top:8px;">Exported: ${escapeHtml((meta && meta.exportedAt) || '')}</div>
</div>
<div class="issue-card">${bodyHtml}</div>
${LIGHTBOX_HTML_AND_JS}
</body>
</html>`;
  }

  /** Build clean Markdown file for a single issue (supporting HTML and Jira wiki inline images). */
  function buildSingleIssueMarkdown(issue, fieldNames, customKeys, attachmentData, options, origin, contextPath) {
    const base = `${(origin || '').replace(/\/+$/, '')}${contextPath || ''}`;
    const f = issue.fields || {};
    const rf = issue.renderedFields || {};
    const proj = getIssueProjectInfo(issue);
    const atts = (attachmentData.attachmentRecordsByKey && attachmentData.attachmentRecordsByKey[issue.key]) || [];
    const comments = Array.isArray(issue.__fullComments) ? issue.__fullComments : [];
    const attRelById = (attachmentData.attRelByIdByKey && attachmentData.attRelByIdByKey[issue.key]) || {};
    const attRelByName = (attachmentData.attRelByNameByKey && attachmentData.attRelByNameByKey[issue.key]) || {};
    const attRelByUrl = (attachmentData.attRelByUrlByKey && attachmentData.attRelByUrlByKey[issue.key]) || {};
    const webUrl = issue.__webUrl || `${base}/browse/${issue.key}`;

    const lines = [
      `# ${issue.key}: ${f.summary || ''}`,
      '',
      `- **Project**: ${proj.projectName} (${proj.projectKey})`,
      `- **Issue URL**: ${webUrl}`,
      `- **Issue Type**: ${formatFieldValue(f.issuetype)}`,
      `- **Status**: ${formatFieldValue(f.status)}`,
      `- **Priority**: ${formatFieldValue(f.priority)}`,
      `- **Assignee**: ${formatFieldValue(f.assignee) || 'Unassigned'}`,
      `- **Reporter**: ${formatFieldValue(f.reporter)}`,
      `- **Created**: ${formatReadableDate(f.created)}`,
      `- **Updated**: ${formatReadableDate(f.updated)}`,
      `- **Resolution**: ${formatFieldValue(f.resolution)}`,
      `- **Labels**: ${Array.isArray(f.labels) ? f.labels.join(', ') : ''}`,
      `- **Components**: ${formatFieldValue(f.components)}`,
    ];

    for (const k of customKeys) {
      const val = formatFieldValue(f[k]);
      if (val !== '') {
        const label = (fieldNames && fieldNames[k]) || k;
        lines.push(`- **${k.startsWith('wh_') ? label : `${label} (${k})`}**: ${val}`);
      }
    }

    const descMd = rf.description
      ? htmlToMarkdown(rf.description, attRelById, attRelByName, attRelByUrl)
      : rewriteJiraWikiToMarkdown(formatFieldValue(f.description), attRelByName, attRelByUrl);

    lines.push('', '## Mô tả', '', descMd || '_Không có mô tả_', '', `## Đính kèm (${atts.length})`, '');
    if (atts.length === 0) {
      lines.push('_Không có đính kèm_');
    } else {
      for (const a of atts) {
        const rel = `./${encodePathSegments(a.relativeToIssuePath || `attachments/${a.uniqueName}`)}`;
        const errNote = a.downloadStatus === 'error' ? ` — **ERROR: ${a.error}**` : '';
        if (a.downloadStatus === 'ok' && isImageAttachment(a)) {
          lines.push(`- [${a.filename}](${rel}) (${formatBytes(a.size)})`, '', `  ![${a.filename}](${rel})`);
        } else {
          lines.push(`- [${a.filename}](${rel}) (${formatBytes(a.size)})${errNote}`);
        }
      }
    }

    lines.push('', `## Comments (${comments.length})`, '');
    if (options.includeComments === false) {
      lines.push('_Đã bỏ qua comment theo tùy chọn_');
    } else if (comments.length === 0) {
      lines.push('_Không có comment_');
    } else {
      for (const c of comments) {
        const cBody = c.renderedBody
          ? htmlToMarkdown(c.renderedBody, attRelById, attRelByName, attRelByUrl)
          : rewriteJiraWikiToMarkdown(formatFieldValue(c.body), attRelByName, attRelByUrl);
        lines.push(`### ${formatFieldValue(c.author) || 'Unknown'} — ${formatReadableDate(c.created)}`, '', cBody || '', '');
      }
    }

    return lines.join('\n');
  }

  /** Build self-contained offline HTML report (root or per-project scope). */
  function buildHtmlReport(issues, fieldNames, attachmentData, options, meta, origin, contextPath, reportScope = {}) {
    const base = `${(origin || '').replace(/\/+$/, '')}${contextPath || ''}`;
    const customKeys = options.includeCustomFields === false ? [] : collectCustomFieldKeys(issues);
    const statuses = Array.from(new Set(issues.map((i) => formatFieldValue(i.fields && i.fields.status)).filter(Boolean))).sort();
    const isProjectScope = reportScope.scope === 'project';
    const mode = isProjectScope ? 'project' : 'root';
    const groupByProject = options.groupByProject !== false;

    const projectMap = new Map();
    for (const issue of issues) {
      const proj = getIssueProjectInfo(issue);
      const entry = projectMap.get(proj.projectKey) || { ...proj, count: 0 };
      entry.count++;
      projectMap.set(proj.projectKey, entry);
    }
    const projects = Array.from(projectMap.values()).sort((a, b) => a.projectKey.localeCompare(b.projectKey));

    const cardsHtml = issues
      .map((issue) => {
        const f = issue.fields || {};
        const proj = getIssueProjectInfo(issue);
        const status = formatFieldValue(f.status);
        const assignee = formatFieldValue(f.assignee) || 'Unassigned';
        const atts = (attachmentData.attachmentRecordsByKey && attachmentData.attachmentRecordsByKey[issue.key]) || [];
        const comments = Array.isArray(issue.__fullComments) ? issue.__fullComments : [];
        const bodyHtml = renderIssueBodyHtml(issue, fieldNames, customKeys, attachmentData, options, base, mode);

        return `<details class="issue-card" open data-key="${escapeHtml(issue.key)}" data-project="${escapeHtml(proj.projectKey)}" data-status="${escapeHtml(status)}" data-has-att="${atts.length > 0 ? '1' : '0'}" data-search="${escapeHtml(`${proj.projectKey} ${issue.key} ${f.summary || ''} ${assignee} ${status}`.toLowerCase())}">
  <summary class="issue-hdr">
    <span class="pill proj-pill">${escapeHtml(proj.projectKey)}</span>
    <span class="key-badge">${escapeHtml(issue.key)}</span>
    <span class="summary-txt">${escapeHtml(f.summary || '')}</span>
    <span class="pill status-pill">${escapeHtml(status)}</span>
    <span class="pill">${escapeHtml(assignee)}</span>
    <span class="pill">${atts.length} files · ${comments.length} cmt</span>
  </summary>
  ${bodyHtml}
</details>`;
      })
      .join('\n');

    const issueKeysSet = new Set(issues.map((i) => i.key));
    const scopedErrors = (attachmentData.errors || []).filter((e) => !isProjectScope || issueKeysSet.has(e.issueKey));
    const errorsHtml =
      scopedErrors.length > 0
        ? `<section class="err-section"><h3>Đính kèm tải lỗi (${scopedErrors.length})</h3><table><thead><tr><th>Issue</th><th>File</th><th>Lý do</th></tr></thead><tbody>${scopedErrors
            .map((e) => `<tr><td>${escapeHtml(e.issueKey)}</td><td>${escapeHtml(e.filename)}</td><td>${escapeHtml(e.reason)}</td></tr>`)
            .join('')}</tbody></table></section>`
        : '';

    const projNavHtml =
      !isProjectScope && groupByProject && projects.length > 1
        ? `<div class="proj-nav">${projects
            .map((p) => `<a class="proj-chip" href="./projects/${encodeURIComponent(p.projectFolder)}/index.html">${escapeHtml(p.projectKey)} (${p.count})</a>`)
            .join('')}</div>`
        : '';

    const projFilterHtml =
      !isProjectScope && projects.length > 1
        ? `<select id="proj"><option value="">Tất cả dự án</option>${projects
            .map((p) => `<option value="${escapeHtml(p.projectKey)}">${escapeHtml(p.projectKey)} — ${escapeHtml(p.projectName)}</option>`)
            .join('')}</select>`
        : '';

    const backToRootHtml = isProjectScope ? `<div class="back-links"><a class="back-link" href="../../index.html">&larr; Tất cả dự án</a></div>` : '';
    const titleText = isProjectScope
      ? `Dự án ${reportScope.projectInfo.projectKey} (${issues.length} issues)`
      : `Jira / Workhub Export (${issues.length} issues)`;

    return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(titleText)}</title>
<style>${REPORT_CSS}</style>
</head>
<body>
${backToRootHtml}
<div class="top-bar">
  <h1>${escapeHtml(titleText)}</h1>
  <div class="jql-box"><strong>Source:</strong> ${escapeHtml(meta.querySummary || meta.jql || '')} | <strong>Exported:</strong> ${escapeHtml(meta.exportedAt)} | <strong>Attachments OK:</strong> ${attachmentData.okCount}${attachmentData.skippedCount ? ` (bỏ qua ${attachmentData.skippedCount} đã có)` : ''}, <strong>Failed:</strong> ${attachmentData.failCount}${Array.isArray(meta.warnings) && meta.warnings.length ? ` | <strong>Cảnh báo:</strong> ${escapeHtml(meta.warnings.join('; '))}` : ''}</div>
  ${projNavHtml}
  <div class="filters">
    <input id="q" type="text" placeholder="Tìm key, summary, assignee..." />
    ${projFilterHtml}
    <select id="st"><option value="">Tất cả status</option>${statuses.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('')}</select>
    <label><input id="attOnly" type="checkbox" /> Chỉ issue có đính kèm</label>
    <button id="expandAll" type="button">Mở tất cả</button>
    <button id="collapseAll" type="button">Thu gọn tất cả</button>
  </div>
</div>
<main id="list">${cardsHtml}</main>
${errorsHtml}
<script>
(function() {
  var q = document.getElementById('q'), proj = document.getElementById('proj'), st = document.getElementById('st'), attOnly = document.getElementById('attOnly');
  var cards = Array.prototype.slice.call(document.querySelectorAll('.issue-card'));
  function applyFilter() {
    var kw = q.value.trim().toLowerCase(), p = proj ? proj.value : '', s = st.value, onlyAtt = attOnly.checked;
    cards.forEach(function(c) {
      var ok = (!kw || c.dataset.search.indexOf(kw) !== -1) && (!p || c.dataset.project === p) && (!s || c.dataset.status === s) && (!onlyAtt || c.dataset.hasAtt === '1');
      c.style.display = ok ? '' : 'none';
    });
  }
  q.addEventListener('input', applyFilter);
  if (proj) proj.addEventListener('change', applyFilter);
  st.addEventListener('change', applyFilter);
  attOnly.addEventListener('change', applyFilter);
  document.getElementById('expandAll').addEventListener('click', function() { cards.forEach(function(c) { c.open = true; }); });
  document.getElementById('collapseAll').addEventListener('click', function() { cards.forEach(function(c) { c.open = false; }); });
})();
</script>
${LIGHTBOX_HTML_AND_JS}
</body>
</html>`;
  }

  /** Build normalized issue object for root and per-issue JSON exports. */
  function buildIssueObject(issue, fieldNames, customKeys, attachmentRecordsByKey, base) {
    const f = issue.fields || {};
    const proj = getIssueProjectInfo(issue);
    const customFields = {};
    for (const k of customKeys) {
      const val = formatFieldValue(f[k]);
      if (val !== '') {
        const label = fieldNames && fieldNames[k];
        customFields[label ? (k.startsWith('wh_') ? label : `${label} (${k})`) : k] = val;
      }
    }
    const comments = Array.isArray(issue.__fullComments) ? issue.__fullComments : [];
    return {
      projectKey: proj.projectKey,
      projectName: proj.projectName,
      key: issue.key,
      source: issue.__source || '',
      issueUrl: issue.__webUrl || `${base}/browse/${issue.key}`,
      summary: f.summary || '',
      issueType: formatFieldValue(f.issuetype),
      status: formatFieldValue(f.status),
      priority: formatFieldValue(f.priority),
      assignee: formatFieldValue(f.assignee),
      reporter: formatFieldValue(f.reporter),
      created: formatReadableDate(f.created),
      updated: formatReadableDate(f.updated),
      resolution: formatFieldValue(f.resolution),
      labels: Array.isArray(f.labels) ? f.labels : [],
      components: formatFieldValue(f.components),
      description: formatFieldValue(f.description) || (issue.renderedFields && issue.renderedFields.description ? htmlToMarkdown(issue.renderedFields.description) : ''),
      customFields,
      comments: comments.map((c) => ({
        id: c.id,
        author: formatFieldValue(c.author),
        created: formatReadableDate(c.created),
        createdRaw: c.created || '',
        updated: formatReadableDate(c.updated),
        body: formatFieldValue(c.body) || (c.renderedBody ? htmlToMarkdown(c.renderedBody) : ''),
      })),
      attachments: (attachmentRecordsByKey && attachmentRecordsByKey[issue.key]) || [],
    };
  }

  /** Build structured JSON export with meta, errors, customFields, comments, and local attachment mapping. */
  function buildJsonExport(issues, fieldNames, attachmentData, meta, origin, contextPath) {
    const base = `${(origin || '').replace(/\/+$/, '')}${contextPath || ''}`;
    const customKeys = collectCustomFieldKeys(issues);

    const payload = {
      meta,
      errors: attachmentData.errors || [],
      issues: issues.map((issue) => buildIssueObject(issue, fieldNames, customKeys, attachmentData.attachmentRecordsByKey, base)),
    };

    return JSON.stringify(payload, null, 2);
  }

  function formatTimestamp(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  }

  function triggerBrowserDownload(blob, filename) {
    if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function createProgressReporter(onProgress, phaseWeights) {
    if (typeof onProgress !== 'function') return null;

    const order = ['search', 'comments', 'attachments', 'zip'];
    const totalWeight = order.reduce((sum, p) => sum + Math.max(0, Number(phaseWeights[p] || 0)), 0) || 100;
    let maxOverall = 0;

    return (info = {}) => {
      const phase = info.phase || 'search';
      if (phase === 'done') {
        maxOverall = 100;
        onProgress(Object.assign({}, info, { phasePercent: 100, overallPercent: 100 }));
        return;
      }

      const idx = order.indexOf(phase);
      let completedWeight = 0;
      for (let i = 0; i < idx; i++) {
        completedWeight += Math.max(0, Number(phaseWeights[order[i]] || 0));
      }
      const curWeight = idx >= 0 ? Math.max(0, Number(phaseWeights[phase] || 0)) : 0;

      let phasePercent = typeof info.phasePercent === 'number' ? info.phasePercent : null;
      if (phasePercent === null && typeof info.phaseDone === 'number' && typeof info.phaseTotal === 'number') {
        phasePercent = info.phaseTotal > 0 ? Math.min(100, (info.phaseDone / info.phaseTotal) * 100) : 100;
      } else if (phasePercent === null) {
        phasePercent = 0;
      }

      const rawOverall = ((completedWeight + (curWeight * phasePercent) / 100) / totalWeight) * 100;
      const bounded = Math.min(99.9, Math.max(maxOverall, rawOverall));
      maxOverall = bounded;

      onProgress(
        Object.assign({}, info, {
          phasePercent: Math.round(phasePercent * 10) / 10,
          overallPercent: Math.round(bounded * 10) / 10,
        })
      );
    };
  }

  /** Orchestrate full Jira/Workhub/Combined export into ZIP or direct local directory. */
  async function runExport(options = {}, onProgress, signal) {
    const win = options.windowObj || (typeof window !== 'undefined' ? window : null);
    const doc = options.documentObj || (typeof document !== 'undefined' ? document : null);
    const platform = options.platform && options.platform !== 'auto' ? options.platform : detectPlatform(win);
    const origin = options.origin || (win && win.location ? win.location.origin : '');
    const contextPath = options.contextPath !== undefined ? options.contextPath : (doc ? getContextPath(doc) : '');
    const baseUrl = `${origin.replace(/\/+$/, '')}${contextPath}`;
    const customFetch = options.fetchFn;
    const groupByProject = options.groupByProject !== false;
    const concurrency = options.concurrency || 32;

    const hasCommentsPhase = platform === 'workhub' || platform === 'both' || options.includeComments !== false;
    const hasAttPhase = options.includeAttachments !== false;
    const reportProgress = createProgressReporter(onProgress, {
      search: 10,
      comments: hasCommentsPhase ? 35 : 0,
      attachments: hasAttPhase ? 45 : 0,
      zip: 10,
    });

    const outputSink = options.directoryHandle
      ? createDirectorySink(options.directoryHandle)
      : createZipSink(getZipWriterClass(options.zipWriterClass));

    let issues = [];
    let fieldNames = {};
    let total = 0;
    let totalComments = 0;
    let querySummary = '';
    let workhubApiBase = DEFAULT_WORKHUB_API;
    let workhubAuthHeaders = {};
    const warnings = [];

    if (platform === 'workhub' || platform === 'both') {
      const whState = options.workhubState || {};
      workhubApiBase = (whState.apiOrigin || options.workhubApiBase || DEFAULT_WORKHUB_API).replace(/\/+$/, '');
      workhubAuthHeaders = Object.assign({}, whState.authHeaders || {});
      if (!workhubAuthHeaders.authorization) {
        const fallbackJwt = findFallbackJwtToken(win);
        if (fallbackJwt) workhubAuthHeaders.authorization = `Bearer ${fallbackJwt}`;
      }
      const filterBody = whState.filterBody || options.workhubFilterBody || buildFallbackWorkhubFilterBody(win);
      querySummary = (win && win.location && win.location.search) || JSON.stringify(filterBody);

      if (reportProgress) {
        reportProgress({
          phase: 'search',
          phaseLabel: 'Truy vấn Workhub',
          currentPath: formatUrlForDisplay(whState.filterUrl || `${workhubApiBase}/api/v1/vtit-workhub/issue-search/filter`),
          message: 'Đang truy vấn danh sách issue từ Workhub...',
        });
      }
      const searchRes = await fetchWorkhubAllIssues(
        workhubApiBase,
        whState.filterUrl,
        filterBody,
        workhubAuthHeaders,
        reportProgress,
        signal,
        customFetch,
        whState.filterResponseMeta,
        concurrency
      );
      total = searchRes.total;

      const detailRes = await fetchWorkhubIssueDetailsAndComments(
        workhubApiBase,
        searchRes.issues,
        workhubAuthHeaders,
        options,
        reportProgress,
        signal,
        customFetch,
        origin || DEFAULT_WORKHUB_WEB
      );
      issues = detailRes.issues;
      fieldNames = detailRes.fieldNames;
      totalComments = detailRes.totalComments;
      if (detailRes.warnings && detailRes.warnings.length) {
        warnings.push(...detailRes.warnings);
      }

      if (platform === 'both') {
        const jiraBaseUrl = (options.jiraBaseUrl || 'https://jira.viettelsoftware.com').replace(/\/+$/, '');
        const jiraFetch = options.fetchExternalViaBackground || customFetch;
        const explicitJql = normalizeJqlInput(options.jql);
        const jiraByKey = new Map();
        const jiraFieldNames = {};

        if (explicitJql) {
          try {
            if (reportProgress) {
              reportProgress({
                phase: 'search',
                phaseLabel: 'Truy vấn Jira cũ',
                currentPath: '/rest/api/2/search',
                message: 'Đang truy vấn thêm issue từ Jira Server...',
              });
            }
            const jRes = await fetchAllIssues(jiraBaseUrl, explicitJql, reportProgress, signal, jiraFetch);
            Object.assign(jiraFieldNames, jRes.fieldNames || {});
            for (const ji of jRes.issues || []) {
              if (ji && ji.key) jiraByKey.set(canonicalIssueKey(ji.key), ji);
            }
            querySummary = `${querySummary} + JQL(${explicitJql})`;
          } catch (jqlErr) {
            if (jqlErr && jqlErr.name === 'AbortError') throw jqlErr;
            warnings.push(`Jira Server (JQL): ${(jqlErr && jqlErr.message) || String(jqlErr)}`);
          }
        }

        // Backfill any Workhub issues not already returned by explicitJql so every migrated issue matches its Jira source
        const unmatchedWhKeys = issues.map((i) => i.key).filter((k) => k && !jiraByKey.has(canonicalIssueKey(k)));
        if (unmatchedWhKeys.length > 0) {
          try {
            const kRes = await fetchJiraIssuesByKeys(jiraBaseUrl, unmatchedWhKeys, reportProgress, signal, jiraFetch, concurrency);
            Object.assign(jiraFieldNames, kRes.fieldNames || {});
            for (const ji of kRes.issues || []) {
              if (ji && ji.key) {
                const canon = canonicalIssueKey(ji.key);
                if (!jiraByKey.has(canon)) jiraByKey.set(canon, ji);
              }
            }
            if (kRes.warnings && kRes.warnings.length) warnings.push(...kRes.warnings);
          } catch (keyErr) {
            if (keyErr && keyErr.name === 'AbortError') throw keyErr;
            warnings.push(`Jira Server: ${(keyErr && keyErr.message) || String(keyErr)}`);
          }
        }

        const jiraIssues = Array.from(jiraByKey.values());
        if (jiraIssues.length > 0) {
          try {
            if (options.includeComments !== false) {
              await ensureAllComments(jiraBaseUrl, jiraIssues, reportProgress, signal, jiraFetch, concurrency, warnings);
            } else {
              jiraIssues.forEach((i) => {
                i.__fullComments = [];
              });
            }
            const mergedRes = mergeWorkhubAndJiraIssues(issues, jiraIssues, fieldNames, jiraFieldNames);
            issues = mergedRes.issues;
            fieldNames = mergedRes.fieldNames;
            total = Math.max(total, issues.length);
            totalComments = issues.reduce((sum, i) => sum + (Array.isArray(i.__fullComments) ? i.__fullComments.length : 0), 0);
          } catch (mergeErr) {
            if (mergeErr && mergeErr.name === 'AbortError') throw mergeErr;
            warnings.push(`Jira Server: ${(mergeErr && mergeErr.message) || String(mergeErr)}`);
          }
        }
      } else {
        issues.forEach((i) => {
          i.__source = 'workhub';
        });
      }
    } else {
      const jql = normalizeJqlInput(options.jql);
      if (!jql) {
        throw new Error('Không có JQL để export. Hãy nhập hoặc kiểm tra JQL.');
      }
      querySummary = jql;

      if (reportProgress) {
        reportProgress({
          phase: 'search',
          phaseLabel: 'Truy vấn Jira',
          currentPath: '/rest/api/2/search',
          message: 'Đang truy vấn danh sách issue từ Jira...',
        });
      }
      const searchRes = await fetchAllIssues(baseUrl, jql, reportProgress, signal, customFetch);
      issues = searchRes.issues;
      fieldNames = searchRes.fieldNames;
      total = searchRes.total;
      issues.forEach((i) => {
        i.__source = 'jira';
      });

      if (options.includeComments !== false) {
        totalComments = await ensureAllComments(baseUrl, issues, reportProgress, signal, customFetch, concurrency, warnings);
      } else {
        issues.forEach((i) => {
          i.__fullComments = [];
        });
      }
    }

    let attachmentData = {
      attachmentRecordsByKey: {},
      attPathByIdByKey: {},
      attPathByNameByKey: {},
      attPathByUrlByKey: {},
      attRelByIdByKey: {},
      attRelByNameByKey: {},
      attRelByUrlByKey: {},
      okCount: 0,
      skippedCount: 0,
      failCount: 0,
      bytesDownloaded: 0,
      errors: [],
    };
    if (options.includeAttachments !== false) {
      attachmentData = await downloadAllAttachments(
        origin,
        issues,
        outputSink,
        Object.assign({}, options, { groupByProject, workhubApiBase, workhubAuthHeaders }),
        reportProgress,
        signal,
        customFetch
      );
    }

    const projectBuckets = new Map();
    for (const issue of issues) {
      const info = getIssueProjectInfo(issue);
      const bucket = projectBuckets.get(info.projectFolder) || { info, issues: [] };
      bucket.issues.push(issue);
      projectBuckets.set(info.projectFolder, bucket);
    }

    const exportedAt = new Date();
    const meta = {
      platform,
      jql: platform === 'jira' ? querySummary : String(options.jql || ''),
      querySummary,
      exportedAt: exportedAt.toISOString(),
      totalIssues: total,
      exportedIssues: issues.length,
      totalComments,
      attachmentsOk: attachmentData.okCount,
      attachmentsSkipped: attachmentData.skippedCount || 0,
      attachmentsFailed: attachmentData.failCount,
      warnings,
      projects: Array.from(projectBuckets.values()).map((b) => ({
        projectKey: b.info.projectKey,
        projectName: b.info.projectName,
        issueCount: b.issues.length,
      })),
    };

    const includeHtml = options.includeHtml !== false;
    const includeCsv = options.includeCsv !== false;
    const includeJson = options.includeJson !== false;
    const includePerIssue = options.includePerIssueFiles !== false;
    const totalOutputFiles =
      (includeHtml ? 1 : 0) +
      (includeCsv ? 1 : 0) +
      (includeJson ? 1 : 0) +
      (groupByProject ? projectBuckets.size * ((includeHtml ? 1 : 0) + (includeCsv ? 1 : 0)) : 0) +
      (includePerIssue ? issues.length * (1 + (includeHtml ? 1 : 0) + (includeJson ? 1 : 0)) : 0) +
      1;
    let writtenOutputFiles = 0;

    async function writeReportFile(filePath, content, mtime) {
      if (signal && signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      await outputSink.writeFile(filePath, content, mtime);
      writtenOutputFiles++;
      if (reportProgress) {
        reportProgress({
          phase: 'zip',
          phaseLabel: outputSink.mode === 'directory' ? 'Ghi tệp báo cáo' : 'Đóng gói báo cáo & ZIP',
          phaseDone: writtenOutputFiles,
          phaseTotal: totalOutputFiles,
          currentPath: filePath,
          message: `Đang ghi (${writtenOutputFiles}/${totalOutputFiles}): ${filePath}`,
          activeCount: 1,
          concurrencyLimit: 1,
          overflowWorkers: 0,
          slowCount: 0,
          activeTasks: [{ id: 'zip', label: 'Đóng gói', path: filePath, detail: `${writtenOutputFiles}/${totalOutputFiles}`, elapsedMs: 0, isSlow: false, retries: 0 }],
        });
      }
      if (writtenOutputFiles % 5 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    if (reportProgress) {
      reportProgress({
        phase: 'zip',
        phaseLabel: outputSink.mode === 'directory' ? 'Ghi tệp báo cáo' : 'Đóng gói báo cáo & ZIP',
        phaseDone: 0,
        phaseTotal: totalOutputFiles,
        currentPath: 'index.html',
        message: outputSink.mode === 'directory' ? 'Đang ghi báo cáo ra thư mục...' : 'Đang đóng gói báo cáo theo dự án và tệp ZIP...',
      });
    }

    if (includeHtml) {
      await writeReportFile(
        'index.html',
        buildHtmlReport(issues, fieldNames, attachmentData, Object.assign({}, options, { groupByProject }), meta, origin, contextPath, { scope: 'root' }),
        exportedAt
      );
    }
    if (includeCsv) {
      await writeReportFile('issues.csv', buildCsv(issues, fieldNames, attachmentData.attachmentRecordsByKey, options, origin, contextPath), exportedAt);
    }
    if (includeJson) {
      await writeReportFile('issues.json', buildJsonExport(issues, fieldNames, attachmentData, meta, origin, contextPath), exportedAt);
    }

    if (groupByProject) {
      for (const [folder, bucket] of projectBuckets.entries()) {
        if (includeHtml) {
          await writeReportFile(
            `projects/${folder}/index.html`,
            buildHtmlReport(
              bucket.issues,
              fieldNames,
              attachmentData,
              Object.assign({}, options, { groupByProject }),
              meta,
              origin,
              contextPath,
              { scope: 'project', projectInfo: bucket.info }
            ),
            exportedAt
          );
        }
        if (includeCsv) {
          await writeReportFile(
            `projects/${folder}/issues.csv`,
            buildCsv(bucket.issues, fieldNames, attachmentData.attachmentRecordsByKey, options, origin, contextPath),
            exportedAt
          );
        }
      }
    }

    if (includePerIssue) {
      const customKeys = options.includeCustomFields === false ? [] : collectCustomFieldKeys(issues);
      for (const issue of issues) {
        const baseDir = getIssueBaseDir(issue, groupByProject);
        if (includeHtml) {
          await writeReportFile(
            `${baseDir}/issue.html`,
            buildSingleIssueHtml(issue, fieldNames, customKeys, attachmentData, Object.assign({}, options, { groupByProject }), meta, origin, contextPath),
            exportedAt
          );
        }
        await writeReportFile(
          `${baseDir}/issue.md`,
          buildSingleIssueMarkdown(issue, fieldNames, customKeys, attachmentData, options, origin, contextPath),
          exportedAt
        );
        if (includeJson) {
          const singleJson = JSON.stringify(
            buildIssueObject(issue, fieldNames, customKeys, attachmentData.attachmentRecordsByKey, baseUrl),
            null,
            2
          );
          await writeReportFile(`${baseDir}/issue.json`, singleJson, exportedAt);
        }
      }
    }

    const filename = outputSink.mode === 'directory' ? '' : `${platform}-export-${formatTimestamp(exportedAt)}.zip`;
    if (reportProgress) {
      reportProgress({
        phase: 'zip',
        phaseLabel: outputSink.mode === 'directory' ? 'Hoàn thiện thư mục' : 'Tạo tệp ZIP',
        phaseDone: totalOutputFiles,
        phaseTotal: totalOutputFiles,
        currentPath: filename || 'directory',
        message: outputSink.mode === 'directory' ? 'Đang hoàn tất ghi thư mục...' : `Đang nén tệp ${filename}...`,
      });
    }

    const finalOut = await outputSink.finalize();

    if (outputSink.mode === 'zip' && finalOut.blob && options.triggerDownload !== false) {
      triggerBrowserDownload(finalOut.blob, filename);
    }

    const stats = {
      platform,
      outputMode: outputSink.mode,
      issuesCount: issues.length,
      totalIssues: total,
      commentsCount: totalComments,
      projectsCount: projectBuckets.size,
      attachmentsOk: attachmentData.okCount,
      attachmentsSkipped: attachmentData.skippedCount || 0,
      attachmentsFailed: attachmentData.failCount,
      bytesDownloaded: attachmentData.bytesDownloaded,
      zipSize: finalOut.totalBytes,
      errors: attachmentData.errors,
      warnings,
      filename,
    };

    if (reportProgress) {
      reportProgress({
        phase: 'done',
        phaseLabel: 'Hoàn tất',
        currentPath: filename || (options.directoryHandle && options.directoryHandle.name) || '',
        message: `Hoàn tất! Đã xuất ${issues.length} issue (${projectBuckets.size} dự án).`,
        ...stats,
      });
    }

    return { blob: finalOut.blob, filename, stats };
  }

  const exportedApi = {
    detectPlatform,
    getContextPath,
    normalizeJqlInput,
    detectJql,
    normalizeSameOriginUrl,
    sanitizeFilename,
    formatFieldValue,
    parseTimestampMs,
    formatReadableDate,
    sortCommentsChronologically,
    fetchWithRetry,
    runPool,
    fetchAllIssues,
    ensureAllComments,
    fetchWorkhubAllIssues,
    fetchWorkhubIssueDetailsAndComments,
    canonicalIssueKey,
    fetchJiraIssuesByKeys,
    mergeWorkhubAndJiraIssues,
    createZipSink,
    createDirectorySink,
    getIssueProjectInfo,
    getIssueBaseDir,
    downloadAllAttachments,
    sanitizeAndRewriteHtml,
    htmlToMarkdown,
    encodePathSegments,
    rewriteJiraWikiToMarkdown,
    buildCsv,
    buildHtmlReport,
    buildSingleIssueHtml,
    buildSingleIssueMarkdown,
    buildJsonExport,
    runExport,
  };

  if (globalObj && !globalObj.__JiraExporter) {
    globalObj.__JiraExporter = exportedApi;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportedApi;
  }
})(typeof window !== 'undefined' ? window : globalThis);
