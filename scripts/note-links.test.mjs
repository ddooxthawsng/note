import assert from 'node:assert/strict'
import test from 'node:test'
import {
  autoLinkifyHtml,
  extractNoteLinks,
  findUrlMatchesInText,
  isSafeLinkHref,
  isSingleAutoPasteUrl,
  normalizeLinkUrl,
  truncateLinkLabel,
} from '../src/tools/notes/utils/noteLinks.ts'

test('normalizeLinkUrl accepts safe schemes, www, and bare domains while rejecting unsafe or invalid inputs', () => {
  assert.equal(normalizeLinkUrl('https://example.com'), 'https://example.com')
  assert.equal(normalizeLinkUrl('  http://sub.example.com/a?b=1#c  '), 'http://sub.example.com/a?b=1#c')
  assert.equal(normalizeLinkUrl('mailto:team@example.com'), 'mailto:team@example.com')
  assert.equal(normalizeLinkUrl('#section-1'), '#section-1')
  assert.equal(normalizeLinkUrl('/notes/abc'), '/notes/abc')
  assert.equal(normalizeLinkUrl('www.example.com/docs'), 'https://www.example.com/docs')
  assert.equal(normalizeLinkUrl('example.com/path'), 'https://example.com/path')

  // Reject unsafe / invalid
  assert.equal(normalizeLinkUrl(''), null)
  assert.equal(normalizeLinkUrl('   '), null)
  assert.equal(normalizeLinkUrl('//evil.example.com'), null)
  assert.equal(normalizeLinkUrl('javascript:alert(1)'), null)
  assert.equal(normalizeLinkUrl('JaVaScRiPt:alert(1)'), null)
  assert.equal(normalizeLinkUrl('data:text/html,<script>alert(1)</script>'), null)
  assert.equal(normalizeLinkUrl('vbscript:msgbox(1)'), null)
  assert.equal(normalizeLinkUrl('https://example.com/has space'), null)
  assert.equal(normalizeLinkUrl('not a url'), null)
  assert.equal(normalizeLinkUrl('ftp://example.com/file'), null)
  assert.equal(normalizeLinkUrl('mailto:invalid'), null)
})

test('isSafeLinkHref mirrors anchor safety rules', () => {
  assert.equal(isSafeLinkHref('https://example.com'), true)
  assert.equal(isSafeLinkHref('http://example.com'), true)
  assert.equal(isSafeLinkHref('mailto:a@b.com'), true)
  assert.equal(isSafeLinkHref('#top'), true)
  assert.equal(isSafeLinkHref('/relative'), true)
  assert.equal(isSafeLinkHref('//protocol-relative.com'), false)
  assert.equal(isSafeLinkHref('javascript:alert(1)'), false)
  assert.equal(isSafeLinkHref('data:text/html,hi'), false)
})

test('findUrlMatchesInText strips trailing punctuation and preserves balanced parens', () => {
  const sample =
    'Check https://en.wikipedia.org/wiki/Foo_(bar), (https://example.com/a). Also www.demo.org/path! And mailto:hi@demo.org;'
  const matches = findUrlMatchesInText(sample)
  assert.deepEqual(
    matches.map((m) => ({ raw: m.raw, href: m.href })),
    [
      {
        raw: 'https://en.wikipedia.org/wiki/Foo_(bar)',
        href: 'https://en.wikipedia.org/wiki/Foo_(bar)',
      },
      {
        raw: 'https://example.com/a',
        href: 'https://example.com/a',
      },
      {
        raw: 'www.demo.org/path',
        href: 'https://www.demo.org/path',
      },
      {
        raw: 'mailto:hi@demo.org',
        href: 'mailto:hi@demo.org',
      },
    ],
  )
  for (const m of matches) {
    assert.equal(sample.slice(m.start, m.end), m.raw)
  }
})

test('findUrlMatchesInText skips urls glued to identifiers or emails', () => {
  assert.deepEqual(findUrlMatchesInText('foohttps://example.com'), [])
  assert.deepEqual(findUrlMatchesInText('my.www.example.com'), [])
  assert.deepEqual(findUrlMatchesInText('user@www.example.com'), [])
})

test('isSingleAutoPasteUrl matches only a single full URL', () => {
  assert.equal(isSingleAutoPasteUrl('https://example.com/docs'), 'https://example.com/docs')
  assert.equal(isSingleAutoPasteUrl('  www.example.com  '), 'https://www.example.com')
  assert.equal(isSingleAutoPasteUrl('https://a.com https://b.com'), null)
  assert.equal(isSingleAutoPasteUrl('see https://a.com'), null)
  assert.equal(isSingleAutoPasteUrl('plain text'), null)
})

