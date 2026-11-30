// Walk-forward comparison: fitted ratings versus the published averages model.
//
// Every fixture is predicted using only matches that finished before it, so
// neither model can see the result it is being scored on. Both are scored on the
// same fixtures, which is what makes the difference between them meaningful.
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { predictWithModel } from '../src/lib/predictions.js'
import { DEFAULT_FIT, averagesFromHistory, fitRatings, ratingsProbabilities } from './lib/ratings.js'

const OUTCOMES = ['home', 'draw', 'away']
const BUCKET = 25

export const GRID = Object.freeze({
  xi: [0.0015, 0.003],
  rho: [0, -0.08],
})

const logLoss = (probabilities, actual) => -Math.log(Math.min(1, Math.max(1e-12, probabilities[actual])))
const brier = (probabilities, actual) => OUTCOMES.reduce(
  (total, key) => total + (probabilities[key] - Number(key === actual)) ** 2,
  0,
)
const outcomeKey = (result) => (result.homeGoals > result.awayGoals ? 'home' : result.homeGoals === result.awayGoals ? 'draw' : 'away')
const pickOf = (probabilities) => OUTCOMES.reduce((best, key) => (probabilities[key] > probabilities[best] ? key : best), 'home')

// The ledger is the better source: it holds every published forecast with its
// result and date. The snapshot only carries fixtures still to be played.
export function ledgerMatches(tracker) {
  return (tracker?.records ?? [])
    .filter((record) => record?.result && !record.excludedReason && record.home?.name && record.away?.name &&
      Number.isFinite(record.result.homeGoals) && Number.isFinite(record.result.awayGoals))
    .map((record) => {
      const date = record.result.date ?? record.latestKickoff?.date
      return {
        id: record.id,
        league: record.league?.id ?? 'all',
        date,
        ms: Date.parse(`${date}T12:00:00Z`),
        home: record.home.name,
        away: record.away.name,
        homeGoals: record.result.homeGoals,
        awayGoals: record.result.awayGoals,
      }
    })
    .filter((match) => Number.isFinite(match.ms))
    .sort((a, b) => a.ms - b.ms || String(a.id).localeCompare(String(b.id)))
}

export function completedFixtures(feed) {
  const fixtures = Array.isArray(feed) ? feed : (feed?.fixtures ?? [])
  return fixtures
    .filter((fixture) => fixture?.home?.name && fixture?.away?.name && fixture?.result &&
      Number.isFinite(fixture.result.homeGoals) && Number.isFinite(fixture.result.awayGoals))
    .map((fixture) => ({
      id: fixture.id,
      league: fixture.league?.id ?? 'unknown',
      date: fixture.result.date ?? fixture.day,
      ms: Date.parse(`${fixture.result.date ?? fixture.day}T12:00:00Z`),
      home: fixture.home.name,
      away: fixture.away.name,
      homeGoals: fixture.result.homeGoals,
      awayGoals: fixture.result.awayGoals,
    }))
    .filter((match) => Number.isFinite(match.ms))
    .sort((a, b) => a.ms - b.ms || String(a.id).localeCompare(String(b.id)))
}

function metrics(rows, key) {
  if (!rows.length) return { count: 0, logLoss: null, brier: null, accuracy: null }
  let logSum = 0
  let brierSum = 0
  let correct = 0
  for (const row of rows) {
    const probabilities = row[key]
    logSum += logLoss(probabilities, row.actual)
    brierSum += brier(probabilities, row.actual)
    correct += Number(pickOf(probabilities) === row.actual)
  }
  return {
    count: rows.length,
    logLoss: logSum / rows.length,
    brier: brierSum / rows.length,
    accuracy: correct / rows.length,
  }
}

function paired(rows, key) {
  const deltas = rows.map((row) => brier(row[key], row.actual) - brier(row.baseline, row.actual))
  const count = deltas.length
  if (!count) return { meanDelta: null, z: null }
  const mean = deltas.reduce((total, value) => total + value, 0) / count
  const variance = count > 1 ? deltas.reduce((total, value) => total + (value - mean) ** 2, 0) / (count - 1) : 0
  const standardError = count > 1 ? Math.sqrt(variance / count) : 0
  return { meanDelta: mean, z: standardError > 0 ? mean / standardError : 0 }
}

