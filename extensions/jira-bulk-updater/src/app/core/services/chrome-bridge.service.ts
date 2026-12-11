import { Injectable } from '@angular/core';
import {
  DEFAULT_DPM_API_ORIGIN,
  DEFAULT_DPM_ORIGIN,
  DEFAULT_JIRA_ORIGIN
} from '../constants/default-title-pool';
import {
  DpmSearchFilterPayload,
  JiraFetchRequest,
  JiraFetchResponse,
  JiraTabInfo,
  JiraUser,
  PlatformType
} from '../models/jira.models';
import { isJwtTokenUsable } from '../utils/jira-helpers';

const REQUIRED_HOST_ORIGINS = [
  `${DEFAULT_JIRA_ORIGIN}/*`,
  `${DEFAULT_DPM_ORIGIN}/*`,
  `${DEFAULT_DPM_API_ORIGIN}/*`
];

@Injectable({ providedIn: 'root' })
export class ChromeBridgeService {
  private getExtApi(): typeof chrome | undefined {
    const globalRec = globalThis as unknown as Record<string, unknown>;
    const candidate =
      globalRec['browser'] ?? (typeof chrome !== 'undefined' ? chrome : undefined);
    return candidate as typeof chrome | undefined;
  }

  isExtensionContext(): boolean {
    const api = this.getExtApi();
    return Boolean(api?.tabs && api?.scripting && api?.storage?.local);
  }

  async hasHostPermissions(): Promise<boolean> {
    const api = this.getExtApi();
    if (!api?.permissions?.contains) {
      return true;
    }
    try {
      return await api.permissions.contains({ origins: REQUIRED_HOST_ORIGINS });
    } catch {
      return true;
    }
  }

  async requestHostPermissions(): Promise<boolean> {
    const api = this.getExtApi();
    if (!api?.permissions?.request) {
      return true;
    }
    try {
      return await api.permissions.request({ origins: REQUIRED_HOST_ORIGINS });
    } catch {
      return false;
    }
  }

