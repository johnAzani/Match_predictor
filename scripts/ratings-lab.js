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

// The published search: two decays, the draw correction on and off, and an
// equal blend of the fitted ratings with the published model. The blend is
// there because averaging two imperfect estimates reliably beats either.
export const GRID = Object.freeze({
  xi: [0.0015, 0.003],
  rho: [0, -0.08],
  weights: [null, 0.5],
})

// A finer search used by the tuning script, not by the published report.
export function gridFor({ xi = [0.0015], rho = [0], ridge = [null], weights = [null] } = {}) {
  const models = []
  for (const decay of xi) for (const draw of rho) for (const prior of ridge) for (const weight of weights) {
    models.push({
      xi: decay, rho: draw, ridge: prior, weight,
      id: `xi${decay}-rho${draw}-k${prior}${weight == null ? '' : `-w${weight}`}`,
    })
  }
  return models
}

const blend = (first, second, weight) => {
  const mix = (key) => weight * first[key] + (1 - weight) * second[key]
  const home = mix('home')
  const draw = mix('draw')
  const away = mix('away')
  const total = home + draw + away
  return { home: home / total, draw: draw / total, away: away / total }
}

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

// A temperature on the three probabilities. Alpha above one sharpens the
// distribution, which changes no ordering: it only asks whether the published
// numbers are as confident as the results say they should be.
export const TEMPERATURES = Object.freeze([1, 1.05, 1.1, 1.15, 1.2, 1.3])

export function temper(probabilities, alpha) {
  if (alpha === 1) return { ...probabilities }
  const powered = OUTCOMES.map((key) => Math.pow(Math.max(1e-9, probabilities[key]), alpha))
  const total = powered.reduce((sum, value) => sum + value, 0)
  return { home: powered[0] / total, draw: powered[1] / total, away: powered[2] / total }
}

// Chooses the temperature on the earlier matches, then reports it on the later
// ones. The temperature is a calibration claim, so it is judged on log loss and
// a paired Brier difference, never on the hit rate it does not change.
export function calibrate(rows, splitDate) {
  const score = (segment, alpha) => {
    const calibrated = segment.map((row) => ({ ...row, calibrated: temper(row.baseline, alpha) }))
    const scored = metrics(calibrated, 'calibrated')
    const comparison = paired(calibrated, 'calibrated')
    return { alpha, ...scored, deltaBrier: comparison.meanDelta, z: comparison.z }
  }
  const train = splitDate ? rows.filter((row) => row.date < splitDate) : rows
  const test = splitDate ? rows.filter((row) => row.date >= splitDate) : []
  const curve = TEMPERATURES.map((alpha) => score(rows, alpha))
  const best = curve.reduce((current, candidate) => (candidate.logLoss < current.logLoss ? candidate : current))
  const chosen = train.length ? TEMPERATURES.map((alpha) => score(train, alpha))
    .reduce((current, candidate) => (candidate.logLoss < current.logLoss ? candidate : current)) : null
  const heldOut = chosen && test.length ? score(test, chosen.alpha) : null
  const plain = heldOut ? score(test, 1) : null
  return {
    curve,
    best,
    chosenAlpha: chosen?.alpha ?? null,
    test: heldOut && plain
      ? {
        count: heldOut.count,
        alpha: chosen.alpha,
        logLoss: heldOut.logLoss,
        baselineLogLoss: plain.logLoss,
        deltaLogLoss: heldOut.logLoss - plain.logLoss,
        z: heldOut.z,
      }
      : null,
    // The same two-standard-error rule as every other challenger.
    promotionWorthy: Boolean(heldOut && heldOut.z <= -2 && heldOut.logLoss < plain.logLoss),
  }
}

// The weekly slip, re-measured instead of argued about. Legs are the week's
// priced picks above the publishing threshold; the rule decides how many of
// them survive. A slip wins only if every leg does.
export const SLIP_THRESHOLD = 0.64

