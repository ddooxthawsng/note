import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_BUILD_NOTE_ID,
  buildCustomStepsForTarget,
  buildStepsForTarget,
  computeNextVersion,
  extractNoteEnvVars,
  extractNoteIdFromInput,
  isBuildTemplateNote,
  isHiddenBuildOnlyNote,
  maskSecretCommand,
  parseBuildNote,
  patchNoteEnvVars,
  renameNoteEnvVarKey,
} from '../src/tools/build/buildNoteParser.ts'

// Mirrors the exact HTML structure of shared note 4c65d753-b7ea-42e8-b12f-d3fa75eb5476
// using dummy credentials (never real registry passwords).
const SAMPLE_BUILD_NOTE_HTML = [
  '<p><mark class="red"># ==================== CHUẨN BỊ (CHẠY 1 LẦN) ====================</mark></p>',
  '<p><mark class="red"># Login 1 lần duy nhất cho 2 config riêng (không bị ghi đè nhau)</mark></p>',
  '<p></p><div data-type="copy-block" class="copy-block"><div class="copy-block-content">echo &quot;DUMMY_SIT_PASS&quot; | docker --config &quot;$HOME/.docker-sit&quot; login cr1.viettelcloud.vn -u dtnn_sit --password-stdin\necho &quot;DUMMY_UAT_PASS&quot; | docker --config &quot;$HOME/.docker-uat&quot; login cr1.viettelcloud.vn -u dtnn_uat --password-stdin</div></div>',
  '<p><mark class="red"># Init submodule (chạy trong từng repo FE khi cần cập nhật submodule)</mark></p>',
  '<p></p><div data-type="copy-block" class="copy-block"><div class="copy-block-content">git submodule update --init --recursive\n</div></div>',
  '<p><mark class="amber"># ==================== FE KSG (qlksgtc-fe) ====================</mark></p>',
  '<p></p><div data-type="copy-block" class="copy-block"><div class="copy-block-content">docker build --platform linux/amd64 --build-arg BUILD_ENV=sit -t cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qlksgtc-fe:1.0.<span data-copy-number="true" class="copy-number">80</span> .\ndocker --config &quot;$HOME/.docker-sit&quot; push cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qlksgtc-fe:1.0.<span data-copy-number="true" class="copy-number">80</span>\ndocker build --platform linux/amd64 --build-arg BUILD_ENV=uat -t cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qlksgtc-fe:1.0.<span data-copy-number="true" class="copy-number">9</span> .\ndocker --config &quot;$HOME/.docker-uat&quot; push cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qlksgtc-fe:1.0.<span data-copy-number="true" class="copy-number">9</span></div></div>',
  '<p># ==================== BE KSG (BE/qlksgtc) ====================</p>',
  '<p></p><div data-type="copy-block" class="copy-block"><div class="copy-block-content">docker build --platform linux/amd64 --secret &quot;id=maven_settings,src=$HOME/.m2/settings.xml&quot; -t cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qlksgtc-service:1.0.<span data-copy-number="true" class="copy-number">63</span> -t cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qlksgtc-service:1.0.<span data-copy-number="true" class="copy-number">9</span> .\ndocker --config &quot;$HOME/.docker-sit&quot; push cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qlksgtc-service:1.0.<span data-copy-number="true" class="copy-number">63</span>\ndocker --config &quot;$HOME/.docker-uat&quot; push cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qlksgtc-service:1.0.<span data-copy-number="true" class="copy-number">9</span></div></div>',
  '<p><mark class="amber"># ==================== FE KHSK (qlnvkhsk-fe) ====================</mark></p>',
  '<p></p><div data-type="copy-block" class="copy-block"><div class="copy-block-content">docker build --platform linux/amd64 --build-arg BUILD_ENV=sit -t cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qlnvkhsk-fe:1.0.<span data-copy-number="true" class="copy-number">123</span> .\ndocker --config &quot;$HOME/.docker-sit&quot; push cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qlnvkhsk-fe:1.0.<span data-copy-number="true" class="copy-number">123</span>\ndocker build --platform linux/amd64 --build-arg BUILD_ENV=uat -t cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qlnvkhsk-fe:1.0.<span data-copy-number="true" class="copy-number">24</span> .\ndocker --config &quot;$HOME/.docker-uat&quot; push cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qlnvkhsk-fe:1.0.<span data-copy-number="true" class="copy-number">24</span></div></div>',
  '<p># ==================== BE KHSK (BE/qlnvkhsk) ====================</p>',
  '<p></p><div data-type="copy-block" class="copy-block"><div class="copy-block-content">docker build --platform linux/amd64 --secret &quot;id=maven_settings,src=$HOME/.m2/settings.xml&quot; -t cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qlnvkhsk-service:1.0.<span data-copy-number="true" class="copy-number">113</span> -t cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qlnvkhsk-service:1.0.<span data-copy-number="true" class="copy-number">19</span> .\ndocker --config &quot;$HOME/.docker-sit&quot; push cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qlnvkhsk-service:1.0.<span data-copy-number="true" class="copy-number">113</span>\ndocker --config &quot;$HOME/.docker-uat&quot; push cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qlnvkhsk-service:1.0.<span data-copy-number="true" class="copy-number">19</span></div></div>',
  '<p><mark class="amber"># ==================== FE DTXDCB (qldtxdcb-fe) ====================</mark></p>',
  '<p></p><div data-type="copy-block" class="copy-block"><div class="copy-block-content">docker build --platform linux/amd64 --build-arg BUILD_ENV=sit -t cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qldtxdcb-fe:1.0.<span data-copy-number="true" class="copy-number">151</span> .\ndocker --config &quot;$HOME/.docker-sit&quot; push cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qldtxdcb-fe:1.0.<span data-copy-number="true" class="copy-number">151</span>\ndocker build --platform linux/amd64 --build-arg BUILD_ENV=uat -t cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qldtxdcb-fe:1.0.<span data-copy-number="true" class="copy-number">16</span> .\ndocker --config &quot;$HOME/.docker-uat&quot; push cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qldtxdcb-fe:1.0.<span data-copy-number="true" class="copy-number">16</span></div></div>',
  '<p># ==================== BE DTXDCB (BE/qldtxdcb) ====================</p>',
  '<p></p><div data-type="copy-block" class="copy-block"><div class="copy-block-content">docker build --platform linux/amd64 --secret &quot;id=maven_settings,src=$HOME/.m2/settings.xml&quot; -t cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qldtxdcb-service:1.0.<span data-copy-number="true" class="copy-number">153</span> -t cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qldtxdcb-service:1.0.<span data-copy-number="true" class="copy-number">18</span> .\ndocker --config &quot;$HOME/.docker-sit&quot; push cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qldtxdcb-service:1.0.<span data-copy-number="true" class="copy-number">153</span>\ndocker --config &quot;$HOME/.docker-uat&quot; push cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qldtxdcb-service:1.0.<span data-copy-number="true" class="copy-number">18</span></div></div>',
  '<p><mark class="amber"># ==================== FE DMTC (qldmtc-fe) ====================</mark></p>',
  '<p></p><div data-type="copy-block" class="copy-block"><div class="copy-block-content">docker build --platform linux/amd64 --build-arg BUILD_ENV=sit -t cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qldmtc-fe:1.0.<span data-copy-number="true" class="copy-number">131</span> .\ndocker --config &quot;$HOME/.docker-sit&quot; push cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qldmtc-fe:1.0.<span data-copy-number="true" class="copy-number">131</span>\ndocker build --platform linux/amd64 --build-arg BUILD_ENV=uat -t cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qldmtc-fe:1.0.<span data-copy-number="true" class="copy-number">14</span> .\ndocker --config &quot;$HOME/.docker-uat&quot; push cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qldmtc-fe:1.0.<span data-copy-number="true" class="copy-number">14</span></div></div>',
  '<p># ==================== BE DMTC (BE/qldmtc) ====================</p>',
  '<p></p><div data-type="copy-block" class="copy-block"><div class="copy-block-content">docker build --platform linux/amd64 --secret &quot;id=maven_settings,src=$HOME/.m2/settings.xml&quot; -t cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qldmtc-service:1.0.<span data-copy-number="true" class="copy-number">124</span> -t cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qldmtc-service:1.0.<span data-copy-number="true" class="copy-number">13</span> .\ndocker --config &quot;$HOME/.docker-sit&quot; push cr1.viettelcloud.vn/dtnn-sit-project-jojci1c9hu/qldmtc-service:1.0.<span data-copy-number="true" class="copy-number">124</span>\ndocker --config &quot;$HOME/.docker-uat&quot; push cr1.viettelcloud.vn/dtnn-uat-project-r4oqii7ke0/qldmtc-service:1.0.<span data-copy-number="true" class="copy-number">13</span></div></div>',
].join('')

