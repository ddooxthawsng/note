import { Injectable, inject } from '@angular/core';
import {
  DpmSearchFilterPayload,
  JiraFieldMeta,
  JiraIssueRaw,
  JiraUser
} from '../models/jira.models';
import { buildDpmUpdateValues, mapDpmSearchItemToIssueRaw } from '../utils/jira-helpers';
import { ChromeBridgeService } from './chrome-bridge.service';

interface DpmEnvelope<T> {
  data?: T;
  code?: string | number;
  message?: string;
}

interface DpmSearchPage {
  content?: Array<Record<string, unknown>>;
  totalElements?: number;
  totalPages?: number;
  page?: number;
  size?: number;
}

interface DpmDetailData {
  id: number;
  issueKey?: string;
  version: number;
  description?: string | null;
  budgetMm?: number | null;
  timeTracking?: {
    logged?: {
      minutes?: number | null;
    } | null;
  } | null;
  fields?: Array<{
    fieldKey?: string;
    editable?: boolean;
  }>;
}

export interface DpmIssueDetailResult {
  id: number;
  version: number;
  description: string;
  budgetMm: number | null;
  loggedSeconds: number | null;
  editableFields: Set<string> | null;
}

const MAX_SCAN_ISSUES = 2000;
const SEARCH_PAGE_SIZE = 100;

@Injectable({ providedIn: 'root' })
export class DpmApiService {
  private readonly bridge = inject(ChromeBridgeService);

  getDefaultFields(): JiraFieldMeta[] {
    return [
      {
        id: 'SYSTEM:BUDGET_MM',
        name: 'Budget/ULNL (MM)',
        custom: true,
        schema: { type: 'number' }
      }
    ];
  }

  async getCurrentUser(tabId: number): Promise<JiraUser> {
    const res = await this.bridge.dpmFetch<DpmEnvelope<Record<string, unknown>> | Record<string, unknown>>(
      tabId,
      {
        path: '/api/v1/process/staff/current-user',
        method: 'GET'
      }
    );

    if (res.ok && res.data && typeof res.data === 'object') {
      const outer = res.data as Record<string, unknown>;
      const inner =
        outer['data'] && typeof outer['data'] === 'object'
          ? (outer['data'] as Record<string, unknown>)
          : outer;
      const displayName = String(
        inner['fullName'] ??
          inner['displayName'] ??
          inner['name'] ??
          inner['userName'] ??
          inner['username'] ??
          inner['employeeCode'] ??
          ''
      ).trim();

      if (displayName) {
        return {
          displayName,
          name: typeof inner['userName'] === 'string' ? inner['userName'] : undefined,
          key: typeof inner['employeeCode'] === 'string' ? inner['employeeCode'] : undefined,
          emailAddress: typeof inner['email'] === 'string' ? inner['email'] : undefined
        };
      }
    }

    const fallbackUser = await this.bridge.readDpmLocalUser(tabId);
    if (fallbackUser) {
      return fallbackUser;
    }

    throw new Error(
      res.errorMessage ?? 'Không lấy được thông tin người dùng DPM Workhub.'
    );
  }

  async searchAllIssues(
    tabId: number,
    basePayload: DpmSearchFilterPayload,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<JiraIssueRaw[]> {
    const collected: JiraIssueRaw[] = [];
    let page = 1;
    let total = 0;

    while (collected.length < MAX_SCAN_ISSUES) {
      const res = await this.bridge.dpmFetch<DpmEnvelope<DpmSearchPage> | DpmSearchPage>(
        tabId,
        {
          path: '/api/v1/vtit-workhub/issue-search/filter',
          method: 'POST',
          body: {
            ...basePayload,
            page,
            size: SEARCH_PAGE_SIZE
          }
        }
      );

      if (!res.ok || !res.data) {
        throw new Error(res.errorMessage ?? 'Lỗi truy vấn danh sách issue trên DPM Workhub.');
      }

      const outer = res.data as DpmEnvelope<DpmSearchPage>;
      const pageData: DpmSearchPage =
        outer.data && typeof outer.data === 'object'
          ? outer.data
          : (res.data as DpmSearchPage);

      const content = Array.isArray(pageData.content) ? pageData.content : [];
      total =
        typeof pageData.totalElements === 'number'
          ? pageData.totalElements
          : collected.length + content.length;

      for (const item of content) {
        collected.push(mapDpmSearchItemToIssueRaw(item));
      }

      onProgress?.(collected.length, total);

      const totalPages = typeof pageData.totalPages === 'number' ? pageData.totalPages : undefined;
      if (
        content.length === 0 ||
        collected.length >= total ||
        (totalPages !== undefined && page >= totalPages)
      ) {
        break;
      }
      page++;
    }

    return collected;
  }

  async getIssueDetail(tabId: number, issueKey: string): Promise<DpmIssueDetailResult> {
    const res = await this.bridge.dpmFetch<DpmEnvelope<DpmDetailData> | DpmDetailData>(
      tabId,
      {
        path: `/api/v1/vtit-workhub/issues/detail?key=${encodeURIComponent(issueKey)}`,
        method: 'GET'
      }
    );

    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage ?? `Không đọc được chi tiết issue ${issueKey}.`);
    }

    const outer = res.data as DpmEnvelope<DpmDetailData>;
    const detail =
      outer.data && typeof outer.data === 'object' ? outer.data : (res.data as DpmDetailData);

    if (typeof detail.id !== 'number' || typeof detail.version !== 'number') {
      throw new Error(`Dữ liệu chi tiết ${issueKey} thiếu id hoặc version để cập nhật.`);
    }

    const loggedMinutes = detail.timeTracking?.logged?.minutes;
    const loggedSeconds =
      typeof loggedMinutes === 'number' && Number.isFinite(loggedMinutes)
        ? Math.round(loggedMinutes * 60)
        : null;

    let editableFields: Set<string> | null = null;
    if (Array.isArray(detail.fields) && detail.fields.length > 0) {
      const allowed = new Set<string>();
      for (const f of detail.fields) {
        if (f.fieldKey && f.editable !== false) {
          allowed.add(f.fieldKey);
        }
      }
      // Map DPM system keys to shared check keys used by planBulkUpdates
      if (allowed.has('SYSTEM:SUMMARY')) {
        allowed.add('summary');
      }
      if (allowed.has('SYSTEM:DESCRIPTION')) {
        allowed.add('description');
      }
      editableFields = allowed;
    }

    return {
      id: detail.id,
      version: detail.version,
      description: typeof detail.description === 'string' ? detail.description : '',
      budgetMm: typeof detail.budgetMm === 'number' ? detail.budgetMm : null,
      loggedSeconds,
      editableFields
    };
  }

  async updateIssue(
    tabId: number,
    issueKey: string,
    fieldsPayload: Record<string, unknown>
  ): Promise<void> {
    const values = buildDpmUpdateValues(fieldsPayload);
    if (values.length === 0) {
      return;
    }

    const detail = await this.getIssueDetail(tabId, issueKey);
    const res = await this.bridge.dpmFetch<DpmEnvelope<unknown>>(tabId, {
      path: `/api/v1/vtit-workhub/issues/${detail.id}/update`,
      method: 'PUT',
      body: {
        version: detail.version,
        values,
        confirmSubtaskImpact: true
      }
    });

    if (!res.ok) {
      throw new Error(res.errorMessage ?? `Cập nhật ${issueKey} trên DPM thất bại.`);
    }
  }
}
