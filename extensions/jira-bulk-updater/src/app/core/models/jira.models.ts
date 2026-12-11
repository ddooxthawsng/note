export type PlatformType = 'jira' | 'dpm';

export interface JiraFieldMeta {
  id: string;
  name: string;
  custom: boolean;
  schema?: {
    type?: string;
    custom?: string;
  };
}

export interface JiraUser {
  name?: string;
  key?: string;
  displayName: string;
  emailAddress?: string;
}

export interface JiraIssueFields {
  summary: string;
  description?: string | null;
  timespent: number | null;
  endDate?: string | null;
  status?: {
    id?: string;
    name: string;
  };
  issuetype?: {
    id?: string;
    name: string;
  };
  project?: {
    id?: string;
    key: string;
    name?: string;
  };
  [key: string]: unknown;
}

export interface JiraIssueRaw {
  id: string;
  key: string;
  fields: JiraIssueFields;
}

export interface JiraTabInfo {
  tabId: number;
  url: string;
  title: string;
  origin: string;
  platform: PlatformType;
}

export interface DpmSearchFilterPayload {
  keyword: string | null;
  projectIds: number[];
  issueTypeIds: number[];
  issueTypeLevels: string[];
  statusCategories: string[];
  statusIds: number[];
  assigneeUsernames: string[];
  assigneeCurrentUser: boolean;
  reporterUsernames: string[];
  priorities: string[];
  componentIds: number[];
  fixVersionIds: number[];
  sprintIds: number[];
  epicIds: number[];
  parentIds: number[];
  noSprint: boolean;
  conditions: unknown[];
  fieldFilters?: unknown[];
  orGroups?: unknown[];
  sortField: string;
  sortOrder: string;
  columns: string[];
  page: number;
  size: number;
}

export interface JiraFetchRequest {
  path: string;
  method?: 'GET' | 'POST' | 'PUT';
  body?: unknown;
}

export interface JiraFetchResponse<T = unknown> {
  ok: boolean;
  status: number;
  data?: T;
  errorMessage?: string;
}

export type TimeSpentOperator = 'eq' | 'gte' | 'lte' | 'any';

export interface BudgetRuleConfig {
  enabled: boolean;
  budgetFieldId: string;
  timeSpentOperator: TimeSpentOperator;
  timeSpentHours: number;
  currentBudgetValue: string;
  targetBudgetValue: string;
}

export type TitleFormatMode =
  | 'preserve_leading_tags'
  | 'append_to_original'
  | 'replace_all'
  | 'custom_template';

export interface DuplicateTitleRuleConfig {
  enabled: boolean;
  renameAllInDuplicateGroup: boolean;
  formatMode: TitleFormatMode;
  middlePrefix: string;
  customTemplate: string;
  poolText: string;
}

export type DescriptionUpdateMode = 'sync_sections' | 'find_replace' | 'full_template';

export type DescriptionApplyScope = 'all_issues' | 'only_renamed_summary';

export type DescriptionNameStrategy =
  | 'action_and_feature'
  | 'body_without_tags'
  | 'feature_only'
  | 'custom_name_template';

export interface DescriptionRuleConfig {
  enabled: boolean;
  mode: DescriptionUpdateMode;
  applyScope: DescriptionApplyScope;
  nameStrategy: DescriptionNameStrategy;
  customNameTemplate: string;
  findText: string;
  replaceText: string;
  fullTemplate: string;
  fallbackToTemplateIfEmpty: boolean;
}

export type IssueExecStatus = 'idle' | 'updating' | 'success' | 'error';

export type PreviewFilterTab = 'needs_update' | 'budget' | 'duplicate' | 'description' | 'all';

export interface PlannedIssueUpdate {
  key: string;
  issueId: string;
  statusName: string;
  projectKey: string;
  issuetypeName: string;
  endDate: string | null;
  timespentSeconds: number | null;
  timespentDisplay: string;
  originalSummary: string;
  duplicateGroupSize: number;
  duplicateIndex: number;
  isDuplicateTitle: boolean;
  currentBudgetRaw: unknown;
  currentBudgetDisplay: string;
  willUpdateBudget: boolean;
  proposedBudgetDisplay: string;
  proposedBudgetPayload: unknown;
  willUpdateSummary: boolean;
  proposedSummary: string;
  manualSummaryOverride: string | null;
  originalDescription: string;
  descriptionLoaded: boolean;
  mappedTaskName: string;
  willUpdateDescription: boolean;
  proposedDescription: string;
  manualDescriptionOverride: string | null;
  descriptionChangedSlots: string[];
  editableBudget: boolean;
  editableSummary: boolean;
  editableDescription: boolean;
  editWarning: string | null;
  selected: boolean;
  execStatus: IssueExecStatus;
  execError: string | null;
}

export interface PersistedConfig {
  preferredPlatform?: PlatformType;
  jqlInput: string;
  dpmFilterInput?: string;
  budgetRule: BudgetRuleConfig;
  titleRule: DuplicateTitleRuleConfig;
  descriptionRule?: DescriptionRuleConfig;
}

export interface ExtractedJqlResult {
  kind: 'jql' | 'filter' | 'empty';
  value: string;
}