test('parseBuildNote extracts 2 setup blocks, 8 targets, and 16 grouped env vars', () => {
  const parsed = parseBuildNote(SAMPLE_BUILD_NOTE_HTML)
  assert.equal(parsed.setupBlocks.length, 2)
  assert.equal(parsed.setupBlocks[0].isSecretLogin, true)
  assert.equal(parsed.targets.length, 8)
  assert.equal(parsed.envVars.length, 16)

  for (const envVar of parsed.envVars) {
    assert.equal(envVar.occurrences, 2, `Expected 2 occurrences for ${envVar.key}`)
  }

  assert.deepEqual(
    parsed.targets.map((t) => [t.name, t.kind, t.relativePath, t.hasDualSingleBuild]),
    [
      ['FE KSG', 'fe', 'qlksgtc-fe', false],
      ['BE KSG', 'be', 'BE/qlksgtc', true],
      ['FE KHSK', 'fe', 'qlnvkhsk-fe', false],
      ['BE KHSK', 'be', 'BE/qlnvkhsk', true],
      ['FE DTXDCB', 'fe', 'qldtxdcb-fe', false],
      ['BE DTXDCB', 'be', 'BE/qldtxdcb', true],
      ['FE DMTC', 'fe', 'qldmtc-fe', false],
      ['BE DMTC', 'be', 'BE/qldmtc', true],
    ],
  )
})

