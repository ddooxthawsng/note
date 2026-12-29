import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildStepsForSchemaCombo,
  buildStepsForSchemaEnv,
  convertLegacyHtmlToSchema,
  createStarterSchema,
  interpolateCommandVars,
  parseStructuredTemplateJson,
  patchSchemaVariables,
  renameSchemaVariable,
  resolveTemplateVariablesMap,
  serializeBuildTemplateSchema,
} from '../src/tools/build/buildTemplateSchema.ts'

// Mirrors live note 4c65d753 structure with dummy passwords + duplicate heading test
const LEGACY_HTML = [
  '<p><mark class="red"># Login 1 lần duy nhất</mark></p>',
  '<div data-type="copy-block" class="copy-block"><div class="copy-block-content">echo &quot;DUMMY_SIT&quot; | docker --config &quot;$HOME/.docker-sit&quot; login cr1.example.com -u sit --password-stdin\necho &quot;DUMMY_UAT&quot; | docker --config &quot;$HOME/.docker-uat&quot; login cr1.example.com -u uat --password-stdin</div></div>',
  '<p><mark class="red"># Init submodule</mark></p>',
  '<div data-type="copy-block" class="copy-block"><div class="copy-block-content">git submodule update --init --recursive</div></div>',
  '<p><mark class="amber"># ==================== FE KSG (qlksgtc-fe) ====================</mark></p>',
  '<div data-type="copy-block" class="copy-block"><div class="copy-block-content">docker build --platform linux/amd64 --build-arg BUILD_ENV=sit -t cr1.example.com/sit/qlksgtc-fe:1.0.<span data-copy-number="true" class="copy-number">80</span> .\ndocker --config &quot;$HOME/.docker-sit&quot; push cr1.example.com/sit/qlksgtc-fe:1.0.<span data-copy-number="true" class="copy-number">80</span>\ndocker build --platform linux/amd64 --build-arg BUILD_ENV=uat -t cr1.example.com/uat/qlksgtc-fe:1.0.<span data-copy-number="true" class="copy-number">9</span> .\ndocker --config &quot;$HOME/.docker-uat&quot; push cr1.example.com/uat/qlksgtc-fe:1.0.<span data-copy-number="true" class="copy-number">9</span></div></div>',
  '<p># ==================== BE KSG (BE/qlksgtc) ====================</p>',
  '<div data-type="copy-block" class="copy-block"><div class="copy-block-content">docker build --platform linux/amd64 --secret &quot;id=maven_settings,src=$HOME/.m2/settings.xml&quot; -t cr1.example.com/sit/qlksgtc-service:1.0.<span data-copy-number="true" class="copy-number">63</span> -t cr1.example.com/uat/qlksgtc-service:1.0.<span data-copy-number="true" class="copy-number">9</span> .\ndocker --config &quot;$HOME/.docker-sit&quot; push cr1.example.com/sit/qlksgtc-service:1.0.<span data-copy-number="true" class="copy-number">63</span>\ndocker --config &quot;$HOME/.docker-uat&quot; push cr1.example.com/uat/qlksgtc-service:1.0.<span data-copy-number="true" class="copy-number">9</span></div></div>',
  // Duplicate FE heading to ensure IDs & variable keys are deduplicated safely
  '<p><mark class="amber"># ==================== FE NEW (new-fe) ====================</mark></p>',
  '<div data-type="copy-block" class="copy-block"><div class="copy-block-content">docker build --build-arg BUILD_ENV=sit -t cr1.example.com/sit/new-fe:1.0.<span data-copy-number="true" class="copy-number">1</span> .\ndocker --config &quot;$HOME/.docker-sit&quot; push cr1.example.com/sit/new-fe:1.0.<span data-copy-number="true" class="copy-number">1</span></div></div>',
  '<p><mark class="amber"># ==================== FE NEW (new-fe) ====================</mark></p>',
  '<div data-type="copy-block" class="copy-block"><div class="copy-block-content">docker build --build-arg BUILD_ENV=sit -t cr1.example.com/sit/new-fe:1.0.<span data-copy-number="true" class="copy-number">2</span> .\ndocker --config &quot;$HOME/.docker-sit&quot; push cr1.example.com/sit/new-fe:1.0.<span data-copy-number="true" class="copy-number">2</span></div></div>',
].join('')

