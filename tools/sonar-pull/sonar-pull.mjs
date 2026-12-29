#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const TOOL_DIR = import.meta.dirname;
const PAGE_SIZE = 500;
const SONAR_MAX_RESULTS = 10_000;
const CONCURRENCY = 2;
const HOTSPOT_PRIORITY = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const SEVERITY_PRIORITY = { BLOCKER: 0, HIGH: 1, CRITICAL: 2, MEDIUM: 3, MAJOR: 4, LOW: 5, MINOR: 6, INFO: 7 };
const MEASURE_KEYS = [
  'alert_status',
  'bugs',
  'vulnerabilities',
  'security_hotspots',
  'code_smells',
  'new_bugs',
  'new_vulnerabilities',
  'new_security_hotspots',
  'new_code_smells',
].join(',');

class AuthError extends Error {}

function printHelp() {
  console.log(`Usage: node sonar-pull.mjs [options]

Options:
  --only <csv>          Filter by module or project key (e.g. qldtxdcb or qldtxdcb-fe,qldmtc)
  --scope <new|overall> Override codeScope for selected targets
  --branch <name>       Override branch for selected targets
  --token <token>       SonarQube user token (overrides SONAR_TOKEN and .env.sonar)
  --out <dir>           Output directory (default: reports)
  --dry-run             Print resolved targets and API URLs without fetching
  --open-token          Open SonarQube User Token page (/account/security) and exit
  --help, -h            Show this help message
`);
}

function loadConfigFile() {
  const configPath = path.join(TOOL_DIR, 'projects.json');
  const raw = readFileSync(configPath, 'utf8');
  return JSON.parse(raw);
}

function parseEnvFile(filePath) {
  if (!existsSync(filePath)) return undefined;
  const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    if (line.slice(0, eqIdx).trim() !== 'SONAR_TOKEN') continue;
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (value) return value;
  }
  return undefined;
}

function resolveToken(cliToken) {
  if (cliToken?.trim()) return cliToken.trim();
  if (process.env.SONAR_TOKEN?.trim()) return process.env.SONAR_TOKEN.trim();
  return (
    parseEnvFile(path.join(TOOL_DIR, '.env.sonar')) ??
    parseEnvFile(path.resolve(TOOL_DIR, '..', 'qldtxdcb-fe', '.env.sonar'))
  );
}

