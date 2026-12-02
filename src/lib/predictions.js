const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value))

export function formPoints(form) {
  return form.reduce((points, result) => points + (result === 'W' ? 3 : result === 'D' ? 1 : 0), 0)
}

// The published model. The model review re-runs these knobs against the
// recorded ledger, so a change has to be measured before it is promoted.
export const DEFAULT_MODEL = Object.freeze({
  homeAdvantage: 1.1,
  awayAdvantage: 0.94,
  formWeight: 0.2,
  // Off by default: with these at rest the published model behaves exactly as it
  // always has. Turning them on is a measurable change, never a silent one.
  leagueBaseline: false,
  shrinkage: 0,
  rho: 0,
  // poisson-v2. The raw grid is under-confident: picks it prices at 65–70% have
  // landed 77% of the time. A temperature above one sharpens the three
  // probabilities without changing their order, so no pick moves — only the
  // number printed next to it. Measured on 5,707 walk-forward fixtures over four
  // seasons: 1.3 was chosen on the earlier 70% and held out at −0.0046 log loss
  // (z −2.2), which clears the model review's promotion gate.
  calibration: 1.3,
})

// The inputs are simple per-match averages, not real-time statistics.
// Form weight 0.2 adjusts a team's estimated scoring rate by at most +/- 10%.
function expectedGoals(team, opponent, advantage, formWeight) {
  const formMultiplier = 0.9 + (formPoints(team.form) / (team.form.length * 3 || 1)) * formWeight
  return clamp(((team.goalsFor + opponent.goalsAgainst) / 2) * formMultiplier * advantage, 0.2, 3.8)
}

function poissonSeries(rate, maxGoals = 10) {
  const probabilities = [Math.exp(-rate)]
  for (let goals = 1; goals <= maxGoals; goals += 1) {
    probabilities.push((probabilities[goals - 1] * rate) / goals)
  }
  return probabilities
}

// Largest-remainder rounding keeps the three visible percentages adding to 100.
export function roundPercentages(values) {
  const scaled = values.map((value) => value * 100)
  const rounded = scaled.map(Math.floor)
  let remaining = 100 - rounded.reduce((sum, value) => sum + value, 0)
  const order = scaled.map((value, index) => ({ index, remainder: value - rounded[index] }))
    .sort((a, b) => b.remainder - a.remainder)
  for (let index = 0; index < remaining; index += 1) rounded[order[index % order.length].index] += 1
  return rounded
}

export function hasPredictionData(fixture) {
  return fixture.hasEnoughData !== false && [fixture.home, fixture.away].every((team) =>
    team && Number.isFinite(team.goalsFor) && Number.isFinite(team.goalsAgainst) && Array.isArray(team.form) && team.form.length > 0,
  )
}

// Goals per team per game for the four numbers on the card, used as the league
// mean the ratings are measured against.
function leagueMeanGoals(home, away) {
  const mean = (home.goalsFor + home.goalsAgainst + away.goalsFor + away.goalsAgainst) / 8
  return Number.isFinite(mean) && mean > 0.3 ? mean : 1.35
}

// Attack and defence relative to the league mean, shrunk towards that mean by
// the number of games played. A team seven games into a season has not proved a
// scoring rate; shrinkage is what stops a small sample from being priced as if
// it were a season.
function ratingGoals(fixture, params) {
  const { homeAdvantage, awayAdvantage, formWeight, shrinkage } = params
  const league = leagueMeanGoals(fixture.home, fixture.away)
  const pull = (team, value) => {
    const games = Number.isFinite(team.sampleSize) ? team.sampleSize : (team.form?.length ?? 0)
    if (!shrinkage || !games) return value
    return (value * games + league * shrinkage) / (games + shrinkage)
  }
  const rating = (team) => ({
    attack: pull(team, team.goalsFor) / league,
    defence: pull(team, team.goalsAgainst) / league,
  })
  const home = rating(fixture.home)
  const away = rating(fixture.away)
  const formMultiplier = (team) => 0.9 + (formPoints(team.form) / (team.form.length * 3 || 1)) * formWeight
  return [
    clamp(league * homeAdvantage * home.attack * away.defence * formMultiplier(fixture.home), 0.2, 3.8),
    clamp(league * awayAdvantage * away.attack * home.defence * formMultiplier(fixture.away), 0.2, 3.8),
  ]
}

