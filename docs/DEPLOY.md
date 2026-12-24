# Deploying ReCut to Vercel

Written by F1 (Operator Crew), 8 December 2026 ET. Vercel's documentation was read through the documentation search tool (vercel.com/docs, "vercel.json", "vercel-ignore", "git-configuration"); nothing here was run on Vercel.

**State on 2026-12-10 19:24 EST (00:24 UTC): deployed.** The owner created the Vercel project `recut` on 10 December; `main` deploys to production and every push to `preview` gets a preview deployment (read with the Vercel tools: both READY). Nobody has opened either deployment from a session, so the list at the end of what only Vercel can show is still unchecked. The rest of this paragraph is the state before that. **State on 10 December 2026 (earlier): nothing was deployed.** The owner's Vercel account has one team and no project for this repository. The coordinator's attempt on 8 December to create one linked to the repository was refused (403) and no other route was tried. To start: in Vercel, Add New, Project, import this repository, framework preset "Other", production branch `main`. Until then every statement below is a plan, read against `vercel.json` and `.vercelignore`, and not something that has happened. K4 (Studio Crew) read this file against those two files on 10 December and corrected the points marked below.

## What gets deployed

A static site, no build step. The repository root is the site root.

- `index.html` (root): a page that sends a visitor to the app and links the five instrument pages.
- `machines/`: the machines page, at `/machines/` (`vercel.json` sends `/machines` there): the five instruments, one at a time.
- `app/` : the app (`app/index.html`), its `engine/`, `ui/`, `analysis/`, and the five instrument pages `app/solo/303.html`, `d.html`, `106.html`, `808.html`, `909.html`.
- `app/assets/`: the logo files (`brand/`), `manifest.json` and the Rob Roy TR-909 sample set (`tr909-robroy/`, 160 WAV files and its text file, about 5 MB with the rest of `assets`). Vercel serves them under the header rules below.
- `THIRD_PARTY.md`, `LICENSE`, `app/package.json`: the Settings page of the app reads `../THIRD_PARTY.md` and `package.json`.
- `hosted/separate.json`: the answer the hosted site gives to the app's question "is there a separator?" (see "Not on the hosted site").

`.vercelignore` keeps out: `docs/`, `tools/`, `local/`, `.claude/`, `.github/`, the working notes at the root (`memory.md`, `ROADMAP.md`, `HISTORY.md`, `RESEARCH.md`, `prd.md`, `CLAUDE.md`, `README.md`; the earlier notes are in `docs/archive/`, which `/docs` covers), the archived studio, `app/node_modules`, `app/dist`, `app/shell`, `app/build`, the electron-builder files and `app/README.md`, `app/CONTRACT.md`. The archived studio is left out because it is frozen, superseded by the app, linked from nowhere, and a path with spaces is one more thing to keep working; to publish it, delete its line from `.vercelignore` (it needs no other change).

## Vercel project settings (set once, in the dashboard or by the coordinator's tool)

