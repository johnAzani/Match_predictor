# Pitchside

A responsive football match-prediction dashboard built with React and Vite. It shows community fixtures, league filters, team search, locally saved matches, prediction breakdowns, a historical walk-forward backtest, and a separate prospective track record. It can run as a static GitHub Pages site or with the included Node/Express server.

> **Data limitations:** The current feed is community-maintained, updated approximately daily, **not an in-play/live feed**, and is shared for **informational, non-commercial use**. Kick-off times are supplied in a fixed UTC+1 convention and can be inaccurate, especially around daylight-saving changes. Verify fixtures with official sources. Predictions are not guarantees or betting advice.

## Local development

Requires Node.js 22.15+ within the Node 22 line, Node 24, or Node 26+ (matching the build/test tooling's supported versions).

```bash
npm install
npm run snapshot  # optional: generate a local-only track record and fixture snapshot
npm run dev
```

Open the URL printed by the server. The browser uses the same-origin `/api/matchday` endpoint; no API key is required for the public community feed. An internet connection to the GitHub API is needed to load data. The optional snapshot creates a **local preview**, not a published record; without it, tracking is shown as unavailable. `HOST` and `PORT` can be set in the environment; the defaults are `0.0.0.0` and `5173`.

```bash
npm test       # model, feed, backtest, tracker and interaction tests
npm run build  # production browser assets in dist/
npm start      # Node server serves dist/ and /api/matchday
```

`npm run preview` also serves the production build via the Node server.

## GitHub Pages deployment

The workflow in `.github/workflows/pages.yml` builds and deploys a **static** site; GitHub Pages does not run the Node server. It generates a data snapshot, runs the tests, builds with the correct repository subpath, and deploys the Pages artifact. No personal access token is required: the workflow uses GitHub's short-lived `GITHUB_TOKEN` for the public data requests.

1. In the repository, open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
2. Merge the application and workflow into `main` to publish. The **Deploy GitHub Pages** workflow runs on pushes to `main`; this repository's Pages environment permits deployment from `main` only. Check the run in the repository's **Actions** tab. The expected site address is `https://johnazani.github.io/Match_predictor/` once deployment succeeds.
3. The workflow is scheduled for **06:17 UTC daily**, and can also be run manually from `main` in the Actions tab. GitHub only executes schedules from the default branch, and schedules or deployments can be delayed.

The build does not commit generated data. If snapshot generation fails, the workflow fails rather than replacing the last successful deployment with invented data. The Pages site starts from the deployed snapshot, and if it is over 24 hours old the browser attempts to fetch a fresh community snapshot directly from the public GitHub API and keeps a local cache. This can be rate-limited, especially on a shared IP. When refresh fails, the last snapshot is retained and marked stale; with no usable snapshot, clearly labelled demo data is shown. Elapsed kick-offs are removed from an old snapshot in the browser.

To reproduce a Pages build locally (replace the base path if the repository name differs):

```bash
npm run snapshot
VITE_STATIC_FEED=true VITE_BASE=/Match_predictor/ npm run build
VITE_BASE=/Match_predictor/ npx vite preview --host 0.0.0.0
```

`public/data/matchday.json`, `public/data/track-record.json` and `dist/` are generated and ignored by Git. A locally generated ledger is labelled **local preview**: it is not the public track record and cannot be promoted into it. The snapshot command can optionally use the `GITHUB_TOKEN` environment variable to avoid unauthenticated API limits; it is never written into the site.

## Data and reliability

- The current-season Premier League, La Liga, Bundesliga and Serie A fixture/result CSVs come from [open-matchday](https://github.com/oladeeayo/open-matchday). The site displays the next 14 days of available fixtures and the source's reported update time. The source compiles data from FixtureDownload, OpenLigaDB, ESPN and football-data.co.uk; their terms also apply.
- Previous-season results for the backtest come from [openfootball/football.json](https://github.com/openfootball/football.json), which describes its data as public domain. Historical records can contain gaps. The model dialog reports how many current leagues have previous-season data available.
- The Node server caches data in memory for 30 minutes and combines concurrent refreshes. If a refresh fails after a successful load, the last server snapshot is marked stale. An unknown source-update time is also treated as potentially stale. If no snapshot is available, the browser explicitly switches to **demo** fixtures and offers a retry. Partial league failures are shown in the notice.
- The community repository currently publishes 2026/27 data; if future-season files are unavailable, the app falls back rather than inventing fixtures. Team spelling changes can leave a club without enough matched history. Those matches are shown without a prediction. Conflicting duplicate scores or fixture dates are excluded instead of choosing one arbitrarily.
- Saved match IDs are held in the browser's `localStorage`, not an account. Only fixtures in the current 14-day window appear in the saved view.

## Daily pick and ₦100 journal

The **Daily pick** panel uses the Nigerian calendar (WAT, UTC+1) and displays at most one single selection per day. When the page is visited, it chooses the highest unrounded model probability among that day's eligible forecasts in the **existing public ledger**. The forecast must already have been published and subsequently verified before the original kick-off, its current fixture must match the fresh community feed, the league must be available, and both original and latest approximate kick-off times must be at least two hours away. Ties between matches are resolved by earlier kick-off and then ID. It does not consider bookmaker odds, expected value or the user's circumstances; the model probability is not a guarantee of accuracy or profit. No pick is shown if the data is stale, missing, unverified, ambiguous or too close to kick-off. There are days with no pick.

**A pick is only published above 70% confidence.** The bar is measured, not chosen for comfort: over 5,707 walk-forward fixtures across four seasons — every match priced from the matches before it — the model's top selection landed **52.3%** of the time when everything was published, **77.0%** when it was rated 70%+, and **80.8%** at 75%+. It selects the same fixtures the old 62% bar did, because the percentages moved and the picks did not (see the calibration note below). On the days nothing clears it, the panel says so instead of publishing a coin-flip at a short price. The bar filters *confidence*, not value — the price still has to beat the fair one to be worth backing. The four domestic leagues above are the only coverage; Europa League and external suggestions are **not** tracked by this panel.

The selected pick is saved **only on the browser where the page is opened**, before the cut-off, and is kept for that day even if rankings later change. This personal daily choice is not itself a publicly timestamped recommendation. No selections are made while the page is closed or invented for past days. The independent public forecast ledger and its Release backups are unchanged. The page polls for the community feed and public ledger while open, and checks saved picks when opened again. Community results are delayed and the public ledger does not score until at least the following UTC day; corrections, postponements and data failures can delay or change the displayed result. A changed schedule or a reported result on another date is flagged for settlement review, even if the source never reported a new fixture.

The optional calculator accepts a **combined maximum of ₦100 in the single saved bet** for a WAT day, a user-entered decimal price from 1.01 to 1000.00, and at most two decimal places. It uses integer kobo: estimated gross return is stake multiplied by entered odds, rounded to the nearest kobo; estimated profit subtracts the stake. A lost single can lose the whole stake. Fees, tax, voids and bookmaker settlement rules are not included. The calculator supplies no odds and does not place or verify any bet. A bet is recorded only when the user explicitly confirms having placed it; it can be edited only before the same two-hour cut-off, and edits correct that single rather than adding another bet. The user can mark or undo a void, but must verify any refund independently. Estimated net includes only recorded, non-void singles with a usable result and an unchanged schedule. Other wagers, browsers, devices and bookmaker accounts are **not** included or restricted; the site cannot enforce the user's real-world daily spend.

Personal picks, stakes, odds and void marks live in `localStorage`, not an account and not GitHub. Browser data can be cleared or tampered with and is not independent proof of a bet, prediction time or settlement. Export a private JSON backup and import it on a device as needed; import validates the format, adds missing days and can combine the same suggestion and a single non-conflicting bet. It refuses the entire import if a day has a different suggestion or conflicting bet details, rather than replacing a bet. Backups are not automatically synced or encrypted. If storage is corrupt, unavailable or full, the panel warns and does not silently replace the record or claim to save a new pick.

## Prediction model and backtest

For each team, the model uses up to its last **10 available completed league matches in the current season**, strictly before the current UTC date. It averages the team's goals scored with the opponent's goals conceded, adjusts for the team's last five results and a modest home/away factor, then uses independent Poisson distributions to estimate scorelines and home-win/draw/away-win probabilities. At least three prior results per team are required. Future fixtures in the window all use the currently available history; results from matches that have not yet happened are not projected into it.

The backtest runs separately for each league and season using available previous- and current-season results. Matches are evaluated chronologically, and **all games on the same date are predicted before any result from that date is added**. Games with fewer than three earlier results for either team are skipped. It reports top-outcome accuracy using unrounded probabilities, an always-predict-home-win baseline, multiclass Brier score and log loss. Brier and log loss are lower-is-better. The results are a limited historical check, **not proof of future accuracy or calibration**, and reflect only the records available from the sources.

## Prospective track record

The **Track record** section begins when this feature is first successfully deployed; it never manufactures historical predictions. It measures correct home/draw/away picks divided by the number of scored forecasts, overall, by league and by the month of the match. Pending matches and the most recent results are shown separately. The historical backtest above is a simulation, **not** the prospective record, and it uses unrounded probabilities; the track record excludes a rounded tie rather than scoring a hidden tiebreaker. Small samples are not reliable evidence of future accuracy.

The on-site **Performance check** compares the locked model picks with a fixed **always-home-win** rule on the same publication-verified, unambiguous scored matches. The baseline is computed from those results for comparison; it is not a separate archive of forecasts that were published before kick-off. Pending, unverified, excluded and local-preview records are not used. No percentages or probability scores are fabricated while the scored sample is empty.

### Model review and self-improvement

The **Model review** panel sits directly under the performance check and uses the same evidence: published, verified, unambiguous scored forecasts. Local previews, pending matches and excluded records never enter it.

It reports three things. First, the champion's own scores — accuracy, multiclass Brier, log loss and whether the stated probabilities are **calibrated** or systematically over- or under-confident, judged against sampling noise rather than a fixed gap. Second, the same picks priced as a straight win, as **+0.5** (win or draw) and as **+1** (stake returned on a one-goal defeat), with pushes excluded from the hit rate instead of counted as wins. Third, a **shadow-model table**: alternative settings of the published model are re-run over the matches already in the ledger and scored against the probabilities that were published at the time. Deltas are paired, so both scores come from the same match.

Shadow models are counterfactuals, never forecasts. The published pick is not rewritten and no alternative probability set is added to the ledger.

Two of the challengers are not knob-twiddling but different ideas about the game. **League-relative ratings** price a team by its attack and defence against the league mean, shrunk towards that mean by the number of games played — seven games of scoring is not a season, and shrinkage stops it being priced as one. The **Dixon–Coles draw correction** tilts the 0-0, 1-0, 0-1 and 1-1 cells, because independent Poisson systematically makes draws too cheap. Both are off in the published model until the evidence gate clears.

A third, harder question is asked by [`scripts/ratings-lab.js`](scripts/ratings-lab.js): what if the model were **fitted to results** instead of fed pre-averaged numbers? Each club gets an attack and a defence in log space, the home edge and the goal level are estimated alongside them, every match is weighted by how recently it was played, and the low-score cells get the Dixon–Coles correction. The fit is a damped multiplicative (IPF-style) iteration, so a club four games into a season cannot run away with the ratings.

It is judged the only way that counts: **walk-forward**. Every completed fixture in the snapshot is priced using matches that finished before it — no shuffling, no fitting on the test set — and the result is compared with the published averages model on exactly the same fixtures. The report lands in [`reports/ratings-lab.json`](reports/ratings-lab.json) with a paired Brier difference and z. It scores four seasons, not two: the previous season comes from the feed and three older ones from the same openfootball archive, merged into `history.json` for the lab only. The site, the snapshot and the ledger are untouched by that archive. The same report also asks whether the published numbers are *calibrated*: it sweeps a temperature over the three probabilities, chooses one on the earlier matches, and scores it on the later ones. On four seasons the model was **under-confident** — picks priced 65–70% had won 77% of the time — and a temperature of **1.3** cut held-out log loss by 0.0046 with z −2.2, which clears the two-standard-error gate. That is now **poisson-v2**: the same picks, the same expected goals, the same order, with the printed probability sharpened to match the frequency the results show. The 70% daily bar and the 64% ticket threshold are the calibrated equivalents of the old 62% and 57%, so no fixture changed hands — only the number next to it. The gate is re-checked on every deploy.

Alongside the panel there is a wider search: [`scripts/model-lab.js`](scripts/model-lab.js) re-scores the whole ledger over a coarse grid of shrinkage, draw correction, home edge and form weight — 200 settings — and writes the ranking to [`reports/model-lab.json`](reports/model-lab.json). The grid is deliberately coarse and mirrors the away edge on the home edge, because a fine grid on a few hundred matches fits noise and then reports that noise as an improvement. The report is refreshed from the confirmed ledger after every deployment, and a setting only leaves the lab if it beats the baseline by more than two standard errors paired on the same matches.

### The ticket

**The ticket** panel records the selections published here in advance, rather than only the model's single. They live in [`picks/tickets.json`](picks/tickets.json) and are committed **before kick-off**, so the commit history is the timestamp: a selection cannot be quietly added, edited or deleted after the match. Each entry stores the match date, both clubs, the market, the model probability that produced it and the price it needs to be worth playing.

Settling is not self-scored. The panel reads the same public ledger the rest of the site uses, matching on the reported date and both club names (normalised for accents and apostrophes, and tolerant of "Borussia M'gladbach" versus "M'gladbach"). A selection is `won`, `lost`, `push` or still awaiting the ledger; a straight win, **+0.5** and **+1** settle exactly as the market table describes, with pushes returning the stake and excluded from the hit rate.

Each selection is scored on its own, and the ticket's headline summary is a hit rate, never a return. The "needs" column is the fair price implied by the model probability; the site supplies no odds, and a price below that figure loses money even when the selection wins.

### Tickets are written before kick-off, automatically — one per week

The slip is a **week**, not a day: the good games are spread from Monday to Sunday, and one bookable ticket should hold them together. The build plans it from the same snapshot that is about to be published, so a week cannot slip past:

- `scripts/build-ticket.js` runs in the build job after the snapshot is generated and before the site is built, so the page, the Telegram message and the commit all describe the same slip.
- The selection rule is the model's own: one pick per fixture, the strongest outcome, and only when it clears **57%**. Fixtures that have kicked off, or kick off within **45 minutes**, are never included; a slip that could be written after a match started is not a forecast.
- Up to **six** of the week's strongest qualifying games go on the slip, each from a different match — but the slip is only published if it clears a **two-in-five** combined chance. Six legs at 70% each is a 12% shot, so the weakest legs are dropped until the slip is worth booking. Two legs is the floor: one selection is a single, not a slip. The floor is measured, not taste: over 151 back-tested weekly slips, keeping every leg won **32%** of weeks, a one-in-five floor won **46%**, and two-in-five won **57%** — on 2.54 legs instead of 4.95. The multiples (double, treble, all legs) combine them, and every one of them is printed with how often it **loses** — `8.1%, min 12.36 · loses 11 in 12` — because the big price is the thing most likely to part a reader from their money. A six-leg slip lands about one week in eight; that is a lottery ticket, not a plan.
- **One slip at a time.** While any ticket still has a fixture to play, no new slip is created: the current one is followed to its last game, and the next is planned once the ledger is quiet. The earliest **week with no ticket yet** is then chosen, identified as `2026-W49` (ISO week, Monday to Sunday). A week that any ticket already has a fixture in is skipped, so the planner looks at the week ahead instead of re-packing a week that is already being played. Club names are compared loosely (`Barcelona` and `FC Barcelona` are the same club), so the same match can never appear on two slips.
- Every generated ticket is flagged `"generated": true` in `picks/tickets.json` and is settled exactly like a hand-written one.
- The file is committed by a dedicated `publish-ticket` job — the only job with write access — with the message `ticket: <week>, selected before kick-off`. That commit is the timestamp. Nothing is ever edited or removed after it has been played.

If a week has no fixture above the threshold, no ticket is invented for it; the site and the group say so instead.

### Multiples on the same ticket

A ticket can also publish **multiples**: two or more of those same selections combined into one slip. They are written as a list of leg **ids** in the same `picks/tickets.json` entry, so a multiple predicts nothing new — the combined probability is the product of the legs it names, the price it needs is the reciprocal rounded **up**, and no odds are supplied.

- **Legs must come from different matches.** Two markets on one fixture are related bets, not independent ones, so their probabilities cannot be multiplied. A multiple that names the same fixture twice is refused (`REFUSED` in the panel) instead of being priced, and it is never posted to Telegram.
- **Every leg must win.** One lost leg loses the whole slip immediately; the slip stops being live as soon as that result lands. A leg that pushes is voided, and the slip falls back to the price of the remaining legs.
- **One slip at a time, followed to its last game.** The group message carries a single slip — the one whose next fixture comes first — with every leg marked `▫️` to play, `✅` won, `❌` lost or `➖` void, and a one-line verdict underneath: `NOT STARTED`, `IN PLAY · 2 of 5 settled · 3 to play`, then `WON · 5 of 5`, or `LOST · 3 of 5 · Mainz win missed`. The moment it settles, the next slip takes its place, with `Last slip: … — lost, 3 of 5` and `Next slip: … · 6 legs · on the site` as single lines rather than more full slips. The site always lists every ticket.
- **The point is the visible cost.** A two-leg double on the strongest selection of each day lands about 40% of the time; the full five-leg slip needs all five and lands about 8 times in 100. The panel and the group message show the combined chance and the minimum price for each slip, and each one is settled from the same ledger as the singles — so chasing the big price can be checked against its own record rather than assumed.

Multiples are tracked evidence, not a staking plan: the ₦100-a-day rule still applies to the whole day, and the site never presents a long slip's price as a way to make money.
 Promotion is deliberately hard: a setting needs **at least 100 published, verified, scored picks** and **|z| ≥ 2** on the paired Brier difference before it can be trialled as a new version, and it must then bump `MODEL_VERSION` and add an entry to [`MODEL_CHANGELOG.md`](MODEL_CHANGELOG.md). Until then the panel says "keep collecting" and the published model stays. This is the improvement loop: the model is measured against itself on real, timestamped results, and a lucky month cannot change it.

Its **calibration** table groups the saved, unrounded home/draw/away probabilities into five bands: `[0%, 20%)`, `[20%, 40%)`, `[40%, 60%)`, `[60%, 80%)` and `[80%, 100%]`. Each row shows the number of chances, their average forecast probability and the number and proportion that occurred; displayed values are rounded. The all-outcomes view includes three related chances per scored match, so those counts are not independent matches and can mask outcome-specific effects. Use the home, draw and away views to inspect each separately. The three-class **Brier score** averages the sum of squared errors for all three probabilities per match (0 is best, 2 worst); it measures overall probability error, not calibration alone. Corrections or exclusions in the community data can change these descriptive figures, and neither a small sample nor a good past score guarantees future accuracy. The feature does not change the model or retrospectively recalibrate saved forecasts.

The embedded **Full record** lets visitors browse every recorded forecast, including pending and excluded entries. It supports team or league search, league/status/date filters, sorting and pagination. Dates use the reported result date where available, otherwise the latest known scheduled date; filters change the list, not the all-time scorecard above. Expanding a record shows its frozen pick, probabilities, expected goals, model inputs, original and latest known kick-offs, any observed score, verification timing and exclusion reason. The verification timestamp is when a later build observed the forecast on the published site, not its exact publication time. This is a read-only view of the same Pages ledger; browser filters never change the stored forecasts.

On each successful Pages build:

1. Restore and validate the ledger from the previously published site. A prediction is frozen only if it has at least three previous results per team, a known kick-off, no existing result or rounded tie, and a fresh source. It must be **2–48 hours before the approximate kick-off**, and the fixture's listed calendar date must be later than the forecast's UTC date. The pick, probabilities, model inputs and original kick-off are saved; the pick is never replaced by a later estimate. Matches outside these rules are not tracked. Browser-only fixture refreshes do not create ledger entries.
2. A subsequent build must actually observe the forecast on the published Pages site **before the original and latest known kick-off**, while a fresh source still lists it as upcoming and has no result. Until then it is awaiting a publication check. If verification is too late, it is permanently excluded rather than being counted as an apparently advance prediction. Outages, delayed deployments and the daily schedule can therefore leave some matches untracked or excluded.
3. A result is considered no earlier than the **next UTC day**, when a unique completed score appears in the community feed. Reschedules retain the original forecast, and score corrections update the result; contradictory duplicate scores or dates are excluded until the conflict is resolved. If an available source later removes a scored result, it is excluded until the result reappears. A result dated before the verification day is also excluded. Missing leagues, renamed clubs or unavailable results can leave forecasts pending. Accuracy only includes verified, unambiguous results; it is not a measure of all fixtures.

The feed's fixed **UTC+1 kick-off convention is approximate**, the provider can be late or wrong, and a source error can still affect whether a match is considered upcoming. This is not an independent timestamping or official results service. Verify fixtures with official sources. The UI marks delayed tracking data and does not pretend that demo or browser-only estimates have been recorded.

### Refresh health and alerts

The on-site **Refresh & backups** panel shows the published ledger time, its community-source time, the latest `main` Pages workflow status and overdue results. It marks history over 36 hours old, a source over 48 hours old, unavailable data and failed checks; the thresholds use the visitor's device clock. Workflow status is read from GitHub's public API in the browser, every 30 minutes or on retry. A rate limit, network failure or unconfigured/local preview is shown as **unknown**, never as a successful run. This request exposes the visitor's IP to GitHub. A successful workflow means its build, deployment and post-deployment backup completed; it does not guarantee the source's football data is correct or live.

**Overdue results** flags a tracked forecast that is still pending, without a score or an exclusion, once the last known kick-off is at least **48 hours** in the past. The expandable list shows all flagged fixtures and their latest approximate UTC+1 kick-offs. Excluded records have their own status in the full record and are not counted as pending. The page rechecks the threshold each minute using the device clock and the last loaded ledger; the ledger itself is reloaded every 30 minutes. A wrong clock, stale history, a changed schedule or a delayed community source can affect the warning. No warning proves a match was played, postponed or ended with a particular score; check a reliable source. An unavailable or local-preview ledger is not treated as a healthy published check, and a stale ledger with no flags is not marked healthy.

After a successful deployment and backup have confirmed that the exact ledger is public, the workflow opens a separate public **Overdue forecast results need attention** issue if any entries meet the threshold. The alert job rechecks the public bytes before changing an issue, so retrying an older job cannot use an outdated artifact. It normally comments only when the set or latest kick-offs change, avoiding a daily repeat for unchanged entries; a retry after a partial failure may repeat a comment. A later confirmed ledger with no overdue pending entries closes the bot-owned issue; a result, reschedule or exclusion could all remove a flag. A failed build, deployment, backup or overdue check cannot close the existing overdue issue. A ledger more than 36 hours old or a suspect workflow clock makes the check fail rather than resolve an issue. Issue checks happen only on confirmed runs, not precisely at the threshold, and GitHub schedules can be delayed or skipped. The issue links to the on-site list and the workflow; no team names from the feed are copied into issue Markdown.

If the build, deployment, confirmed backup, source-health check or overdue monitor fails, a separate least-privilege job opens or updates a public **Forecast refresh or backup needs attention** issue and links the run. An overdue result by itself does not fail the workflow. A later fully healthy run closes the refresh issue. GitHub email or mobile notifications depend on the owner's GitHub notification/watch settings; no independent email or SMS service is configured by default. A cancelled workflow, disabled schedule, GitHub/API outage, or failure of the issue job itself may prevent an issue being opened. The site can still warn about an aging ledger when someone visits, but this is **not independent uptime monitoring**.

### Telegram group updates (optional)

The daily refresh can post one message to a Telegram group so the day's pick and the latest scores arrive without opening the site. It runs as the `telegram` job in `pages.yml`, **only after the deploy and the ledger backup have both succeeded**, and only on the scheduled run or a manual dispatch — a routine push to `main` does not post.

The message contains the day's single (or an explicit "no pick today") with the price it needs to break even, the **ticket** — each selection with its date, the price to book it at, and the score once it settles — the ticket's **multiples** as one line each with the combined chance, the price to book them at, and how many of twelve they lose, up to six results from the last day, the running record and the all-time ticket tally. A fixture already scored on the ticket is not repeated in the results list. It is built from the same snapshot that was deployed and from the same `chooseDailyPick` function the site uses, so the group and the page cannot disagree. It is posted twice a day: in the morning with the pick and the slip, and in the evening once results have landed — the evening run stays silent unless the slip actually has a fixture that day, so a quiet day does not produce a duplicate message.

**Setup**

1. In Telegram, message [@BotFather](https://t.me/BotFather), send `/newbot`, and keep the token it returns.
2. Add the bot to your group. For a group that restricts posting, make it an admin with permission to send messages.
3. In the group, send `/start@YourBotName` (bots only receive commands and mentions in groups), then open `https://api.telegram.org/bot<TOKEN>/getUpdates` and read `chat.id` from the result — a group id keeps its minus sign and a supergroup id starts with `-100`. If `getUpdates` returns nothing, the bot has not received a message in that group yet.
4. In GitHub, add repository secrets `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` (Settings → Secrets and variables → Actions).
5. Run the workflow once with **Run workflow** to post a test message. It will then post with each scheduled refresh.

**What it will not do**

- Post before the site is live: the job depends on a successful deploy and backup.
- Fail anyone's build when it is not configured — without both secrets the step logs `Telegram is not configured` and exits successfully.
- Leak the token: it is passed only to the posting step, never written to the site, the bundle, the ledger or a log line. Failures report Telegram's description only.
- Carry your personal data: the group sees the public forecast and the ticket, never your saved picks, stakes or odds, which stay in your browser.
- Act as a backup. The Release backups remain the ledger copy of record, and anyone in the group can read the picks.

### Independent watchdog (optional)

The repository includes an **opt-in** watchdog. It is **not active just because this code is deployed**; the owner must set up both services and verify delivery. It has two separate checks, with two different secret ping URLs:

- **Published-ledger freshness:** a Cloudflare Worker independently reads the [public ledger](https://johnazani.github.io/Match_predictor/data/track-record.json) hourly at minute 43 UTC. It sends a Healthchecks.io success ping only if the ledger is reachable, has the valid published schema, has no suspicious future update time and is at most 36 hours old. A Healthchecks simple schedule of **1 hour with 2 hours' grace** alerts after about three hours without a healthy ping, including when the Worker itself stops. The Worker does not check football-source freshness, confirm backup success or verify the truth of scores.
- **Scheduled refresh:** after the first attempt of an actual `schedule` event, GitHub sends a separate success ping only if build, deployment, verified backup and the notification/overdue-monitor job all succeeded. Pushes, manual refreshes and reruns never send this ping, so they cannot hide a missed schedule. Configure this Healthchecks check for cron **`17 6 * * *`, timezone UTC, with 3 hours' grace**. A sufficiently delayed or failed run can therefore cause an alert even if it later recovers.

A freshness alert may arrive several hours after the ledger first goes stale; this is not immediate uptime monitoring. A very late scheduled event could also arrive after a later due time and make the schedule check look recovered; a rerun cannot. The checks depend on Cloudflare, Healthchecks.io and email delivery as well as the public Pages endpoint. They detect problems; they do not automatically rerun or repair GitHub Actions. If the external ping itself fails, the scheduled-heartbeat job fails visibly even though deployment and backup may already have succeeded. The website links to this guide but **cannot determine whether your private external checks are active**.

**Set up the checks** (requires your own Cloudflare and Healthchecks.io accounts):

1. Create two checks in Healthchecks.io with the settings above. Configure and verify an email notification integration for each. Use the default UUID-based `https://hc-ping.com/...` **success** URL for each check, not a `/start` or `/fail` URL, and keep both URLs private. Do not paste them into an issue, commit, log or chat. Optionally set each check's filtering rule to **Only POST**, but leave content filters off; these pings have no body. A paused or filtered check might acknowledge a ping without changing state, so confirm it is `Up`. The public ledger is read without a GitHub token; no match data is sent in the ping body.
2. In your GitHub repository, go to **Settings → Secrets and variables → Actions → New repository secret**. Add the schedule check's URL as `SCHEDULE_HEALTHCHECK_URL`. When it is absent, the optional heartbeat job explicitly says it is not configured and does not make an external request. If present but invalid or unreachable, the heartbeat job fails instead of pretending it succeeded.
3. From a local checkout with Node 22+, check that the Worker name `pitchside-ledger-watchdog` in `watchdog/wrangler.toml` is unused in your Cloudflare account. If it already exists, choose a unique name in that file first: deploying to an existing name can overwrite its Worker. Sign in using Wrangler's own browser flow, deploy the Worker, then add the freshness check's URL as a **Cloudflare Worker secret**. Enter the URL directly into Wrangler's prompt, not in chat or on the command line:

   ```sh
   npx wrangler@4.156.0 login
   npx wrangler@4.156.0 deploy --config watchdog/wrangler.toml
   npx wrangler@4.156.0 secret put FRESHNESS_HEALTHCHECK_URL --config watchdog/wrangler.toml
   ```

   The Worker has no HTTP handler; its configuration declares no custom routes and disables its `workers.dev` and Version URLs. It does not require a GitHub credential and reads the fixed Pages URL in `watchdog/ledger-health.js`. Change that URL if deploying a fork. Cron configuration changes can take time to propagate. The Worker logs fixed reason codes, not ping URLs or ledger contents. A bundling-only check without deployment is `npx wrangler@4.156.0 deploy --dry-run --config watchdog/wrangler.toml`.
4. **Arm and test both checks.** Healthchecks.io checks start as `New` and cannot detect a missed ping until they have received an initial success. Wait for the freshness check to turn `Up` after the Worker runs. The schedule check stays `New` until a successful scheduled run, unless you initialize it manually once. A one-time manual initialization is **not evidence of a successful scheduled run**; confirm that its next due time is 06:17 UTC. In a private local Bash shell, with shell tracing off, you can initialize it without putting the URL in command history:

   ```bash
   read -r -s -p 'Schedule check success URL (hidden): ' SCHEDULE_PING; printf '\n'
   if RESPONSE=$(printf 'url = "%s"\n' "$SCHEDULE_PING" | curl --config - --fail --silent --show-error --max-time 10 --proto '=https' --request POST) && [ "$RESPONSE" = 'OK' ]; then
     printf 'Ping accepted. Confirm the check is Up in Healthchecks.io.\n'
   else
     printf 'Ping not confirmed. Check the URL and dashboard.\n' >&2
   fi
   unset SCHEDULE_PING RESPONSE
   ```

   Check that notifications reach the intended inbox. Test expiry and recovery with a **disposable** check rather than falsifying the real schedule's history. Check Cloudflare logs and Actions job summaries if either check remains `New`; do not assume an alert is active until it is armed and delivery has been tested.

[Healthchecks.io pricing](https://healthchecks.io/pricing/) and [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/) can change. Free tiers may suffice for these two checks and one hourly Worker, depending on account usage; monitor quota and billing. The Worker validates the full ledger, which grows over time; exceeding a Worker CPU or memory limit stops its ping and can raise an alert even if the public ledger is valid. Do not commit `.dev.vars`, `.env` or `.wrangler` credentials.

### Backups and recovery

Pages remains the primary ledger: each build restores the last public copy and fails closed if it is missing or invalid. The existing `forecast-ledger` Actions artifact is kept for 90 days, but it is created **before** deployment and is not, by itself, proof of publication.

After a successful deployment, the backup job downloads that build artifact and waits until the exact bytes are observable on the public Pages URL. Only then does it upload a copy to the public, machine-managed [`forecast-ledger-backups` GitHub Release](https://github.com/johnAzani/Match_predictor/releases/tag/forecast-ledger-backups), download it again and verify its SHA-256 checksum and ledger schema. The tag is a storage location, not a code release or independent timestamp. After the new upload is verified, rotation keeps the 10 newest copies plus the newest on each of the latest 30 backup days, 24 months and 5 years; only matching assets uploaded by `github-actions[bot]` are removed. The Release and its files are public, remain on GitHub and can be changed or deleted by repository administrators. Download **history** from the site and save an independent copy elsewhere if stronger protection is needed.

Before a normal deployment the workflow compares the restored public ledger with the latest checksum-verified Release backup and refuses to proceed if recorded forecasts, frozen inputs or earlier publication verifications disappeared or changed. It also checks continuity between the restored and newly generated ledgers. Once the site indicates that backups are enabled, a missing, unreadable or corrupt managed backup fails the build rather than silently starting over. On the first deployment of this feature the old site has no backup marker; the new Release is created after that deployment. If the first backup job fails, fix the reported permission or network problem and rerun its failed job in GitHub Actions before expecting later builds to proceed.

To check a downloaded Release asset without publishing anything, keep its original filename and run `npm run verify-backup -- /path/to/forecast-ledger-...json`. This verifies the filename's checksum, timestamp and schema, **not independent proof of publication**. Consult the associated successful deployment and backup job as well; a failed pre-deployment artifact is not proof that its forecasts were public.

For deliberate recovery, first inspect the latest public ledger, the successful deployment history, available 90-day artifacts and independent copies. Forecasts newer than the most recent Release backup may be permanently lost and must never be reconstructed as genuine predictions. Then, in Actions, select **Recover forecast history (manual)** on `main` and type `RESTORE LATEST VERIFIED BACKUP`. The workflow uses only the latest bot-created managed Release asset after checksum/schema verification; it refuses network/5xx errors, an already-current backup and overwriting a newer valid public ledger. It restores the saved ledger byte-for-byte without generating predictions, builds a fresh fixture snapshot separately, and checks that the exact ledger can be observed on Pages after deployment. The next normal Pages run continues from that ledger. Recovery requires Actions/Pages permissions, a reachable community feed and the existing `github-pages` environment approval rules. It cannot prove that a missing or corrupt public ledger had no newer, unbacked forecasts; the explicit confirmation accepts that risk.

The Release backup job needs `contents: write`, and the isolated alert job needs `issues: write` through `GITHUB_TOKEN`; repository or organization policy may deny these permissions. Failure is visible in Actions and on the site's run-status panel when GitHub's API is reachable. No personal access token is stored in the site or required by the workflows.

## Usage rights and deployment

The open-matchday compilation permits informational, non-commercial use with attribution and says that upstream provider rights also apply. Its disclaimer states that its data is not betting advice or a prediction product and asks users to check providers' terms and seek permission for uses beyond personal consumption, including apps and redistribution. The [league index](https://github.com/oladeeayo/open-matchday/blob/master/LEAGUE_INDEX.md) lists FixtureDownload among the sources for all four leagues. [FixtureDownload's terms](https://fixturedownload.com/terms) restrict republishing and transmitting its materials to another website without express written permission. The compilation does not establish that this project has that permission or resolve which rights apply to each row. This concern may also affect the already-deployed site and its public history. Attribution and public availability are not a substitute for permission.

The daily panel is an informational display and calculator, not a bookmaker, but its betting-related context does **not** establish permission to publish or redistribute the underlying data. Check the [compilation disclaimer and each provider's terms](https://github.com/oladeeayo/open-matchday/blob/master/DISCLAIMER.md) and obtain any necessary rights before publication or further distribution. A commercial product or real-time service needs an appropriately licensed football-data provider, reliable time-zone-aware kick-offs, an operational cache, and further model evaluation/calibration.

### Replacement-source research — not integrated

[5DollarFootballAPI](https://5dollarfootballapi.com/) is the intended replacement, **checked against the real API but not yet integrated**. Its [terms](https://5dollarfootballapi.com/terms) expressly allow data in websites, models and public displays and caching; free public products must link the credit “Football data by 5DollarFootballAPI”. The terms prohibit redistributing raw responses as a competing data feed, so whether this site's public JSON snapshots and ledger backups qualify should be confirmed with the provider. The provider disclaims accuracy and suitability for betting.

On 5 November 2026 the read-only preflight passed with a real free-plan key: 7 requests over an 85-day history and 14-day future window returned 90 finished / 10 scheduled / 1 unknown (Premier League), 110 / 10 / 6 (La Liga), 72 / 9 / 0 (Bundesliga) and 100 / 10 / 0 (Serie A). That confirms authenticated access, the four documented league IDs, UTC kick-off fields, `finished` plus `status_code: full` settlement, pagination and the documented response shapes. It does **not** confirm result accuracy, update frequency, that old forecasts can be matched to new team names, or permission to publish. The key stays in the Actions secret and is never written to the site, the ledger or the browser.

The advertised [free plan](https://5dollarfootballapi.com/pricing) requires an account and covers the existing four leagues, with 60 requests/hour (at most 20/minute) and the most recent three months of results. It does **not** cover Europa League; the provider lists that competition on its $5/month Pro tier. A paid plan would require a separate decision and would not by itself add Europa to this model. Do not paste an API key into chat, source code or a browser build; a future integration must read it only as a server-side GitHub Actions secret.

The `.github/workflows/provider-preflight.yml` is an **opt-in, read-only check**, not an integration or a deployment. The owner saved its free-plan key as the repository's Actions secret `FIVE_DOLLAR_API_KEY`; the Copilot “Agents” secret store looks similar but is not readable by workflows. Adding the `run-provider-preflight` label to a pull request from this same repository runs the check against the four leagues. It makes at most 12 requests per run, refuses redirects and incomplete or malformed pages, reports aggregate counts only (as a workflow annotation, because public-repository logs need a signed-in session), and does not save raw data or change the site or ledger. A passing check does not prove the results are accurate or fresh, that old forecasts can be matched safely, or that publication is permitted. The live site and the Pages workflow do not use this key.

Switching future fixtures would not settle the rights question for old source-derived forecasts already in the public ledger and Release backups. The live-prediction model only needs each team's last ten results, so a three-month window is enough for new forecasts; the historical backtest stays on the CC0 openfootball files and does not depend on the new provider. Those records must not be silently dropped or rewritten. The current tracker intentionally refuses a feed whose source name is not `open-matchday`: this guard is not a licence check, but prevents a simple source substitution from silently changing the historical record. A real migration must explicitly handle changed team and fixture identities, review ambiguous or unmatched pending forecasts, preserve frozen predictions and publication checks, and avoid treating results outside a provider's rolling history window as retracted. It must also replace the Pages browser fallback, preserve backup/restore continuity, and verify the new provider's actual data and permissions before deployment.

### Migration preparation

`server/providers/five-dollar.js` is a read-only adapter, tested offline against synthetic provider payloads. It is designed to keep one identity space so the ledger survives a source change:

- league ids stay this site's ids, never the provider's numeric ones;
- season labels reuse the shared `seasonFor` helper, so `matchId(season, league, home, away)` is unchanged;
- provider club names resolve through `server/providers/team-aliases.js` onto the frozen roster in `server/providers/community-teams.js`, which holds the exact community spellings already baked into published forecasts.

Resolution fails closed: an unmapped club is dropped and reported, never matched by similarity, and an alias pointing outside the roster resolves to nothing. Only `finished` rows with `status_code: full` become results; `in_play`, `unknown` and stale `scheduled` rows become neither results nor fixtures. Kick-offs convert from UTC to the fixed UTC+1 the site displays.

`scripts/migration-report.js`, or the label-triggered `provider-migration-report.yml`, compares the *published* ledger with what the replacement provider would supply and posts four numbers: forecasts the new source would resolve, forecasts stranded past kick-off with no result, scored forecasts it confirms or contradicts, and new forecasts it would add. A contradicting score is a hard blocker, because publishing it would rewrite an already-scored result; a scored forecast missing from the provider's rolling window is reported separately and is not treated as a retraction.

The adapter is wired in **behind an opt-in flag**: `createDataService({ provider })` reads it when the static feed is built with `MATCHDAY_SOURCE=five-dollar` and `FIVE_DOLLAR_API_KEY`; without the flag the community loader runs exactly as before. `npm run audit:teams`, or the label-triggered `provider-audit.yml`, reports per competition how many results and fixtures it would produce, how many clubs it saw, and the exact provider names it could not map — no scores, odds or raw rows. A clean audit only proves name mapping.

The ledger accepts exactly one source. `server/ledger-source.js` holds `APPROVED_FEED_SOURCE`, and `updateTracker` rejects any other source name — including a known one — with "requires an explicit history migration". **On 5 November 2026 it was switched from `open-matchday` to `five-dollar-football`** after the dry run confirmed all 39 previously scored forecasts agree, none were stranded, and every provider club mapped onto the frozen roster. Existing records were not rewritten: they keep their original identities, predictions and results.

The snapshot build follows the approved source automatically, so a build cannot record forecasts from a provider the ledger is not approved for. It needs `FIVE_DOLLAR_API_KEY`, supplied only to the step that fetches data. Without the key the build fails closed instead of quietly using another source; `MATCHDAY_SOURCE=community` exists only to reproduce the previous feed locally. Freshness also fails closed: a provider snapshot with no upcoming fixture in any covered competition is published as stale rather than fresh. The site shows the linked credit "Football data by 5DollarFootballAPI" whenever that feed is in use.

## Assets

- Club crests are included for illustrative identification, sourced from the [football-logos collection](https://github.com/JoseArroyave/football-logos). Club names and marks belong to their respective owners; check rights before commercial use.
- The stadium hero image was generated for this project.
- Icons use [Lucide](https://lucide.dev/); fonts are Manrope and Barlow Condensed via Fontsource.