test('BE single-line dual -t tags correctly distinguish SIT vs UAT env vars', () => {
  const envVars = extractNoteEnvVars(SAMPLE_BUILD_NOTE_HTML)
  const beKsgSit = envVars.find((v) => v.key === 'BE_KSG_SIT')
  const beKsgUat = envVars.find((v) => v.key === 'BE_KSG_UAT')
  assert.ok(beKsgSit)
  assert.ok(beKsgUat)
  assert.equal(beKsgSit.value, '63')
  assert.equal(beKsgSit.env, 'sit')
  assert.equal(beKsgUat.value, '9')
  assert.equal(beKsgUat.env, 'uat')
})

test('buildStepsForTarget separates FE and BE single vs dual builds cleanly', () => {
  const parsed = parseBuildNote(SAMPLE_BUILD_NOTE_HTML)
  const feKsg = parsed.targets[0]
  const beKsg = parsed.targets[1]

  const feSit = buildStepsForTarget(feKsg, 'sit', { sit: '81' })
  assert.equal(feSit.length, 2)
  assert.equal(feSit[1].completesEnv, 'sit')
  assert.match(feSit[0].command, /BUILD_ENV=sit/)
  assert.match(feSit[0].command, /qlksgtc-fe:1\.0\.81 \./)
  assert.match(feSit[1].command, /docker --config "\$HOME\/\.docker-sit" push/)

  const feUat = buildStepsForTarget(feKsg, 'uat', { uat: '10' })
  assert.equal(feUat.length, 2)
  assert.equal(feUat[1].completesEnv, 'uat')
  assert.match(feUat[0].command, /BUILD_ENV=uat/)
  assert.match(feUat[0].command, /qlksgtc-fe:1\.0\.10 \./)

  const feBoth = buildStepsForTarget(feKsg, 'both', { sit: '81', uat: '10' })
  assert.equal(feBoth.length, 4)
  assert.equal(feBoth[1].completesEnv, 'sit')
  assert.equal(feBoth[3].completesEnv, 'uat')

  const beSit = buildStepsForTarget(beKsg, 'sit', { sit: '64', uat: '10' })
  assert.equal(beSit.length, 2)
  assert.match(beSit[0].command, /qlksgtc-service:1\.0\.64/)
  assert.doesNotMatch(beSit[0].command, /dtnn-uat-project/)
  assert.equal(beSit[1].completesEnv, 'sit')

  const beUat = buildStepsForTarget(beKsg, 'uat', { sit: '64', uat: '10' })
  assert.equal(beUat.length, 2)
  assert.match(beUat[0].command, /qlksgtc-service:1\.0\.10/)
  assert.doesNotMatch(beUat[0].command, /dtnn-sit-project/)
  assert.equal(beUat[1].completesEnv, 'uat')

  const beBoth = buildStepsForTarget(beKsg, 'both', { sit: '64', uat: '10' })
  assert.equal(beBoth.length, 3)
  assert.match(beBoth[0].command, /qlksgtc-service:1\.0\.64/)
  assert.match(beBoth[0].command, /qlksgtc-service:1\.0\.10/)
  assert.equal(beBoth[0].completesEnv, undefined)
  assert.equal(beBoth[1].completesEnv, 'sit')
  assert.equal(beBoth[2].completesEnv, 'uat')
})

