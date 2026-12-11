import { Injectable, computed, inject, signal } from '@angular/core';
import {
  DEFAULT_DESCRIPTION_TEMPLATE,
  DEFAULT_DPM_DESCRIPTION_TEMPLATE
} from '../../core/constants/default-description-template';
import {
  DEFAULT_DPM_ORIGIN,
  DEFAULT_DPM_URL,
  DEFAULT_JIRA_ORIGIN,
  DEFAULT_JQL,
  DEFAULT_TITLE_POOL
} from '../../core/constants/default-title-pool';
import {
  BudgetRuleConfig,
  DescriptionRuleConfig,
  DuplicateTitleRuleConfig,
  JiraFieldMeta,
  JiraIssueRaw,
  JiraTabInfo,
  JiraUser,
  PersistedConfig,
  PlannedIssueUpdate,
  PlatformType,
  PreviewFilterTab
} from '../../core/models/jira.models';
import { ChromeBridgeService } from '../../core/services/chrome-bridge.service';
import { DpmApiService } from '../../core/services/dpm-api.service';
import { JiraApiService } from '../../core/services/jira-api.service';
import {
  buildUpdatePayload,
  computeProposedDescription,
  detectBestBudgetField,
  extractJqlOrFilter,
  extractMappedTaskName,
  formatGeneratedSummary,
  getEditMetaGroupKey,
  getEffectiveDescription,
  getEffectiveSummary,
  normalizeDescriptionForCompare,
  normalizeSummaryKey,
  parseDpmFilterFromInput,
  parsePoolItems,
  planBulkUpdates
} from '../../core/utils/jira-helpers';

const STORAGE_KEY = 'jira_bulk_updater_config_v1';
const UPDATE_DELAY_MS = 150;

function createDefaultBudgetConfig(): BudgetRuleConfig {
  return {
    enabled: true,
    budgetFieldId: '',
    timeSpentOperator: 'eq',
    timeSpentHours: 4,
    currentBudgetValue: '0,38',
    targetBudgetValue: '0,4'
  };
}

function createDefaultTitleConfig(): DuplicateTitleRuleConfig {
  return {
    enabled: true,
    renameAllInDuplicateGroup: false,
    formatMode: 'preserve_leading_tags',
    middlePrefix: '',
    customTemplate: '{tags} {item}',
    poolText: DEFAULT_TITLE_POOL.join('\n')
  };
}

