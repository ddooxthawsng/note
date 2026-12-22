function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

function slugifyRepo(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'my-service'
  )
}

export function createFeServiceSnippetHtml(
  serviceName = 'NEW SERVICE',
  relativePath?: string,
): string {
  const cleanName = serviceName.trim() || 'NEW SERVICE'
  const rel = (relativePath || `${slugifyRepo(cleanName)}-fe`).trim()
  const image = slugifyRepo(rel)
  return [
    `<p><mark class="amber"># ==================== FE ${escapeHtml(cleanName)} (${escapeHtml(rel)}) ====================</mark></p>`,
    `<div data-type="copy-block" class="copy-block"><div class="copy-block-content">docker build --platform linux/amd64 --build-arg BUILD_ENV=sit -t cr1.example.com/project-sit/${escapeHtml(image)}:1.0.<span data-copy-number="true" class="copy-number">1</span> .\ndocker --config &quot;$HOME/.docker-sit&quot; push cr1.example.com/project-sit/${escapeHtml(image)}:1.0.<span data-copy-number="true" class="copy-number">1</span>\ndocker build --platform linux/amd64 --build-arg BUILD_ENV=uat -t cr1.example.com/project-uat/${escapeHtml(image)}:1.0.<span data-copy-number="true" class="copy-number">1</span> .\ndocker --config &quot;$HOME/.docker-uat&quot; push cr1.example.com/project-uat/${escapeHtml(image)}:1.0.<span data-copy-number="true" class="copy-number">1</span></div></div>`,
  ].join('')
}

export function createBeServiceSnippetHtml(
  serviceName = 'NEW SERVICE',
  relativePath?: string,
): string {
  const cleanName = serviceName.trim() || 'NEW SERVICE'
  const rel = (relativePath || `BE/${slugifyRepo(cleanName)}`).trim()
  const image = `${slugifyRepo(cleanName)}-service`
  return [
    `<p># ==================== BE ${escapeHtml(cleanName)} (${escapeHtml(rel)}) ====================</p>`,
    `<div data-type="copy-block" class="copy-block"><div class="copy-block-content">docker build --platform linux/amd64 --secret &quot;id=maven_settings,src=$HOME/.m2/settings.xml&quot; -t cr1.example.com/project-sit/${escapeHtml(image)}:1.0.<span data-copy-number="true" class="copy-number">1</span> -t cr1.example.com/project-uat/${escapeHtml(image)}:1.0.<span data-copy-number="true" class="copy-number">1</span> .\ndocker --config &quot;$HOME/.docker-sit&quot; push cr1.example.com/project-sit/${escapeHtml(image)}:1.0.<span data-copy-number="true" class="copy-number">1</span>\ndocker --config &quot;$HOME/.docker-uat&quot; push cr1.example.com/project-uat/${escapeHtml(image)}:1.0.<span data-copy-number="true" class="copy-number">1</span></div></div>`,
  ].join('')
}

export function createCustomBlockSnippetHtml(
  title = 'Custom Deploy',
  relativePath = '',
): string {
  const heading = relativePath.trim()
    ? `# ==================== ${escapeHtml(title.trim())} (${escapeHtml(relativePath.trim())}) ====================`
    : `# ==================== ${escapeHtml(title.trim())} ====================`
  return [
    `<p><mark class="teal">${heading}</mark></p>`,
    `<div data-type="copy-block" class="copy-block"><div class="copy-block-content">echo &quot;Deploying version 1.0.<span data-copy-number="true" data-env-key="VERSION" class="copy-number">1</span> to <span data-copy-number="true" data-env-key="ENV" class="copy-number">staging</span>&quot;</div></div>`,
  ].join('')
}

export function createDualEnvTemplateHtml(projectName = 'DEMO'): string {
  const clean = projectName.trim() || 'DEMO'
  return [
    '<p><mark class="red"># ==================== CHUẨN BỊ (CHẠY 1 LẦN) ====================</mark></p>',
    '<p><mark class="red"># Login Docker registry (điền mật khẩu thật trước khi chạy)</mark></p>',
    '<div data-type="copy-block" class="copy-block"><div class="copy-block-content">echo &quot;YOUR_SIT_PASSWORD&quot; | docker --config &quot;$HOME/.docker-sit&quot; login cr1.example.com -u sit_user --password-stdin\necho &quot;YOUR_UAT_PASSWORD&quot; | docker --config &quot;$HOME/.docker-uat&quot; login cr1.example.com -u uat_user --password-stdin</div></div>',
    '<p><mark class="red"># Init submodule</mark></p>',
    '<div data-type="copy-block" class="copy-block"><div class="copy-block-content">git submodule update --init --recursive</div></div>',
    createFeServiceSnippetHtml(clean),
    createBeServiceSnippetHtml(clean),
  ].join('')
}

export function createCustomScriptTemplateHtml(title = 'Custom Script'): string {
  return createCustomBlockSnippetHtml(title)
}
