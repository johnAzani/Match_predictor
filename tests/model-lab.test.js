import { describe, expect, it } from 'vitest'
import { DEFAULT_MODEL, predictWithModel } from '../src/lib/predictions.js'
import { combinations, runLab, scoreModel } from '../scripts/model-lab.js'

const team = (overrides = {}) => ({
  goalsFor: 1.5, goalsAgainst: 1.5, sampleSize: 10, form: ['W', 'D', 'L', 'W', 'D'], ...overrides,
})

const fixture = (home, away) => ({ home: team(home), away: team(away), hasEnoughData: true })

const record = (home, away, homeGoals, awayGoals, id) => ({
  id: id ?? `${home}-${away}`,
  home: team(home),
  away: team(away),
  result: { date: '2026-11-01', homeGoals, awayGoals },
  excludedReason: null,
})

describe('model lab', () => {
  it('keeps the published model exactly as it was unless a knob is turned on', () => {
    const game = fixture({ goalsFor: 2.1, goalsAgainst: 0.8, sampleSize: 4 }, { goalsFor: 0.9, goalsAgainst: 1.7, sampleSize: 9 })
    const published = predictWithModel(game, {})
    const explicit = predictWithModel(game, { leagueBaseline: false, shrinkage: 0, rho: 0 })
    expect(explicit.probabilitiesExact).toEqual(published.probabilitiesExact)
    expect(DEFAULT_MODEL.leagueBaseline).toBe(false)
    expect(DEFAULT_MODEL.shrinkage).toBe(0)
    expect(DEFAULT_MODEL.rho).toBe(0)
  })

  it('pulls a small sample back towards the league mean', () => {
    // Four games at 3.2 goals a game is not a season; shrinkage must soften it.
    const raw = fixture({ goalsFor: 3.2, goalsAgainst: 0.4, sampleSize: 4 }, { goalsFor: 1.4, goalsAgainst: 1.4, sampleSize: 12 })
    const loose = predictWithModel(raw, { leagueBaseline: true, shrinkage: 0 })
    const shrunk = predictWithModel(raw, { leagueBaseline: true, shrinkage: 12 })
    expect(shrunk.probabilitiesExact.home).toBeLessThan(loose.probabilitiesExact.home)
    expect(shrunk.expectedGoals.home).toBeLessThan(loose.expectedGoals.home)
  })

  it('prices draws higher once the low scores are corrected', () => {
    const game = fixture({ goalsFor: 1.4, goalsAgainst: 1.1 }, { goalsFor: 1.2, goalsAgainst: 1.3 })
    const flat = predictWithModel(game, {})
    const corrected = predictWithModel(game, { rho: -0.12 })
    expect(corrected.probabilitiesExact.draw).toBeGreaterThan(flat.probabilitiesExact.draw)
    // A draw is still a minority outcome; the correction is a tilt, not a rewrite.
    expect(corrected.probabilitiesExact.draw).toBeLessThan(0.4)
  })

  it('builds a coarse, symmetric grid rather than a fine one', () => {
    const grid = combinations()
    expect(grid).toHaveLength(200)
    // The away edge mirrors the home edge, so the grid cannot fit both.
    for (const model of grid) expect(model.homeAdvantage + model.awayAdvantage).toBeCloseTo(2, 6)
    expect(new Set(grid.map((model) => model.shrinkage))).toEqual(new Set([0, 3, 6, 10, 16]))
  })

  it('scores only matches with a result and ranks the grid', () => {
    const records = [
      record({ goalsFor: 2, goalsAgainst: 0.6 }, { goalsFor: 0.8, goalsAgainst: 1.8 }, 2, 0, 'a'),
      record({ goalsFor: 2, goalsAgainst: 0.6 }, { goalsFor: 0.9, goalsAgainst: 1.7 }, 1, 1, 'b'),
      record({ goalsFor: 1.9, goalsAgainst: 0.9 }, { goalsFor: 0.7, goalsAgainst: 1.9 }, 0, 1, 'c'),
      { ...record({ goalsFor: 1, goalsAgainst: 1 }, { goalsFor: 1, goalsAgainst: 1 }, 0, 0, 'd'), result: null },
    ]
    const report = runLab(records)
    expect(report.records).toBe(3)
    expect(report.leaderboard).toHaveLength(200)
    expect(report.baseline.logLoss).toBeGreaterThan(0)
    // Sorted by log loss, best first.
    for (let index = 1; index < report.leaderboard.length; index += 1) {
      expect(report.leaderboard[index].logLoss).toBeGreaterThanOrEqual(report.leaderboard[index - 1].logLoss)
    }
  })

  it('scores a certain prediction as a near-zero loss', () => {
    const certain = [{ actual: 'home', home: team(), away: team(), result: { homeGoals: 3, awayGoals: 0 } }]
    const scored = scoreModel(certain, { homeAdvantage: 30, awayAdvantage: 0.01, leagueBaseline: true, shrinkage: 6 })
    expect(scored.logLoss).toBeLessThan(0.05)
  })
})