function createDefaultDescriptionConfig(): DescriptionRuleConfig {
  return {
    enabled: true,
    mode: 'sync_sections',
    applyScope: 'all_issues',
    nameStrategy: 'action_and_feature',
    customNameTemplate: '{action} {feature}',
    findText: '',
    replaceText: '{mappedName}',
    fullTemplate: DEFAULT_DESCRIPTION_TEMPLATE,
    fallbackToTemplateIfEmpty: false
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

@Injectable({ providedIn: 'root' })
export class BulkUpdaterStore {
  private readonly bridge = inject(ChromeBridgeService);
  private readonly jiraApi = inject(JiraApiService);
  private readonly dpmApi = inject(DpmApiService);

  readonly isExtensionEnv = signal<boolean>(this.bridge.isExtensionContext());
  readonly platform = signal<PlatformType>('jira');
  readonly connectedTab = signal<JiraTabInfo | null>(null);
  readonly currentUser = signal<JiraUser | null>(null);
  readonly connecting = signal<boolean>(false);
  readonly connectionError = signal<string | null>(null);
  readonly missingHostPermissions = signal<boolean>(false);

  readonly jqlInput = signal<string>(DEFAULT_JQL);
  readonly dpmFilterInput = signal<string>(DEFAULT_DPM_URL);
  readonly budgetConfig = signal<BudgetRuleConfig>(createDefaultBudgetConfig());
  readonly titleConfig = signal<DuplicateTitleRuleConfig>(createDefaultTitleConfig());
  readonly descriptionConfig = signal<DescriptionRuleConfig>(createDefaultDescriptionConfig());

  readonly allFields = signal<JiraFieldMeta[]>([]);
  readonly rawIssues = signal<JiraIssueRaw[]>([]);
  readonly editMetaByGroup = signal<Map<string, Set<string>>>(new Map());

  readonly scanning = signal<boolean>(false);
  readonly scanProgress = signal<{ loaded: number; total: number } | null>(null);
  readonly scanError = signal<string | null>(null);
  readonly hasScanned = signal<boolean>(false);

  readonly loadingDescriptions = signal<boolean>(false);
  readonly descLoadProgress = signal<{ done: number; total: number } | null>(null);
  readonly loadingDetailKeys = signal<Set<string>>(new Set());
  readonly hasCapturedDpmFilter = signal<boolean>(false);

  readonly plannedItems = signal<PlannedIssueUpdate[]>([]);
  readonly filterTab = signal<PreviewFilterTab>('needs_update');
  readonly searchText = signal<string>('');

  readonly confirmingExecute = signal<boolean>(false);
  readonly executing = signal<boolean>(false);
  readonly cancelRequested = signal<boolean>(false);
  readonly execSummary = signal<{
    total: number;
    done: number;
    success: number;
    failed: number;
    finished: boolean;
    cancelled: boolean;
  } | null>(null);

  readonly budgetFieldOptions = computed(() => {
    const fields = this.allFields();
    const candidates = fields.filter((f) => {
      if (!f.custom) {
        return false;
      }
      const lower = f.name.toLowerCase();
      const type = f.schema?.type?.toLowerCase();
      return (
        lower.includes('budget') ||
        type === 'number' ||
        type === 'string' ||
        type === 'option'
      );
    });

    return [...candidates].sort((a, b) => {
      const aBudget = a.name.toLowerCase().includes('budget') ? 1 : 0;
      const bBudget = b.name.toLowerCase().includes('budget') ? 1 : 0;
      if (aBudget !== bBudget) {
        return bBudget - aBudget;
      }
      return a.name.localeCompare(b.name, 'vi');
    });
  });

  readonly selectedBudgetFieldMeta = computed(() => {
    const id = this.budgetConfig().budgetFieldId;
    return this.allFields().find((f) => f.id === id) ?? null;
  });

  readonly poolItems = computed(() => parsePoolItems(this.titleConfig().poolText));

  readonly samplePreviewSummary = computed(() => {
    const pool = this.poolItems();
    const sampleItem = pool[0] ?? 'Tra cứu đợt khảo sát giá mua tại Chi cục';
    return formatGeneratedSummary(
      { key: 'VTHVTS0507-123', summary: '[DEV] [Key] Review A1 ...' },
      sampleItem,
      this.titleConfig()
    );
  });

  readonly samplePreviewDescriptionName = computed(() =>
    extractMappedTaskName(
      '[Dev] [VTHVTS0507-290] Review A1 plan dây chuyền Tra cứu so sánh phương án giá mua lương thực giữa các Chi cục',
      'VTHVTS0507-290',
      this.poolItems(),
      this.descriptionConfig()
    )
  );

  readonly stats = computed(() => {
    const items = this.plannedItems();
    const budgetFieldId = this.budgetConfig().budgetFieldId;
    const duplicateGroupsSet = new Set<string>();
    let needsUpdate = 0;
    let budgetChanges = 0;
    let duplicateIssues = 0;
    let titleChanges = 0;
    let descriptionChanges = 0;
    let selectedCount = 0;
    let nonEditableCount = 0;
    let failedCount = 0;

    for (const item of items) {
      if (item.isDuplicateTitle) {
        duplicateIssues++;
        duplicateGroupsSet.add(normalizeSummaryKey(item.originalSummary));
      }
      if (item.willUpdateBudget) {
        budgetChanges++;
      }
      if (item.willUpdateSummary) {
        titleChanges++;
      }
      if (
        item.willUpdateDescription ||
        (item.manualDescriptionOverride !== null &&
          normalizeDescriptionForCompare(item.manualDescriptionOverride) !==
            normalizeDescriptionForCompare(item.originalDescription))
      ) {
        descriptionChanges++;
      }
      if (item.editWarning) {
        nonEditableCount++;
      }
      if (item.execStatus === 'error') {
        failedCount++;
      }
      const payload = buildUpdatePayload(item, budgetFieldId);
      if (Object.keys(payload).length > 0) {
        needsUpdate++;
        if (item.selected) {
          selectedCount++;
        }
      }
    }

    return {
      total: items.length,
      needsUpdate,
      budgetChanges,
      duplicateGroups: duplicateGroupsSet.size,
      duplicateIssues,
      titleChanges,
      descriptionChanges,
      selectedCount,
      nonEditableCount,
      failedCount
    };
  });

  readonly filteredItems = computed(() => {
    const items = this.plannedItems();
    const tab = this.filterTab();
    const budgetFieldId = this.budgetConfig().budgetFieldId;
    const query = this.searchText().trim().toLowerCase();

    return items.filter((item) => {
      if (tab === 'needs_update') {
        const hasPayload = Object.keys(buildUpdatePayload(item, budgetFieldId)).length > 0;
        if (!hasPayload && item.execStatus === 'idle' && !item.editWarning) {
          return false;
        }
      } else if (tab === 'budget') {
        if (!item.willUpdateBudget) {
          return false;
        }
      } else if (tab === 'duplicate') {
        if (!item.isDuplicateTitle) {
          return false;
        }
      } else if (tab === 'description') {
        const descDiff =
          item.willUpdateDescription ||
          (item.manualDescriptionOverride !== null &&
            normalizeDescriptionForCompare(item.manualDescriptionOverride) !==
              normalizeDescriptionForCompare(item.originalDescription));
        if (!descDiff) {
          return false;
        }
      }

      if (!query) {
        return true;
      }

      const effectiveSummary = getEffectiveSummary(item).toLowerCase();
      const effectiveDesc = getEffectiveDescription(item).toLowerCase();
      return (
        item.key.toLowerCase().includes(query) ||
        item.originalSummary.toLowerCase().includes(query) ||
        effectiveSummary.includes(query) ||
        item.mappedTaskName.toLowerCase().includes(query) ||
        effectiveDesc.includes(query) ||
        item.statusName.toLowerCase().includes(query)
      );
    });
  });

  readonly activeQueryInput = computed(() =>
    this.platform() === 'dpm' ? this.dpmFilterInput() : this.jqlInput()
  );

  readonly unloadedFilteredDescCount = computed(() =>
    this.platform() === 'dpm'
      ? this.filteredItems().filter((item) => !item.descriptionLoaded).length
      : 0
  );

  readonly allFilteredSelectableChecked = computed(() => {
    const budgetFieldId = this.budgetConfig().budgetFieldId;
    const selectable = this.filteredItems().filter(
      (item) => Object.keys(buildUpdatePayload(item, budgetFieldId)).length > 0
    );
    return selectable.length > 0 && selectable.every((item) => item.selected);
  });

  async init(): Promise<void> {
    await this.loadPersistedConfig();
    const capturedFilter = await this.bridge.getCapturedDpmFilter();
    this.hasCapturedDpmFilter.set(capturedFilter !== null);

    this.bridge.onDpmSessionChanged((evt) => {
      if (evt.filterUpdated) {
        this.hasCapturedDpmFilter.set(true);
      }
      if (evt.tokenUpdated && this.platform() === 'dpm' && !this.currentUser() && !this.connecting()) {
        void this.refreshConnection('dpm');
      }
    });

    await this.refreshConnection();
  }

  async switchPlatform(target: PlatformType): Promise<void> {
    if (this.executing() || this.scanning()) {
      return;
    }

    this.platform.set(target);
    this.rawIssues.set([]);
    this.plannedItems.set([]);
    this.allFields.set(target === 'dpm' ? this.dpmApi.getDefaultFields() : []);
    this.editMetaByGroup.set(new Map());
    this.hasScanned.set(false);
    this.scanError.set(null);
    this.confirmingExecute.set(false);
    this.execSummary.set(null);

    if (target === 'dpm') {
      this.budgetConfig.update((cfg) => ({ ...cfg, budgetFieldId: 'SYSTEM:BUDGET_MM' }));
      if (this.descriptionConfig().fullTemplate === DEFAULT_DESCRIPTION_TEMPLATE) {
        this.descriptionConfig.update((cfg) => ({
          ...cfg,
          fullTemplate: DEFAULT_DPM_DESCRIPTION_TEMPLATE
        }));
      }
    } else {
      if (this.budgetConfig().budgetFieldId === 'SYSTEM:BUDGET_MM') {
        this.budgetConfig.update((cfg) => ({ ...cfg, budgetFieldId: '' }));
      }
      if (this.descriptionConfig().fullTemplate === DEFAULT_DPM_DESCRIPTION_TEMPLATE) {
        this.descriptionConfig.update((cfg) => ({
          ...cfg,
          fullTemplate: DEFAULT_DESCRIPTION_TEMPLATE
        }));
      }
    }

    await this.persistConfig();
    await this.refreshConnection(target);
  }

  async requestHostPermissions(): Promise<void> {
    const granted = await this.bridge.requestHostPermissions();
    this.missingHostPermissions.set(!granted);
    if (granted) {
      await this.refreshConnection();
    }
  }

  async refreshConnection(preferredPlatform?: PlatformType): Promise<void> {
    this.isExtensionEnv.set(this.bridge.isExtensionContext());
    if (!this.isExtensionEnv()) {
      this.connectionError.set(
        'Đang chạy ngoài môi trường Extension. Hãy cài đặt extension vào Chrome/Edge hoặc Firefox để kết nối tab trình duyệt.'
      );
      return;
    }

    const hasPerms = await this.bridge.hasHostPermissions();
    this.missingHostPermissions.set(!hasPerms);

    this.connecting.set(true);
    this.connectionError.set(null);
    try {
      const tab = preferredPlatform
        ? await this.bridge.findTabForPlatform(preferredPlatform)
        : await this.bridge.findBestSupportedTab();

      if (!tab) {
        this.connectedTab.set(null);
        this.currentUser.set(null);
        const targetLabel =
          preferredPlatform === 'dpm'
            ? DEFAULT_DPM_ORIGIN
            : preferredPlatform === 'jira'
              ? DEFAULT_JIRA_ORIGIN
              : `${DEFAULT_DPM_ORIGIN} hoặc ${DEFAULT_JIRA_ORIGIN}`;
        this.connectionError.set(
          `Chưa tìm thấy tab ${targetLabel} đang mở trong trình duyệt. Vui lòng mở và đăng nhập trước.`
        );
        return;
      }

      const prevPlatform = this.platform();
      this.platform.set(tab.platform);
      this.connectedTab.set(tab);

      if (tab.platform === 'dpm') {
        if (prevPlatform !== 'dpm' || this.allFields().length === 0) {
          this.allFields.set(this.dpmApi.getDefaultFields());
          this.budgetConfig.update((cfg) => ({ ...cfg, budgetFieldId: 'SYSTEM:BUDGET_MM' }));
          if (this.descriptionConfig().fullTemplate === DEFAULT_DESCRIPTION_TEMPLATE) {
            this.descriptionConfig.update((cfg) => ({
              ...cfg,
              fullTemplate: DEFAULT_DPM_DESCRIPTION_TEMPLATE
            }));
          }
        }
        const user = await this.dpmApi.getCurrentUser(tab.tabId);
        this.currentUser.set(user);
      } else {
        if (prevPlatform === 'dpm' && this.budgetConfig().budgetFieldId === 'SYSTEM:BUDGET_MM') {
          this.budgetConfig.update((cfg) => ({ ...cfg, budgetFieldId: '' }));
          this.allFields.set([]);
        }
        const user = await this.jiraApi.getCurrentUser(tab.tabId);
        this.currentUser.set(user);
      }
    } catch (err) {
      this.currentUser.set(null);
      this.connectionError.set(
        err instanceof Error ? err.message : 'Không thể xác thực phiên đăng nhập.'
      );
    } finally {
      this.connecting.set(false);
    }
  }

  async grabJqlFromActiveTab(): Promise<void> {
    this.scanError.set(null);
    const currentPlatform = this.platform();
    const tab = await this.bridge.findTabForPlatform(currentPlatform);
    if (!tab) {
      this.connectionError.set(
        currentPlatform === 'dpm'
          ? 'Không tìm thấy tab DPM Workhub đang mở để đọc URL.'
          : 'Không tìm thấy tab Jira đang mở để đọc URL.'
      );
      return;
    }

    this.connectedTab.set(tab);

    if (currentPlatform === 'dpm') {
      const captured = await this.bridge.getCapturedDpmFilter();
      if (captured) {
        this.dpmFilterInput.set(JSON.stringify(captured, null, 2));
        await this.persistConfig();
        return;
      }
      if (tab.url.includes('/pms/workhub/issues')) {
        this.dpmFilterInput.set(tab.url);
        await this.persistConfig();
        return;
      }
      this.scanError.set(
        'Tab DPM hiện tại chưa có bộ lọc. Hãy bấm nút "Lọc" trên trang tìm kiếm issue rồi bấm lại nút này, hoặc dán URL/JSON filter trực tiếp.'
      );
      return;
    }

    const extracted = extractJqlOrFilter(tab.url);
    if (extracted.kind === 'jql') {
      this.jqlInput.set(extracted.value);
      await this.persistConfig();
      return;
    }

    if (extracted.kind === 'filter') {
      try {
        const resolved = await this.jiraApi.resolveFilterJql(tab.tabId, extracted.value);
        this.jqlInput.set(resolved);
        await this.persistConfig();
      } catch (err) {
        this.scanError.set(
          err instanceof Error ? err.message : 'Không giải mã được saved filter từ URL.'
        );
      }
      return;
    }

    this.scanError.set(
      'Tab Jira hiện tại chưa có tham số ?jql= hoặc ?filter=. Bạn có thể dán thẳng link hoặc JQL vào ô bên trên.'
    );
  }

  async scanAndPreview(): Promise<void> {
    this.scanError.set(null);
    this.confirmingExecute.set(false);
    this.execSummary.set(null);

    if (!this.isExtensionEnv()) {
      this.scanError.set('Cần mở dưới dạng Chrome Extension để quét dữ liệu.');
      return;
    }

    const activePlatform = this.platform();
    let tab = this.connectedTab();
    if (!tab || tab.platform !== activePlatform) {
      await this.refreshConnection(activePlatform);
      tab = this.connectedTab();
    }
    if (!tab) {
      this.scanError.set(
        activePlatform === 'dpm'
          ? 'Chưa kết nối được tới tab dpm.viettelsoftware.com.'
          : 'Chưa kết nối được tới tab jira.viettelsoftware.com.'
      );
      return;
    }

    if (activePlatform === 'dpm') {
      await this.scanDpmAndPreview(tab);
      return;
    }

    const extracted = extractJqlOrFilter(this.jqlInput());
    if (extracted.kind === 'empty') {
      this.scanError.set('Vui lòng nhập link Jira có ?jql= hoặc câu truy vấn JQL hợp lệ.');
      return;
    }

    this.scanning.set(true);
    this.scanProgress.set({ loaded: 0, total: 0 });

    try {
      await this.persistConfig();

      if (!this.currentUser()) {
        const user = await this.jiraApi.getCurrentUser(tab.tabId);
        this.currentUser.set(user);
      }

      let jql = extracted.value;
      if (extracted.kind === 'filter') {
        jql = await this.jiraApi.resolveFilterJql(tab.tabId, extracted.value);
        this.jqlInput.set(jql);
      }

      let fields = this.allFields();
      if (fields.length === 0) {
        fields = await this.jiraApi.getFields(tab.tabId);
        this.allFields.set(fields);
      }

      const issues = await this.jiraApi.searchAllIssues(tab.tabId, jql, (loaded, total) => {
        this.scanProgress.set({ loaded, total });
      });
      this.rawIssues.set(issues);
      this.hasScanned.set(true);

      // Auto-detect Budget field if not yet chosen or invalid.
      const currentBudgetId = this.budgetConfig().budgetFieldId;
      const fieldExists = fields.some((f) => f.id === currentBudgetId);
      if (!currentBudgetId || !fieldExists) {
        const detectedId = detectBestBudgetField(
          fields,
          issues,
          this.budgetConfig().currentBudgetValue
        );
        if (detectedId) {
          this.budgetConfig.update((cfg) => ({ ...cfg, budgetFieldId: detectedId }));
          await this.persistConfig();
        }
      }

      // Compute preliminary plan without editmeta so we only query editmeta for candidate groups.
      const preliminary = planBulkUpdates(
        issues,
        fields,
        this.budgetConfig(),
        this.titleConfig(),
        new Map(),
        Math.random,
        this.descriptionConfig()
      );

      const candidateGroupReps = new Map<string, string>();
      for (const item of preliminary) {
        if (!item.willUpdateBudget && !item.willUpdateSummary && !item.willUpdateDescription) {
          continue;
        }
        const raw = issues.find((i) => i.key === item.key);
        if (!raw) {
          continue;
        }
        const groupKey = getEditMetaGroupKey(raw);
        if (!candidateGroupReps.has(groupKey)) {
          candidateGroupReps.set(groupKey, raw.key);
        }
      }

      const editMetaMap = new Map<string, Set<string>>();
      for (const [groupKey, sampleKey] of candidateGroupReps.entries()) {
        try {
          const editableSet = await this.jiraApi.getEditMetaFieldIds(tab.tabId, sampleKey);
          editMetaMap.set(groupKey, editableSet);
        } catch {
          // If editmeta lookup fails for a group, don't block preview; Jira PUT will validate.
        }
      }
      this.editMetaByGroup.set(editMetaMap);

      this.recomputePlan(false);
    } catch (err) {
      this.scanError.set(
        err instanceof Error ? err.message : 'Lỗi không xác định khi quét dữ liệu Jira.'
      );
    } finally {
      this.scanning.set(false);
      this.scanProgress.set(null);
    }
  }

  private async scanDpmAndPreview(tab: JiraTabInfo): Promise<void> {
    this.scanning.set(true);
    this.scanProgress.set({ loaded: 0, total: 0 });

    try {
      await this.persistConfig();

      if (!this.currentUser()) {
        const user = await this.dpmApi.getCurrentUser(tab.tabId);
        this.currentUser.set(user);
      }

      const dpmFields = this.dpmApi.getDefaultFields();
      this.allFields.set(dpmFields);
      if (this.budgetConfig().budgetFieldId !== 'SYSTEM:BUDGET_MM') {
        this.budgetConfig.update((cfg) => ({ ...cfg, budgetFieldId: 'SYSTEM:BUDGET_MM' }));
        await this.persistConfig();
      }

      const filterPayload = parseDpmFilterFromInput(this.dpmFilterInput());
      const issues = await this.dpmApi.searchAllIssues(
        tab.tabId,
        filterPayload,
        (loaded, total) => {
          this.scanProgress.set({ loaded, total });
        }
      );

      this.rawIssues.set(issues);
      this.editMetaByGroup.set(new Map());
      this.hasScanned.set(true);
      this.recomputePlan(false);
    } catch (err) {
      this.scanError.set(
        err instanceof Error ? err.message : 'Lỗi không xác định khi quét dữ liệu DPM Workhub.'
      );
    } finally {
      this.scanning.set(false);
      this.scanProgress.set(null);
    }
  }

  async loadDpmDescriptionForIssue(issueKey: string): Promise<void> {
    const tab = this.connectedTab();
    if (!tab || tab.platform !== 'dpm') {
      return;
    }

    this.loadingDetailKeys.update((prev) => {
      const next = new Set(prev);
      next.add(issueKey);
      return next;
    });

    try {
      const detail = await this.dpmApi.getIssueDetail(tab.tabId, issueKey);
      this.applyDpmDetailsToRawIssues(new Map([[issueKey, detail]]));
      this.recomputePlan(true);
    } catch (err) {
      this.setItemExecState(
        issueKey,
        'error',
        err instanceof Error ? err.message : `Không tải được Description cho ${issueKey}`
      );
    } finally {
      this.loadingDetailKeys.update((prev) => {
        const next = new Set(prev);
        next.delete(issueKey);
        return next;
      });
    }
  }

  async loadDpmDescriptionsForFiltered(): Promise<void> {
    const tab = this.connectedTab();
    if (!tab || tab.platform !== 'dpm' || this.loadingDescriptions()) {
      return;
    }

    const keys = this.filteredItems()
      .filter((item) => !item.descriptionLoaded)
      .map((item) => item.key);
    if (keys.length === 0) {
      return;
    }

    this.loadingDescriptions.set(true);
    this.descLoadProgress.set({ done: 0, total: keys.length });
    this.scanError.set(null);

    const detailMap = new Map<string, Awaited<ReturnType<DpmApiService['getIssueDetail']>>>();
    const BATCH_SIZE = 4;
    let done = 0;

    try {
      for (let i = 0; i < keys.length; i += BATCH_SIZE) {
        const batch = keys.slice(i, i + BATCH_SIZE);
        const results = await Promise.allSettled(
          batch.map((key) => this.dpmApi.getIssueDetail(tab.tabId, key))
        );
        for (let idx = 0; idx < batch.length; idx++) {
          const outcome = results[idx];
          if (outcome.status === 'fulfilled') {
            detailMap.set(batch[idx], outcome.value);
          }
          done++;
        }
        this.descLoadProgress.set({ done, total: keys.length });
      }

      if (detailMap.size > 0) {
        this.applyDpmDetailsToRawIssues(detailMap);
        this.recomputePlan(true);
      }
    } finally {
      this.loadingDescriptions.set(false);
      this.descLoadProgress.set(null);
    }
  }

  private applyDpmDetailsToRawIssues(
    detailByKey: ReadonlyMap<string, Awaited<ReturnType<DpmApiService['getIssueDetail']>>>
  ): void {
    const nextEditMeta = new Map(this.editMetaByGroup());

    this.rawIssues.update((issues) =>
      issues.map((issue) => {
        const detail = detailByKey.get(issue.key);
        if (!detail) {
          return issue;
        }
        if (detail.editableFields) {
          nextEditMeta.set(getEditMetaGroupKey(issue), detail.editableFields);
        }
        return {
          ...issue,
          fields: {
            ...issue.fields,
            description: detail.description,
            timespent:
              issue.fields.timespent !== null
                ? issue.fields.timespent
                : detail.loggedSeconds,
            'SYSTEM:BUDGET_MM':
              issue.fields['SYSTEM:BUDGET_MM'] !== null &&
              issue.fields['SYSTEM:BUDGET_MM'] !== undefined
                ? issue.fields['SYSTEM:BUDGET_MM']
                : detail.budgetMm
          }
        };
      })
    );

    this.editMetaByGroup.set(nextEditMeta);
  }

  updateActiveQueryInput(value: string): void {
    if (this.platform() === 'dpm') {
      this.dpmFilterInput.set(value);
    } else {
      this.jqlInput.set(value);
    }
    void this.persistConfig();
  }

  updateBudgetConfig(patch: Partial<BudgetRuleConfig>): void {
    this.budgetConfig.update((prev) => ({ ...prev, ...patch }));
    void this.persistConfig();
    if (this.hasScanned()) {
      this.recomputePlan(true);
    }
  }

  updateTitleConfig(patch: Partial<DuplicateTitleRuleConfig>): void {
    this.titleConfig.update((prev) => ({ ...prev, ...patch }));
    void this.persistConfig();
    if (this.hasScanned()) {
      this.recomputePlan(true);
    }
  }

  updateDescriptionConfig(patch: Partial<DescriptionRuleConfig>): void {
    this.descriptionConfig.update((prev) => ({ ...prev, ...patch }));
    void this.persistConfig();
    if (this.hasScanned()) {
      this.recomputePlan(true);
    }
  }

  restoreDefaultDescriptionTemplate(): void {
    this.updateDescriptionConfig({
      fullTemplate:
        this.platform() === 'dpm'
          ? DEFAULT_DPM_DESCRIPTION_TEMPLATE
          : DEFAULT_DESCRIPTION_TEMPLATE
    });
  }

  restoreDefaultTitlePool(): void {
    this.updateTitleConfig({ poolText: DEFAULT_TITLE_POOL.join('\n') });
  }

  reshuffleTitles(): void {
    if (this.hasScanned()) {
      this.recomputePlan(false);
    }
  }

  setManualSummary(issueKey: string, nextValue: string): void {
    const descCfg = this.descriptionConfig();
    const pool = this.poolItems();

    this.plannedItems.update((items) =>
      items.map((item) => {
        if (item.key !== issueKey) {
          return item;
        }
        const override = nextValue === item.proposedSummary ? null : nextValue;
        const effectiveSummary = (override ?? item.proposedSummary).trim();
        const summaryChanged =
          effectiveSummary.length > 0 &&
          normalizeSummaryKey(effectiveSummary) !== normalizeSummaryKey(item.originalSummary);

        let nextDescFields: Pick<
          PlannedIssueUpdate,
          'mappedTaskName' | 'willUpdateDescription' | 'proposedDescription' | 'descriptionChangedSlots'
        > = {
          mappedTaskName: item.mappedTaskName,
          willUpdateDescription: item.willUpdateDescription,
          proposedDescription: item.proposedDescription,
          descriptionChangedSlots: item.descriptionChangedSlots
        };

        if (
          descCfg.enabled &&
          item.manualDescriptionOverride === null &&
          (descCfg.applyScope === 'all_issues' || item.willUpdateSummary || summaryChanged)
        ) {
          const recomputedDesc = computeProposedDescription(
            item.originalDescription,
            effectiveSummary,
            item.key,
            pool,
            descCfg
          );
          nextDescFields = {
            mappedTaskName: recomputedDesc.mappedTaskName,
            willUpdateDescription: recomputedDesc.changed,
            proposedDescription: recomputedDesc.proposedDescription,
            descriptionChangedSlots: recomputedDesc.changedSlots
          };
        }

        const effectiveDesc = item.manualDescriptionOverride ?? nextDescFields.proposedDescription;
        const descChanged =
          normalizeDescriptionForCompare(effectiveDesc) !==
          normalizeDescriptionForCompare(item.originalDescription);

        return {
          ...item,
          manualSummaryOverride: override,
          ...nextDescFields,
          selected:
            (summaryChanged && item.editableSummary) ||
            (descChanged && item.editableDescription) ||
            (item.willUpdateBudget && item.editableBudget)
              ? true
              : item.selected,
          execStatus: 'idle',
          execError: null
        };
      })
    );
  }

  resetManualSummary(issueKey: string): void {
    const descCfg = this.descriptionConfig();
    const pool = this.poolItems();

    this.plannedItems.update((items) =>
      items.map((item) => {
        if (item.key !== issueKey) {
          return item;
        }
        let nextDescFields: Pick<
          PlannedIssueUpdate,
          'mappedTaskName' | 'willUpdateDescription' | 'proposedDescription' | 'descriptionChangedSlots'
        > = {
          mappedTaskName: item.mappedTaskName,
          willUpdateDescription: item.willUpdateDescription,
          proposedDescription: item.proposedDescription,
          descriptionChangedSlots: item.descriptionChangedSlots
        };

        if (
          descCfg.enabled &&
          item.manualDescriptionOverride === null &&
          (descCfg.applyScope === 'all_issues' || item.willUpdateSummary)
        ) {
          const recomputedDesc = computeProposedDescription(
            item.originalDescription,
            item.proposedSummary,
            item.key,
            pool,
            descCfg
          );
          nextDescFields = {
            mappedTaskName: recomputedDesc.mappedTaskName,
            willUpdateDescription: recomputedDesc.changed,
            proposedDescription: recomputedDesc.proposedDescription,
            descriptionChangedSlots: recomputedDesc.changedSlots
          };
        }

        return {
          ...item,
          manualSummaryOverride: null,
          ...nextDescFields,
          execStatus: 'idle',
          execError: null
        };
      })
    );
  }

  setManualDescription(issueKey: string, nextValue: string): void {
    this.plannedItems.update((items) =>
      items.map((item) => {
        if (item.key !== issueKey) {
          return item;
        }
        const override = nextValue === item.proposedDescription ? null : nextValue;
        const effectiveDesc = override ?? item.proposedDescription;
        const descChanged =
          normalizeDescriptionForCompare(effectiveDesc) !==
          normalizeDescriptionForCompare(item.originalDescription);

        return {
          ...item,
          manualDescriptionOverride: override,
          selected:
            (descChanged && item.editableDescription) ||
            (item.willUpdateBudget && item.editableBudget) ||
            (item.willUpdateSummary && item.editableSummary)
              ? true
              : item.selected,
          execStatus: 'idle',
          execError: null
        };
      })
    );
  }

  resetManualDescription(issueKey: string): void {
    this.plannedItems.update((items) =>
      items.map((item) =>
        item.key === issueKey
          ? { ...item, manualDescriptionOverride: null, execStatus: 'idle', execError: null }
          : item
      )
    );
  }

  toggleSelectItem(issueKey: string): void {
    this.plannedItems.update((items) =>
      items.map((item) =>
        item.key === issueKey ? { ...item, selected: !item.selected } : item
      )
    );
  }

  toggleSelectAllFiltered(): void {
    const budgetFieldId = this.budgetConfig().budgetFieldId;
    const filteredKeys = new Set(
      this.filteredItems()
        .filter((item) => Object.keys(buildUpdatePayload(item, budgetFieldId)).length > 0)
        .map((item) => item.key)
    );
    const targetChecked = !this.allFilteredSelectableChecked();

    this.plannedItems.update((items) =>
      items.map((item) =>
        filteredKeys.has(item.key) ? { ...item, selected: targetChecked } : item
      )
    );
  }

  requestConfirmation(): void {
    if (this.stats().selectedCount > 0 && !this.executing()) {
      this.confirmingExecute.set(true);
    }
  }

  cancelConfirmation(): void {
    this.confirmingExecute.set(false);
  }

  requestStopExecution(): void {
    if (this.executing()) {
      this.cancelRequested.set(true);
    }
  }

  async openIssue(issueKey: string): Promise<void> {
    if (this.platform() === 'dpm') {
      const origin = this.connectedTab()?.origin ?? DEFAULT_DPM_ORIGIN;
      await this.bridge.openIssueInTab(
        `${origin}/pms/workhub/issues/${encodeURIComponent(issueKey)}`
      );
      return;
    }

    const origin = this.connectedTab()?.origin ?? DEFAULT_JIRA_ORIGIN;
    await this.bridge.openIssueInTab(`${origin}/browse/${encodeURIComponent(issueKey)}`);
  }

  async executeSelected(onlyFailed = false): Promise<void> {
    const tab = this.connectedTab();
    if (!tab) {
      this.scanError.set('Mất kết nối tab Jira. Hãy kết nối lại.');
      return;
    }

    const budgetFieldId = this.budgetConfig().budgetFieldId;
    const targets = this.plannedItems().filter((item) => {
      if (onlyFailed) {
        return item.execStatus === 'error' && Object.keys(buildUpdatePayload(item, budgetFieldId)).length > 0;
      }
      return item.selected && Object.keys(buildUpdatePayload(item, budgetFieldId)).length > 0;
    });

    if (targets.length === 0) {
      return;
    }

    this.confirmingExecute.set(false);
    this.executing.set(true);
    this.cancelRequested.set(false);
    this.execSummary.set({
      total: targets.length,
      done: 0,
      success: 0,
      failed: 0,
      finished: false,
      cancelled: false
    });

    let done = 0;
    let success = 0;
    let failed = 0;

    for (const target of targets) {
      if (this.cancelRequested()) {
        break;
      }

      const payload = buildUpdatePayload(target, budgetFieldId);
      if (Object.keys(payload).length === 0) {
        continue;
      }

      this.setItemExecState(target.key, 'updating', null);

      try {
        if (this.platform() === 'dpm') {
          await this.dpmApi.updateIssue(tab.tabId, target.key, payload);
        } else {
          await this.jiraApi.updateIssue(tab.tabId, target.key, payload);
        }
        success++;
        this.setItemExecState(target.key, 'success', null);
      } catch (err) {
        failed++;
        const msg = err instanceof Error ? err.message : 'Lỗi không xác định khi cập nhật';
        this.setItemExecState(target.key, 'error', msg);
      }

      done++;
      this.execSummary.set({
        total: targets.length,
        done,
        success,
        failed,
        finished: false,
        cancelled: false
      });

      if (!this.cancelRequested() && done < targets.length) {
        await sleep(UPDATE_DELAY_MS);
      }
    }

    this.executing.set(false);
    this.execSummary.set({
      total: targets.length,
      done,
      success,
      failed,
      finished: true,
      cancelled: this.cancelRequested()
    });
    this.cancelRequested.set(false);
  }

  private setItemExecState(
    issueKey: string,
    status: PlannedIssueUpdate['execStatus'],
    error: string | null
  ): void {
    this.plannedItems.update((items) =>
      items.map((item) =>
        item.key === issueKey ? { ...item, execStatus: status, execError: error } : item
      )
    );
  }

  private recomputePlan(preserveManualOverrides: boolean): void {
    const previousByKey = new Map(this.plannedItems().map((item) => [item.key, item]));
    const descCfg = this.descriptionConfig();
    const pool = this.poolItems();
    const nextPlan = planBulkUpdates(
      this.rawIssues(),
      this.allFields(),
      this.budgetConfig(),
      this.titleConfig(),
      this.editMetaByGroup(),
      Math.random,
      descCfg
    );

    if (!preserveManualOverrides || previousByKey.size === 0) {
      this.plannedItems.set(nextPlan);
      return;
    }

    const merged = nextPlan.map((item) => {
      const prev = previousByKey.get(item.key);
      if (!prev) {
        return item;
      }

      const prevEffectiveSummary = prev.manualSummaryOverride ?? prev.proposedSummary;
      const prevSummaryChanged =
        prevEffectiveSummary.trim().length > 0 &&
        normalizeSummaryKey(prevEffectiveSummary) !== normalizeSummaryKey(prev.originalSummary);
      const prevEffectiveDesc = prev.manualDescriptionOverride ?? prev.proposedDescription;
      const prevDescChanged =
        normalizeDescriptionForCompare(prevEffectiveDesc) !==
        normalizeDescriptionForCompare(prev.originalDescription);

      const prevHadActionable =
        (prev.willUpdateBudget && prev.editableBudget) ||
        ((prev.willUpdateSummary || (prev.manualSummaryOverride !== null && prevSummaryChanged)) &&
          prev.editableSummary) ||
        ((prev.willUpdateDescription || (prev.manualDescriptionOverride !== null && prevDescChanged)) &&
          prev.editableDescription);

      const manualSummaryOverride = prev.manualSummaryOverride;
      const manualDescriptionOverride = prev.manualDescriptionOverride;
      const effectiveSummary = manualSummaryOverride ?? item.proposedSummary;
      const summaryChanged =
        effectiveSummary.trim().length > 0 &&
        normalizeSummaryKey(effectiveSummary) !== normalizeSummaryKey(item.originalSummary);

      let nextDescFields: Pick<
        PlannedIssueUpdate,
        'mappedTaskName' | 'willUpdateDescription' | 'proposedDescription' | 'descriptionChangedSlots'
      > = {
        mappedTaskName: item.mappedTaskName,
        willUpdateDescription: item.willUpdateDescription,
        proposedDescription: item.proposedDescription,
        descriptionChangedSlots: item.descriptionChangedSlots
      };

      if (
        manualSummaryOverride !== null &&
        descCfg.enabled &&
        manualDescriptionOverride === null &&
        (descCfg.applyScope === 'all_issues' || item.willUpdateSummary || summaryChanged)
      ) {
        const recomputedDesc = computeProposedDescription(
          item.originalDescription,
          effectiveSummary,
          item.key,
          pool,
          descCfg
        );
        nextDescFields = {
          mappedTaskName: recomputedDesc.mappedTaskName,
          willUpdateDescription: recomputedDesc.changed,
          proposedDescription: recomputedDesc.proposedDescription,
          descriptionChangedSlots: recomputedDesc.changedSlots
        };
      }

      const effectiveDesc = manualDescriptionOverride ?? nextDescFields.proposedDescription;
      const descChanged =
        normalizeDescriptionForCompare(effectiveDesc) !==
        normalizeDescriptionForCompare(item.originalDescription);

      const nowHasActionable =
        (item.willUpdateBudget && item.editableBudget) ||
        ((item.willUpdateSummary || (manualSummaryOverride !== null && summaryChanged)) &&
          item.editableSummary &&
          summaryChanged) ||
        ((nextDescFields.willUpdateDescription || (manualDescriptionOverride !== null && descChanged)) &&
          item.editableDescription &&
          descChanged);

      return {
        ...item,
        ...nextDescFields,
        manualSummaryOverride,
        manualDescriptionOverride,
        selected: !nowHasActionable ? false : prevHadActionable ? prev.selected : true
      };
    });

    this.plannedItems.set(merged);
  }

  private async loadPersistedConfig(): Promise<void> {
    const saved = await this.bridge.loadStorage<PersistedConfig>(STORAGE_KEY);
    if (!saved) {
      return;
    }

    if (saved.preferredPlatform === 'dpm' || saved.preferredPlatform === 'jira') {
      this.platform.set(saved.preferredPlatform);
    }
    if (typeof saved.jqlInput === 'string' && saved.jqlInput.trim()) {
      this.jqlInput.set(saved.jqlInput);
    }
    if (typeof saved.dpmFilterInput === 'string' && saved.dpmFilterInput.trim()) {
      this.dpmFilterInput.set(saved.dpmFilterInput);
    }
    if (saved.budgetRule) {
      this.budgetConfig.set({
        ...createDefaultBudgetConfig(),
        ...saved.budgetRule
      });
    }
    if (saved.titleRule) {
      this.titleConfig.set({
        ...createDefaultTitleConfig(),
        ...saved.titleRule
      });
    }
    if (saved.descriptionRule) {
      this.descriptionConfig.set({
        ...createDefaultDescriptionConfig(),
        ...saved.descriptionRule
      });
    }
  }

  private async persistConfig(): Promise<void> {
    const payload: PersistedConfig = {
      preferredPlatform: this.platform(),
      jqlInput: this.jqlInput(),
      dpmFilterInput: this.dpmFilterInput(),
      budgetRule: this.budgetConfig(),
      titleRule: this.titleConfig(),
      descriptionRule: this.descriptionConfig()
    };
    await this.bridge.saveStorage(STORAGE_KEY, payload);
  }
}