export function walkForward(matches, grid = GRID) {
  const configs = []
  for (const xi of grid.xi) for (const rho of grid.rho) configs.push({ xi, rho, id: `xi${xi}-rho${rho}`, rows: [] })

  for (let start = 0; start < matches.length; start += BUCKET) {
    const past = matches.slice(0, start)
    if (past.length < 60) continue
    const bucket = matches.slice(start, start + BUCKET)
    // One fit over every past match, with a goal level per competition: clubs
    // rarely cross leagues, so pooling them is what makes a sparse league
    // fittable at all, while the per-league level keeps the goal rates honest.
    const fits = new Map()
    for (const xi of grid.xi) fits.set(xi, fitRatings(past, { ...DEFAULT_FIT, xi }))

    for (const match of bucket) {
      const home = averagesFromHistory(past, match.home)
      const away = averagesFromHistory(past, match.away)
      if (!home || !away) continue
      const baselinePrediction = predictWithModel({ home, away, hasEnoughData: true }, {})
      const row = { actual: outcomeKey(match), baseline: baselinePrediction.probabilitiesExact }
      let scored = false
      for (const config of configs) {
        const fit = fits.get(config.xi)
        const prediction = ratingsProbabilities(fit, match.home, match.away, { rho: config.rho, league: match.league })
        if (!prediction) continue
        row[config.id] = prediction.probabilitiesExact
        scored = true
      }
      if (scored) for (const config of configs) if (row[config.id]) config.rows.push(row)
    }
  }

  const baseline = metrics(configs[0]?.rows ?? [], 'baseline')
  const results = configs.map((config) => {
    const scored = metrics(config.rows, config.id)
    const comparison = paired(config.rows, config.id)
    return {
      id: config.id,
      xi: config.xi,
      rho: config.rho,
      ...scored,
      deltaBrier: comparison.meanDelta,
      deltaLogLoss: scored.logLoss !== null && baseline.logLoss !== null ? scored.logLoss - baseline.logLoss : null,
      z: comparison.z,
    }
  }).sort((a, b) => a.logLoss - b.logLoss)

  return {
    fixtures: matches.length,
    evaluated: results[0]?.count ?? 0,
    baseline,
    rankings: results,
    // Same rule as the shadow models: two standard errors, paired on the match.
    promotionWorthy: results.filter((row) => row.z <= -2 && row.deltaLogLoss < 0).length,
  }
}

function markdown(report) {
  if (!report.evaluated) return '### Ratings lab\n\nNot enough completed fixtures with history behind them yet.\n'
  const base = report.baseline
  const lines = [
    '### Ratings lab', '',
    `${report.evaluated} fixtures, each predicted from earlier matches only.`,
    '',
    `Published averages model: log loss ${base.logLoss.toFixed(4)} · Brier ${base.brier.toFixed(4)} · hit rate ${(base.accuracy * 100).toFixed(1)}%`,
    '',
    '| fitted ratings | log loss | Brier | Δ Brier | z |',
    '| --- | --- | --- | --- | --- |',
  ]
  for (const row of report.rankings) {
    lines.push(`| decay ${row.xi} · rho ${row.rho} | ${row.logLoss.toFixed(4)} | ${row.brier.toFixed(4)} | ${row.deltaBrier >= 0 ? '+' : ''}${row.deltaBrier.toFixed(4)} | ${row.z.toFixed(1)} |`)
  }
  lines.push('', `${report.promotionWorthy} configurations beat the averages model by more than two standard errors.`)
  return `${lines.join('\n')}\n`
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

// The settled history the published snapshot was built from: thousands of real
// results, which is what a walk-forward comparison needs. The ledger is the
// fallback because it only holds the fixtures that were published here.
export function historyMatches(history) {
  return (history?.results ?? [])
    .filter((result) => result?.home && result?.away && Number.isFinite(result.homeGoals) && Number.isFinite(result.awayGoals))
    .map((result) => ({
      id: `${result.date}-${result.home}-${result.away}`,
      league: result.league ?? 'all',
      date: result.date,
      ms: Date.parse(`${result.date}T12:00:00Z`),
      home: result.home,
      away: result.away,
      homeGoals: result.homeGoals,
      awayGoals: result.awayGoals,
    }))
    .filter((match) => Number.isFinite(match.ms))
    .sort((a, b) => a.ms - b.ms || a.id.localeCompare(b.id))
}

async function main() {
  const historyPath = process.env.HISTORY_PATH ?? 'public/data/history.json'
  const ledgerPath = process.env.TRACK_RECORD_PATH ?? 'public/data/track-record.json'
  const snapshotPath = process.env.MATCHDAY_PATH ?? 'public/data/matchday.json'
  const target = resolve(process.env.RATINGS_LAB_OUT ?? 'reports/ratings-lab.json')
  // History first (thousands of results), then the ledger (hundreds), then the
  // snapshot (which only holds fixtures that have not been played).
  let source = historyPath
  let matches = historyMatches(await readJson(historyPath))
  if (matches.length < 200) {
    source = ledgerPath
    matches = ledgerMatches(await readJson(ledgerPath))
  }
  if (matches.length < 60) {
    source = snapshotPath
    matches = completedFixtures(await readJson(snapshotPath))
  }
  if (!matches.length) {
    console.error('No completed matches in the ledger or the snapshot.')
    process.exitCode = 1
    return
  }
  const report = { source, ...walkForward(matches) }
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, `${JSON.stringify(report, null, 2)}\n`)
  const summary = markdown(report)
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary)
}

if (import.meta.url === `file://${process.argv[1]}`) main()
