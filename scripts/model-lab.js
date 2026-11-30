// The model lab. It re-scores the settled, published forecasts under a grid of
// model settings and writes the ranking to reports/model-lab.json, so a change
// to the published model can be argued from numbers rather than from taste.
//
// Nothing here creates a forecast: every record being scored was written down
// and verified before its kick-off. The lab only asks "what would these same
// matches have been priced at under a different model?"
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { appendFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { DEFAULT_MODEL, predictWithModel } from '../src/lib/predictions.js'
import { evidenceRecords } from '../src/lib/modelReview.js'

const OUTCOMES = ['home', 'draw', 'away']

const logLoss = (probabilities, actual) => -Math.log(Math.min(1, Math.max(1e-12, probabilities[actual])))
const brier = (probabilities, actual) => OUTCOMES.reduce(
  (total, key) => total + (probabilities[key] - Number(key === actual)) ** 2,
  0,
)

// The grid is deliberately coarse: a fine grid on 300 matches would fit noise
// and then report that noise as an improvement.
export const GRID = Object.freeze({
  shrinkage: [0, 3, 6, 10, 16],
  rho: [0, -0.05, -0.08, -0.12],
  homeAdvantage: [1.02, 1.06, 1.1, 1.14, 1.18],
  formWeight: [0, 0.2],
})

export function combinations(grid = GRID) {
  const results = []
  for (const shrinkage of grid.shrinkage) {
    for (const rho of grid.rho) {
      for (const homeAdvantage of grid.homeAdvantage) {
        for (const formWeight of grid.formWeight) {
          results.push({
            shrinkage,
            rho,
            homeAdvantage,
            formWeight,
            // The away edge is the mirror of the home edge, so only one of them
            // is searched: letting both float just fits the same noise twice.
            awayAdvantage: Number((2 - homeAdvantage).toFixed(2)),
            leagueBaseline: shrinkage > 0,
            id: `k${shrinkage}-rho${rho}-h${homeAdvantage}-f${formWeight}`,
          })
        }
      }
    }
  }
  return results
}

export function scoreModel(records, model) {
  let logSum = 0
  let brierSum = 0
  let correct = 0
  const perRecord = []
  for (const record of records) {
    const actual = record.actual ?? OUTCOMES.find((key) => key === outcomeKey(record))
    const prediction = predictWithModel({ home: record.home, away: record.away, hasEnoughData: true }, model)
    const probabilities = prediction.probabilitiesExact
    const loss = logLoss(probabilities, actual)
    const score = brier(probabilities, actual)
    logSum += loss
    brierSum += score
    correct += Number(Object.keys(probabilities).reduce((best, key) => (probabilities[key] > probabilities[best] ? key : best), 'home') === actual)
    perRecord.push({ actual, loss, score })
  }
  const count = records.length
  return {
    count,
    logLoss: count ? logSum / count : null,
    brier: count ? brierSum / count : null,
    accuracy: count ? correct / count : null,
    perRecord,
  }
}

function outcomeKey(record) {
  const { homeGoals, awayGoals } = record.result
  return homeGoals > awayGoals ? 'home' : homeGoals === awayGoals ? 'draw' : 'away'
}

// Paired comparison: both models see the same matches, so the difference is
// tested against its own standard error rather than against zero.
function paired(baseline, challenger) {
  const deltas = challenger.perRecord.map((entry, index) => entry.score - baseline.perRecord[index].score)
  const count = deltas.length
  if (!count) return { meanDelta: null, z: null }
  const mean = deltas.reduce((total, value) => total + value, 0) / count
  const variance = count > 1 ? deltas.reduce((total, value) => total + (value - mean) ** 2, 0) / (count - 1) : 0
  const standardError = count > 1 ? Math.sqrt(variance / count) : 0
  return { meanDelta: mean, z: standardError > 0 ? mean / standardError : 0 }
}

export function runLab(records, grid = GRID) {
  const rows = records
    .filter((record) => record.result && !record.excludedReason)
    .map((record) => ({ ...record, actual: outcomeKey(record) }))
  const baseline = scoreModel(rows, DEFAULT_MODEL)
  const leaderboard = combinations(grid).map((model) => {
    const scored = scoreModel(rows, model)
    const comparison = paired(baseline, scored)
    return {
      id: model.id,
      params: {
        shrinkage: model.shrinkage,
        rho: model.rho,
        homeAdvantage: model.homeAdvantage,
        awayAdvantage: model.awayAdvantage,
        formWeight: model.formWeight,
      },
      count: scored.count,
      logLoss: scored.logLoss,
      brier: scored.brier,
      accuracy: scored.accuracy,
      deltaBrier: comparison.meanDelta,
      z: comparison.z,
    }
  }).sort((a, b) => a.logLoss - b.logLoss)
  return {
    records: rows.length,
    baseline: { logLoss: baseline.logLoss, brier: baseline.brier, accuracy: baseline.accuracy },
    // The spread of the grid says how much of the ranking is noise: if the top
    // twenty settings are within a thousandth of each other, none of them is
    // evidence of anything.
    best: leaderboard[0] ?? null,
    tenth: leaderboard[Math.min(9, leaderboard.length - 1)] ?? null,
    promotionWorthy: leaderboard.filter((row) => row.z <= -2).length,
    leaderboard,
  }
}

function markdown(report) {
  const { baseline, best, tenth } = report
  if (!report.records || !best) return '### Model lab\n\nNo scored forecasts to evaluate yet.\n'
  const lines = [
    '### Model lab',
    '',
    `${report.records} scored forecasts · baseline log loss ${baseline.logLoss.toFixed(4)} · Brier ${baseline.brier.toFixed(4)} · hit rate ${(baseline.accuracy * 100).toFixed(1)}%`,
    '',
    '| setting | log loss | Brier | Δ Brier | z |',
    '| --- | --- | --- | --- | --- |',
  ]
  for (const row of [best, tenth].filter(Boolean)) {
    lines.push(`| ${row.params.shrinkage ? `shrink ${row.params.shrinkage}` : 'no shrink'} · rho ${row.params.rho} · home ${row.params.homeAdvantage} · form ${row.params.formWeight} | ${row.logLoss.toFixed(4)} | ${row.brier.toFixed(4)} | ${row.deltaBrier >= 0 ? '+' : ''}${row.deltaBrier.toFixed(4)} | ${row.z.toFixed(1)} |`)
  }
  lines.push('', `${report.promotionWorthy} settings clear |z| ≥ 2 against the baseline.`)
  return `${lines.join('\n')}\n`
}

async function main() {
  const path = process.env.TRACK_RECORD_PATH ?? 'public/data/track-record.json'
  const target = resolve(process.env.MODEL_LAB_OUT ?? 'reports/model-lab.json')
  let tracker
  try {
    tracker = JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    console.error(`No ledger at ${path}: ${error.message}`)
    process.exitCode = 1
    return
  }
  // Only published, pre-kick-off, settled forecasts count. Same rule as the
  // forward record: no reconstructed forecasts, no local previews.
  const records = tracker.publication === 'github-pages' ? evidenceRecords(tracker) : []
  const report = { source: path, ...runLab(records) }
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, `${JSON.stringify(report, null, 2)}\n`)
  const summary = markdown(report)
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary)
}

if (import.meta.url === `file://${process.argv[1]}`) main()