// Dixon–Coles: independent Poisson gets the low scores wrong, so draws are
// systematically underpriced. Rho tilts the 0-0, 1-0, 0-1 and 1-1 cells.
function lowScoreWeight(home, away, homeRate, awayRate, rho) {
  if (!rho) return 1
  if (home === 0 && away === 0) return 1 - homeRate * awayRate * rho
  if (home === 0 && away === 1) return 1 + homeRate * rho
  if (home === 1 && away === 0) return 1 + awayRate * rho
  if (home === 1 && away === 1) return 1 - rho
  return 1
}

// One score grid in, three outcome probabilities out. Shared so the fitted
// ratings model and the published averages model answer the same question in
// exactly the same way.
export function outcomeProbabilities(homeGoals, awayGoals, { rho = 0 } = {}) {
  const homeScores = poissonSeries(homeGoals)
  const awayScores = poissonSeries(awayGoals)
  const outcomes = [0, 0, 0]
  let total = 0
  let likelyScore = { home: 0, away: 0, probability: 0 }
  homeScores.forEach((homeProbability, home) => {
    awayScores.forEach((awayProbability, away) => {
      const probability = homeProbability * awayProbability * lowScoreWeight(home, away, homeGoals, awayGoals, rho)
      total += probability
      outcomes[home > away ? 0 : home === away ? 1 : 2] += probability
      if (probability > likelyScore.probability) likelyScore = { home, away, probability }
    })
  })
  const exact = outcomes.map((value) => value / total)
  return { probabilitiesExact: { home: exact[0], draw: exact[1], away: exact[2] }, likelyScore }
}

// Sharpening cannot reorder the three outcomes, so it never changes the pick:
// the same fixture is selected before and after. It only moves the printed
// probability towards the frequency the results actually show.
function sharpened(values, temperature) {
  if (!temperature || temperature === 1) return values
  const powered = values.map((value) => Math.pow(Math.max(1e-9, value), temperature))
  const total = powered.reduce((sum, value) => sum + value, 0)
  return powered.map((value) => value / total)
}

export function predictWithModel(fixture, model) {
  const params = { ...DEFAULT_MODEL, ...model }
  const { homeAdvantage, awayAdvantage, formWeight, rho, leagueBaseline, shrinkage, calibration } = params
  const [homeGoals, awayGoals] = leagueBaseline || shrinkage > 0
    ? ratingGoals(fixture, params)
    : [
      expectedGoals(fixture.home, fixture.away, homeAdvantage, formWeight),
      expectedGoals(fixture.away, fixture.home, awayAdvantage, formWeight),
    ]
  const { probabilitiesExact, likelyScore } = outcomeProbabilities(homeGoals, awayGoals, { rho })
  const exact = sharpened(
    [probabilitiesExact.home, probabilitiesExact.draw, probabilitiesExact.away].map((value) => Math.max(0, value)),
    calibration,
  )
  const [home, draw, away] = roundPercentages(exact)
  const choices = [
    { key: 'home', label: 'Home win', team: fixture.home, percent: home },
    { key: 'draw', label: 'Draw', team: null, percent: draw },
    { key: 'away', label: 'Away win', team: fixture.away, percent: away },
  ]
  const highestPercent = Math.max(home, draw, away)
  const strongest = choices.filter((choice) => choice.percent === highestPercent)
  // Do not claim a winner when the displayed percentages are tied after rounding.
  const lean = strongest.length === 1 ? strongest[0] : { key: 'tie', label: 'No clear lean', team: null, percent: highestPercent }
  return {
    probabilities: { home, draw, away },
    probabilitiesExact: { home: exact[0], draw: exact[1], away: exact[2] },
    expectedGoals: { home: homeGoals, away: awayGoals }, likelyScore, lean,
  }
}

// The published model is the default, so a fixture prediction can never depend
// on a caller remembering to pass the same knobs.
export function predictMatch(fixture) {
  return predictWithModel(fixture)
}