test('convertLegacyHtmlToSchema converts HTML blocks to explicit schema with deduped IDs', () => {
  const schema = convertLegacyHtmlToSchema(LEGACY_HTML, 'orig-note-id')
  assert.equal(schema.schemaVersion, 1)
  assert.equal(schema.linkedNoteId, 'orig-note-id')
  assert.deepEqual(schema.environments.map((e) => e.id), ['sit', 'uat'])
  assert.equal(schema.setupItems.length, 2)
  assert.equal(schema.setupItems[0].maskSecrets, true)
  assert.equal(schema.setupItems[1].cwdMode, 'pick-fe')
  assert.equal(schema.projects.length, 4)

  // Unique project IDs and variable keys even with duplicate headings
  assert.equal(new Set(schema.projects.map((p) => p.id)).size, 4)
  assert.equal(new Set(schema.variables.map((v) => v.key)).size, schema.variables.length)

  const feKsg = schema.projects[0]
  assert.equal(feKsg.kind, 'fe')
  assert.equal(feKsg.group, 'KSG')
  assert.equal(feKsg.relativePath, 'qlksgtc-fe')
  assert.equal(feKsg.combos[0].mode, 'sequential')

  const beKsg = schema.projects[1]
  assert.equal(beKsg.kind, 'be')
  assert.equal(beKsg.combos[0].mode, 'custom-steps')
  assert.equal(beKsg.combos[0].steps.length, 3)
  assert.equal(beKsg.combos[0].steps[1].completesEnvId, 'sit')
  assert.equal(beKsg.combos[0].steps[2].completesEnvId, 'uat')
})

test('supports arbitrary 3-env dynamic templates with global vars and serialization round-trip', () => {
  const starter = createStarterSchema('dual-docker', 'PORTAL')
  starter.environments.push({ id: 'prod', label: 'PROD', color: 'rose' })
  starter.variables.push({ key: 'PORTAL_FE_PROD', value: '5', isNumeric: true, prefix: '2.0.', projectId: 'fe-portal', envId: 'prod' })
  starter.projects[0].envs.push({
    envId: 'prod',
    versionVarKey: 'PORTAL_FE_PROD',
    commands: ['docker build -t {{REGISTRY}}/prod/portal-fe:2.0.{{PORTAL_FE_PROD}} .', 'docker push {{REGISTRY}}/prod/portal-fe:2.0.{{PORTAL_FE_PROD}}'],
  })

  const rawJson = serializeBuildTemplateSchema(starter)
  const reparsed = parseStructuredTemplateJson(rawJson)
  assert.ok(reparsed)
  assert.equal(reparsed.environments.length, 3)

  const varsMap = resolveTemplateVariablesMap(reparsed, { PORTAL_FE_PROD: '6' })
  const prodSteps = buildStepsForSchemaEnv(reparsed, reparsed.projects[0], 'prod', varsMap)
  assert.equal(prodSteps.length, 2)
  assert.match(prodSteps[0].command, /cr1\.example\.com\/prod\/portal-fe:2\.0\.6/)
  assert.equal(prodSteps[1].completesEnv, 'prod')

  const beComboSteps = buildStepsForSchemaCombo(reparsed, reparsed.projects[1], reparsed.projects[1].combos[0], varsMap)
  assert.equal(beComboSteps.length, 3)
  assert.equal(beComboSteps[1].completesEnv, 'sit')
  assert.equal(beComboSteps[2].completesEnv, 'uat')
})

test('patchSchemaVariables and renameSchemaVariable keep commands & versionVarKey in sync', () => {
  const starter = createStarterSchema('dual-docker', 'API')
  const patched = patchSchemaVariables(starter, { API_FE_SIT: '42', REGISTRY: 'hub.local' })
  assert.equal(patched.changedCount, 2)
  assert.equal(patched.schema.variables.find((v) => v.key === 'API_FE_SIT')?.value, '42')
  assert.equal(patched.schema.variables.find((v) => v.key === 'REGISTRY')?.value, 'hub.local')

  const renamed = renameSchemaVariable(patched.schema, 'API_FE_SIT', 'FE_SIT_VER')
  assert.equal(renamed.changedCount, 1)
  assert.equal(renamed.schema.projects[0].envs[0].versionVarKey, 'FE_SIT_VER')
  assert.match(renamed.schema.projects[0].envs[0].commands[0], /\{\{FE_SIT_VER\}\}/)
  assert.doesNotMatch(renamed.schema.projects[0].envs[0].commands[0], /\{\{API_FE_SIT\}\}/)

  assert.throws(() => renameSchemaVariable(renamed.schema, 'FE_SIT_VER', 'REGISTRY'))
})

test('createStarterSchema initializes isolated docker config.json files with interpolated registry', () => {
  const starter = createStarterSchema('dual-docker', 'PORTAL')
  const cmds = starter.setupItems[0].commands
  assert.ok(cmds.includes('mkdir -p "$HOME/.docker-sit" "$HOME/.docker-uat"'))
  const configLines = cmds.filter((c) => c.includes('credHelpers'))
  assert.equal(configLines.length, 2)

  const varsMap = resolveTemplateVariablesMap(starter, { REGISTRY: 'cr1.viettelcloud.vn' })
  const interpolated = configLines.map((c) => interpolateCommandVars(c, varsMap))
  assert.match(interpolated[0], /"credHelpers":\{"cr1\.viettelcloud\.vn":""\}/)
  assert.match(interpolated[1], /"credHelpers":\{"cr1\.viettelcloud\.vn":""\}/)
  assert.doesNotMatch(interpolated.join('\n'), /\{\{REGISTRY\}\}/)
})
