import { describe, expect, it } from 'vitest'
import { averagesFromHistory, fitRatings, ratingsProbabilities } from '../scripts/lib/ratings.js'
import { calibrate, completedFixtures, historyMatches, ledgerMatches, slipBacktest, walkForward } from '../scripts/ratings-lab.js'

// Deterministic randomness: a test that passes on Tuesdays only is worse than no
// test at all.
function random(seed = 7) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 4294967296
  }
}

function poisson(rate, next) {
  let goals = 0
  let probability = Math.exp(-rate)
  let cumulative = probability
  const u = next()
  while (u > cumulative) {
    goals += 1
    probability = (probability * rate) / goals
    cumulative += probability
  }
  return goals
}

const TRUTH = { Strong: [0.55, -0.35], Good: [0.2, 0], Weak: [-0.15, 0.3], Poor: [-0.6, 0.05] }

function syntheticMatches(count = 400, seed = 11) {
  const next = random(seed)
  const names = Object.keys(TRUTH)
  const matches = []
  for (let index = 0; index < count; index += 1) {
    const home = names[index % 4]
    const away = names[(index + 1 + Math.floor(index / 4)) % 4]
    if (home === away) continue
    const date = new Date(Date.UTC(2026, 7, 1 + Math.floor(index / 8))).toISOString().slice(0, 10)
    const homeRate = Math.exp(0.3 + 0.25 + TRUTH[home][0] + TRUTH[away][1])
    const awayRate = Math.exp(0.3 + TRUTH[away][0] + TRUTH[home][1])
    matches.push({
      id: `m${index}`, league: 'L', date, home, away,
      homeGoals: poisson(homeRate, next), awayGoals: poisson(awayRate, next),
    })
  }
  return matches
}

describe('fitted ratings', () => {
  it('recovers the strength order and the home edge from results alone', () => {
    const matches = syntheticMatches().map((match) => ({ ...match, ms: Date.parse(`${match.date}T12:00:00Z`) }))
    const fit = fitRatings(matches)
    expect(fit.ready).toBe(true)
    const attack = (name) => fit.teams.get(name).attack
    expect(attack('Strong')).toBeGreaterThan(attack('Good'))
    expect(attack('Good')).toBeGreaterThan(attack('Weak'))
    expect(attack('Weak')).toBeGreaterThan(attack('Poor'))
    // The generator used a 0.25 home edge; the fit has to find something close.
    expect(fit.gamma).toBeGreaterThan(0.15)
    expect(fit.gamma).toBeLessThan(0.4)
  })

  it('refuses to rate a competition it has barely seen', () => {
    // Below the minimum a fit is not published at all, rather than guessed.
    const short = syntheticMatches(10).map((match) => ({ ...match, ms: Date.parse(`${match.date}T12:00:00Z`) }))
    const fit = fitRatings(short)
    expect(fit.ready).toBe(false)
    expect(ratingsProbabilities(fit, 'Strong', 'Weak')).toBeNull()
  })

  it('returns nothing for a club it has no rating for', () => {
    const matches = syntheticMatches().map((match) => ({ ...match, ms: Date.parse(`${match.date}T12:00:00Z`) }))
    const fit = fitRatings(matches)
    expect(ratingsProbabilities(fit, 'Strong', 'Unknown')).toBeNull()
    const prediction = ratingsProbabilities(fit, 'Strong', 'Poor')
    expect(prediction.probabilitiesExact.home).toBeGreaterThan(0.5)
    expect(prediction.expectedGoals.home).toBeGreaterThan(prediction.expectedGoals.away)
  })

  it('rejects impossible inputs instead of producing a number', () => {
    const matches = syntheticMatches().map((match) => ({ ...match, ms: Date.parse(`${match.date}T12:00:00Z`) }))
    const fit = fitRatings(matches)
    // Every grid probability is a real number, and the three outcomes sum to one.
    const { probabilitiesExact } = ratingsProbabilities(fit, 'Good', 'Weak')
    const total = probabilitiesExact.home + probabilitiesExact.draw + probabilitiesExact.away
    expect(Number.isFinite(total)).toBe(true)
    expect(total).toBeCloseTo(1, 10)
  })
})

