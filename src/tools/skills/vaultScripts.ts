import { escapePsSingleQuoted } from '../../shared/utils/format.ts'
import {
  ROUTE_SKILL_MJS_SOURCE,
  SCAFFOLD_SKILL_MJS_SOURCE,
} from './staticSkillsManifest.generated.ts'
import {
  type GeneratedStackFile,
  type SkillItem
} from './types.ts'

function escapeShDoubleQuoted(input: string): string {
  return input
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$')
    .replace(/`/g, '\\`')
}

export function buildVaultScripts(
  projectName: string,
  resolved: readonly (Pick<SkillItem, 'skillMdUrl'> & { safeSlug: string })[],
): GeneratedStackFile[] {
  const skillsWithUrl = resolved.filter((s) => Boolean(s.skillMdUrl?.trim()))
  const psEntries = skillsWithUrl
    .map(
      (s) =>
        `  @{ RelPath = '${escapePsSingleQuoted(s.safeSlug)}'; Url = '${escapePsSingleQuoted(s.skillMdUrl.trim())}' }`,
    )
    .join('\n')
  const shEntries = skillsWithUrl
    .map(
      (s) =>
        `  "${escapeShDoubleQuoted(s.safeSlug)}|${escapeShDoubleQuoted(s.skillMdUrl.trim())}"`,
    )
    .join('\n')
  return [
    {
      path: '.agents/skills/_scripts/ensure-global-stack.ps1',
      content: `#Requires -Version 5.1
# Usage: ./.agents/skills/_scripts/ensure-global-stack.ps1 [-Mode init|update|validate] [-ValidateOnly] [-SkipCodegraphIndex]
param(
    [ValidateSet("init", "update", "validate")]
    [string]$Mode = "init",
    [switch]$ValidateOnly,
    [switch]$SkipCodegraphIndex
)
$ErrorActionPreference = "Stop"
if ($ValidateOnly) { $Mode = "validate" }

$skillsDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

function Test-SkillsVault {
    param([string]$RootDir)
    $manifestPath = Join-Path $RootDir "manifest.json"
    if (-not (Test-Path $manifestPath)) {
        throw "Missing Root manifest.json at $manifestPath"
    }
    $rootBytes = (Get-Item $manifestPath).Length
    if ($rootBytes -gt 2560) {
        Write-Warning "Root manifest.json exceeds 2.5KB ($rootBytes bytes)"
    } else {
        Write-Host "[ok] Root manifest.json = $rootBytes bytes (<= 2560)"
    }

    $root = Get-Content $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $expectedPaths = @{}
    $errors = 0
    $totalSkills = 0

    foreach ($branch in $root.branches) {
        $branchRel = ($branch.path -replace '/', '\\')
        $branchFull = Join-Path $RootDir $branchRel
        if (-not (Test-Path $branchFull)) {
            Write-Warning "Missing branch manifest: $($branch.path)"
            $errors++
            continue
        }
        $bBytes = (Get-Item $branchFull).Length
        if ($bBytes -gt 3072) {
            Write-Warning "Branch manifest exceeds 3KB ($bBytes bytes): $($branch.path)"
        }
        $branchData = Get-Content $branchFull -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($skill in $branchData.skills) {
            $totalSkills++
            $expectedPaths[$skill.path] = $true
            $fullPath = Join-Path $RootDir ($skill.path -replace '/', '\\')
            if (-not (Test-Path $fullPath)) {
                Write-Warning "Missing SKILL.md for $($skill.id): $($skill.path)"
                $errors++
                continue
            }
            $size = (Get-Item $fullPath).Length
            if ($size -gt 12288) {
                Write-Warning "SKILL.md exceeds 12KB ($size bytes): $($skill.path)"
            }
            if ($skill.reference) {
                $refFull = Join-Path $RootDir ($skill.reference -replace '/', '\\')
                if (-not (Test-Path $refFull)) {
                    Write-Warning "Missing reference file for $($skill.id): $($skill.reference)"
                    $errors++
                }
            }
            if ($skill.scripts_dir) {
                $scriptsFull = Join-Path $RootDir ($skill.scripts_dir -replace '/', '\\')
                if (-not (Test-Path $scriptsFull)) {
                    Write-Warning "Missing scripts directory for $($skill.id): $($skill.scripts_dir)"
                    $errors++
                } elseif ((Get-ChildItem -Path $scriptsFull -Recurse -File).Count -eq 0) {
                    Write-Warning "Empty scripts directory for $($skill.id): $($skill.scripts_dir)"
                    $errors++
                }
            }
        }
    }

    $diskSkills = Get-ChildItem -Path $RootDir -Filter "SKILL.md" -Recurse -File
    foreach ($f in $diskSkills) {
        $relUnix = $f.FullName.Substring($RootDir.Length + 1) -replace '\\\\', '/'
        if (-not $expectedPaths.ContainsKey($relUnix)) {
            Write-Warning "Orphan SKILL.md not listed in branches/*.json: $relUnix"
            $errors++
        }
    }

    $docsDir = Join-Path (Resolve-Path (Join-Path $RootDir "..\..")).Path "docs"
    $docsIndex = Join-Path $docsDir "00-Index.md"
    if (Test-Path $docsIndex) {
        $allDocsFiles = Get-ChildItem -Path $docsDir -Recurse -File
        $docNames = @{}
        foreach ($df in $allDocsFiles) {
            $docNames[$df.Name] = $true
            $docNames[$df.BaseName] = $true
        }
        $idxRaw = Get-Content $docsIndex -Raw -Encoding UTF8
        $wlMatches = [regex]::Matches($idxRaw, '\[\[([^\]|#\\]+)(?:\\?\|[^\]]*)?\]\]')
        foreach ($m in $wlMatches) {
            $target = $m.Groups[1].Value.Trim()
            $leaf = ($target -split '/')[-1]
            if ($leaf -and $leaf -ne 'wikilinks' -and -not $docNames.ContainsKey($leaf)) {
                Write-Warning "Broken [[wikilink]] in docs/00-Index.md: [[$target]]"
                $errors++
            }
        }
    }

    if ($errors -gt 0) {
        throw "2-Tier Skills Tree validation failed with $errors error(s)."
    }
    Write-Host "[ok] 2-Tier Skills Tree valid: $($root.branches.Count) branches, $totalSkills skills, 0 orphans."
}

function Get-GitHooksDir {
    param([string]$RepoDir)
    if (-not (Test-Path (Join-Path $RepoDir ".git"))) {
        return $null
    }
    $hooksDir = $null
    if (Get-Command git -ErrorAction SilentlyContinue) {
        $prevPref = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try {
            $raw = (& git -C $RepoDir rev-parse --git-path hooks 2>$null | Select-Object -First 1)
            if ($LASTEXITCODE -eq 0 -and $raw) {
                $trimmed = $raw.Trim()
                if ([System.IO.Path]::IsPathRooted($trimmed)) {
                    $hooksDir = $trimmed
                } else {
                    $hooksDir = Join-Path $RepoDir ($trimmed -replace '/', '\\')
                }
            }
        } finally {
            $ErrorActionPreference = $prevPref
        }
    }
    if (-not $hooksDir) {
        $hooksDir = Join-Path $RepoDir ".git\\hooks"
    }
    return $hooksDir
}

function Test-CodegraphGitHooks {
    param([string]$RepoDir)
    $hooksDir = Get-GitHooksDir -RepoDir $RepoDir
    if (-not $hooksDir) { return $false }
    $postCommit = Join-Path $hooksDir "post-commit"
    if (-not (Test-Path $postCommit)) { return $false }
    $raw = Get-Content $postCommit -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
    return [bool]($raw -and $raw.Contains("codegraph sync"))
}

function Install-CodegraphGitHooks {
    param([string]$RepoDir)
    if (-not (Test-Path (Join-Path $RepoDir ".codegraph"))) { return }
    $hooksDir = Get-GitHooksDir -RepoDir $RepoDir
    if (-not $hooksDir) { return }
    New-Item -ItemType Directory -Force -Path $hooksDir | Out-Null

    $lf = [string][char]10
    $crlf = ([string][char]13) + $lf
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $snippet = @(
        "# >>> codegraph-auto-sync >>>",
        'if command -v codegraph >/dev/null 2>&1 && [ -d ".codegraph" ]; then',
        '  (codegraph sync --quiet >/dev/null 2>&1 &)',
        "fi",
        "# <<< codegraph-auto-sync <<<"
    ) -join $lf

    $installed = @()
    foreach ($hookName in @("post-commit", "post-merge", "post-checkout")) {
        $hookPath = Join-Path $hooksDir $hookName
        $existing = ""
        if (Test-Path $hookPath) {
            $existing = [System.IO.File]::ReadAllText($hookPath, $utf8NoBom)
            if ($existing.Contains("codegraph sync")) {
                continue
            }
            $normalized = $existing.Replace($crlf, $lf).TrimEnd([char]10)
            $newContent = $normalized + $lf + $lf + $snippet + $lf
        } else {
            $newContent = "#!/bin/sh" + $lf + $lf + $snippet + $lf
        }
        [System.IO.File]::WriteAllText($hookPath, $newContent, $utf8NoBom)
        $installed += $hookName
    }
    if ($installed.Count -gt 0) {
        Write-Host "[ok] Installed CodeGraph auto-sync git hooks: $($installed -join ', ')"
    }
}

function Sync-CodegraphIndex {
    param([string]$RepoDir, [switch]$Skip)
    if ($Skip) {
        Write-Host "[skip] CodeGraph auto-index skipped (-SkipCodegraphIndex)"
        return
    }
    if (-not (Get-Command codegraph -ErrorAction SilentlyContinue)) {
        return
    }
    $cgDir = Join-Path $RepoDir ".codegraph"
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        if (-not (Test-Path $cgDir)) {
            Write-Host "[codegraph] Building initial index (codegraph init)..."
            & codegraph init $RepoDir
        } else {
            Write-Host "[codegraph] Syncing incremental index (codegraph sync --quiet)..."
            & codegraph sync --quiet $RepoDir
        }
        if ($LASTEXITCODE -ne 0) {
            Write-Warning "codegraph exited with code $LASTEXITCODE; continuing without blocking."
        }
    } finally {
        $ErrorActionPreference = $prevPref
    }
    if (Test-Path $cgDir) {
        Install-CodegraphGitHooks -RepoDir $RepoDir
    }
}

function Write-LocalToolsManifest {
    param([string]$RootDir)
    $agentsDir = (Resolve-Path (Join-Path $RootDir "..")).Path
    $repoDir = (Resolve-Path (Join-Path $RootDir "..\\..")).Path
    $outPath = Join-Path $agentsDir "local-tools.json"
    $hasCodegraph = [bool](Get-Command codegraph -ErrorAction SilentlyContinue)
    $hasCodegraphIdx = Test-Path (Join-Path $repoDir ".codegraph")
    $hasCodegraphHooks = Test-CodegraphGitHooks -RepoDir $repoDir
    $hasRtk = [bool](Get-Command rtk -ErrorAction SilentlyContinue)
    $hasDeslop = [bool](Get-Command deslop-please -ErrorAction SilentlyContinue)
    $hasMarkitdown = [bool](Get-Command markitdown -ErrorAction SilentlyContinue)
    $hasGh = [bool](Get-Command gh -ErrorAction SilentlyContinue)
    $payload = [ordered]@{
        generated_at = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
        always_on    = @("karpathy-guidelines", "caveman")
        mode         = "java-react-angular"
        codegraph    = [ordered]@{ installed = $hasCodegraph; indexed = $hasCodegraphIdx; auto_sync_hooks = $hasCodegraphHooks }
        rtk          = [ordered]@{ installed = $hasRtk }
        deslop_please = [ordered]@{ installed = $hasDeslop }
        markitdown   = [ordered]@{ installed = $hasMarkitdown }
        gh           = [ordered]@{ installed = $hasGh }
    }
    $payload | ConvertTo-Json -Depth 4 | Set-Content -Path $outPath -Encoding UTF8
    Write-Host "[ok] Updated .agents/local-tools.json (codegraph=$hasCodegraph/indexed=$hasCodegraphIdx/auto_sync_hooks=$hasCodegraphHooks, rtk=$hasRtk, deslop_please=$hasDeslop, markitdown=$hasMarkitdown, gh=$hasGh)"
}

if ($Mode -eq "validate") {
    Test-SkillsVault -RootDir $skillsDir
    Write-LocalToolsManifest -RootDir $skillsDir
    exit 0
}

$repoRoot = (Resolve-Path (Join-Path $skillsDir "..\\..")).Path

if ($Mode -eq "init") {
    Write-Host "[init] Initializing ${projectName} (CLI tools + docs skeleton + 2-tier skills check)..."
    foreach ($sub in @("docs\\wiki", "docs\\srs", "docs\\changes", "docs\\plans")) {
        $dirPath = Join-Path $repoRoot $sub
        if (-not (Test-Path $dirPath)) {
            New-Item -ItemType Directory -Force -Path $dirPath | Out-Null
            Write-Host "[init] Created $sub"
        }
    }
} else {
    Write-Host "[update] Updating ${projectName} skills vault (preserving docs/wiki, docs/00-Index.md & custom skills)..."
}

function Ensure-CargoRepo {
    param([string]$BinName, [string]$RepoUrl)
    if (Get-Command $BinName -ErrorAction SilentlyContinue) {
        Write-Host "[ok] $BinName already installed"
    } elseif (Get-Command cargo -ErrorAction SilentlyContinue) {
        Write-Host "[install] Installing $BinName from $RepoUrl ..."
        cargo install --git $RepoUrl
    } else {
        Write-Warning "$BinName not found and cargo is not installed. Repo: $RepoUrl"
    }
}

Ensure-CargoRepo -BinName "rtk" -RepoUrl "https://github.com/rtk-ai/rtk"
if (Get-Command deslop-please -ErrorAction SilentlyContinue) {
    Write-Host "[ok] deslop-please already installed"
} elseif (Get-Command cargo -ErrorAction SilentlyContinue) {
    Write-Host "[install] Installing deslop-please via cargo ..."
    cargo install deslop-please
} else {
    Write-Warning "deslop-please not found and cargo is not installed. Repo: https://github.com/deterministic-machines/deslop-please"
}
if (Get-Command codegraph -ErrorAction SilentlyContinue) {
    Write-Host "[ok] codegraph already installed"
} elseif (Get-Command npm.cmd -ErrorAction SilentlyContinue) {
    Write-Host "[install] Installing @colbymchenry/codegraph via npm.cmd ..."
    npm.cmd install -g @colbymchenry/codegraph
} elseif (Get-Command npm -ErrorAction SilentlyContinue) {
    Write-Host "[install] Installing @colbymchenry/codegraph via npm ..."
    npm install -g @colbymchenry/codegraph
} else {
    Write-Warning "codegraph not found and npm is not installed. Install with: npm install -g @colbymchenry/codegraph (https://github.com/colbymchenry/codegraph)"
}

if (Get-Command markitdown -ErrorAction SilentlyContinue) {
    Write-Host "[ok] markitdown already installed"
} elseif (Get-Command uv -ErrorAction SilentlyContinue) {
    Write-Host "[install] Installing markitdown[all] via uv ..."
    uv tool install "markitdown[all]"
} elseif (Get-Command pip -ErrorAction SilentlyContinue) {
    Write-Host "[install] Installing markitdown[all] via pip ..."
    pip install "markitdown[all]"
} else {
    Write-Warning "markitdown not found and neither uv nor pip is installed. Repo: https://github.com/microsoft/markitdown"
}

New-Item -ItemType Directory -Force -Path $skillsDir | Out-Null

$skills = @(
${psEntries}
)

foreach ($item in $skills) {
  $dir = Join-Path $skillsDir ($item.RelPath -replace '/', '\\')
  $file = Join-Path $dir "SKILL.md"
  $refFile = Join-Path $dir "references\\upstream-full.md"
  $shouldFetch = (-not (Test-Path $file)) -or ($Mode -eq "update" -and -not (Test-Path $refFile))
  if ($shouldFetch) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    Write-Host "[$Mode] Fetching $($item.RelPath)..."
    Invoke-WebRequest -Uri $item.Url -OutFile $file -UseBasicParsing
  }
}

Sync-CodegraphIndex -RepoDir $repoRoot -Skip:$SkipCodegraphIndex
Test-SkillsVault -RootDir $skillsDir
Write-LocalToolsManifest -RootDir $skillsDir
`,
    },
    {
      path: '.agents/skills/_scripts/ensure-global-stack.sh',
      content: `#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
SKILLS_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

validate_skills_vault() {
  local manifest="$SKILLS_DIR/manifest.json"
  if [ ! -f "$manifest" ]; then
    echo "[error] Missing Root manifest.json at $manifest" >&2
    return 1
  fi

  local root_bytes
  root_bytes=$(wc -c < "$manifest" | tr -d ' ')
  if [ "$root_bytes" -gt 2560 ]; then
    echo "[warn] Root manifest.json exceeds 2.5KB ($root_bytes bytes)" >&2
  else
    echo "[ok] Root manifest.json = $root_bytes bytes (<= 2560)"
  fi

  local py_bin=""
  if command -v python3 >/dev/null 2>&1; then py_bin="python3"
  elif command -v python >/dev/null 2>&1; then py_bin="python"
  fi

  if [ -n "$py_bin" ]; then
    "$py_bin" - "$SKILLS_DIR" "$manifest" << 'PYEOF'
import json, os, sys
root, manifest_path = sys.argv[1], sys.argv[2]
root_data = json.load(open(manifest_path, encoding="utf-8"))
expected = set()
errors = 0

for branch in root_data.get("branches", []):
    b_path = branch.get("path", "")
    b_full = os.path.join(root, b_path)
    if not os.path.isfile(b_full):
        print(f"[warn] Missing branch manifest: {b_path}", file=sys.stderr)
        errors += 1
        continue
    b_size = os.path.getsize(b_full)
    if b_size > 3072:
        print(f"[warn] Branch manifest > 3KB ({b_size}B): {b_path}", file=sys.stderr)
    b_data = json.load(open(b_full, encoding="utf-8"))
    for s in b_data.get("skills", []):
        p = s.get("path", "")
        expected.add(p)
        full = os.path.join(root, p)
        if not os.path.isfile(full):
            print(f"[warn] Missing SKILL.md: {p}", file=sys.stderr)
            errors += 1
        else:
            sz = os.path.getsize(full)
            if sz > 12288:
                print(f"[warn] SKILL.md > 12KB ({sz}B): {p}", file=sys.stderr)
        ref = s.get("reference")
        if ref and not os.path.isfile(os.path.join(root, ref)):
            print(f"[warn] Missing reference: {ref}", file=sys.stderr)
            errors += 1
        sdir = s.get("scripts_dir")
        if sdir:
            sfull = os.path.join(root, sdir)
            if not os.path.isdir(sfull) or not any(fs for _, _, fs in os.walk(sfull)):
                print(f"[warn] Missing or empty scripts_dir: {sdir}", file=sys.stderr)
                errors += 1

for dirpath, _, filenames in os.walk(root):
    if "SKILL.md" in filenames:
        rel = os.path.relpath(os.path.join(dirpath, "SKILL.md"), root).replace("\\\\", "/")
        if rel not in expected:
            print(f"[warn] Orphan SKILL.md not in branches/*.json: {rel}", file=sys.stderr)
            errors += 1

docs_dir = os.path.normpath(os.path.join(root, "..", "..", "docs"))
docs_index = os.path.join(docs_dir, "00-Index.md")
if os.path.isfile(docs_index):
    import re
    doc_names = set()
    for dp, _, fns in os.walk(docs_dir):
        for fn in fns:
            doc_names.add(fn)
            doc_names.add(os.path.splitext(fn)[0])
    idx_raw = open(docs_index, encoding="utf-8").read()
    for m in re.finditer(r"\[\[([^\]|#\\]+)(?:\\?\|[^\]]*)?\]\]", idx_raw):
        target = m.group(1).strip()
        leaf = target.split("/")[-1]
        if leaf and leaf != "wikilinks" and leaf not in doc_names:
            print(f"[warn] Broken [[wikilink]] in docs/00-Index.md: [[{target}]]", file=sys.stderr)
            errors += 1

if errors:
    sys.exit(f"2-Tier Skills Tree validation failed with {errors} error(s).")
print(f"[ok] 2-Tier Skills Tree valid: {len(root_data.get('branches', []))} branches, {len(expected)} skills, 0 orphans.")
PYEOF
  else
    echo "[info] python not found; skipping deep branch tree check."
  fi
}

get_git_hooks_dir() {
  local repo_dir="$1"
  [ -e "$repo_dir/.git" ] || return 1
  if command -v git >/dev/null 2>&1; then
    local raw
    raw="$(git -C "$repo_dir" rev-parse --git-path hooks 2>/dev/null || true)"
    if [ -n "$raw" ]; then
      case "$raw" in
        /*) printf '%s\\n' "$raw" ;;
        *)  printf '%s\\n' "$repo_dir/$raw" ;;
      esac
      return 0
    fi
  fi
  printf '%s\\n' "$repo_dir/.git/hooks"
}

has_codegraph_git_hooks() {
  local repo_dir="$1"
  local hooks_dir
  hooks_dir="$(get_git_hooks_dir "$repo_dir" 2>/dev/null || true)"
  [ -n "$hooks_dir" ] || return 1
  [ -f "$hooks_dir/post-commit" ] && grep -q "codegraph sync" "$hooks_dir/post-commit"
}

install_codegraph_git_hooks() {
  local repo_dir="$1"
  [ -d "$repo_dir/.codegraph" ] || return 0
  local hooks_dir
  hooks_dir="$(get_git_hooks_dir "$repo_dir" 2>/dev/null || true)"
  [ -n "$hooks_dir" ] || return 0
  mkdir -p "$hooks_dir"

  local installed=""
  local hook_name
  for hook_name in post-commit post-merge post-checkout; do
    local hook_path="$hooks_dir/$hook_name"
    if [ -f "$hook_path" ] && grep -q "codegraph sync" "$hook_path"; then
      continue
    fi
    if [ ! -f "$hook_path" ]; then
      printf '#!/bin/sh\\n\\n' > "$hook_path"
    else
      printf '\\n' >> "$hook_path"
    fi
    cat >> "$hook_path" << 'HOOKEOF'
# >>> codegraph-auto-sync >>>
if command -v codegraph >/dev/null 2>&1 && [ -d ".codegraph" ]; then
  (codegraph sync --quiet >/dev/null 2>&1 &)
fi
# <<< codegraph-auto-sync <<<
HOOKEOF
    chmod +x "$hook_path" || true
    installed="$installed $hook_name"
  done
  if [ -n "$installed" ]; then
    echo "[ok] Installed CodeGraph auto-sync git hooks:$installed"
  fi
}

sync_codegraph_index() {
  local repo_dir="$1"
  if [ "$SKIP_CODEGRAPH_INDEX" = "true" ]; then
    echo "[skip] CodeGraph auto-index skipped (--skip-codegraph)"
    return 0
  fi
  command -v codegraph >/dev/null 2>&1 || return 0
  if [ ! -d "$repo_dir/.codegraph" ]; then
    echo "[codegraph] Building initial index (codegraph init)..."
    codegraph init "$repo_dir" || echo "[warn] codegraph init failed; continuing without blocking." >&2
  else
    echo "[codegraph] Syncing incremental index (codegraph sync --quiet)..."
    codegraph sync --quiet "$repo_dir" || echo "[warn] codegraph sync failed; continuing without blocking." >&2
  fi
  if [ -d "$repo_dir/.codegraph" ]; then
    install_codegraph_git_hooks "$repo_dir"
  fi
}

write_local_tools_manifest() {
  local agents_dir
  local repo_dir
  agents_dir="$(cd "$SKILLS_DIR/.." && pwd)"
  repo_dir="$(cd "$SKILLS_DIR/../.." && pwd)"
  local out_path="$agents_dir/local-tools.json"

  local has_codegraph="false"
  local has_codegraph_idx="false"
  local has_codegraph_hooks="false"
  local has_rtk="false"
  local has_deslop="false"
  local has_markitdown="false"
  local has_gh="false"
  command -v codegraph >/dev/null 2>&1 && has_codegraph="true"
  [ -d "$repo_dir/.codegraph" ] && has_codegraph_idx="true"
  has_codegraph_git_hooks "$repo_dir" && has_codegraph_hooks="true"
  command -v rtk >/dev/null 2>&1 && has_rtk="true"
  command -v deslop-please >/dev/null 2>&1 && has_deslop="true"
  command -v markitdown >/dev/null 2>&1 && has_markitdown="true"
  command -v gh >/dev/null 2>&1 && has_gh="true"

  local ts
  ts="$(date -u +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null || echo "unknown")"
  cat > "$out_path" << JSONEOF
{
  "generated_at": "$ts",
  "always_on": ["karpathy-guidelines", "caveman"],
  "mode": "java-react-angular",
  "codegraph": { "installed": $has_codegraph, "indexed": $has_codegraph_idx, "auto_sync_hooks": $has_codegraph_hooks },
  "rtk": { "installed": $has_rtk },
  "deslop_please": { "installed": $has_deslop },
  "markitdown": { "installed": $has_markitdown },
  "gh": { "installed": $has_gh }
}
JSONEOF
  echo "[ok] Updated .agents/local-tools.json (codegraph=$has_codegraph/indexed=$has_codegraph_idx/auto_sync_hooks=$has_codegraph_hooks, rtk=$has_rtk, deslop_please=$has_deslop, markitdown=$has_markitdown, gh=$has_gh)"
}

MODE="init"
SKIP_CODEGRAPH_INDEX="false"
for arg in "$@"; do
  case "$arg" in
    --validate)       MODE="validate" ;;
    --update)         MODE="update" ;;
    --init)           MODE="init" ;;
    --skip-codegraph) SKIP_CODEGRAPH_INDEX="true" ;;
    *)
      echo "Usage: bash ./.agents/skills/_scripts/ensure-global-stack.sh [--init|--update|--validate] [--skip-codegraph]" >&2
      exit 1
      ;;
  esac
done

if [ "$MODE" = "validate" ]; then
  validate_skills_vault
  write_local_tools_manifest
  exit 0
fi

REPO_ROOT="$(cd "$SKILLS_DIR/../.." && pwd)"
if [ "$MODE" = "init" ]; then
  echo "[init] Initializing ${projectName} (CLI tools + docs skeleton + 2-tier skills check)..."
  for sub in docs/wiki docs/srs docs/changes docs/plans; do
    if [ ! -d "$REPO_ROOT/$sub" ]; then
      mkdir -p "$REPO_ROOT/$sub"
      echo "[init] Created $sub"
    fi
  done
else
  echo "[update] Updating ${projectName} skills vault (preserving docs/wiki, docs/00-Index.md & custom skills)..."
fi

ensure_cargo_repo() {
  local bin_name="$1"
  local repo_url="$2"
  if command -v "$bin_name" >/dev/null 2>&1; then
    echo "[ok] $bin_name already installed"
  elif command -v cargo >/dev/null 2>&1; then
    echo "[install] Installing $bin_name from $repo_url ..."
    cargo install --git "$repo_url"
  else
    echo "[skip] $bin_name not found and cargo is not installed. Repo: $repo_url"
  fi
}

ensure_cargo_repo "rtk" "https://github.com/rtk-ai/rtk"
if command -v deslop-please >/dev/null 2>&1; then
  echo "[ok] deslop-please already installed"
elif command -v cargo >/dev/null 2>&1; then
  echo "[install] Installing deslop-please via cargo ..."
  cargo install deslop-please
else
  echo "[skip] deslop-please not found and cargo is not installed. Install with: cargo install deslop-please (https://github.com/deterministic-machines/deslop-please)"
fi
if command -v codegraph >/dev/null 2>&1; then
  echo "[ok] codegraph already installed"
elif command -v npm >/dev/null 2>&1; then
  echo "[install] Installing @colbymchenry/codegraph via npm ..."
  npm install -g @colbymchenry/codegraph
else
  echo "[skip] codegraph not found and npm is not installed. Install with: npm install -g @colbymchenry/codegraph (https://github.com/colbymchenry/codegraph)"
fi

if command -v markitdown >/dev/null 2>&1; then
  echo "[ok] markitdown already installed"
elif command -v uv >/dev/null 2>&1; then
  echo "[install] Installing markitdown[all] via uv ..."
  uv tool install "markitdown[all]"
elif command -v pip >/dev/null 2>&1; then
  echo "[install] Installing markitdown[all] via pip ..."
  pip install "markitdown[all]"
else
  echo "[skip] markitdown not found and neither uv nor pip is installed. Repo: https://github.com/microsoft/markitdown"
fi

mkdir -p "$SKILLS_DIR"

SKILLS=(
${shEntries}
)

for entry in "\${SKILLS[@]}"; do
  rel="\${entry%%|*}"
  url="\${entry#*|}"
  target="$SKILLS_DIR/$rel/SKILL.md"
  ref_file="$SKILLS_DIR/$rel/references/upstream-full.md"
  if [ ! -f "$target" ] || { [ "$MODE" = "update" ] && [ ! -f "$ref_file" ]; }; then
    mkdir -p "$SKILLS_DIR/$rel"
    echo "[$MODE] Fetching $rel..."
    curl -fsSL "$url" -o "$target"
  fi
done

sync_codegraph_index "$REPO_ROOT"
validate_skills_vault
write_local_tools_manifest
`,
    },
    {
      path: '.agents/skills/_scripts/route-skill.mjs',
      content: ROUTE_SKILL_MJS_SOURCE,
    },
    {
      path: '.agents/skills/_scripts/scaffold-skill.mjs',
      content: SCAFFOLD_SKILL_MJS_SOURCE,
    },
  ]
}