  private async executeInTab<TArgs extends unknown[], TResult>(
    tabId: number,
    func: (...args: TArgs) => TResult | Promise<TResult>,
    args?: TArgs
  ): Promise<Array<{ result?: TResult }>> {
    const api = this.getExtApi();
    if (!api?.scripting?.executeScript) {
      throw new Error('Scripting API unavailable');
    }
    const baseTarget = { tabId };
    try {
      return (await api.scripting.executeScript({
        target: baseTarget,
        world: 'MAIN',
        func: func as (...a: unknown[]) => unknown,
        ...(args ? { args } : {})
      })) as Array<{ result?: TResult }>;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/world/i.test(msg)) {
        return (await api.scripting.executeScript({
          target: baseTarget,
          func: func as (...a: unknown[]) => unknown,
          ...(args ? { args } : {})
        })) as Array<{ result?: TResult }>;
      }
      throw err;
    }
  }

  private toTabInfo(tab: chrome.tabs.Tab): JiraTabInfo | null {
    if (!tab.id || !tab.url) {
      return null;
    }
    const origin = new URL(tab.url).origin;
    const platform: PlatformType = origin === DEFAULT_DPM_ORIGIN ? 'dpm' : 'jira';
    return {
      tabId: tab.id,
      url: tab.url,
      title: tab.title ?? (platform === 'dpm' ? 'DPM Workhub' : 'Jira'),
      origin,
      platform
    };
  }

  async findTabForPlatform(platform: PlatformType): Promise<JiraTabInfo | null> {
    const api = this.getExtApi();
    if (!this.isExtensionContext() || !api) {
      return null;
    }

    const origin = platform === 'dpm' ? DEFAULT_DPM_ORIGIN : DEFAULT_JIRA_ORIGIN;
    const tabs = await api.tabs.query({ url: [`${origin}/*`] });
    return this.pickBestTab(tabs);
  }

  async findBestSupportedTab(): Promise<JiraTabInfo | null> {
    const api = this.getExtApi();
    if (!this.isExtensionContext() || !api) {
      return null;
    }

    const tabs = await api.tabs.query({
      url: [`${DEFAULT_JIRA_ORIGIN}/*`, `${DEFAULT_DPM_ORIGIN}/*`]
    });
    return this.pickBestTab(tabs);
  }

  private async pickBestTab(tabs: chrome.tabs.Tab[]): Promise<JiraTabInfo | null> {
    const api = this.getExtApi();
    if (tabs.length === 0 || !api) {
      return null;
    }

    const activeWindowTabs = await api.tabs.query({
      active: true,
      lastFocusedWindow: true
    });
    const activeTabId = activeWindowTabs[0]?.id;

    // Prefer currently focused tab, then any /issues tab, then first matching tab.
    const sorted = [...tabs].sort((a, b) => {
      const aActive = a.id === activeTabId ? 2 : a.active ? 1 : 0;
      const bActive = b.id === activeTabId ? 2 : b.active ? 1 : 0;
      if (aActive !== bActive) {
        return bActive - aActive;
      }

      const aIssues = (a.url ?? '').includes('/issues') ? 1 : 0;
      const bIssues = (b.url ?? '').includes('/issues') ? 1 : 0;
      return bIssues - aIssues;
    });

    const chosen = sorted[0];
    return chosen ? this.toTabInfo(chosen) : null;
  }

  async findJiraTab(): Promise<JiraTabInfo | null> {
    return this.findTabForPlatform('jira');
  }

  async openIssueInTab(url: string): Promise<void> {
    const api = this.getExtApi();
    if (!this.isExtensionContext() || !api) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    await api.tabs.create({ url });
  }

  async jiraFetch<T = unknown>(
    tabId: number,
    request: JiraFetchRequest
  ): Promise<JiraFetchResponse<T>> {
    if (!this.isExtensionContext()) {
      return {
        ok: false,
        status: 0,
        errorMessage: 'Ứng dụng không chạy trong môi trường Extension (Chrome / Firefox).'
      };
    }

    try {
      const results = await this.executeInTab<[JiraFetchRequest], JiraFetchResponse<T>>(
        tabId,
        async (req): Promise<JiraFetchResponse<T>> => {
          try {
            const headers: Record<string, string> = {
              Accept: 'application/json',
              'X-Atlassian-Token': 'no-check'
            };

            if (req.body !== undefined) {
              headers['Content-Type'] = 'application/json';
            }

            const res = await fetch(req.path, {
              method: req.method ?? 'GET',
              credentials: 'include',
              headers,
              body: req.body !== undefined ? JSON.stringify(req.body) : undefined
            });

            if (res.status === 204) {
              return { ok: true, status: 204 };
            }

            const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
            const rawText = await res.text();
            const trimmedText = rawText.trimStart();

            if (
              (res.redirected && !contentType.includes('application/json')) ||
              trimmedText.startsWith('<!DOCTYPE') ||
              trimmedText.startsWith('<html') ||
              trimmedText.startsWith('<HTML')
            ) {
              return {
                ok: false,
                status: res.status === 200 ? 401 : res.status,
                errorMessage:
                  'Phiên đăng nhập Jira/SSO đã hết hạn hoặc bị chuyển hướng sang trang đăng nhập. Vui lòng đăng nhập lại trên tab Jira.'
              };
            }

            let parsed: unknown = undefined;
            if (rawText.trim().length > 0) {
              try {
                parsed = JSON.parse(rawText);
              } catch {
                parsed = rawText;
              }
            }

            if (!res.ok) {
              let detail = `HTTP ${res.status}`;
              if (parsed && typeof parsed === 'object') {
                const errPayload = parsed as {
                  errorMessages?: string[];
                  errors?: Record<string, string>;
                  message?: string;
                };
                const parts: string[] = [];
                if (Array.isArray(errPayload.errorMessages)) {
                  parts.push(...errPayload.errorMessages.filter(Boolean));
                }
                if (errPayload.errors && typeof errPayload.errors === 'object') {
                  for (const [fieldKey, msg] of Object.entries(errPayload.errors)) {
                    parts.push(`${fieldKey}: ${msg}`);
                  }
                }
                if (parts.length === 0 && typeof errPayload.message === 'string') {
                  parts.push(errPayload.message);
                }
                if (parts.length > 0) {
                  detail = `${parts.join(' | ')} (HTTP ${res.status})`;
                }
              } else if (typeof parsed === 'string' && parsed.trim()) {
                detail = `${parsed.trim().slice(0, 180)} (HTTP ${res.status})`;
              }

              if (res.status === 401) {
                detail =
                  'Chưa đăng nhập hoặc hết phiên Jira (HTTP 401). Vui lòng tải lại tab Jira và đăng nhập lại.';
              }

              return {
                ok: false,
                status: res.status,
                data: parsed as T,
                errorMessage: detail
              };
            }

            return {
              ok: true,
              status: res.status,
              data: parsed as T
            };
          } catch (err) {
            return {
              ok: false,
              status: 0,
              errorMessage:
                err instanceof Error ? err.message : 'Lỗi mạng khi gọi Jira API trong tab.'
            };
          }
        },
        [request]
      );

      const first = results?.[0]?.result as JiraFetchResponse<T> | undefined;
      if (!first) {
        return {
          ok: false,
          status: 0,
          errorMessage: 'Không nhận được phản hồi từ tab Jira. Hãy kiểm tra lại tab đang mở.'
        };
      }
      return first;
    } catch (err) {
      return {
        ok: false,
        status: 0,
        errorMessage:
          err instanceof Error
            ? `Không thể thực thi trong tab Jira (${err.message}). Hãy mở hoặc tải lại tab jira.viettelsoftware.com.`
            : 'Không thể kết nối tới tab Jira.'
      };
    }
  }

  async getDpmSessionToken(): Promise<string | null> {
    const api = this.getExtApi();
    if (!this.isExtensionContext() || !api?.storage?.session) {
      return null;
    }
    try {
      const data = await api.storage.session.get('dpm_auth_session');
      const entry = data['dpm_auth_session'] as { token?: unknown } | undefined;
      if (typeof entry?.token === 'string' && isJwtTokenUsable(entry.token)) {
        return entry.token.trim();
      }
      return null;
    } catch {
      return null;
    }
  }

  async getCapturedDpmFilter(): Promise<DpmSearchFilterPayload | null> {
    const api = this.getExtApi();
    if (!this.isExtensionContext() || !api?.storage?.session) {
      return null;
    }
    try {
      const data = await api.storage.session.get('dpm_last_filter');
      const entry = data['dpm_last_filter'] as { payload?: DpmSearchFilterPayload } | undefined;
      return entry?.payload && typeof entry.payload === 'object' ? entry.payload : null;
    } catch {
      return null;
    }
  }

  onDpmSessionChanged(
    callback: (event: { tokenUpdated: boolean; filterUpdated: boolean }) => void
  ): () => void {
    const api = this.getExtApi();
    if (!this.isExtensionContext() || !api?.storage?.onChanged) {
      return () => {};
    }

    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ): void => {
      if (areaName !== 'session') {
        return;
      }
      const tokenUpdated = Boolean(changes['dpm_auth_session']?.newValue);
      const filterUpdated = Boolean(changes['dpm_last_filter']?.newValue);
      if (tokenUpdated || filterUpdated) {
        callback({ tokenUpdated, filterUpdated });
      }
    };

    api.storage.onChanged.addListener(listener);
    return () => api.storage.onChanged.removeListener(listener);
  }

  async dpmFetch<T = unknown>(
    tabId: number,
    request: JiraFetchRequest
  ): Promise<JiraFetchResponse<T>> {
    if (!this.isExtensionContext()) {
      return {
        ok: false,
        status: 0,
        errorMessage: 'Ứng dụng không chạy trong môi trường Extension (Chrome / Firefox).'
      };
    }

    const sessionToken = await this.getDpmSessionToken();

    try {
      const results = await this.executeInTab<
        [JiraFetchRequest, string, string | null],
        JiraFetchResponse<T>
      >(
        tabId,
        async (
          req,
          apiOrigin,
          sessionFallbackToken
        ): Promise<JiraFetchResponse<T>> => {
          const unwrapJwt = (raw: unknown): string => {
            if (typeof raw !== 'string') {
              return '';
            }
            let s = raw.trim();
            if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
              try {
                const parsed = JSON.parse(s);
                if (typeof parsed === 'string') {
                  s = parsed.trim();
                }
              } catch {
                s = s.slice(1, -1).trim();
              }
            }
            if (/^Bearer\s+/i.test(s)) {
              s = s.replace(/^Bearer\s+/i, '').trim();
            }
            return s;
          };

          const isValidJwt = (raw: unknown): string | null => {
            const candidate = unwrapJwt(raw);
            const parts = candidate.split('.');
            if (parts.length !== 3 || !parts[0].startsWith('eyJ') || !parts[1] || !parts[2]) {
              return null;
            }
            try {
              const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
              const pad = (4 - (base64.length % 4)) % 4;
              const payload = JSON.parse(atob(base64 + '='.repeat(pad))) as { exp?: unknown };
              if (typeof payload.exp === 'number' && Number.isFinite(payload.exp)) {
                if (payload.exp * 1000 <= Date.now() + 5000) {
                  return null;
                }
              }
              return candidate;
            } catch {
              return null;
            }
          };

          const findInMemoryKeycloakToken = (): string | null => {
            try {
              const visited = new WeakSet<object>();
              const queue: Array<{ node: unknown; depth: number }> = [];

              const win = window as unknown as Record<string, unknown>;
              try {
                for (const key of Object.keys(win)) {
                  if (/keycloak|kc|auth|token/i.test(key)) {
                    queue.push({ node: win[key], depth: 0 });
                  }
                }
              } catch {
                // Ignore inaccessible window keys.
              }

              const appRoot = document.querySelector('app-root') as unknown as Record<string, unknown> | null;
              if (appRoot) {
                const ngCtx = appRoot['__ngContext__'];
                if (ngCtx) {
                  queue.push({ node: ngCtx, depth: 0 });
                }
                for (const k of Object.keys(appRoot)) {
                  if (k.startsWith('__ng')) {
                    queue.push({ node: appRoot[k], depth: 0 });
                  }
                }
              }

              let visitedCount = 0;
              const MAX_VISITED = 500;
              const MAX_DEPTH = 8;

              while (queue.length > 0 && visitedCount < MAX_VISITED) {
                const current = queue.shift();
                if (!current || current.depth > MAX_DEPTH) {
                  continue;
                }
                const val = current.node;
                if (!val || typeof val !== 'object') {
                  continue;
                }
                if (visited.has(val)) {
                  continue;
                }
                visited.add(val);
                visitedCount++;

                const rec = val as Record<string, unknown>;
                try {
                  if (rec['authenticated'] === true && typeof rec['token'] === 'string') {
                    const jwt = isValidJwt(rec['token']);
                    if (jwt) {
                      return jwt;
                    }
                  }
                } catch {
                  // Ignore getter throws.
                }

                if (current.depth === MAX_DEPTH) {
                  continue;
                }

                try {
                  if (Array.isArray(val)) {
                    for (let i = 0; i < val.length && i < 60; i++) {
                      const child = val[i];
                      if (child && typeof child === 'object') {
                        queue.push({ node: child, depth: current.depth + 1 });
                      }
                    }
                  } else {
                    const keys = Object.keys(rec);
                    for (let i = 0; i < keys.length && i < 60; i++) {
                      const k = keys[i];
                      if (k === 'window' || k === 'self' || k === 'parent' || k === 'top' || k === 'document') {
                        continue;
                      }
                      const child = rec[k];
                      if (child && typeof child === 'object') {
                        queue.push({ node: child, depth: current.depth + 1 });
                      }
                    }
                  }
                } catch {
                  // Ignore enumeration errors on host objects.
                }
              }
            } catch {
              // Ignore unexpected inspection errors.
            }
            return null;
          };

          const findStorageToken = (): string | null => {
            const storages: Storage[] = [];
            try {
              storages.push(localStorage);
            } catch {
              // Ignore
            }
            try {
              storages.push(sessionStorage);
            } catch {
              // Ignore
            }

            const priorityKeys = ['access_token', 'token', 'id_token', 'kc_token'];
            for (const store of storages) {
              for (const k of priorityKeys) {
                const direct = isValidJwt(store.getItem(k));
                if (direct) {
                  return direct;
                }
              }
              for (let i = 0; i < store.length; i++) {
                const k = store.key(i);
                if (!k) {
                  continue;
                }
                const rawVal = store.getItem(k);
                const direct = isValidJwt(rawVal);
                if (direct) {
                  return direct;
                }
                if (rawVal && rawVal.trimStart().startsWith('{')) {
                  try {
                    const parsed = JSON.parse(rawVal) as Record<string, unknown>;
                    const nested =
                      isValidJwt(parsed['token']) ??
                      isValidJwt(parsed['access_token']) ??
                      isValidJwt(parsed['accessToken']) ??
                      isValidJwt(parsed['id_token']);
                    if (nested) {
                      return nested;
                    }
                  } catch {
                    // Ignore non-JSON values.
                  }
                }
              }
            }
            return null;
          };

          try {
            const token =
              findInMemoryKeycloakToken() ??
              isValidJwt(sessionFallbackToken) ??
              findStorageToken();

            if (!token) {
              return {
                ok: false,
                status: 401,
                errorMessage:
                  'Chưa bắt được token DPM. Hãy bấm nút "Lọc" (hoặc F5 tải lại) trên tab dpm.viettelsoftware.com — extension sẽ tự kết nối ngay!'
              };
            }

            const url = req.path.startsWith('http') ? req.path : `${apiOrigin}${req.path}`;
            const headers: Record<string, string> = {
              Accept: 'application/json',
              Authorization: `Bearer ${token}`
            };
            if (req.body !== undefined) {
              headers['Content-Type'] = 'application/json';
            }

            const res = await fetch(url, {
              method: req.method ?? 'GET',
              headers,
              body: req.body !== undefined ? JSON.stringify(req.body) : undefined
            });

            if (res.status === 204) {
              return { ok: true, status: 204 };
            }

            const rawText = await res.text();
            const trimmedText = rawText.trimStart();
            if (
              trimmedText.startsWith('<!DOCTYPE') ||
              trimmedText.startsWith('<html') ||
              trimmedText.startsWith('<HTML')
            ) {
              return {
                ok: false,
                status: res.status === 200 ? 401 : res.status,
                errorMessage:
                  'Phiên đăng nhập DPM/SSO đã hết hạn. Vui lòng đăng nhập lại trên tab dpm.viettelsoftware.com.'
              };
            }

            let parsed: unknown = undefined;
            if (rawText.trim().length > 0) {
              try {
                parsed = JSON.parse(rawText);
              } catch {
                parsed = rawText;
              }
            }

            if (!res.ok) {
              let detail = `HTTP ${res.status}`;
              if (parsed && typeof parsed === 'object') {
                const errObj = parsed as {
                  message?: string;
                  error?: string;
                  detail?: string;
                  errorMessages?: string[];
                  errors?: Record<string, string>;
                };
                const parts: string[] = [];
                if (typeof errObj.message === 'string' && errObj.message.trim()) {
                  parts.push(errObj.message.trim());
                }
                if (typeof errObj.detail === 'string' && errObj.detail.trim()) {
                  parts.push(errObj.detail.trim());
                }
                if (Array.isArray(errObj.errorMessages)) {
                  parts.push(...errObj.errorMessages.filter(Boolean));
                }
                if (errObj.errors && typeof errObj.errors === 'object') {
                  for (const [k, v] of Object.entries(errObj.errors)) {
                    parts.push(`${k}: ${v}`);
                  }
                }
                if (parts.length === 0 && typeof errObj.error === 'string') {
                  parts.push(errObj.error);
                }
                if (parts.length > 0) {
                  detail = `${parts.join(' | ')} (HTTP ${res.status})`;
                }
              } else if (typeof parsed === 'string' && parsed.trim()) {
                detail = `${parsed.trim().slice(0, 180)} (HTTP ${res.status})`;
              }

              if (res.status === 401) {
                detail =
                  'Token DPM hết hạn hoặc chưa đăng nhập (HTTP 401). Vui lòng tải lại tab dpm.viettelsoftware.com.';
              }

              return {
                ok: false,
                status: res.status,
                data: parsed as T,
                errorMessage: detail
              };
            }

            return {
              ok: true,
              status: res.status,
              data: parsed as T
            };
          } catch (err) {
            return {
              ok: false,
              status: 0,
              errorMessage:
                err instanceof Error ? err.message : 'Lỗi mạng khi gọi API DPM Workhub.'
            };
          }
        },
        [request, DEFAULT_DPM_API_ORIGIN, sessionToken]
      );

      const first = results?.[0]?.result as JiraFetchResponse<T> | undefined;
      if (!first) {
        return {
          ok: false,
          status: 0,
          errorMessage: 'Không nhận được phản hồi từ tab DPM. Hãy kiểm tra lại tab đang mở.'
        };
      }
      return first;
    } catch (err) {
      return {
        ok: false,
        status: 0,
        errorMessage:
          err instanceof Error
            ? `Không thể thực thi trong tab DPM (${err.message}). Hãy mở hoặc tải lại tab dpm.viettelsoftware.com.`
            : 'Không thể kết nối tới tab DPM.'
      };
    }
  }

  async readDpmLocalUser(tabId: number): Promise<JiraUser | null> {
    if (!this.isExtensionContext()) {
      return null;
    }
    try {
      const results = await this.executeInTab<[], JiraUser | null>(
        tabId,
        (): JiraUser | null => {
          try {
            const raw = localStorage.getItem('user');
            if (!raw) {
              return null;
            }
            const parsed = JSON.parse(raw) as Record<string, unknown>;
            const displayName = String(
              parsed['fullName'] ??
                parsed['displayName'] ??
                parsed['username'] ??
                parsed['userName'] ??
                parsed['employeeCode'] ??
                ''
            ).trim();
            if (!displayName) {
              return null;
            }
            return {
              displayName,
              name: typeof parsed['username'] === 'string' ? parsed['username'] : undefined,
              emailAddress: typeof parsed['email'] === 'string' ? parsed['email'] : undefined
            };
          } catch {
            return null;
          }
        }
      );
      return (results?.[0]?.result as JiraUser | null | undefined) ?? null;
    } catch {
      return null;
    }
  }

  async loadStorage<T>(key: string): Promise<T | null> {
    const api = this.getExtApi();
    if (this.isExtensionContext() && api) {
      const result = await api.storage.local.get(key);
      return (result[key] as T | undefined) ?? null;
    }

    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  async saveStorage<T>(key: string, value: T): Promise<void> {
    const api = this.getExtApi();
    if (this.isExtensionContext() && api) {
      await api.storage.local.set({ [key]: value });
      return;
    }

    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore quota errors in fallback environment.
    }
  }
}
