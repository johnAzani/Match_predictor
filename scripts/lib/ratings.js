// A ratings model fitted to results, rather than the published model's two
// pre-averaged numbers per team.
//
// Each club gets an attack and a defence rating in log space. A match is
//
//   λhome = exp(mu + γ + attack(home) + defence(away))
//   λaway = exp(mu + attack(away) + defence(home))
//
// with γ the home edge, and the Poisson likelihood weighted by how recent the
// match is, so August counts for less than November. The low-score correction is
// the same Dixon–Coles tilt the published model can use.
//
// Fitting is plain gradient ascent with L2 shrinkage: attacks and defences with
// only a handful of games stay near zero (i.e. average) instead of chasing noise.
import { outcomeProbabilities } from '../../src/lib/predictions.js'

const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value))

export const DEFAULT_FIT = Object.freeze({
  // Time decay per day: a match 30 days old is worth exp(-0.002 * 30) ≈ 94%.
  xi: 0.002,
  iterations: 200,
  damping: 0.5,
  // Games of prior: a club with four games played keeps a quarter of its rating.
  ridge: 2,
  rho: -0.08,
  minimumMatches: 15,
})

const DAY = 24 * 60 * 60 * 1000

export function fitRatings(matches, options = {}) {
  const { xi, iterations, damping, ridge, rho, minimumMatches } = { ...DEFAULT_FIT, ...options }
  const rows = matches
    .filter((match) => Number.isFinite(match.homeGoals) && Number.isFinite(match.awayGoals))
    .map((match) => ({ ...match, ms: Date.parse(`${match.date}T12:00:00Z`) }))
    .filter((match) => Number.isFinite(match.ms))
  if (rows.length < minimumMatches) return { ready: false, matches: rows.length, teams: new Map() }

  const latest = Math.max(...rows.map((match) => match.ms))
  for (const row of rows) row.weight = Math.exp(-xi * ((latest - row.ms) / DAY))

  const teams = new Map()
  const team = (name) => {
    if (!teams.has(name)) teams.set(name, { attack: 0, defence: 0, matches: 0 })
    return teams.get(name)
  }
  for (const row of rows) {
    team(row.home).matches += 1
    team(row.away).matches += 1
  }
  const values = () => [...teams.values()]

  // One goal level per competition: leagues do not score at the same rate, and
  // a single pooled mean would price Serie A against the Bundesliga's goals.
  const leagues = new Map()
  for (const row of rows) {
    const key = row.league ?? 'all'
    const entry = leagues.get(key) ?? { matches: 0, goals: 0 }
    entry.matches += 1
    entry.goals += row.homeGoals + row.awayGoals
    leagues.set(key, entry)
  }
  const level = new Map([...leagues].map(([key, entry]) => [key, Math.log(Math.max(0.3, entry.goals / (2 * entry.matches)))]))
  let gamma = 0.2
  const guard = (value) => clamp(value, 0.05, 7)

  // Multiplicative (IPF-style) updates rather than raw gradient steps: each
  // parameter moves by the log of observed over expected for its own matches,
  // which converges instead of oscillating when a team's start is extreme.
  for (let round = 0; round < iterations; round += 1) {
    // The step shrinks as the fit settles: a fixed step large enough to move
    // fast from a cold start oscillates forever once it gets close.
    const step = damping / (1 + round / 30)
    const tally = new Map()
    const entry = (name) => {
      if (!tally.has(name)) tally.set(name, { scored: 0, conceded: 0, expectedScored: 0, expectedConceded: 0 })
      return tally.get(name)
    }
    let observedHome = 0
    let expectedHome = 0
    const leagueObserved = new Map()
    const leagueExpected = new Map()
    for (const row of rows) {
      const home = team(row.home)
      const away = team(row.away)
      const mu = level.get(row.league ?? 'all')
      const homeRate = guard(Math.exp(mu + gamma + home.attack + away.defence))
      const awayRate = guard(Math.exp(mu + away.attack + home.defence))
      const key = row.league ?? 'all'
      leagueObserved.set(key, (leagueObserved.get(key) ?? 0) + row.weight * (row.homeGoals + row.awayGoals))
      leagueExpected.set(key, (leagueExpected.get(key) ?? 0) + row.weight * (homeRate + awayRate))
      const homeLine = entry(row.home)
      const awayLine = entry(row.away)
      homeLine.scored += row.weight * row.homeGoals
      homeLine.conceded += row.weight * row.awayGoals
      homeLine.expectedScored += row.weight * homeRate
      homeLine.expectedConceded += row.weight * awayRate
      awayLine.scored += row.weight * row.awayGoals
      awayLine.conceded += row.weight * row.homeGoals
      awayLine.expectedScored += row.weight * awayRate
      awayLine.expectedConceded += row.weight * homeRate
      observedHome += row.weight * row.homeGoals
      expectedHome += row.weight * homeRate
    }
    const ratio = (observed, expected) => Math.log((observed + 1) / (expected + 1))
    for (const [key, entry] of level) {
      level.set(key, entry + step * ratio(leagueObserved.get(key) ?? 0, leagueExpected.get(key) ?? 0))
    }
    gamma += step * ratio(observedHome, expectedHome)
    for (const [name, line] of tally) {
      const club = teams.get(name)
      // Shrinkage as a penalty on the rating itself, not a factor on it: a club
      // with four games has to clear a bigger barrier before its rating moves.
      const pull = ridge / (club.matches + ridge)
      club.attack += step * (ratio(line.scored, line.expectedScored) - pull * club.attack)
      club.defence += step * (ratio(line.conceded, line.expectedConceded) - pull * club.defence)
    }
    // Only differences between clubs matter, so the means are held at zero and
    // the level they carried is moved into mu.
    const all = values()
    const meanAttack = all.reduce((total, club) => total + club.attack, 0) / all.length
    const meanDefence = all.reduce((total, club) => total + club.defence, 0) / all.length
    for (const club of all) {
      club.attack -= meanAttack
      club.defence -= meanDefence
    }
    for (const [key, entry] of level) level.set(key, entry + meanAttack + meanDefence)
  }

  return { ready: true, matches: rows.length, teams, level, gamma, rho, xi }
}