- Framework preset: Other. `vercel.json` also sets `framework`, `buildCommand` and `installCommand` to `null` and `outputDirectory` to `.`, so no build runs and no `npm install` runs (there is no package.json at the root).
- Production branch: `main`. Every push to `main` becomes a production deployment.
- Every other branch, `preview` included, gets a preview deployment with its own URL; `preview` also has a stable branch URL (Vercel's branch alias, `<project>-git-preview-<team>.vercel.app`; the exact name is shown in the dashboard). Nothing in the repository has to say so: Vercel treats whatever is not the production branch as preview.
- The owner's rule, "production for the latest, preview for what is not fully working": merge or fast-forward `preview` into `main` only when the work is checked; push unfinished work to `preview`.
- Preview deployments are protected by Vercel Authentication by default (the visitor must be logged in to the team); the owner decides in Project Settings whether to leave it on. (From Vercel's general behaviour; not verified for this account.)

## What `vercel.json` does and why

- `redirects`: `/app` goes to `/app/`, because the app's scripts and styles are relative paths (`engine/core.js`); loaded from `/app` they would be requested from the site root and fail. The instrument pages keep their `.html` names for the same reason (`../ui/panels.css`), so `cleanUrls` and `trailingSlash` are not used: `cleanUrls` would serve `/app/solo/303` and break nothing today, but `trailingSlash: true` would turn it into `/app/solo/303/` and break the `../` paths, so both are left at Vercel's defaults.
- `rewrites`: `/api/separate` is answered with `hosted/separate.json` (`available: false`, with the reason). Without it the app's probe would get a 404, which the browser logs as a console error on every import. The local server `tools/serve.js` answers that path with the real separator; here nothing does.
- `headers`:
  - Cache-Control `public, max-age=0, must-revalidate` for everything except the sample folder. The site's files change in place under the same names (no hashed file names), so the browser must ask each time; Vercel's CDN answers with a validator, so unchanged files cost a short round trip, not a download.
  - Cache-Control `public, max-age=86400` for `app/assets/tr909-robroy/`: the set is published whole and unmodified, 160 files fetched on the 909's first use. One day of staleness if a file were ever replaced.
  - `Content-Type: audio/wav` for `.wav` and `.WAV` (the set's files are upper case; Vercel is case-sensitive, and an explicit type does not depend on how it guesses from the extension), `text/plain` for `.TXT` and `.md`.
  - `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin`.
- No cross-origin isolation headers (COOP and COEP). `tools/serve.js` sends them but nothing in `app/` uses `SharedArrayBuffer` or `crossOriginIsolated` (searched), and the full test below passed identically with and without them. Leaving them out keeps the site free of a rule that would break any later cross-origin font, image or embed. If a future feature needs them, add one `/(.*)` rule with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`.

## Not on the hosted site

- Stem separation (HT-Demucs through Python). The Import dialog says so: "Separation on this computer is not set up: this is the hosted site, which has neither the desktop app nor the local server that runs the separator..." and offers "Pick stem files" (stems made elsewhere) and "Skip: analyse the mix". Placing a file on the timeline works.
- The desktop shell (Electron): native file access, project folders, the ROM import (`RecutShell`). The shell, its build output and `docs/BUILD.md`'s installers are a separate matter and not part of this site.
- The owner's TR-909 ROM images (never in the repository) and anything under `local/`.
- The research documents, plans and tools.

## Rolling back

Vercel keeps every deployment. Either (a) in the dashboard, Deployments, pick the last good production deployment, Promote to Production (or Instant Rollback); or (b) `git revert` the bad commit on `main` and push, which deploys the reverted tree. The coordinator's tools include a rollback request (`request_rollback`) and `request_promote`; the exact call is the coordinator's. A preview is rolled back by pushing a fix to `preview`; old preview URLs stay reachable as long as Vercel keeps them.

## What was verified here, and what only Vercel can show

Verified on this machine (headless Chromium through Playwright, against a stand-in server that reads `vercel.json` and `.vercelignore` and applies their redirects, rewrites, headers and ignored paths; the scripts are in the F1 scratch folder, not in the repository):

- Ignored paths answer 404: `/docs/...`, `/tools/serve.js`, `/local/...`, `/memory.md`, `/CLAUDE.md`, `/app/shell/main.js`, `/app/node_modules/...`, the archived studio. Kept paths answer 200: `/`, `/app/`, all five instrument pages, `/THIRD_PARTY.md`, `/app/package.json`, the sample files, `/api/separate` (the hosted answer).
- Headers as written: WAV served as `audio/wav`, `.TXT` and `.md` as plain text, the cache rules above.
- Root page, app and the five instrument pages, at 1280x800 and 390x844: no console errors, no failed requests, no HTTP status of 400 or more. After the start click and Play, an analyser on the output measured a peak of 0.47 to 0.53 (full scale 1) on the app and on each instrument page. The 909 page fetched 152 of the 160 WAV files, all 200. At phone size the root page and the instrument pages have no horizontal overflow; the app page overflowed by 336 px (its toolbar). That measurement predates the Operator Crew's fix, after which the coordinator measured the app at 390 px wide at the iPhone 13 profile; the hosted copy has not been measured again.
- The same run with COOP and COEP added gave the same result.
- Import dialog in the app: after choosing a 4 s WAV, it shows the hosted-site reason above, "Use these stems" disabled until stems are added, and "Skip: analyse the mix" placed the file as an audio track with no error.

Can only be verified on Vercel itself (not run): that the deployment builds with no build step and no install; that `framework: null` and `outputDirectory: "."` are accepted; how Vercel resolves two header rules that match one path (the rules here avoid overlap for `Cache-Control`; `X-Content-Type-Options` and the type rules add different keys); that the negative lookahead in the first header rule's `source` matches as intended; that `/app` redirects and `/app/` serves `app/index.html` without a further redirect; that the `/api/separate` rewrite fires with no file at that path; that a `.WAV` extension gets `audio/wav`; the byte limits and file counts of the upload; preview protection and the branch URL; real network timings and caching behaviour of the CDN. Nobody has listened to anything on the hosted site either: the peak figures show that sound reaches the output, not what it sounds like.
