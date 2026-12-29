$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error 'Khong tim thay Node.js 18+. Hay cai tu https://nodejs.org roi chay lai.'
  exit 1
}

$baseUrl = if ($env:TOOL_NOTE_BASE_URL) { $env:TOOL_NOTE_BASE_URL.TrimEnd('/') } else { 'https://thangdo-note.pages.dev' }
$dir = Join-Path $HOME '.tool-note'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$dest = Join-Path $dir 'tool-build-agent.mjs'

Write-Host "[1/2] Tai tool-build-agent.mjs tu $baseUrl..."
Invoke-WebRequest -UseBasicParsing -Uri "$baseUrl/tool-build-agent.mjs" -OutFile $dest

Write-Host '[2/2] Cai dat va khoi dong Local Build Agent...'
& node $dest --install
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}