export function slipBacktest(rows) {
  const weekOf = (date) => {
    const day = new Date(`${date}T00:00:00Z`)
    if (!Number.isFinite(day.getTime())) return null
    day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7))
    return day.toISOString().slice(0, 10)
  }
  const weeks = new Map()
  for (const row of rows) {
    const confidence = Math.max(...OUTCOMES.map((key) => row.baseline[key]))
    if (confidence < SLIP_THRESHOLD) continue
    const key = weekOf(row.date)
    if (!key) continue
    if (!weeks.has(key)) weeks.set(key, [])
    weeks.get(key).push({ confidence, pick: pickOf(row.baseline), actual: row.actual })
  }
  const rules = [
    { id: 'six legs, no floor', max: 6, floor: 0 },
    { id: 'six legs, one-in-five floor', max: 6, floor: 0.2 },
    { id: 'six legs, two-in-five floor (published)', max: 6, floor: 0.4 },
  ]
  const results = rules.map((rule) => {
    let slips = 0
    let won = 0
    let legs = 0
    let legsWon = 0
    for (const week of weeks.values()) {
      const chosen = [...week].sort((a, b) => b.confidence - a.confidence).slice(0, rule.max)
      while (chosen.length > 2 && chosen.reduce((chance, leg) => chance * leg.confidence, 1) < rule.floor) chosen.pop()
      if (chosen.length < 2) continue
      slips += 1
      legs += chosen.length
      const hits = chosen.filter((leg) => leg.pick === leg.actual).length
      legsWon += hits
      if (hits === chosen.length) won += 1
    }
    return {
      id: rule.id,
      max: rule.max,
      floor: rule.floor,
      slips,
      winRate: slips ? won / slips : null,
      averageLegs: slips ? legs / slips : null,
      legWinRate: legs ? legsWon / legs : null,
    }
  })
  return { weeks: weeks.size, rules: results }
}

