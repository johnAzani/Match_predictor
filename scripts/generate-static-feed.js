import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDataService, loadArchivedHistory, seasonFor } from '../server/data-service.js'
import { updateTracker } from '../server/tracker.js'
import { TRACKER_VERSION } from '../src/lib/tracker.js'
import { assertLedgerContinuity } from './lib/ledger-integrity.js'
import { withRetry } from './lib/retry.js'
import { APPROVED_FEED_SOURCE } from '../server/ledger-source.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const destination = resolve(root, 'public/data/matchday.json')
const trackerPath = resolve(root, 'public/data/track-record.json')
const token = process.env.GITHUB_TOKEN

// Actions can use its short-lived, read-only token to avoid shared IP rate
// limits. It is sent only to GitHub's API and is never included in the output.
const fetchImpl = (url, options = {}) => {
  const headers = new Headers(options.headers)
  if (token && new URL(url).origin === 'https://api.github.com') headers.set('Authorization', `Bearer ${token}`)
  return fetch(url, { ...options, headers })
}

async function writeAtomically(path, data) {
  const temporary = `${path}.tmp`
  await writeFile(temporary, JSON.stringify(data))
  await rename(temporary, path)
}

try {
  const publication = process.env.TRACKER_PUBLICATION === 'github-pages' ? 'github-pages' : 'local-preview'
  if (publication === 'github-pages' && process.env.TRACKER_RESTORED !== '1') throw new Error('Published tracking history must be restored before building')
  let previous = null
  try { previous = JSON.parse(await readFile(trackerPath, 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error }
  // The feed follows the ledger's approved source by default, so a build can
  // never quietly record forecasts from a provider the ledger is not approved
  // for. MATCHDAY_SOURCE only exists to reproduce the previous feed locally.
  const mode = process.env.MATCHDAY_SOURCE ?? (APPROVED_FEED_SOURCE === 'five-dollar-football' ? 'five-dollar' : 'community')
  const provider = mode === 'five-dollar' ? { apiKey: process.env.FIVE_DOLLAR_API_KEY ?? '' } : null
  if (provider && !provider.apiKey.trim()) throw new Error('The five-dollar feed needs FIVE_DOLLAR_API_KEY as a server-side secret')
  // A fresh service per attempt: the service caches its own failures.
  const input = await withRetry(() => createDataService({ fetchImpl, provider }).getTrackingInput())
  const tracker = updateTracker(previous, input, new Date(), publication)
  assertLedgerContinuity(previous, tracker)
  // The next Pages build must expect a verified release backup. Local preview
  // snapshots are not deployed or accepted as public backup evidence.
  const data = { ...input.feed, trackerVersion: TRACKER_VERSION, ...(publication === 'github-pages' ? { backupVersion: 1 } : {}) }
  await mkdir(dirname(destination), { recursive: true })
  await writeAtomically(trackerPath, tracker)
  await writeAtomically(destination, data)
  // The settled history the snapshot was built from, kept for the model lab.
  // The site never requests it, and it is a diagnostic: if it cannot be written
  // the snapshot still publishes, because a lab file must never fail a deploy.
  try {
    const history = (input?.datasets ?? []).flatMap((dataset) => (dataset?.results ?? []).map((result) => ({
      date: result.date, league: dataset.league?.id ?? 'all',
      home: result.home, away: result.away,
      homeGoals: result.homeGoals, awayGoals: result.awayGoals,
    })))
    // Three older seasons as well, so the lab compares models on four seasons
    // rather than two. Failures here are silent by design: a thinner history
    // still produces an honest report.
    let archived = []
    try {
      archived = await loadArchivedHistory({ fetchImpl, previous: seasonFor(new Date()).previous })
    } catch (error) {
      console.warn(`Could not read the archived seasons: ${error.message}`)
    }
    const seen = new Set()
    const merged = []
    for (const result of [...archived, ...history]) {
      const key = `${result.date}|${result.home}|${result.away}|${result.homeGoals}-${result.awayGoals}`
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(result)
    }
    await writeAtomically(resolve(root, 'public/data/history.json'), { results: merged })
    console.log(`Model history: ${merged.length} settled results (${history.length} from the feed, ${archived.length} archived)`)
  } catch (error) {
    console.warn(`Could not write the model history: ${error.message}`)
  }
  console.log(`Static snapshot: ${data.fixtures.length} fixtures, ${data.source.availableLeagueCount} leagues, fetched ${data.source.fetchedAt}`)
  console.log(`Forecast ledger: ${tracker.records.length} recorded, ${tracker.records.filter((record) => record.result && !record.excludedReason).length} settled (${publication}).`)
} catch (error) {
  // A failed build leaves the previously deployed Pages site intact.
  const reason = `Could not generate the community snapshot: ${error.message}`
  console.error(reason)
  // Job logs are not always retrievable, but annotations are: without this the
  // only visible symptom of a failed refresh is the red mark.
  if (process.env.GITHUB_ACTIONS) console.log(`::error::${reason.replace(/\r?\n/g, ' ').slice(0, 900)}`)
  process.exitCode = 1
}