export function ratingsProbabilities(fit, home, away, { rho = fit.rho, league = 'all' } = {}) {
  if (!fit?.ready) return null
  const homeRating = fit.teams.get(home)
  const awayRating = fit.teams.get(away)
  // An unknown competition falls back to the average level rather than refusing
  // to price the match at all.
  const levels = [...fit.level.values()]
  const mu = fit.level.get(league) ?? fit.level.get('all') ?? (levels.length
    ? levels.reduce((total, value) => total + value, 0) / levels.length
    : NaN)
  if (!homeRating || !awayRating || !Number.isFinite(mu)) return null
  const homeRate = clamp(Math.exp(mu + fit.gamma + homeRating.attack + awayRating.defence), 0.2, 3.8)
  const awayRate = clamp(Math.exp(mu + awayRating.attack + homeRating.defence), 0.2, 3.8)
  const { probabilitiesExact } = outcomeProbabilities(homeRate, awayRate, { rho })
  return { probabilitiesExact, expectedGoals: { home: homeRate, away: awayRate } }
}

// The published model's inputs, rebuilt from history only, so a walk-forward
// comparison is not quietly fed the future.
export function averagesFromHistory(history, teamName) {
  const played = history
    .filter((match) => (match.home === teamName || match.away === teamName) &&
      Number.isFinite(match.homeGoals) && Number.isFinite(match.awayGoals))
    .sort((a, b) => a.ms - b.ms)
  if (played.length < 5) return null
  let scored = 0
  let conceded = 0
  for (const match of played) {
    const home = match.home === teamName
    scored += home ? match.homeGoals : match.awayGoals
    conceded += home ? match.awayGoals : match.homeGoals
  }
  const form = played.slice(-5).map((match) => {
    const home = match.home === teamName
    const own = home ? match.homeGoals : match.awayGoals
    const other = home ? match.awayGoals : match.homeGoals
    return own > other ? 'W' : own === other ? 'D' : 'L'
  })
  return {
    name: teamName,
    goalsFor: scored / played.length,
    goalsAgainst: conceded / played.length,
    sampleSize: played.length,
    form,
  }
}