export function walkForward(matches, grid = gridFor(GRID)) {
  const configs = []
  if (Array.isArray(grid)) {
    for (const model of grid) configs.push({ ...model, rows: [] })
  } else {
    for (const xi of grid.xi) for (const rho of grid.rho) configs.push({ xi, rho, id: `xi${xi}-rho${rho}`, rows: [] })
  }

  for (let start = 0; start < matches.length; start += BUCKET) {
    const past = matches.slice(0, start)
    if (past.length < 60) continue
    const bucket = matches.slice(start, start + BUCKET)
    // One fit over every past match, with a goal level per competition: clubs
    // rarely cross leagues, so pooling them is what makes a sparse league
    // fittable at all, while the per-league level keeps the goal rates honest.
    const fits = new Map()
    for (const config of configs) {
      const key = `${config.xi}|${config.ridge ?? 'default'}`
      if (fits.has(key)) continue
      const options = { ...DEFAULT_FIT, xi: config.xi }
      if (config.ridge != null) options.ridge = config.ridge
      fits.set(key, fitRatings(past, options))
    }

    for (const match of bucket) {
      const home = averagesFromHistory(past, match.home)
      const away = averagesFromHistory(past, match.away)
      if (!home || !away) continue
      const baselinePrediction = predictWithModel({ home, away, hasEnoughData: true }, {})
      const row = { date: match.date, actual: outcomeKey(match), baseline: baselinePrediction.probabilitiesExact }
      let scored = false
      for (const config of configs) {
        const fit = fits.get(`${config.xi}|${config.ridge ?? 'default'}`)
        const prediction = ratingsProbabilities(fit, match.home, match.away, { rho: config.rho, league: match.league })
        if (!prediction) continue
        // A blend of the two models is the honest third option: averaging two
        // imperfect estimates usually beats either one, and it costs nothing.
        row[config.id] = config.weight == null
          ? prediction.probabilitiesExact
          : blend(prediction.probabilitiesExact, row.baseline, config.weight)
        scored = true
      }
      if (scored) for (const config of configs) if (row[config.id]) config.rows.push(row)
    }
  }

  const baseline = metrics(configs[0]?.rows ?? [], 'baseline')
  // A time split, not a random one: settings are chosen on the earlier matches
  // and then have to hold up on the later ones. Tuning and testing on the same
  // fixtures is how a backtest lies to its author.
  const dates = (configs[0]?.rows ?? []).map((row) => row.date).sort()
  const cut = dates.length ? dates[Math.floor(dates.length * 0.7)] : null
  const results = configs.map((config) => {
    const scored = metrics(config.rows, config.id)
    const comparison = paired(config.rows, config.id)
    const train = cut ? config.rows.filter((row) => row.date < cut) : []
    const test = cut ? config.rows.filter((row) => row.date >= cut) : []
    const segment = (rows) => (rows.length
      ? {
        count: rows.length,
        logLoss: metrics(rows, config.id).logLoss,
        baselineLogLoss: metrics(rows, 'baseline').logLoss,
        deltaBrier: paired(rows, config.id).meanDelta,
        z: paired(rows, config.id).z,
      }
      : null)
    return {
      id: config.id,
      xi: config.xi,
      rho: config.rho,
      ...scored,
      deltaBrier: comparison.meanDelta,
      deltaLogLoss: scored.logLoss !== null && baseline.logLoss !== null ? scored.logLoss - baseline.logLoss : null,
      z: comparison.z,
      train: segment(train),
      test: segment(test),
    }
  }).sort((a, b) => a.logLoss - b.logLoss)

  // What happens to the hit rate if only confident picks are published? This is
  // a decision rule, not a model change: it says nothing about the price.
  const thresholds = [0.4, 0.5, 0.55, 0.6, 0.65, 0.7].map((threshold) => {
    const picked = (configs[0]?.rows ?? []).filter((row) => Math.max(...Object.values(row.baseline)) >= threshold)
    const wins = picked.filter((row) => pickOf(row.baseline) === row.actual).length
    return {
      threshold,
      count: picked.length,
      hitRate: picked.length ? wins / picked.length : null,
      share: configs[0]?.rows?.length ? picked.length / configs[0].rows.length : null,
    }
  })

  return {
    fixtures: matches.length,
    splitDate: cut,
    calibration: calibrate(configs[0]?.rows ?? [], cut),
    slips: slipBacktest(configs[0]?.rows ?? []),
    thresholds,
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
  const slips = report.slips
  if (slips?.weeks) {
    lines.push('', `Weekly slips over ${slips.weeks} weeks with two or more priced legs:`, '',
      '| rule | slips | weeks won | average legs | legs won |', '| --- | --- | --- | --- | --- |')
    for (const rule of slips.rules) {
      lines.push(`| ${rule.id} | ${rule.slips} | ${(rule.winRate * 100).toFixed(0)}% | ${rule.averageLegs.toFixed(2)} | ${(rule.legWinRate * 100).toFixed(0)}% |`)
    }
  }
  const calibration = report.calibration
  if (calibration?.best) {
    const test = calibration.test
    lines.push('', `Calibration: sharpening the published probabilities by ${calibration.best.alpha === 1 ? 'nothing' : calibration.best.alpha} scores log loss ${calibration.best.logLoss.toFixed(4)} (uncalibrated ${(calibration.curve[0]?.logLoss ?? 0).toFixed(4)}).`
      + (test ? ` Chosen on the earlier matches and held out: ${test.deltaLogLoss >= 0 ? '+' : ''}${test.deltaLogLoss.toFixed(4)} log loss over ${test.count} fixtures (z ${test.z.toFixed(1)}).` : '')
      + ` ${calibration.promotionWorthy ? 'It clears the promotion gate.' : 'It does not clear the promotion gate yet, so the published model is unchanged.'}`)
  }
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