function openBrowser(targetUrl) {
  const parsed = new URL(targetUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Refusing to open non-HTTP URL: ${targetUrl}`);
  }
  let child;
  if (process.platform === 'win32') {
    child = spawn('cmd', ['/c', 'start', '""', `"${targetUrl}"`], {
      detached: true,
      stdio: 'ignore',
      windowsVerbatimArguments: true,
    });
  } else if (process.platform === 'darwin') {
    child = spawn('open', [targetUrl], { detached: true, stdio: 'ignore' });
  } else {
    child = spawn('xdg-open', [targetUrl], { detached: true, stdio: 'ignore' });
  }
  child.unref();
}

function printMissingTokenGuide(baseUrl) {
  console.error(`Error: Missing SONAR_TOKEN.

Setup steps:
  1. Generate a User Token at: ${baseUrl}/account/security
     (Run: node sonar-pull.mjs --open-token)
  2. Copy .env.sonar.example to .env.sonar in sonar-tool/ and set:
       SONAR_TOKEN=squ_xxxxxxxxxxxxxxxxxxxx
     Or set environment variable:
       $env:SONAR_TOKEN="squ_xxxxxxxxxxxxxxxxxxxx"
`);
}

function selectTargets(rawConfig, values) {
  const onlySet = values.only
    ? new Set(
        values.only
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      )
    : null;

  if (values.scope && values.scope !== 'new' && values.scope !== 'overall') {
    throw new Error(`Invalid --scope "${values.scope}". Expected "new" or "overall".`);
  }

  const targets = rawConfig.targets
    .map((t) => ({
      ...t,
      branch: values.branch ?? t.branch,
      scope: values.scope ?? t.scope,
    }))
    .filter((t) => {
      if (!onlySet) return true;
      return (
        onlySet.has(t.module.toLowerCase()) ||
        onlySet.has(`${t.module}-${t.side}`.toLowerCase()) ||
        onlySet.has(t.project.toLowerCase())
      );
    });

  if (targets.length === 0) {
    throw new Error(`No targets matched --only "${values.only}".`);
  }

  return targets;
}

function buildIssuesUrl(baseUrl, issueStatuses, target, page = 1) {
  const url = new URL('/api/issues/search', baseUrl);
  const sp = url.searchParams;
  sp.set('components', target.project);
  if (target.branch) sp.set('branch', target.branch);
  sp.set('issueStatuses', issueStatuses);
  if (target.scope === 'new') sp.set('inNewCodePeriod', 'true');
  sp.set('ps', String(PAGE_SIZE));
  sp.set('p', String(page));
  sp.set('s', 'FILE_LINE');
  return url.toString();
}

function buildHotspotsUrl(baseUrl, hotspotStatus, target, page = 1) {
  const url = new URL('/api/hotspots/search', baseUrl);
  const sp = url.searchParams;
  sp.set('project', target.project);
  if (target.branch) sp.set('branch', target.branch);
  sp.set('status', hotspotStatus);
  if (target.scope === 'new') sp.set('inNewCodePeriod', 'true');
  sp.set('ps', String(PAGE_SIZE));
  sp.set('p', String(page));
  return url.toString();
}

function buildMeasuresUrl(baseUrl, target) {
  const url = new URL('/api/measures/component', baseUrl);
  const sp = url.searchParams;
  sp.set('component', target.project);
  if (target.branch) sp.set('branch', target.branch);
  sp.set('metricKeys', MEASURE_KEYS);
  return url.toString();
}

function buildDashboardUrl(baseUrl, target) {
  const url = new URL('/dashboard', baseUrl);
  if (target.branch) url.searchParams.set('branch', target.branch);
  url.searchParams.set('id', target.project);
  if (target.scope === 'overall') url.searchParams.set('codeScope', 'overall');
  return url.toString();
}

function buildWebIssueUrl(baseUrl, target, issueKey) {
  const url = new URL('/project/issues', baseUrl);
  url.searchParams.set('id', target.project);
  if (target.branch) url.searchParams.set('branch', target.branch);
  if (target.scope === 'new') url.searchParams.set('inNewCodePeriod', 'true');
  url.searchParams.set('open', issueKey);
  return url.toString();
}

function buildWebHotspotUrl(baseUrl, target, hotspotKey) {
  const url = new URL('/security_hotspots', baseUrl);
  url.searchParams.set('id', target.project);
  if (target.branch) url.searchParams.set('branch', target.branch);
  url.searchParams.set('hotspots', hotspotKey);
  return url.toString();
}

async function fetchJson(url, token) {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 401) {
    throw new AuthError('SonarQube authentication failed (HTTP 401). Check SONAR_TOKEN.');
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} from ${url}: ${body.slice(0, 240)}`);
  }
  return res.json();
}

async function fetchPaginated(buildUrl, listKey, token) {
  const items = [];
  let page = 1;
  let total = 0;

  while (true) {
    const data = await fetchJson(buildUrl(page), token);
    const batch = Array.isArray(data[listKey]) ? data[listKey] : [];
    total = typeof data.paging?.total === 'number' ? data.paging.total : (data.total ?? batch.length);
    items.push(...batch);

    if (batch.length === 0 || items.length >= total || page * PAGE_SIZE >= SONAR_MAX_RESULTS) {
      break;
    }
    page += 1;
  }

  return { total, items };
}

async function fetchMeasuresBestEffort(baseUrl, target, token) {
  try {
    const data = await fetchJson(buildMeasuresUrl(baseUrl, target), token);
    const map = {};
    for (const m of data.component?.measures ?? []) {
      map[m.metric] = m.value ?? m.period?.value ?? null;
    }
    return map;
  } catch (err) {
    if (err instanceof AuthError) throw err;
    return {};
  }
}

function getRelativePath(componentKey, projectKey) {
  if (!componentKey) return 'unknown';
  const prefix = `${projectKey}:`;
  if (componentKey.startsWith(prefix)) return componentKey.slice(prefix.length);
  const idx = componentKey.indexOf(':');
  return idx === -1 ? componentKey : componentKey.slice(idx + 1);
}

function createSnippetReader(localPath) {
  const rootDir = path.resolve(TOOL_DIR, localPath);
  const cache = new Map();

  return (relPath, lineNum) => {
    if (!lineNum || lineNum < 1) return null;
    if (!cache.has(relPath)) {
      const absPath = path.resolve(rootDir, relPath);
      if (existsSync(absPath)) {
        try {
          cache.set(relPath, readFileSync(absPath, 'utf8').split(/\r?\n/));
        } catch {
          cache.set(relPath, null);
        }
      } else {
        cache.set(relPath, null);
      }
    }
    const lines = cache.get(relPath);
    if (!lines || lineNum > lines.length) return null;
    return lines[lineNum - 1].trim();
  };
}

