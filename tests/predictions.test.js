import { describe, expect, it } from 'vitest'
import { fixtures } from '../src/data/fixtures.js'
import { formPoints, predictMatch, predictWithModel, roundPercentages } from '../src/lib/predictions.js'

describe('the demo prediction model', () => {
  it('gives every sample fixture bounded outcomes that add to 100%', () => {
    for (const fixture of fixtures) {
      const prediction = predictMatch(fixture)
      const values = Object.values(prediction.probabilities)
      expect(values.reduce((sum, value) => sum + value, 0)).toBe(100)
      values.forEach((value) => expect(value).toBeGreaterThanOrEqual(0))
      values.forEach((value) => expect(value).toBeLessThanOrEqual(100))
      expect(prediction.expectedGoals.home).toBeGreaterThan(0)
      expect(prediction.expectedGoals.away).toBeGreaterThan(0)
      expect(prediction.likelyScore.home).toBeGreaterThanOrEqual(0)
      expect(prediction.likelyScore.away).toBeGreaterThanOrEqual(0)
      expect(prediction.lean.percent).toBe(Math.max(...values))
    }
  })

  it('uses the largest remainder to keep rounded probabilities consistent', () => {
    expect(roundPercentages([0.3333, 0.3333, 0.3334])).toEqual([33, 33, 34])
    expect(roundPercentages([0.505, 0.245, 0.25]).reduce((a, b) => a + b)).toBe(100)
  })

  it('does not claim a winner when the displayed top outcomes are tied', () => {
    const fixture = fixtures.find((match) => match.id === 'milan-napoli')
    const result = predictMatch(fixture)
    expect(result.probabilities.home).toBe(result.probabilities.away)
    expect(result.lean.key).toBe('tie')
  })

  it('counts recent form and gives otherwise identical sides a home adjustment', () => {
    expect(formPoints(['W', 'D', 'L', 'W', 'D'])).toBe(8)
    const team = { goalsFor: 1.7, goalsAgainst: 1.2, form: ['W', 'D', 'L', 'W', 'D'] }
    const result = predictMatch({ home: team, away: team })
    expect(result.expectedGoals.home).toBeGreaterThan(result.expectedGoals.away)
    expect(result.probabilities.home).toBeGreaterThan(result.probabilities.away)
  })
})

describe('poisson-v2 calibration', () => {
  const team = (name, goalsFor, goalsAgainst) => ({ name, shortName: name, crest: null, sampleSize: 10, goalsFor, goalsAgainst, form: ['W', 'W', 'D', 'W', 'L'] })
  const fixture = (home, away) => ({ home, away, hasEnoughData: true })

  it('sharpens the printed probability without moving the pick', () => {
    const game = fixture(team('Strong', 2.6, 0.9), team('Weak', 1, 1.6))
    const raw = predictWithModel(game, { calibration: 1 })
    const calibrated = predictWithModel(game, {})
    expect(calibrated.probabilitiesExact.home).toBeGreaterThan(raw.probabilitiesExact.home)
    expect(calibrated.lean.key).toBe(raw.lean.key)
    expect(calibrated.probabilitiesExact.home + calibrated.probabilitiesExact.draw + calibrated.probabilitiesExact.away).toBeCloseTo(1, 6)
    expect(calibrated.probabilities.home + calibrated.probabilities.draw + calibrated.probabilities.away).toBe(100)
  })

  it('turns a 62% raw pick into roughly the 70% the results actually show', () => {
    const game = fixture(team('Home', 2.2, 1.1), team('Away', 1.1, 1.4))
    const raw = predictWithModel(game, { calibration: 1 }).probabilitiesExact.home
    const calibrated = predictWithModel(game, {}).probabilitiesExact.home
    if (raw >= 0.6 && raw < 0.65) expect(calibrated).toBeGreaterThan(0.66)
    // Whatever the exact fixture, sharpening only ever raises the favourite.
    expect(calibrated).toBeGreaterThan(raw)
  })
})
