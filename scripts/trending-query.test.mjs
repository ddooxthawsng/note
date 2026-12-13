import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildGithubTrendingQueryString,
  normalizeTrendingFilterParams,
} from '../src/tools/trending/trendingQuery.ts'

test('normalizeTrendingFilterParams clamps limit/page/minStars and buildGithubTrendingQueryString sanitizes qualifiers', () => {
  const fixedNow = Date.UTC(2026, 11, 13, 12, 0, 0) // 2026-12-13

  const clamped = normalizeTrendingFilterParams({
    language: ' Java ',
    since: 'monthly',
    mode: 'pushed',
    sort: 'forks',
    topic: '##Spring-Boot ',
    q: 'outbox "quoted"\n\rtest',
    minStars: 999_999_999,
    limit: 500,
    page: 99,
  })
  assert.equal(clamped.limit, 100)
  assert.equal(clamped.page, 10)
  assert.equal(clamped.minStars, 500_000)
  assert.equal(clamped.topic, 'spring-boot')

  const qStr = buildGithubTrendingQueryString(
    normalizeTrendingFilterParams({
      language: 'Java; evil',
      since: 'monthly',
      mode: 'pushed',
      topic: '#Spring-Boot!',
      q: 'outbox "injection"\n\rtest',
      minStars: 250,
    }),
    fixedNow,
  )
  assert.equal(
    qStr,
    'outbox injection test pushed:>2026-11-13 language:Javaevil topic:spring-boot stars:>=250 fork:false archived:false',
  )

  const allTime = buildGithubTrendingQueryString(
    normalizeTrendingFilterParams({ since: 'all' }),
    fixedNow,
  )
  assert.equal(allTime, 'stars:>=500 fork:false archived:false')

  const legacySig = normalizeTrendingFilterParams('C++', 'weekly', true)
  assert.equal(legacySig.language, 'C++')
  assert.equal(legacySig.since, 'weekly')
  assert.equal(legacySig.refresh, true)
  assert.ok(
    buildGithubTrendingQueryString(legacySig, fixedNow).includes('language:C++'),
    'C++ and C# special chars must survive language sanitization',
  )
})