function classifyIssue(issue) {
  const impacts = issue.impacts ?? [];
  if (issue.type === 'BUG' || impacts.some((i) => i.softwareQuality === 'RELIABILITY')) {
    return 'bugs';
  }
  if (issue.type === 'VULNERABILITY' || impacts.some((i) => i.softwareQuality === 'SECURITY')) {
    return 'vulnerabilities';
  }
  return 'codeSmells';
}

function normalizeIssue(issue, target, readSnippet) {
  const file = getRelativePath(issue.component, target.project);
  const line = issue.line ?? issue.textRange?.startLine ?? null;
  const severity = issue.impacts?.[0]?.severity || issue.severity || 'UNKNOWN';
  return {
    key: issue.key,
    file,
    line,
    rule: issue.rule,
    severity,
    legacySeverity: issue.severity ?? null,
    type: issue.type ?? null,
    status: issue.issueStatus ?? issue.status ?? null,
    impacts: issue.impacts ?? [],
    message: issue.message,
    effort: issue.effort ?? null,
    snippet: readSnippet(file, line),
  };
}

function normalizeHotspot(hotspot, target, readSnippet) {
  const file = getRelativePath(hotspot.component, target.project);
  const line = hotspot.line ?? hotspot.textRange?.startLine ?? null;
  return {
    key: hotspot.key,
    file,
    line,
    ruleKey: hotspot.ruleKey,
    probability: hotspot.vulnerabilityProbability ?? 'UNKNOWN',
    securityCategory: hotspot.securityCategory ?? null,
    status: hotspot.status ?? null,
    message: hotspot.message,
    snippet: readSnippet(file, line),
  };
}

function groupByFile(items, itemComparator, filePriorityFn) {
  const map = new Map();
  for (const item of items) {
    if (!map.has(item.file)) map.set(item.file, []);
    map.get(item.file).push(item);
  }

  const groups = Array.from(map.entries()).map(([file, list]) => {
    list.sort(itemComparator);
    return { file, items: list };
  });

  groups.sort((a, b) => {
    const pDiff = filePriorityFn(a.items) - filePriorityFn(b.items);
    return pDiff !== 0 ? pDiff : a.file.localeCompare(b.file);
  });
  return groups;
}

function renderHotspotsSection(lines, hotspots, baseUrl, target) {
  lines.push(`## Security Hotspots (${hotspots.length})`, '');
  if (hotspots.length === 0) {
    lines.push('None.', '');
    return;
  }

  const groups = groupByFile(
    hotspots,
    (a, b) =>
      (HOTSPOT_PRIORITY[a.probability] ?? 99) - (HOTSPOT_PRIORITY[b.probability] ?? 99) ||
      (a.line ?? Number.MAX_SAFE_INTEGER) - (b.line ?? Number.MAX_SAFE_INTEGER),
    (list) => Math.min(...list.map((h) => HOTSPOT_PRIORITY[h.probability] ?? 99)),
  );

  for (const group of groups) {
    lines.push(`### ${group.file} (${group.items.length})`, '');
    for (const h of group.items) {
      const loc = h.line ? `L${h.line}` : 'File';
      const link = buildWebHotspotUrl(baseUrl, target, h.key);
      lines.push(`- [ ] ${loc} [${h.probability}] \`${h.ruleKey}\`: ${h.message} ([review](${link}))`);
      if (h.snippet) lines.push(`  - Code: \`${h.snippet.replace(/`/g, "'")}\``);
    }
    lines.push('');
  }
}

function renderIssueSection(lines, title, items, baseUrl, target) {
  lines.push(`## ${title} (${items.length})`, '');
  if (items.length === 0) {
    lines.push('None.', '');
    return;
  }

  const groups = groupByFile(
    items,
    (a, b) =>
      (SEVERITY_PRIORITY[a.severity] ?? 99) - (SEVERITY_PRIORITY[b.severity] ?? 99) ||
      (a.line ?? Number.MAX_SAFE_INTEGER) - (b.line ?? Number.MAX_SAFE_INTEGER),
    (list) => Math.min(...list.map((i) => SEVERITY_PRIORITY[i.severity] ?? 99)),
  );

  for (const group of groups) {
    lines.push(`### ${group.file} (${group.items.length})`, '');
    for (const i of group.items) {
      const loc = i.line ? `L${i.line}` : 'File';
      const link = buildWebIssueUrl(baseUrl, target, i.key);
      lines.push(`- [ ] ${loc} [${i.severity}] \`${i.rule}\`: ${i.message} ([view](${link}))`);
      if (i.snippet) lines.push(`  - Code: \`${i.snippet.replace(/`/g, "'")}\``);
    }
    lines.push('');
  }
}