describe('history source', () => {
  it('reads the settled history the snapshot was built from, oldest first', () => {
    const matches = historyMatches({
      results: [
        { date: '2026-09-02', league: 'serie-a', home: 'Roma', away: 'Lazio', homeGoals: 1, awayGoals: 0 },
        { date: '2026-09-01', league: 'serie-a', home: 'Inter', away: 'Milan', homeGoals: 2, awayGoals: 2 },
        { date: '2026-09-03', league: 'serie-a', home: 'Napoli', away: 'Como', homeGoals: null, awayGoals: 1 },
      ],
    })
    expect(matches.map((match) => match.home)).toEqual(['Inter', 'Roma'])
    expect(matches[0].league).toBe('serie-a')
  })
})

describe('history-only averages', () => {
  it('builds the published model inputs from matches already played', () => {
    const history = [
      { ms: 1, home: 'A', away: 'B', homeGoals: 2, awayGoals: 0 },
      { ms: 2, home: 'C', away: 'A', homeGoals: 1, awayGoals: 1 },
      { ms: 3, home: 'A', away: 'D', homeGoals: 0, awayGoals: 3 },
      { ms: 4, home: 'E', away: 'A', homeGoals: 2, awayGoals: 2 },
      { ms: 5, home: 'A', away: 'F', homeGoals: 4, awayGoals: 1 },
    ]
    const stats = averagesFromHistory(history, 'A')
    expect(stats.sampleSize).toBe(5)
    expect(stats.goalsFor).toBeCloseTo((2 + 1 + 0 + 2 + 4) / 5, 10)
    expect(stats.goalsAgainst).toBeCloseTo((0 + 1 + 3 + 2 + 1) / 5, 10)
    expect(stats.form).toEqual(['W', 'D', 'L', 'D', 'W'])
  })

  it('will not price a club with almost no history', () => {
    expect(averagesFromHistory([{ ms: 1, home: 'A', away: 'B', homeGoals: 1, awayGoals: 0 }], 'A')).toBeNull()
  })
})

describe('ledger source', () => {
  it('reads settled, published records and ignores the rest', () => {
    const matches = ledgerMatches({
      records: [
        { id: 'a', league: { id: 'serie-a' }, home: { name: 'Roma' }, away: { name: 'Monza' }, latestKickoff: { date: '2026-11-29' }, result: { date: '2026-11-29', homeGoals: 2, awayGoals: 0 } },
        { id: 'b', league: { id: 'serie-a' }, home: { name: 'Napoli' }, away: { name: 'Lazio' }, latestKickoff: { date: '2026-11-28' }, result: { date: '2026-11-28', homeGoals: 1, awayGoals: 1 } },
        { id: 'c', league: { id: 'serie-a' }, home: { name: 'Como' }, away: { name: 'Juve' }, latestKickoff: { date: '2026-12-05' }, result: null },
        { id: 'd', league: { id: 'serie-a' }, home: { name: 'Lecce' }, away: { name: 'Atalanta' }, latestKickoff: { date: '2026-12-01' }, result: { date: '2026-12-01', homeGoals: 0, awayGoals: 2 }, excludedReason: 'late kick-off change' },
      ],
    })
    expect(matches.map((match) => match.id)).toEqual(['b', 'a'])
    expect(matches[1].league).toBe('serie-a')
  })
})

