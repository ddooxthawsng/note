import { Injectable, inject } from '@angular/core';
import { JiraFieldMeta, JiraIssueRaw, JiraUser } from '../models/jira.models';
import { ChromeBridgeService } from './chrome-bridge.service';

interface JiraSearchResponse {
  startAt: number;
  maxResults: number;
  total: number;
  issues: JiraIssueRaw[];
}

interface JiraFilterResponse {
  id: string;
  name: string;
  jql: string;
}

interface JiraEditMetaResponse {
  fields?: Record<string, unknown>;
}

const MAX_SCAN_ISSUES = 2000;
const SEARCH_PAGE_SIZE = 100;

@Injectable({ providedIn: 'root' })
export class JiraApiService {
  private readonly bridge = inject(ChromeBridgeService);

  async getCurrentUser(tabId: number): Promise<JiraUser> {
    const res = await this.bridge.jiraFetch<JiraUser>(tabId, {
      path: '/rest/api/2/myself',
      method: 'GET'
    });
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage ?? 'Không lấy được thông tin người dùng Jira.');
    }
    return res.data;
  }

  async getFields(tabId: number): Promise<JiraFieldMeta[]> {
    const res = await this.bridge.jiraFetch<JiraFieldMeta[]>(tabId, {
      path: '/rest/api/2/field',
      method: 'GET'
    });
    if (!res.ok || !Array.isArray(res.data)) {
      throw new Error(res.errorMessage ?? 'Không tải được danh sách field của Jira.');
    }
    return res.data;
  }

  async resolveFilterJql(tabId: number, filterId: string): Promise<string> {
    const res = await this.bridge.jiraFetch<JiraFilterResponse>(tabId, {
      path: `/rest/api/2/filter/${encodeURIComponent(filterId)}`,
      method: 'GET'
    });
    if (!res.ok || !res.data?.jql) {
      throw new Error(res.errorMessage ?? `Không đọc được filter #${filterId}.`);
    }
    return res.data.jql;
  }

  async searchAllIssues(
    tabId: number,
    jql: string,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<JiraIssueRaw[]> {
    const collected: JiraIssueRaw[] = [];
    let startAt = 0;
    let total = 0;

    while (startAt < MAX_SCAN_ISSUES) {
      const res = await this.bridge.jiraFetch<JiraSearchResponse>(tabId, {
        path: '/rest/api/2/search',
        method: 'POST',
        body: {
          jql,
          startAt,
          maxResults: SEARCH_PAGE_SIZE,
          fields: ['*navigable', 'description']
        }
      });

      if (!res.ok || !res.data) {
        throw new Error(res.errorMessage ?? 'Lỗi truy vấn danh sách issue theo JQL.');
      }

      const pageIssues = Array.isArray(res.data.issues) ? res.data.issues : [];
      total = typeof res.data.total === 'number' ? res.data.total : collected.length + pageIssues.length;

      collected.push(...pageIssues);
      onProgress?.(collected.length, total);

      if (pageIssues.length === 0 || collected.length >= total) {
        break;
      }
      startAt += pageIssues.length;
    }

    return collected;
  }

  async getEditMetaFieldIds(tabId: number, issueKey: string): Promise<Set<string>> {
    const res = await this.bridge.jiraFetch<JiraEditMetaResponse>(tabId, {
      path: `/rest/api/2/issue/${encodeURIComponent(issueKey)}/editmeta`,
      method: 'GET'
    });
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage ?? `Không đọc được editmeta cho ${issueKey}.`);
    }
    return new Set(Object.keys(res.data.fields ?? {}));
  }

  async updateIssue(
    tabId: number,
    issueKey: string,
    fieldsPayload: Record<string, unknown>
  ): Promise<void> {
    const res = await this.bridge.jiraFetch<void>(tabId, {
      path: `/rest/api/2/issue/${encodeURIComponent(issueKey)}`,
      method: 'PUT',
      body: { fields: fieldsPayload }
    });
    if (!res.ok) {
      throw new Error(res.errorMessage ?? `Cập nhật ${issueKey} thất bại.`);
    }
  }
}