function buildTargetMarkdown(result, baseUrl) {
  const { target, counts, measures, hotspots, bugs, vulnerabilities, codeSmells } = result;
  const lines = [
    `# ${target.module}-${target.side} (${target.project})`,
    '',
    `- **Dashboard**: ${buildDashboardUrl(baseUrl, target)}`,
    `- **Branch**: \`${target.branch}\``,
    `- **Scope**: \`${target.scope}\``,
    `- **Quality Gate**: \`${measures.alert_status ?? 'N/A'}\``,
    `- **Counts**: Hotspots: **${counts.hotspots}** | Bugs: **${counts.bugs}** | Vulnerabilities: **${counts.vulnerabilities}** | Code Smells: **${counts.codeSmells}**`,
    '',
  ];

  renderHotspotsSection(lines, hotspots, baseUrl, target);
  renderIssueSection(lines, 'Bugs (Reliability)', bugs, baseUrl, target);
  renderIssueSection(lines, 'Vulnerabilities (Security)', vulnerabilities, baseUrl, target);
  renderIssueSection(lines, 'Code Smells (Maintainability)', codeSmells, baseUrl, target);

  return `${lines.join('\n')}\n`;
}

function buildSummaryMarkdown(fetchedAt, results) {
  const lines = [
    '# SonarQube Summary',
    '',
    `- **Fetched**: ${fetchedAt}`,
    '',
    '| Module | Side | Scope | QG | Hotspots | Bugs | Vulnerabilities | Code Smells | Total | Report |',
    '| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
  ];

  const totals = { hotspots: 0, bugs: 0, vulnerabilities: 0, codeSmells: 0, total: 0 };

  for (const r of results) {
    const t = r.target;
    if (r.error) {
      lines.push(`| ${t.module} | ${t.side} | ${t.scope} | ERR | - | - | - | - | - | ${r.error} |`);
      continue;
    }
    const c = r.counts;
    const total = c.hotspots + c.bugs + c.vulnerabilities + c.codeSmells;
    totals.hotspots += c.hotspots;
    totals.bugs += c.bugs;
    totals.vulnerabilities += c.vulnerabilities;
    totals.codeSmells += c.codeSmells;
    totals.total += total;
    const relReport = `${t.module}/${t.module}-${t.side}.md`;
    lines.push(
      `| ${t.module} | ${t.side} | ${t.scope} | ${r.measures.alert_status ?? 'N/A'} | ${c.hotspots} | ${c.bugs} | ${c.vulnerabilities} | ${c.codeSmells} | ${total} | [${t.module}-${t.side}.md](${relReport}) |`,
    );
  }

  lines.push(
    `| **TOTAL** | | | | **${totals.hotspots}** | **${totals.bugs}** | **${totals.vulnerabilities}** | **${totals.codeSmells}** | **${totals.total}** | |`,
    '',
  );

  return `${lines.join('\n')}\n`;
}