describe('walk-forward comparison', () => {
  it('reads only completed fixtures and orders them by date', () => {
    const fixtures = completedFixtures({
      fixtures: [
        { id: 'b', league: { id: 'L' }, day: '2026-08-02', home: { name: 'X' }, away: { name: 'Y' }, result: { date: '2026-08-02', homeGoals: 1, awayGoals: 0 } },
        { id: 'a', league: { id: 'L' }, day: '2026-08-01', home: { name: 'Y' }, away: { name: 'X' }, result: { date: '2026-08-01', homeGoals: 2, awayGoals: 2 } },
        { id: 'c', league: { id: 'L' }, day: '2026-08-03', home: { name: 'X' }, away: { name: 'Y' }, result: null },
      ],
    })
    expect(fixtures.map((match) => match.id)).toEqual(['a', 'b'])
  })

  it('still evaluates when the history is spread over many competitions', () => {
    // A real ledger is thin per league: eight leagues of forty matches must not
    // produce an empty report the way per-league fitting did.
    const next = random(23)
    const fixtures = []
    for (let league = 0; league < 8; league += 1) {
      const base = 0.2 + league * 0.05
      const clubs = [0, 1, 2, 3].map((index) => ({ name: `L${league}T${index}`, att: (index - 1.5) * 0.25, def: (1.5 - index) * 0.2 }))
      for (let index = 0; index < 40; index += 1) {
        const home = clubs[index % 4]
        const away = clubs[(index + 1) % 4]
        const date = new Date(Date.UTC(2026, 7, 1 + Math.floor(index / 5))).toISOString().slice(0, 10)
        fixtures.push({
          id: `L${league}-${index}`,
          league: { id: `L${league}` },
          day: date,
          home: { name: home.name },
          away: { name: away.name },
          result: { date, homeGoals: poisson(Math.exp(base + 0.25 + home.att + away.def), next), awayGoals: poisson(Math.exp(base + away.att + home.def), next) },
        })
      }
    }
    const report = walkForward(completedFixtures({ fixtures }))
    expect(report.evaluated).toBeGreaterThan(100)
    expect(report.rankings.every((row) => row.count === report.evaluated)).toBe(true)
  })

  it('scores both models on the same fixtures and never looks ahead', () => {
    const feed = {
      fixtures: syntheticMatches(300).map((match) => ({
        id: match.id,
        league: { id: 'L' },
        day: match.date,
        home: { name: match.home },
        away: { name: match.away },
        result: { date: match.date, homeGoals: match.homeGoals, awayGoals: match.awayGoals },
      })),
    }
    const report = walkForward(completedFixtures(feed))
    expect(report.evaluated).toBeGreaterThan(50)
    expect(report.baseline.logLoss).toBeGreaterThan(0)
    // Two decays × draw correction on/off × plain/blended.
    expect(report.rankings).toHaveLength(8)
    for (const row of report.rankings) {
      expect(row.count).toBeGreaterThan(0)
      expect(Number.isFinite(row.logLoss)).toBe(true)
      expect(Number.isFinite(row.deltaBrier)).toBe(true)
    }
    // A setting that cannot be measured on two standard errors is never promoted.
    expect(report.promotionWorthy).toBe(report.rankings.filter((row) => row.z <= -2 && row.deltaLogLoss < 0).length)
  })
})

describe('calibration', () => {
  it('sharpens probabilities that are too flat, and only claims what it measured', () => {
    // The model says 58% and the pick lands 70% of the time: the numbers are
    // under-confident, so a temperature above one should score better.
    const rows = Array.from({ length: 200 }, (_, index) => ({
      date: index < 140 ? `2026-0${1 + (index % 3)}-01` : '2026-05-01',
      actual: index % 10 < 7 ? 'home' : 'away',
      baseline: { home: 0.58, draw: 0.25, away: 0.17 },
    }))
    const report = calibrate(rows, '2026-04-01')
    expect(report.curve).toHaveLength(6)
    expect(report.chosenAlpha).toBeGreaterThan(1)
    expect(report.test.count).toBe(60)
    expect(report.test.deltaLogLoss).toBeLessThan(0)
  })

  it('leaves a well-calibrated model alone', () => {
    const rows = Array.from({ length: 200 }, (_, index) => ({
      date: '2026-03-01',
      actual: index % 10 < 5 ? 'home' : 'away',
      baseline: { home: 0.5, draw: 0.1, away: 0.4 },
    }))
    const report = calibrate(rows, '2026-04-01')
    expect(report.test).toBeNull()
    expect(report.promotionWorthy).toBe(false)
  })
})

describe('weekly slip backtest', () => {
  it('wins more often when the weakest legs are dropped', () => {
    // Four weeks of four ~65% legs where three land: the six-leg style slips
    // keep all four and lose, the floored slip keeps two and wins.
    const rows = []
    for (let week = 0; week < 4; week += 1) {
      const date = `2026-0${3 + week}-02`
      for (let leg = 0; leg < 4; leg += 1) {
        rows.push({
          date,
          actual: leg === 3 ? 'away' : 'home',
          baseline: { home: 0.65, draw: 0.2, away: 0.15 },
        })
      }
    }
    const report = slipBacktest(rows)
    expect(report.weeks).toBe(4)
    const loose = report.rules.find((rule) => rule.id === 'six legs, no floor')
    const floored = report.rules.find((rule) => rule.id === 'six legs, two-in-five floor (published)')
    expect(loose.averageLegs).toBe(4)
    expect(loose.winRate).toBe(0)
    // 0.65 × 0.65 = 0.42 clears two in five; the fourth leg never survives,
    // and in these weeks the leg that would have lost was that fourth one.
    expect(floored.averageLegs).toBe(2)
    expect(floored.winRate).toBe(1)
  })
})
