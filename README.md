# Mercedes Fish Port DES

[Live demo](https://mercedesbulungan.vercel.app/) · [Public GitHub repository](https://github.com/jcbernardino/mercedes-fish-port-des)

Browser implementation of **Discrete-Event Simulation Model for Analyzing Congestion in Fish Catch Unloading and Buyer Transaction Processes at Mercedes Fish Port, Camarines Norte** by Kyle Brendan I. Era, Jay Clifford Bernardino, and Russel Dan E. Garfin, University of Camarines Norte.

## Run locally

Double-click `index.html`. For the Web Worker and first-party consent cookie, start a local server from this directory with `npx serve .` and open its printed URL. The site uses plain HTML, CSS and JavaScript. The local-file version processes replications in asynchronous chunks and keeps consent in memory when the browser blocks cookies.

## How the model measures a port day

- **Sections II-A and II-C** use an event heap, independent seeded streams for arrivals and services, and two FCFS queues. A boat releases its catch only at UnloadEnd. In Remain mode, the boat holds the unloading berth until sale. A closed or removed station finishes existing work before stopping, and changes to service distributions apply to future starts.
- **Sections II-B and II-E** provide Erlang-C and an unloading-only M/M/c verification with warm-up, along with the observed arrival rate, average boat occupancy and average completed unloading-system sojourn for Little’s Law.
- **Section II-D** integrates queue and busy server counts over event intervals. W̄q and buyer wait average entities that started the respective service in the measured window. W̄, throughput, and the stacked breakdown use catches sold by the horizon. Unsold catches are counted in unfinished jobs. Raw CSV also reports physical vessels at the horizon. Missing observations remain blank in CSV and display as an em dash. Intervals use independent replication means and two-sided Student-t critical values.
- **Section II-F** tests the four paper presets. Each replication index uses the same arrival seed across scenarios to support paired comparison, with distinct seeds across replication indices. Batch runs use the selected horizon, replication count and base seed with the four preset configurations. Paper mode restores the preset 12-hour window and 30 replications.
- The paper specifies the Lognormal form and Scenario 3’s higher buyer-time variance, but gives no coefficient values or original random seeds. This app uses the requested CV of 0.50 for baseline service times and an assumed 0.75 for oversupply buyer service. Runs start empty. Published Table III remains available as a reference. New estimates can differ materially, especially buyer wait and catch turnaround.

## Publish to GitHub and Vercel

1. Confirm the repository root contains `index.html`, `vercel.json`, and this README. Run the local verification checklist below.
2. Create a public GitHub repository called `mercedes-fish-port-des`. From this project directory:

   ```sh
   git init
   git add .
   git commit -m "Initial commit: Mercedes Fish Port DES simulation"
   git branch -M main
   gh auth login
   gh repo create mercedes-fish-port-des --public --source=. --remote=origin --push
   ```

   If this folder already has its initial commit, start at `gh auth login`. With plain Git, create an empty repository in the GitHub browser and run `git remote add origin <REPOSITORY_URL>` and `git push -u origin main`. Without Git, use **Uploading an existing file** on the empty repository page and upload the project files directly to the root.

3. Sign in to Vercel with GitHub. Choose **Add New → Project** and import the repository. Choose **Other** as the Framework Preset, leave Build Command empty and use **.** as Output Directory. Select **Deploy**. The CLI alternative is `npm i -g vercel`, `vercel login`, `vercel`, then `vercel --prod`.
4. Set the footer link to the real GitHub repository and change its hosting label to **Deployed on Vercel**. Add the real **Live Demo** and **Repository** links near the top of this README. Commit with `git commit -am "Add live demo and repo links"` and push to redeploy.
5. For a custom domain, open **Project → Settings → Domains**, add your domain, and follow Vercel’s DNS instructions.

### Daily update workflow

```sh
git add .
git commit -m "Describe your change"
git push
```

The current production site uses Vercel Drop. To update it, upload the static files and choose **Deploy to an existing project instead → mercedes-fish-port-des**. With a Git connection, Vercel can deploy pushes to main and create pull request previews.

### Troubleshooting

- **404 on refresh.** Confirm the project serves the repository root and that case-sensitive paths match the files. On Vercel, `cleanUrls` serves policy pages at extensionless URLs.
- **Stale files.** Confirm the latest commit is deployed, then reload. HTML, CSS and JavaScript are revalidated. If changing the favicon, update its URL since it is cached as immutable.
- **Blocked fonts or worker.** Check the browser console and the response’s CSP headers. System fonts and asynchronous browser batches are available as fallbacks. Serve the site over HTTP(S) to test the worker.
- **Empty results.** A very short horizon may produce no arrivals or completed sales. The time integrals and throughput remain defined for a positive horizon. Sample means without observations remain blank.
- **Git push rejected.** Check the exact error. A missing remote needs the origin URL, an authentication error needs GitHub sign-in, and a non-fast-forward rejection needs inspection of the remote history before merging.

## Cookies and privacy

The site has one first-party cookie, `cookie_consent`, for the Necessary, Statistics and Marketing preferences. It expires after 180 days, uses `SameSite=Lax` and `Path=/`, and sets `Secure` over HTTPS. On file origins or where cookies are blocked, consent applies in memory for the current page load. The consent dialog delays the guided tour until a choice has been made.

Optional integrations are absent by default. To add analytics, initialize it inside `enableStatistics()` in `script.js`, guard the initialization against duplicates, and stop the integration on withdrawal in `disableStatistics()`. List any first-party integration cookie names in `integrationCookies.statistics` with matching deletion path and domain. Use the same pattern for marketing. If adding Vercel Web Analytics or another integration, update only the relevant CSP directives in `vercel.json` and verify that no optional requests occur before opt-in or after withdrawal. `getConsent()` and `onConsentChange(callback)` expose the current preference and an unsubscribe function. Google Fonts can be self-hosted by shipping licensed font files and replacing the CSS import with local `@font-face` rules.

## Verification checklist

- Compare the six event types, linked streams, and FCFS order against Section II-A using Next event and the trace.
- Compare the baseline and three presets against Tables I–II and Section II-F. Try Remain mode and close a berth while occupied.
- Run Replications and compare the printed Table III figures against the new estimates. Download both CSV exports and check the estimate, variance, standard error, and CI columns.
- Run the M/M/c benchmark and examine all three checks plus Little’s Law. Compare equations (1)–(13) and the Erlang-C calculator with the PDF.
- Confirm the live map, PNG export, trace CSV, theme, guided tour, worker or fallback, and phone layout. Repeat on the deployed domain and check console, fonts and response headers.
- In a fresh browser session, verify the banner appears. Test Accept all, Reject all, saving Preferences, reopening from the footer and floating icon, and reloading over HTTP(S) to confirm the choice persists.
