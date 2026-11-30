// One provider hiccup should not cost a whole refresh: the snapshot feeds the
// site, the ticket and the group message, so it is retried with backoff and
// jitter before the run is allowed to fail. The ledger's own continuity rules
// still decide whether a result is accepted.
export async function withRetry(task, { attempts = 4, baseMs = 2000, jitterMs = 750, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), log = console.warn } = {}) {
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await task(attempt)
    } catch (error) {
      lastError = error
      if (attempt === attempts) break
      const wait = baseMs * 2 ** (attempt - 1) + Math.floor(Math.random() * jitterMs)
      const line = `Attempt ${attempt} failed (${error.message}); retrying in ${wait}ms`
      log(line)
      // Surface each attempt in the run's annotations, which stay readable even
      // when the job log cannot be downloaded.
      if (process.env.GITHUB_ACTIONS) console.log(`::warning::${line.replace(/\r?\n/g, ' ').slice(0, 900)}`)
      await sleep(wait)
    }
  }
  throw lastError
}

