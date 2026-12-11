import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_DESCRIPTION_TEMPLATE,
  DEFAULT_DPM_DESCRIPTION_TEMPLATE
} from '../src/app/core/constants/default-description-template';
import { DEFAULT_TITLE_POOL } from '../src/app/core/constants/default-title-pool';
import {
  BudgetRuleConfig,
  DescriptionRuleConfig,
  DuplicateTitleRuleConfig,
  JiraFieldMeta,
  JiraIssueRaw
} from '../src/app/core/models/jira.models';
import {
  buildDpmUpdateValues,
  buildUpdatePayload,
  computeProposedDescription,
  detectBestBudgetField,
  extractJqlOrFilter,
  extractJwtExpMs,
  extractLeadingBracketTags,
  extractMappedTaskName,
  formatGeneratedSummary,
  getEditMetaGroupKey,
  isJwtTokenUsable,
  mapDpmSearchItemToIssueRaw,
  matchesNumericOrStringValue,
  matchesTimeSpent,
  normalizeSummaryKey,
  parseDpmFilterFromInput,
  parseLocaleNumber,
  parsePoolItems,
  planBulkUpdates,
  serializeFieldValue,
  syncViettelDescriptionSections
} from '../src/app/core/utils/jira-helpers';

const SAMPLE_FIELDS: JiraFieldMeta[] = [
  { id: 'summary', name: 'Summary', custom: false, schema: { type: 'string' } },
  {
    id: 'customfield_10108',
    name: 'End date',
    custom: true,
    schema: { type: 'date' }
  },
  {
    id: 'customfield_10205',
    name: 'Budget',
    custom: true,
    schema: { type: 'number', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float' }
  },
  {
    id: 'customfield_10206',
    name: 'Remaining Budget',
    custom: true,
    schema: { type: 'string' }
  }
];

function makeIssue(
  key: string,
  summary: string,
  timespent: number | null,
  budget: unknown,
  statusName = 'In Progress',
  description: string | null = null
): JiraIssueRaw {
  return {
    id: key,
    key,
    fields: {
      summary,
      description,
      timespent,
      status: { name: statusName },
      issuetype: { name: 'Sub-task' },
      project: { key: 'VTHVTS0507' },
      customfield_10205: budget
    }
  };
}

describe('DEFAULT_TITLE_POOL', () => {
  it('contains all 67 non-empty entries', () => {
    assert.equal(DEFAULT_TITLE_POOL.length, 67);
    const parsed = parsePoolItems(DEFAULT_TITLE_POOL.join('\n'));
    assert.equal(parsed.length, 67);
  });
});

describe('extractJqlOrFilter', () => {
  it('extracts decoded JQL from the exact Jira URL', () => {
    const url =
      'https://jira.viettelsoftware.com/issues/?jql=project%20%3D%20VTHVTS0507%20AND%20issuetype%20%3D%20Sub-task%20AND%20%22End%20date%22%20%3E%3D%202026-11-1%20AND%20%22End%20date%22%20%3C%3D%202026-11-23%20AND%20assignee%20in%20(currentUser())%20ORDER%20BY%20cf%5B10108%5D%20DESC';
    const res = extractJqlOrFilter(url);
    assert.equal(res.kind, 'jql');
    assert.equal(
      res.value,
      'project = VTHVTS0507 AND issuetype = Sub-task AND "End date" >= 2026-11-1 AND "End date" <= 2026-11-23 AND assignee in (currentUser()) ORDER BY cf[10108] DESC'
    );
  });

  it('extracts filter id from saved filter URL', () => {
    const res = extractJqlOrFilter('https://jira.viettelsoftware.com/issues/?filter=12345');
    assert.deepEqual(res, { kind: 'filter', value: '12345' });
  });

  it('passes through raw JQL', () => {
    const res = extractJqlOrFilter('project = VTHVTS0507 AND assignee = currentUser()');
    assert.deepEqual(res, {
      kind: 'jql',
      value: 'project = VTHVTS0507 AND assignee = currentUser()'
    });
  });
});

describe('locale numbers & field serialization', () => {
  it('parses comma and dot decimals consistently', () => {
    assert.equal(parseLocaleNumber('0,38'), 0.38);
    assert.equal(parseLocaleNumber('0.4'), 0.4);
    assert.equal(parseLocaleNumber(' 1.234,5 '), 1234.5);
    assert.equal(parseLocaleNumber('abc'), null);
  });

  it('matches Jira float value 0.38 against Vietnamese "0,38"', () => {
    assert.equal(matchesNumericOrStringValue(0.38, '0,38'), true);
    assert.equal(matchesNumericOrStringValue('0,38', '0.38'), true);
    assert.equal(matchesNumericOrStringValue({ value: '0,38' }, '0.38'), true);
    assert.equal(matchesNumericOrStringValue(0.4, '0,38'), false);
  });

  it('serializes number, string, and option fields correctly', () => {
    assert.equal(serializeFieldValue('0,4', SAMPLE_FIELDS[2], 0.38), 0.4);
    assert.equal(serializeFieldValue('0,4', SAMPLE_FIELDS[3], '0,38'), '0,4');
    assert.deepEqual(
      serializeFieldValue(
        '0,4',
        { id: 'cf_opt', name: 'Opt', custom: true, schema: { type: 'option' } },
        { value: '0,38' }
      ),
      { value: '0,4' }
    );
  });
});

describe('matchesTimeSpent', () => {
  it('evaluates 4 hours (14400 seconds) accurately across operators', () => {
    assert.equal(matchesTimeSpent(14400, 'eq', 4), true);
    assert.equal(matchesTimeSpent(10800, 'eq', 4), false);
    assert.equal(matchesTimeSpent(null, 'eq', 4), false);
    assert.equal(matchesTimeSpent(18000, 'gte', 4), true);
    assert.equal(matchesTimeSpent(10800, 'lte', 4), true);
    assert.equal(matchesTimeSpent(null, 'any', 4), true);
  });
});

describe('detectBestBudgetField', () => {
  it('picks customfield_10205 named Budget with matching 0.38 values', () => {
    const issues = [
      makeIssue('VTHVTS0507-1', '[DEV] Task 1', 14400, 0.38),
      makeIssue('VTHVTS0507-2', '[DEV] Task 2', 14400, 0.5)
    ];
    const detected = detectBestBudgetField(SAMPLE_FIELDS, issues, '0,38');
    assert.equal(detected, 'customfield_10205');
  });
});

describe('extractLeadingBracketTags & formatGeneratedSummary', () => {
  it('preserves [DEV] [Key] prefix when formatting generated title', () => {
    const split = extractLeadingBracketTags('[DEV] [Key] Review A1 ...');
    assert.deepEqual(split, { tags: '[DEV] [Key]', body: 'Review A1 ...' });

    const formattedPreserve = formatGeneratedSummary(
      { key: 'VTHVTS0507-10', summary: '[DEV] [Key] Review A1 ...' },
      'Tra cứu đợt khảo sát giá mua tại Chi cục',
      { formatMode: 'preserve_leading_tags', middlePrefix: '', customTemplate: '' }
    );
    assert.equal(formattedPreserve, '[DEV] [Key] Tra cứu đợt khảo sát giá mua tại Chi cục');

    const formattedMiddle = formatGeneratedSummary(
      { key: 'VTHVTS0507-10', summary: '[DEV] [Key] Review A1 ...' },
      'Lập kế hoạch bán tại Chi cục',
      { formatMode: 'preserve_leading_tags', middlePrefix: 'Review', customTemplate: '' }
    );
    assert.equal(formattedMiddle, '[DEV] [Key] Review Lập kế hoạch bán tại Chi cục');

    const formattedAppend = formatGeneratedSummary(
      { key: 'VTHVTS0507-10', summary: '[DEV] [Key] Review A1' },
      'Quản lý thông báo',
      { formatMode: 'append_to_original', middlePrefix: '', customTemplate: '' }
    );
    assert.equal(formattedAppend, '[DEV] [Key] Review A1 - Quản lý thông báo');

    const formattedReplace = formatGeneratedSummary(
      { key: 'VTHVTS0507-10', summary: '[DEV] [Key] Review A1' },
      'Quản lý thông báo',
      { formatMode: 'replace_all', middlePrefix: '', customTemplate: '' }
    );
    assert.equal(formattedReplace, 'Quản lý thông báo');

    const formattedCustom = formatGeneratedSummary(
      { key: 'VTHVTS0507-10', summary: '[DEV] [Key] Review A1' },
      'Quản lý thông báo',
      { formatMode: 'custom_template', middlePrefix: '', customTemplate: '{tags} [{key}] {item}' }
    );
    assert.equal(formattedCustom, '[DEV] [Key] [VTHVTS0507-10] Quản lý thông báo');
  });
});

describe('planBulkUpdates & buildUpdatePayload', () => {
  const baseBudgetCfg: BudgetRuleConfig = {
    enabled: true,
    budgetFieldId: 'customfield_10205',
    timeSpentOperator: 'eq',
    timeSpentHours: 4,
    currentBudgetValue: '0,38',
    targetBudgetValue: '0,4'
  };

  const baseTitleCfg: DuplicateTitleRuleConfig = {
    enabled: true,
    renameAllInDuplicateGroup: false,
    formatMode: 'preserve_leading_tags',
    middlePrefix: '',
    customTemplate: '{tags} {item}',
    poolText: DEFAULT_TITLE_POOL.join('\n')
  };

  it('leaves unique titles untouched and updates only duplicates + matching budget issues', () => {
    const issues: JiraIssueRaw[] = [
      makeIssue('VTHVTS0507-1', '[DEV] [Key] Unique Task', 14400, 0.38),
      makeIssue('VTHVTS0507-2', '[DEV] [Key] Review A1 ...', 7200, 0.38),
      makeIssue('VTHVTS0507-3', '[DEV] [Key] Review A1 ...', 14400, 0.38),
      makeIssue('VTHVTS0507-4', '[DEV] [Key] Review A1 ...', 14400, 0.5)
    ];

    const plan = planBulkUpdates(
      issues,
      SAMPLE_FIELDS,
      baseBudgetCfg,
      baseTitleCfg,
      new Map(),
      () => 0.1
    );

    // Issue 1: unique title -> NOT renamed; 4h & 0.38 -> Budget updated to 0.4.
    assert.equal(plan[0].isDuplicateTitle, false);
    assert.equal(plan[0].willUpdateSummary, false);
    assert.equal(plan[0].willUpdateBudget, true);
    assert.deepEqual(buildUpdatePayload(plan[0], 'customfield_10205'), {
      customfield_10205: 0.4
    });

    // Issue 2: 1st in duplicate group -> kept untouched; 2h != 4h -> no budget update.
    assert.equal(plan[1].isDuplicateTitle, true);
    assert.equal(plan[1].duplicateIndex, 1);
    assert.equal(plan[1].duplicateGroupSize, 3);
    assert.equal(plan[1].willUpdateSummary, false);
    assert.equal(plan[1].willUpdateBudget, false);
    assert.deepEqual(buildUpdatePayload(plan[1], 'customfield_10205'), {});

    // Issue 3: 2nd in duplicate group -> renamed + budget 4h & 0.38 -> BOTH in one payload!
    assert.equal(plan[2].willUpdateSummary, true);
    assert.equal(plan[2].willUpdateBudget, true);
    assert.equal(plan[2].proposedSummary.startsWith('[DEV] [Key] '), true);
    const payload3 = buildUpdatePayload(plan[2], 'customfield_10205');
    assert.equal(payload3['customfield_10205'], 0.4);
    assert.equal(payload3['summary'], plan[2].proposedSummary);

    // Issue 4: 3rd in duplicate group -> renamed with distinct title; budget 0.5 != 0.38 -> only summary.
    assert.equal(plan[3].willUpdateSummary, true);
    assert.equal(plan[3].willUpdateBudget, false);
    assert.notEqual(
      normalizeSummaryKey(plan[3].proposedSummary),
      normalizeSummaryKey(plan[2].proposedSummary)
    );
  });

  it('renames all N duplicates when renameAllInDuplicateGroup is true and avoids collisions with existing titles', () => {
    const existingItem = DEFAULT_TITLE_POOL[0];
    const issues: JiraIssueRaw[] = [
      makeIssue('VTHVTS0507-1', `[DEV] [Key] ${existingItem}`, 7200, 0.5),
      makeIssue('VTHVTS0507-2', '[DEV] [Key] Review A1 ...', 7200, 0.5),
      makeIssue('VTHVTS0507-3', '[DEV] [Key] Review A1 ...', 7200, 0.5)
    ];

    const plan = planBulkUpdates(
      issues,
      SAMPLE_FIELDS,
      baseBudgetCfg,
      {
        ...baseTitleCfg,
        renameAllInDuplicateGroup: true,
        poolText: `${DEFAULT_TITLE_POOL[0]}\n${DEFAULT_TITLE_POOL[1]}\n${DEFAULT_TITLE_POOL[2]}`
      },
      new Map(),
      () => 0
    );

    assert.equal(plan[0].willUpdateSummary, false);
    assert.equal(plan[1].willUpdateSummary, true);
    assert.equal(plan[2].willUpdateSummary, true);

    const allFinalNorms = plan.map((p) => normalizeSummaryKey(p.proposedSummary));
    assert.equal(new Set(allFinalNorms).size, 3);
  });

  it('flags non-editable fields from editmeta and deselects blocked issues', () => {
    const closedIssue = makeIssue('VTHVTS0507-9', '[DEV] [Key] Task Closed', 14400, 0.38, 'Closed');
    const editMeta = new Map<string, Set<string>>([
      [getEditMetaGroupKey(closedIssue), new Set<string>(['summary'])] // Budget missing from editmeta
    ]);

    const plan = planBulkUpdates([closedIssue], SAMPLE_FIELDS, baseBudgetCfg, baseTitleCfg, editMeta);
    assert.equal(plan[0].willUpdateBudget, true);
    assert.equal(plan[0].editableBudget, false);
    assert.equal(plan[0].selected, false);
    assert.ok(plan[0].editWarning);
    assert.deepEqual(buildUpdatePayload(plan[0], 'customfield_10205'), {});
  });
});

const SAMPLE_WIKI_DESCRIPTION = `*Requirement:*
Review Tên cũ chưa map

*Scope:*
* Module: Khảo sát chung phân hệ Khảo sát giá
* Chức năng: Review Tên cũ chưa map
* Giới hạn: Không làm ảnh hưởng đến các chức năng độc lập khác trong hệ thống.

*Technical Solution:*
* Phân tích kịch bản use case (UC)

*Output:*
Trước cập nhật:
* Review Tên cũ chưa map
Sau cập nhật:
* https://gitlab.viettelsoftware.com/tcs/CDT/pmvt/qlksgtc-fe/-/commit/61447b642694500559d64b8b8afa793a2c359df2

*Acceptance Criteria:*
* Tài liệu mô tả đầy đủ các luồng xử lý nghiệp vụ.`;

describe('Description mapping & synchronization', () => {
  it('extractMappedTaskName extracts action + feature matching screenshot convention', () => {
    const summary =
      '[Dev] [VTHVTS0507-290] Review A1 plan dây chuyền Tra cứu so sánh phương án giá mua lương thực giữa các Chi cục';

    assert.equal(
      extractMappedTaskName(summary, 'VTHVTS0507-290', DEFAULT_TITLE_POOL, {
        nameStrategy: 'action_and_feature',
        customNameTemplate: ''
      }),
      'Review Tra cứu so sánh phương án giá mua lương thực giữa các Chi cục'
    );

    assert.equal(
      extractMappedTaskName(
        '[DEV] [Key] Tra cứu đợt khảo sát giá mua tại Chi cục',
        'VTHVTS0507-10',
        DEFAULT_TITLE_POOL,
        { nameStrategy: 'action_and_feature', customNameTemplate: '' }
      ),
      'Tra cứu đợt khảo sát giá mua tại Chi cục'
    );

    assert.equal(
      extractMappedTaskName(summary, 'VTHVTS0507-290', DEFAULT_TITLE_POOL, {
        nameStrategy: 'feature_only',
        customNameTemplate: ''
      }),
      'Tra cứu so sánh phương án giá mua lương thực giữa các Chi cục'
    );

    assert.equal(
      extractMappedTaskName(summary, 'VTHVTS0507-290', DEFAULT_TITLE_POOL, {
        nameStrategy: 'body_without_tags',
        customNameTemplate: ''
      }),
      'Review A1 plan dây chuyền Tra cứu so sánh phương án giá mua lương thực giữa các Chi cục'
    );

    assert.equal(
      extractMappedTaskName(summary, 'VTHVTS0507-290', DEFAULT_TITLE_POOL, {
        nameStrategy: 'custom_name_template',
        customNameTemplate: '[{key}] {action}: {feature}'
      }),
      '[VTHVTS0507-290] Review: Tra cứu so sánh phương án giá mua lương thực giữa các Chi cục'
    );
  });

  it('syncViettelDescriptionSections updates 3 slots and preserves Sau cập nhật commit URL', () => {
    const mapped = 'Review Tra cứu so sánh phương án giá mua lương thực giữa các Chi cục';
    const synced = syncViettelDescriptionSections(SAMPLE_WIKI_DESCRIPTION, mapped);

    assert.deepEqual(synced.changedSlots, ['Requirement', 'Chức năng', 'Trước cập nhật']);
    assert.ok(
      synced.nextDescription.includes(
        'https://gitlab.viettelsoftware.com/tcs/CDT/pmvt/qlksgtc-fe/-/commit/61447b642694500559d64b8b8afa793a2c359df2'
      )
    );
    assert.ok(synced.nextDescription.includes(`*Requirement:*\n${mapped}`));
    assert.ok(synced.nextDescription.includes(`* Chức năng: ${mapped}`));
    assert.ok(synced.nextDescription.includes(`Trước cập nhật:\n* ${mapped}`));

    // Re-running on an already synced description is an idempotent no-op.
    const secondPass = syncViettelDescriptionSections(synced.nextDescription, mapped);
    assert.deepEqual(secondPass.changedSlots, []);
    assert.equal(secondPass.nextDescription, synced.nextDescription);
  });

  it('syncViettelDescriptionSections handles bold Chức năng and inline Requirement variants', () => {
    const variant = `Requirement: Old Req\n* *Chức năng:* Old Fn\nTrước cập nhật: Old Out\nSau cập nhật:\n* https://gitlab.viettelsoftware.com/commit/abc`;
    const res = syncViettelDescriptionSections(variant, 'Lập kế hoạch mua sắm tại Chi cục');
    assert.deepEqual(res.changedSlots, ['Requirement', 'Chức năng', 'Trước cập nhật']);
    assert.ok(res.nextDescription.includes('Requirement: Lập kế hoạch mua sắm tại Chi cục'));
    assert.ok(res.nextDescription.includes('* *Chức năng:* Lập kế hoạch mua sắm tại Chi cục'));
    assert.ok(res.nextDescription.includes('Trước cập nhật: Lập kế hoạch mua sắm tại Chi cục'));
    assert.ok(res.nextDescription.includes('* https://gitlab.viettelsoftware.com/commit/abc'));
  });

  it('computeProposedDescription preserves commit link in full_template and supports find_replace', () => {
    const baseDescCfg: DescriptionRuleConfig = {
      enabled: true,
      mode: 'full_template',
      applyScope: 'all_issues',
      nameStrategy: 'action_and_feature',
      customNameTemplate: '{action} {feature}',
      findText: '',
      replaceText: '{mappedName}',
      fullTemplate: DEFAULT_DESCRIPTION_TEMPLATE,
      fallbackToTemplateIfEmpty: false
    };

    const fullRes = computeProposedDescription(
      SAMPLE_WIKI_DESCRIPTION,
      '[Dev] [VTHVTS0507-290] Review A1 plan dây chuyền Tra cứu so sánh phương án giá mua lương thực giữa các Chi cục',
      'VTHVTS0507-290',
      DEFAULT_TITLE_POOL,
      baseDescCfg
    );
    assert.equal(fullRes.changed, true);
    assert.ok(
      fullRes.proposedDescription.includes(
        'https://gitlab.viettelsoftware.com/tcs/CDT/pmvt/qlksgtc-fe/-/commit/61447b642694500559d64b8b8afa793a2c359df2'
      )
    );

    const replaceRes = computeProposedDescription(
      SAMPLE_WIKI_DESCRIPTION,
      '[DEV] [Key] Quản lý thông báo',
      'VTHVTS0507-11',
      DEFAULT_TITLE_POOL,
      {
        ...baseDescCfg,
        mode: 'find_replace',
        findText: 'Review Tên cũ chưa map',
        replaceText: '{mappedName}'
      }
    );
    assert.equal(replaceRes.changed, true);
    assert.equal(replaceRes.proposedDescription.includes('Review Tên cũ chưa map'), false);
    assert.ok(replaceRes.proposedDescription.includes('* Chức năng: Quản lý thông báo'));
  });

  it('combines Budget, renamed Summary, and synced Description into one atomic PUT payload', () => {
    const budgetCfg: BudgetRuleConfig = {
      enabled: true,
      budgetFieldId: 'customfield_10205',
      timeSpentOperator: 'eq',
      timeSpentHours: 4,
      currentBudgetValue: '0,38',
      targetBudgetValue: '0,4'
    };

    const titleCfg: DuplicateTitleRuleConfig = {
      enabled: true,
      renameAllInDuplicateGroup: false,
      formatMode: 'preserve_leading_tags',
      middlePrefix: 'Review',
      customTemplate: '{tags} {item}',
      poolText: `${DEFAULT_TITLE_POOL[0]}\n${DEFAULT_TITLE_POOL[1]}`
    };

    const descCfg: DescriptionRuleConfig = {
      enabled: true,
      mode: 'sync_sections',
      applyScope: 'only_renamed_summary',
      nameStrategy: 'action_and_feature',
      customNameTemplate: '{action} {feature}',
      findText: '',
      replaceText: '{mappedName}',
      fullTemplate: DEFAULT_DESCRIPTION_TEMPLATE,
      fallbackToTemplateIfEmpty: false
    };

    const issues: JiraIssueRaw[] = [
      makeIssue('VTHVTS0507-1', '[DEV] [Key] Review A1 ...', 7200, 0.5, 'In Progress', SAMPLE_WIKI_DESCRIPTION),
      makeIssue('VTHVTS0507-2', '[DEV] [Key] Review A1 ...', 14400, 0.38, 'In Progress', SAMPLE_WIKI_DESCRIPTION)
    ];

    const plan = planBulkUpdates(
      issues,
      SAMPLE_FIELDS,
      budgetCfg,
      titleCfg,
      new Map(),
      () => 0,
      descCfg
    );

    // 1st duplicate is not renamed and applyScope = only_renamed_summary -> untouched.
    assert.equal(plan[0].willUpdateSummary, false);
    assert.equal(plan[0].willUpdateDescription, false);
    assert.deepEqual(buildUpdatePayload(plan[0], 'customfield_10205'), {});

    // 2nd duplicate gets Budget + Summary + synced Description in one payload.
    assert.equal(plan[1].willUpdateBudget, true);
    assert.equal(plan[1].willUpdateSummary, true);
    assert.equal(plan[1].willUpdateDescription, true);
    assert.ok(plan[1].mappedTaskName.startsWith('Review '));
    const payload = buildUpdatePayload(plan[1], 'customfield_10205');
    assert.equal(payload['customfield_10205'], 0.4);
    assert.equal(payload['summary'], plan[1].proposedSummary);
    assert.equal(payload['description'], plan[1].proposedDescription);
    assert.ok(String(payload['description']).includes(plan[1].mappedTaskName));
  });

  it('respects editmeta locking description updates', () => {
    const descCfg: DescriptionRuleConfig = {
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

    const issue = makeIssue(
      'VTHVTS0507-99',
      '[DEV] [Key] Quản lý thông báo',
      7200,
      0.5,
      'Closed',
      SAMPLE_WIKI_DESCRIPTION
    );
    const editMeta = new Map<string, Set<string>>([
      [getEditMetaGroupKey(issue), new Set<string>(['summary'])] // description missing
    ]);

    const plan = planBulkUpdates(
      [issue],
      SAMPLE_FIELDS,
      {
        enabled: false,
        budgetFieldId: 'customfield_10205',
        timeSpentOperator: 'eq',
        timeSpentHours: 4,
        currentBudgetValue: '0,38',
        targetBudgetValue: '0,4'
      },
      {
        enabled: false,
        renameAllInDuplicateGroup: false,
        formatMode: 'preserve_leading_tags',
        middlePrefix: '',
        customTemplate: '',
        poolText: DEFAULT_TITLE_POOL.join('\n')
      },
      editMeta,
      Math.random,
      descCfg
    );

    assert.equal(plan[0].willUpdateDescription, true);
    assert.equal(plan[0].editableDescription, false);
    assert.equal(plan[0].selected, false);
    assert.deepEqual(buildUpdatePayload(plan[0], 'customfield_10205'), {});
  });
});

const SAMPLE_HTML_DESCRIPTION = `<p><strong>Requirement:</strong><br>Review Tên cũ chưa map</p>
<p><strong>Scope:</strong></p>
<ul>
  <li>Module: Khảo sát chung phân hệ Khảo sát giá</li>
  <li>Chức năng: Review Tên cũ chưa map</li>
  <li>Giới hạn: Không làm ảnh hưởng đến các chức năng độc lập khác trong hệ thống.</li>
</ul>
<p><strong>Output:</strong></p>
<p>Trước cập nhật:</p>
<ul>
  <li>Review Tên cũ chưa map</li>
</ul>
<p>Sau cập nhật:</p>
<ul>
  <li><a href="https://gitlab.viettelsoftware.com/tcs/CDT/pmvt/qlksgtc-fe/-/commit/61447b642694500559d64b8b8afa793a2c359df2">https://gitlab.viettelsoftware.com/tcs/CDT/pmvt/qlksgtc-fe/-/commit/61447b642694500559d64b8b8afa793a2c359df2</a></li>
</ul>`;

describe('DPM Workhub helpers & HTML Description sync', () => {
  it('parseDpmFilterFromInput extracts URL query params, repeated arrays, and JSON filter', () => {
    const fromUrl = parseDpmFilterFromInput(
      'https://dpm.viettelsoftware.com/pms/workhub/issues?issueTypeIds=6&assigneeCurrentUser=true'
    );
    assert.deepEqual(fromUrl.issueTypeIds, [6]);
    assert.equal(fromUrl.assigneeCurrentUser, true);
    assert.equal(fromUrl.page, 1);
    assert.equal(fromUrl.size, 100);

    const fromMulti = parseDpmFilterFromInput('projectIds=10,20&statusIds=1&statusIds=2&keyword=QLKS');
    assert.deepEqual(fromMulti.projectIds, [10, 20]);
    assert.deepEqual(fromMulti.statusIds, [1, 2]);
    assert.equal(fromMulti.keyword, 'QLKS');

    const fromJson = parseDpmFilterFromInput('{"issueTypeIds":[6],"assigneeCurrentUser":true,"size":50}');
    assert.deepEqual(fromJson.issueTypeIds, [6]);
    assert.equal(fromJson.assigneeCurrentUser, true);
    assert.equal(fromJson.size, 50);
  });

  it('mapDpmSearchItemToIssueRaw converts hours, budgetMm, and preserves omitted description state', () => {
    const raw = mapDpmSearchItemToIssueRaw({
      id: 100004155,
      issueKey: 'VTHVTS0507-621',
      summary: '[DEV] [VTHVTS0507-621] Review A1 ...',
      projectId: 55,
      projectKey: 'VTHVTS0507',
      issueType: { id: 6, name: 'Sub-task' },
      status: { id: 3, name: 'DONE', category: 'DONE' },
      budgetMm: 0.38,
      timeSpentHours: 4,
      endDate: '2026-11-22T00:00:00'
    });

    assert.equal(raw.id, '100004155');
    assert.equal(raw.key, 'VTHVTS0507-621');
    assert.equal(raw.fields.timespent, 14400);
    assert.equal(raw.fields['SYSTEM:BUDGET_MM'], 0.38);
    assert.equal(raw.fields.description, undefined);
    assert.equal(raw.fields.endDate, '2026-11-22T00:00:00');
  });

  it('buildDpmUpdateValues maps Budget, Summary, and Description into DPM fieldKey entries', () => {
    const values = buildDpmUpdateValues({
      'SYSTEM:BUDGET_MM': 0.4,
      summary: '[DEV] [VTHVTS0507-621] Quản lý thông báo',
      description: '<p>Updated</p>'
    });

    assert.deepEqual(values, [
      { fieldKey: 'SYSTEM:BUDGET_MM', value: 0.4 },
      { fieldKey: 'SYSTEM:SUMMARY', value: '[DEV] [VTHVTS0507-621] Quản lý thông báo' },
      { fieldKey: 'SYSTEM:DESCRIPTION', value: '<p>Updated</p>' }
    ]);
  });

  it('syncViettelDescriptionSections updates HTML slots and preserves GitLab commit anchor intact', () => {
    const mapped = 'Review Tra cứu so sánh phương án giá mua lương thực giữa các Chi cục';
    const first = syncViettelDescriptionSections(SAMPLE_HTML_DESCRIPTION, mapped);

    assert.deepEqual(first.changedSlots, ['Requirement', 'Chức năng', 'Trước cập nhật']);
    assert.ok(first.nextDescription.includes(`<p><strong>Requirement:</strong><br>${mapped}</p>`));
    assert.ok(first.nextDescription.includes(`<li>Chức năng: ${mapped}</li>`));
    assert.ok(first.nextDescription.includes(`<p>Trước cập nhật:</p>\n<ul>\n  <li>${mapped}</li>\n</ul>`));
    assert.ok(
      first.nextDescription.includes(
        '<a href="https://gitlab.viettelsoftware.com/tcs/CDT/pmvt/qlksgtc-fe/-/commit/61447b642694500559d64b8b8afa793a2c359df2">'
      )
    );

    const second = syncViettelDescriptionSections(first.nextDescription, mapped);
    assert.deepEqual(second.changedSlots, []);
    assert.equal(second.nextDescription, first.nextDescription);
  });

  it('computeProposedDescription full_template on HTML preserves Sau cập nhật commit link', () => {
    const descCfg: DescriptionRuleConfig = {
      enabled: true,
      mode: 'full_template',
      applyScope: 'all_issues',
      nameStrategy: 'action_and_feature',
      customNameTemplate: '{action} {feature}',
      findText: '',
      replaceText: '{mappedName}',
      fullTemplate: DEFAULT_DPM_DESCRIPTION_TEMPLATE,
      fallbackToTemplateIfEmpty: false
    };

    const res = computeProposedDescription(
      SAMPLE_HTML_DESCRIPTION,
      '[DEV] [VTHVTS0507-621] Quản lý thông báo',
      'VTHVTS0507-621',
      DEFAULT_TITLE_POOL,
      descCfg
    );

    assert.equal(res.changed, true);
    assert.ok(res.proposedDescription.includes('<li>Chức năng: Quản lý thông báo</li>'));
    assert.ok(
      res.proposedDescription.includes(
        '<a href="https://gitlab.viettelsoftware.com/tcs/CDT/pmvt/qlksgtc-fe/-/commit/61447b642694500559d64b8b8afa793a2c359df2">'
      )
    );
  });
});

function makeFakeJwt(payloadObj: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  return `${header}.${payload}.fake_signature`;
}

describe('JWT expiry & usability helpers', () => {
  it('extractJwtExpMs and isJwtTokenUsable validate valid, expired, quoted, and malformed tokens', () => {
    const nowMs = 1_700_000_000_000;
    const validToken = makeFakeJwt({ sub: '485782', exp: 1_700_000_600 });
    const expiredToken = makeFakeJwt({ sub: '485782', exp: 1_699_999_000 });
    const noExpToken = makeFakeJwt({ sub: '485782' });

    assert.equal(extractJwtExpMs(validToken), 1_700_000_600_000);
    assert.equal(isJwtTokenUsable(validToken, nowMs), true);
    assert.equal(isJwtTokenUsable(`"${validToken}"`, nowMs), true);
    assert.equal(isJwtTokenUsable(`Bearer ${validToken}`, nowMs), true);

    assert.equal(isJwtTokenUsable(expiredToken, nowMs), false);
    assert.equal(isJwtTokenUsable(noExpToken, nowMs), true);

    assert.equal(extractJwtExpMs('not-a-jwt'), null);
    assert.equal(isJwtTokenUsable('not-a-jwt', nowMs), false);
    assert.equal(isJwtTokenUsable('', nowMs), false);
    assert.equal(isJwtTokenUsable(null, nowMs), false);
  });
});