async function processTarget(target, rawConfig, token, outDir) {
  const { baseUrl, issueStatuses, hotspotStatus } = rawConfig;

  const [issuesRes, hotspotsRes, measures] = await Promise.all([
    fetchPaginated((p) => buildIssuesUrl(baseUrl, issueStatuses, target, p), 'issues', token),
    fetchPaginated((p) => buildHotspotsUrl(baseUrl, hotspotStatus, target, p), 'hotspots', token),
    fetchMeasuresBestEffort(baseUrl, target, token),
  ]);

  const readSnippet = createSnippetReader(target.localPath);
  const buckets = { bugs: [], vulnerabilities: [], codeSmells: [] };
  for (const issue of issuesRes.items) {
    buckets[classifyIssue(issue)].push(normalizeIssue(issue, target, readSnippet));
  }

  const hotspots = hotspotsRes.items
    .map((h) => normalizeHotspot(h, target, readSnippet))
    .sort((a, b) => (HOTSPOT_PRIORITY[a.probability] ?? 99) - (HOTSPOT_PRIORITY[b.probability] ?? 99));

  const result = {
    fetchedAt: new Date().toISOString(),
    target,
    measures,
    counts: {
      hotspots: hotspots.length,
      bugs: buckets.bugs.length,
      vulnerabilities: buckets.vulnerabilities.length,
      codeSmells: buckets.codeSmells.length,
      reportedIssuesTotal: issuesRes.total,
      reportedHotspotsTotal: hotspotsRes.total,
    },
    hotspots,
    ...buckets,
  };

  const moduleDir = path.join(outDir, target.module);
  mkdirSync(moduleDir, { recursive: true });
  const baseName = `${target.module}-${target.side}`;
  writeFileSync(path.join(moduleDir, `${baseName}.json`), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  writeFileSync(path.join(moduleDir, `${baseName}.md`), buildTargetMarkdown(result, baseUrl), 'utf8');

  return result;
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;

  async function runWorker() {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= items.length) return;
      const target = items[idx];
      try {
        results[idx] = await worker(target);
      } catch (err) {
        if (err instanceof AuthError) throw err;
        results[idx] = {
          target,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runWorker));
  return results;
}

async function main() {
  const { values } = parseArgs({
    options: {
      only: { type: 'string' },
      scope: { type: 'string' },
      branch: { type: 'string' },
      token: { type: 'string' },
      out: { type: 'string', default: 'reports' },
      'dry-run': { type: 'boolean', default: false },
      'open-token': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: false,
  });

  if (values.help) {
    printHelp();
    return;
  }

  const rawConfig = loadConfigFile();

  if (values['open-token']) {
    const tokenUrl = `${rawConfig.baseUrl}/account/security`;
    openBrowser(tokenUrl);
    console.log(`Opened SonarQube token page: ${tokenUrl}`);
    return;
  }

  const targets = selectTargets(rawConfig, values);

  if (values['dry-run']) {
    for (const t of targets) {
      console.log(`[${t.module}-${t.side}] project=${t.project} branch=${t.branch} scope=${t.scope}`);
      console.log(`  issues:   ${buildIssuesUrl(rawConfig.baseUrl, rawConfig.issueStatuses, t, 1)}`);
      console.log(`  hotspots: ${buildHotspotsUrl(rawConfig.baseUrl, rawConfig.hotspotStatus, t, 1)}`);
      console.log(`  measures: ${buildMeasuresUrl(rawConfig.baseUrl, t)}`);
    }
    return;
  }

  const token = resolveToken(values.token);
  if (!token) {
    printMissingTokenGuide(rawConfig.baseUrl);
    process.exitCode = 1;
    return;
  }

  const outDir = path.resolve(TOOL_DIR, values.out);
  mkdirSync(outDir, { recursive: true });

  console.log(`Pulling ${targets.length} target(s) from ${rawConfig.baseUrl}...`);
  const results = await runWithConcurrency(targets, CONCURRENCY, (t) =>
    processTarget(t, rawConfig, token, outDir),
  );

  const fetchedAt = new Date().toISOString();
  const summaryRows = results.map((r) => ({
    module: r.target.module,
    side: r.target.side,
    project: r.target.project,
    branch: r.target.branch,
    scope: r.target.scope,
    qualityGate: r.measures?.alert_status ?? null,
    counts: r.counts ?? null,
    error: r.error ?? null,
  }));

  writeFileSync(
    path.join(outDir, 'summary.json'),
    `${JSON.stringify({ fetchedAt, baseUrl: rawConfig.baseUrl, targets: summaryRows }, null, 2)}\n`,
    'utf8',
  );
  const summaryMdPath = path.join(outDir, 'SUMMARY.md');
  writeFileSync(summaryMdPath, buildSummaryMarkdown(fetchedAt, results), 'utf8');

  console.table(
    results.map((r) => ({
      Target: `${r.target.module}-${r.target.side}`,
      Scope: r.target.scope,
      QG: r.error ? 'ERR' : (r.measures.alert_status ?? 'N/A'),
      Hotspots: r.counts?.hotspots ?? '-',
      Bugs: r.counts?.bugs ?? '-',
      Vulns: r.counts?.vulnerabilities ?? '-',
      Smells: r.counts?.codeSmells ?? '-',
      Status: r.error ? r.error : 'OK',
    })),
  );
  console.log(`Summary: ${summaryMdPath}`);

  if (results.some((r) => r.error)) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