test('autoLinkifyHtml wraps plain URLs and skips a, code, pre, script, style, copy-block, and attributes', () => {
  const input = [
    '<p>Visit https://example.com?a=1&amp;b=2 and www.docs.dev.</p>',
    '<p>Already <a href="https://keep.me">https://keep.me</a></p>',
    '<p>Inline <code>https://skip-code.dev</code> done</p>',
    '<pre><code>https://skip-pre.dev</code></pre>',
    '<div data-type="copy-block"><div class="copy-block-content">https://skip-copy.dev <div>nested https://skip-nested.dev</div></div></div>',
    '<script>const x = "https://skip-script.dev"</script>',
    '<style>.x { background: url(https://skip-style.dev/a.png); }</style>',
    '<p><img src="https://img.example.com/pic.png" alt="https://img.example.com" /> &lt;https://after-img.dev&gt;</p>',
  ].join('')

  const output = autoLinkifyHtml(input)

  assert.match(
    output,
    /<a href="https:\/\/example\.com\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">https:\/\/example\.com\?a=1&amp;b=2<\/a>/,
  )
  assert.match(
    output,
    /<a href="https:\/\/www\.docs\.dev" target="_blank" rel="noopener noreferrer">www\.docs\.dev<\/a>\./,
  )
  assert.match(output, /&lt;<a href="https:\/\/after-img\.dev" target="_blank" rel="noopener noreferrer">https:\/\/after-img\.dev<\/a>&gt;/)

  // Existing anchor untouched
  assert.ok(output.includes('<a href="https://keep.me">https://keep.me</a>'))
  // Skipped regions untouched
  assert.ok(output.includes('<code>https://skip-code.dev</code>'))
  assert.ok(output.includes('<pre><code>https://skip-pre.dev</code></pre>'))
  assert.ok(output.includes('https://skip-copy.dev <div>nested https://skip-nested.dev</div>'))
  assert.ok(output.includes('<script>const x = "https://skip-script.dev"</script>'))
  assert.ok(output.includes('<style>.x { background: url(https://skip-style.dev/a.png); }</style>'))
  // Tag attributes untouched
  assert.ok(output.includes('<img src="https://img.example.com/pic.png" alt="https://img.example.com" />'))

  // Idempotent
  assert.equal(autoLinkifyHtml(output), output)
})

test('extractNoteLinks deduplicates, skips excluded blocks and mailto, strips www., and respects limit', () => {
  const html = [
    '<p><a href="https://www.github.com/org/repo">Repo</a></p>',
    '<p>Duplicate https://www.github.com/org/repo and mailto:a@b.com</p>',
    '<p><code>https://ignored-code.dev</code></p>',
    '<div data-type="copy-block">https://ignored-copy.dev</div>',
    '<p><a href="javascript:alert(1)">bad</a> https://docs.example.com/guide</p>',
    '<p>Third http://third.io/a</p>',
  ].join('')

  assert.deepEqual(extractNoteLinks(html, 2), [
    { href: 'https://www.github.com/org/repo', label: 'github.com' },
    { href: 'https://docs.example.com/guide', label: 'docs.example.com' },
  ])
  assert.equal(extractNoteLinks(html, 10).length, 3)
  assert.deepEqual(extractNoteLinks('', 3), [])
  assert.deepEqual(extractNoteLinks(html, 0), [])
})

test('truncateLinkLabel truncates cleanly when exceeding maxLen', () => {
  assert.equal(truncateLinkLabel('https://example.com', 44), 'https://example.com')
  const truncated = truncateLinkLabel('https://example.com/very/long/path/to/resource', 20)
  assert.equal(truncated.length, 20)
  assert.ok(truncated.endsWith('…'))
})

test('autoLinkifyHtml omits target=_blank on mailto links and rejects protocol-relative URLs', () => {
  const output = autoLinkifyHtml('<p>Mail mailto:hi@demo.org or //evil.example</p>')
  assert.ok(output.includes('<a href="mailto:hi@demo.org">mailto:hi@demo.org</a>'))
  assert.ok(!output.includes('mailto:hi@demo.org" target="_blank"'))
  assert.ok(output.includes('//evil.example'))
  assert.ok(!output.includes('href="//evil.example"'))
  assert.equal(normalizeLinkUrl('//evil.example'), null)
  assert.equal(isSafeLinkHref('//evil.example'), false)
})