test('patchNoteEnvVars updates only targeted env spans while keeping copy-number markup', () => {
  const resFe = patchNoteEnvVars(SAMPLE_BUILD_NOTE_HTML, { FE_KSG_SIT: '81' })
  assert.equal(resFe.changedCount, 2)
  const varsAfterFe = extractNoteEnvVars(resFe.html)
  assert.equal(varsAfterFe.find((v) => v.key === 'FE_KSG_SIT')?.value, '81')
  assert.equal(varsAfterFe.find((v) => v.key === 'FE_KSG_UAT')?.value, '9')
  assert.equal(varsAfterFe.find((v) => v.key === 'BE_KSG_SIT')?.value, '63')
  assert.match(resFe.html, /<span data-copy-number="true" class="copy-number">81<\/span>/)

  const resBe = patchNoteEnvVars(resFe.html, { BE_KSG_SIT: '64', BE_KSG_UAT: '10' })
  assert.equal(resBe.changedCount, 4)
  const varsAfterBe = extractNoteEnvVars(resBe.html)
  assert.equal(varsAfterBe.find((v) => v.key === 'BE_KSG_SIT')?.value, '64')
  assert.equal(varsAfterBe.find((v) => v.key === 'BE_KSG_UAT')?.value, '10')
})

test('renameNoteEnvVarKey writes data-env-key and preserves grouping', () => {
  const renamed = renameNoteEnvVarKey(SAMPLE_BUILD_NOTE_HTML, 'FE_KSG_SIT', 'CUSTOM_KSG_FE_SIT')
  assert.equal(renamed.changedCount, 2)
  const vars = extractNoteEnvVars(renamed.html)
  const custom = vars.find((v) => v.key === 'CUSTOM_KSG_FE_SIT')
  assert.ok(custom)
  assert.equal(custom.explicitKey, true)
  assert.equal(custom.occurrences, 2)
  assert.equal(custom.value, '80')
})

test('helpers handle share URLs, version bumping strategies, and secret masking', () => {
  assert.equal(
    extractNoteIdFromInput('https://thangdo-note.pages.dev/share/4c65d753-b7ea-42e8-b12f-d3fa75eb5476'),
    '4c65d753-b7ea-42e8-b12f-d3fa75eb5476',
  )
  assert.equal(extractNoteIdFromInput('/share/abc-123?foo=bar'), 'abc-123')
  assert.equal(extractNoteIdFromInput('abc-123'), 'abc-123')

  assert.deepEqual(computeNextVersion('80', 'bump-then-build'), { buildVersion: '81', savedVersion: '81' })
  assert.deepEqual(computeNextVersion('80', 'build-then-bump'), { buildVersion: '80', savedVersion: '81' })
  assert.deepEqual(computeNextVersion('09', 'bump-then-build'), { buildVersion: '10', savedVersion: '10' })
  assert.deepEqual(computeNextVersion('04', 'bump-then-build'), { buildVersion: '05', savedVersion: '05' })

  const masked = maskSecretCommand('echo "mySecret123" | docker --config "$HOME/.docker-sit" login cr1.example.com')
  assert.doesNotMatch(masked, /mySecret123/)
  assert.match(masked, /••••••••/)
})

