import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import {
  DescriptionApplyScope,
  DescriptionNameStrategy,
  DescriptionUpdateMode,
  PlannedIssueUpdate,
  PreviewFilterTab,
  TimeSpentOperator,
  TitleFormatMode
} from '../../core/models/jira.models';
import {
  buildUpdatePayload,
  getEffectiveDescription,
  getEffectiveSummary,
  normalizeDescriptionForCompare,
  normalizeSummaryKey
} from '../../core/utils/jira-helpers';
import { BulkUpdaterStore } from './bulk-updater.store';

@Component({
  selector: 'app-bulk-updater',
  standalone: true,
  templateUrl: './bulk-updater.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class BulkUpdaterComponent implements OnInit {
  readonly store = inject(BulkUpdaterStore);

  readonly budgetExpanded = signal<boolean>(true);
  readonly titleExpanded = signal<boolean>(true);
  readonly poolExpanded = signal<boolean>(false);
  readonly descriptionExpanded = signal<boolean>(true);
  readonly descTemplateExpanded = signal<boolean>(false);
  readonly expandedDescriptions = signal<Set<string>>(new Set());
  readonly showOriginalDescriptionKeys = signal<Set<string>>(new Set());

  ngOnInit(): void {
    void this.store.init();
  }

  toggleBudgetExpanded(): void {
    this.budgetExpanded.update((v) => !v);
  }

  toggleTitleExpanded(): void {
    this.titleExpanded.update((v) => !v);
  }

  togglePoolExpanded(): void {
    this.poolExpanded.update((v) => !v);
  }

  toggleDescriptionExpanded(): void {
    this.descriptionExpanded.update((v) => !v);
  }

  toggleDescTemplateExpanded(): void {
    this.descTemplateExpanded.update((v) => !v);
  }

  onActiveQueryInput(event: Event): void {
    const value = (event.target as HTMLTextAreaElement).value;
    this.store.updateActiveQueryInput(value);
  }

  onBudgetEnabledChange(event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.store.updateBudgetConfig({ enabled: checked });
  }

  onBudgetFieldChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.store.updateBudgetConfig({ budgetFieldId: value });
  }

  onTimeSpentOpChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value as TimeSpentOperator;
    this.store.updateBudgetConfig({ timeSpentOperator: value });
  }

  onTimeSpentHoursInput(event: Event): void {
    const raw = (event.target as HTMLInputElement).value;
    const parsed = Number(raw);
    this.store.updateBudgetConfig({
      timeSpentHours: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
    });
  }

  onCurrentBudgetInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.store.updateBudgetConfig({ currentBudgetValue: value });
  }

  onTargetBudgetInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.store.updateBudgetConfig({ targetBudgetValue: value });
  }

  onTitleEnabledChange(event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.store.updateTitleConfig({ enabled: checked });
  }

  setRenameAll(renameAll: boolean): void {
    this.store.updateTitleConfig({ renameAllInDuplicateGroup: renameAll });
  }

  onFormatModeChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value as TitleFormatMode;
    this.store.updateTitleConfig({ formatMode: value });
  }

  onMiddlePrefixInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.store.updateTitleConfig({ middlePrefix: value });
  }

  onCustomTemplateInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.store.updateTitleConfig({ customTemplate: value });
  }

  onPoolTextInput(event: Event): void {
    const value = (event.target as HTMLTextAreaElement).value;
    this.store.updateTitleConfig({ poolText: value });
  }

  onDescriptionEnabledChange(event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.store.updateDescriptionConfig({ enabled: checked });
  }

  setDescriptionScope(scope: DescriptionApplyScope): void {
    this.store.updateDescriptionConfig({ applyScope: scope });
  }

  onDescriptionModeChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value as DescriptionUpdateMode;
    this.store.updateDescriptionConfig({ mode: value });
  }

  onDescriptionNameStrategyChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value as DescriptionNameStrategy;
    this.store.updateDescriptionConfig({ nameStrategy: value });
  }

  onDescriptionCustomNameTemplateInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.store.updateDescriptionConfig({ customNameTemplate: value });
  }

  onDescriptionFallbackEmptyChange(event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.store.updateDescriptionConfig({ fallbackToTemplateIfEmpty: checked });
  }

  onDescriptionFindInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.store.updateDescriptionConfig({ findText: value });
  }

  onDescriptionReplaceInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.store.updateDescriptionConfig({ replaceText: value });
  }

  onDescriptionTemplateInput(event: Event): void {
    const value = (event.target as HTMLTextAreaElement).value;
    this.store.updateDescriptionConfig({ fullTemplate: value });
  }

  getDescriptionModeLabel(mode: DescriptionUpdateMode): string {
    switch (mode) {
      case 'sync_sections':
        return 'Đồng bộ 3 mục';
      case 'find_replace':
        return 'Tìm & thay';
      case 'full_template':
        return 'Template đầy đủ';
    }
  }

  onSearchInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.store.searchText.set(value);
  }

  setFilterTab(tab: PreviewFilterTab): void {
    this.store.filterTab.set(tab);
  }

  onManualSummaryInput(issueKey: string, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.store.setManualSummary(issueKey, value);
  }

  onManualDescriptionInput(issueKey: string, event: Event): void {
    const value = (event.target as HTMLTextAreaElement).value;
    this.store.setManualDescription(issueKey, value);
  }

  toggleItemDescription(item: PlannedIssueUpdate): void {
    const willExpand = !this.expandedDescriptions().has(item.key);
    this.expandedDescriptions.update((prev) => {
      const next = new Set(prev);
      if (willExpand) {
        next.add(item.key);
      } else {
        next.delete(item.key);
      }
      return next;
    });

    if (willExpand && this.store.platform() === 'dpm' && !item.descriptionLoaded) {
      void this.store.loadDpmDescriptionForIssue(item.key);
    }
  }

  isLoadingDetail(issueKey: string): boolean {
    return this.store.loadingDetailKeys().has(issueKey);
  }

  isItemDescriptionExpanded(issueKey: string): boolean {
    return this.expandedDescriptions().has(issueKey);
  }

  toggleOriginalDescription(issueKey: string): void {
    this.showOriginalDescriptionKeys.update((prev) => {
      const next = new Set(prev);
      if (next.has(issueKey)) {
        next.delete(issueKey);
      } else {
        next.add(issueKey);
      }
      return next;
    });
  }

  isOriginalDescriptionShown(issueKey: string): boolean {
    return this.showOriginalDescriptionKeys().has(issueKey);
  }

  getEffectiveSummaryText(item: PlannedIssueUpdate): string {
    return getEffectiveSummary(item);
  }

  getEffectiveDescriptionText(item: PlannedIssueUpdate): string {
    return getEffectiveDescription(item);
  }

  hasSummaryDiff(item: PlannedIssueUpdate): boolean {
    const effective = getEffectiveSummary(item);
    return (
      effective.length > 0 &&
      normalizeSummaryKey(effective) !== normalizeSummaryKey(item.originalSummary)
    );
  }

  hasDescriptionDiff(item: PlannedIssueUpdate): boolean {
    const effective = getEffectiveDescription(item);
    return (
      normalizeDescriptionForCompare(effective) !==
      normalizeDescriptionForCompare(item.originalDescription)
    );
  }

  hasActionablePayload(item: PlannedIssueUpdate): boolean {
    const payload = buildUpdatePayload(item, this.store.budgetConfig().budgetFieldId);
    return Object.keys(payload).length > 0;
  }

  progressPercent(): number {
    const summary = this.store.execSummary();
    if (!summary || summary.total === 0) {
      return 0;
    }
    return Math.round((summary.done / summary.total) * 100);
  }
}