test('isBuildTemplateNote and isHiddenBuildOnlyNote keep original note visible in Notes', () => {
  assert.equal(isBuildTemplateNote({ id: 'abc', type: 'build' }), true)
  assert.equal(isHiddenBuildOnlyNote({ type: 'build' }), true)

  assert.equal(isBuildTemplateNote({ id: DEFAULT_BUILD_NOTE_ID, type: 'note' }), true)
  assert.equal(isHiddenBuildOnlyNote({ type: 'note' }), false)

  assert.equal(isBuildTemplateNote({ id: 'abc', type: 'note' }), false)
  assert.equal(isHiddenBuildOnlyNote({ type: 'list' }), false)
})

test('parseBuildNote handles dynamic custom script blocks with # marked env vars', () => {
  const html = [
    '<p># ==================== Deploy Mobile (apps/mobile) ====================</p>',
    '<div data-type="copy-block" class="copy-block"><div class="copy-block-content">echo &quot;Release <span data-copy-number="true" data-env-key="VERSION" class="copy-number">12</span> on <span data-copy-number="true" data-env-key="TARGET_ENV" class="copy-number">staging</span>&quot;\nnpm run deploy -- --ver=<span data-copy-number="true" data-env-key="VERSION" class="copy-number">12</span></div></div>',
  ].join('')

  const parsed = parseBuildNote(html)
  assert.equal(parsed.setupBlocks.length, 0)
  assert.equal(parsed.targets.length, 1)
  const target = parsed.targets[0]
  assert.equal(target.targetKind, 'custom')
  assert.equal(target.relativePath, 'apps/mobile')
  assert.equal(target.envVars.length, 2)

  const steps = buildCustomStepsForTarget(target, { VERSION: '13', TARGET_ENV: 'prod' })
  assert.equal(steps.length, 2)
  assert.equal(steps[0].command, 'echo "Release 13 on prod"')
  assert.equal(steps[1].command, 'npm run deploy -- --ver=13')
})

test('parseBuildNote recognizes standalone and combined docker config isolation setup blocks', () => {
  const html = [
    '<p><mark class="red"># Tách config docker riêng</mark></p>',
    '<div data-type="copy-block" class="copy-block"><div class="copy-block-content">mkdir -p &quot;$HOME/.docker-sit&quot; &quot;$HOME/.docker-uat&quot;\nprintf \'{"auths":{},"credHelpers":{"cr1.example.com":""}}\\n\' &gt; &quot;$HOME/.docker-sit/config.json&quot;</div></div>',
    '<p><mark class="red"># Tách config và login</mark></p>',
    '<div data-type="copy-block" class="copy-block"><div class="copy-block-content">printf \'{"auths":{},"credHelpers":{"cr1.example.com":""}}\\n\' &gt; &quot;$HOME/.docker-uat/config.json&quot;\necho &quot;superSecret&quot; | docker --config &quot;$HOME/.docker-uat&quot; login cr1.example.com -u uat --password-stdin</div></div>',
  ].join('')

  const parsed = parseBuildNote(html)
  assert.equal(parsed.targets.length, 0)
  assert.equal(parsed.setupBlocks.length, 2)
  assert.equal(parsed.setupBlocks[0].isSecretLogin, false)
  assert.equal(parsed.setupBlocks[1].isSecretLogin, true)

  const masked = maskSecretCommand(parsed.setupBlocks[1].command)
  assert.doesNotMatch(masked, /superSecret/)
  assert.match(masked, /credHelpers/)
  assert.match(masked, /••••••••/)
})
