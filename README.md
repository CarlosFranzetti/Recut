<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="app/assets/brand/recut-logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="app/assets/brand/recut-logo-light.svg">
    <img src="app/assets/brand/recut-logo-light.svg" alt="ReCut" width="320">
  </picture>
</p>

# ReCut

**[Play the machines in your browser](https://recut-ruddy.vercel.app/machines/)**: the RC-303, RC-D, RC-106, RC-808 and RC-909 on one page, nothing to install.
**[Open the app](https://recut-ruddy.vercel.app/app/)**: the full program.

ReCut is a remix program that takes a record apart and builds it again with its own instruments. You give it a song:
it separates the song into stems, reads the tempo and the first downbeat, and puts the stems on a timeline beside its
own drum machines, synths and sampler, where you edit, mix and export. It runs in a web browser and as an Electron
desktop app, in plain JavaScript with no build step, and it is written for the owner and a few friends, not for sale.

The code is in `app/`. The instruments are the RC machines: RC-303, RC-D, RC-106, RC-808 and RC-909. Projects and
presets saved under the app's earlier name still open; new files are written as `<name>.recut.json`.

![The System Editor playing the intro: section ruler, track rows, the kick's device chain](docs/screenshots/app-system-editor.png)

## State of the sound

Every statement about sound in this repository is a measurement made by a program, or it is marked as unverified.
Nobody has listened to the instruments in a considered way, and no instrument has been compared with a real unit, by ear
or with a recording. The checks below compare numbers (schedules, levels, pitches, tables from service manuals), not
sounds.

## What works today

Version 0.2.0 (`app/package.json`). Each line names the file that implements it.

- **Arrangement and editing.** Four views of one song: System Editor, Step View, Mixer and Sections (`app/ui/system-editor.js`, `step-view.js`, `mixer-view.js`, `clip-view.js`). Floating device windows, undo per gesture, a New button (a kick and a bass), save and open as `<name>.recut.json`, and project folders that hold the audio beside the document (`app/engine/songdoc.js`, `host.js`, `project.js`).
- **Import.** A song is read for its tempo and first downbeat, split into stems (drums, bass, other, vocals) plus a residual lane, and placed as audio tracks. A reference lane with A/B and a level match sits above them (`app/engine/importer.js`, `app/ui/import-view.js`). An analysis report guesses what made each part. See "Import a track and separate stems" below.
- **Export.** WAV of the mix, one file per track or chosen tracks; the whole song, one section or a bar range; 16, 24 or 32-bit float; any sample rate (`app/ui/export-dialog.js`).
- **Audio tracks and a sampler.** Audio clips on the grid, not time-stretched (`app/engine/audiotrack.js`). A sampler with single buffers and multi-sample programs, round robin, loops, choke groups, SFZ import and export, and automatic mapping from file names (`app/engine/synths.js`, `programs.js`).
- **Instruments.** Five hardware-style instruments, each with a panel (`app/ui/panels.js`) and a page of its own (`app/solo/`). See "The instruments".
- **Presets and patterns.** Factory and user patches, kits and patterns for every instrument, saved, loaded and copied as text (`app/engine/presets.js`).
- **Settings.** Four tabs: Audio (output device, sample rate, latency, a test tone, export defaults), Appearance (seven themes, interface and number fonts, text size), View, About (`app/ui/settings.js`, `app/ui/appearance.js`).
- **Desktop shell.** Native dialogs, project folders and stem separation through Electron (`app/shell/`). Run on Linux only.

Not working or not done: clips are not time-stretched, so a clip whose tempo differs from the song's drifts against the
grid; the pages of the 303, D and 106 were reported to go silent after a few seconds where the 909 page does not, and
that is being investigated (`docs/research/2026-12-10-studio-crew/BRIEF.md`); the app's toolbar folds below 760 px but
the app has not been checked on a real phone; nothing has been run on macOS or Windows. What comes next
is in [`ROADMAP.md`](ROADMAP.md); what has been done, by date, is in [`HISTORY.md`](HISTORY.md).

## Run it

You need **Git** and **Node.js** (the steps were run on Node 22). Nothing else is installed for the browser version.

**On the web, locally.**

```bash
git clone -b main https://github.com/CarlosFranzetti/Recut.git
cd Recut
node tools/serve.js
```

`main` is the repository's default branch (read from GitHub on 10 December 2026), so `-b main` only makes it explicit. Open <http://localhost:8000/app/> in
Chrome or Edge (only Chromium has been tested). Click **Start audio** (browsers make sound only after a click), then
**Play**. Click a section name in the ruler to jump. If port 8000 is taken, run `node tools/serve.js 8080`. Stop with
Ctrl+C.

In the System Editor press **+ track** to add an RC-808 or RC-909 kit (the 909 also as "sampled"), "Bass line synth
(RC-303)", "Mono synth (RC-D)", "Poly synth (RC-106)" or a sampler track. Double-click a track's device to open its
panel in a window. Space plays and pauses; Tab switches within a pair of views; Ctrl or Cmd with 1 to 4 picks a view;
Ctrl or Cmd with Z undoes; Ctrl or Cmd with comma opens Settings.

**As a desktop app.**

```bash
cd app
npm install     # downloads Electron, once
npm start
```

**The machines page**, <http://localhost:8000/machines/> on the same server and
[online](https://recut-ruddy.vercel.app/machines/), puts the five instruments behind one bar: pick one and it fills the
window. Each runs by itself with its own sequencer, on Web Audio; there is no timeline and no mixer, and one plays at a
time.

![The machines page with the RC-909 in front and Main FX open](docs/screenshots/machines.png)

- **Main FX**, at the foot of the window: a compressor, a delay and a reverb. Switch each on or off, move it earlier or
  later in the chain with the arrows, fold it to its title, or close the whole strip to one line.
- **Double-click or double-tap** a knob or a slider to put it back to its default.
- **Save** keeps a machine (every pattern, its sound, the tempo and the Main FX) in your browser. **Export** downloads the
  same as a file, `<name>.rc-909.recut.json`, and **Import** loads one, or drop the file on the page. What you were doing
  also comes back at your next visit; **Manage** deletes saves and has **Start over**.

**The instrument pages** run from the same server and each plays on its own, on a computer or a phone. Tap the page once
to start the sound:
<http://localhost:8000/app/solo/303.html>, `d.html`, `106.html`, `808.html` and `909.html` in the same folder.

| | |
|---|---|
| ![RC-303 page](docs/screenshots/solo-303-desktop.png) | ![RC-D page](docs/screenshots/solo-d-desktop.png) |
| ![RC-106 page](docs/screenshots/solo-106-desktop.png) | ![RC-808 page](docs/screenshots/solo-808-desktop.png) |

![RC-909 page](docs/screenshots/solo-909-desktop.png)

## Import a track and separate stems

**Import…** takes an audio file (WAV, mp3, m4a, flac and the like):

1. Press **Import…** and pick a song.
2. Choose **Separate into stems** (a few minutes) or **Analyse the mix** to place the file as one track. If you already have stems, drop them in instead.
3. The app reads the tempo and the first downbeat, makes one section as long as the song, and adds a track per stem (`stem_drums`, `stem_bass`, `stem_other`, `stem_vocals`) plus `residual`, whatever the separator left out, so that the tracks together add up to the file. The song itself stays on a **reference lane**; **Ref** switches between the original and the tracks, and **Match** sets the two to the same loudness.
4. The master effects start switched off in an imported project, so the stems sound as they are.

The analysis also writes a **Report**: whether a part looks like a synth or a sample, mono or poly, an 808 or a 909, and
which of the app's instruments it suggests. These are first guesses with confidence levels, tested only on the app's own
renders. No instrument track is built from them unless you tick the box in the import dialog. A second box
matches each built track's level to its stem; it is off unless ticked, because it renders the whole song once.

**Separation needs a one-time set-up on your computer** (it runs there, not on a server). From the repository folder:

```bash
tools/setup-separation.sh
```

This makes a Python environment in `~/.recut/venv` and installs the separator (HT-Demucs) and what it needs: 1 to 3 GB of
downloads. It needs Python 3.9 or newer. Then start the app with `node tools/serve.js`: the terminal prints "Stem
separation: ready" and the import dialog offers **Separate into stems**. Without the set-up the dialog says what is
missing and still lets you place the mix or drop stems you made elsewhere. The script has been run on Linux only; nobody
has run it on a Mac. The desktop app uses the same separator through its own bridge. A hosted copy of the app has no
separator.

Limits: audio before the first downbeat is not placed; clips are not time-stretched; a song whose tempo changes gets one
tempo; the stems are as good as the separator, which was scored only on the app's own synthetic material. One full
import through the real dialog, seen on screen to the end, is still to be done.

| | |
|---|---|
| ![The reference lane and A/B](docs/screenshots/app-ab.png) | ![The analysis report](docs/screenshots/app-import-report.png) |

## The instruments

| Instrument | Modelled on | One honest line |
|---|---|---|
| RC-303 | the TB-303 | An AudioWorklet synth whose voice is ported from Open303, with a second filter tier ("circuit", a port of JC303's diode ladder) behind a panel switch; the default tier is the older one. Panel and sequencer follow the owner's manual's operations, with 8 of its 64 pattern slots. Compared with a circuit simulation, never with a real unit. |
| RC-D | the Minimoog Model D | An AudioWorklet mono synth with three oscillators, a ladder filter and a LOW or LAST note-priority switch. Its knob laws follow CA-72, a modern recreation, not an original unit; the service manual could not be read. |
| RC-106 | the Juno-106 | An AudioWorklet poly synth with six voices and a bucket-brigade chorus. Several envelope, LFO and chorus figures come from Juno-60 measurements, not from the 106; whether they are right for the 106 is unresolved. |
| RC-808 | the TR-808 | Sixteen synthesized voices, scored against the service notes' tables as part of 27 drum voices (`app/engine/drums.js`). |
| RC-909 | the TR-909 | Eleven synthesized voices, and the same voices played from recordings of a real 909 (the Rob Roy set) or, for the hats and cymbals, from images of its sample chips. Scored against the service notes' tables. |

Together the drum voices pass 100 and fail 3 rows of `node tools/drums-score.js` (the three are 909 rows); that is the
baseline and the command exits 1 while any row fails.

The 909 panel has a switch at the top: **SYNTH** (always available), **SAMPLE** (the Rob Roy set in
`app/assets/tr909-robroy/`, where each knob picks the nearest recorded setting) and **ROM** (the hats, crash and ride
from the three chip images, which are not in this repository; **LOAD ROM…** opens a file picker and each file is checked
by checksum and read inside the page, never uploaded). Each switch is one step of undo. Against the Rob Roy recordings the
ROM hats measure about 0.4 octave darker. A kit and pattern menu does nothing on a sampled 909 kit yet.

Panels carry the ReCut logo and the model name (RC-303, RC-808, RC-909, RC-D, RC-106), never another maker's logo. Patterns and presets are original.

![A sampled 909 kit in the app, its panel open](docs/screenshots/app-909-sampled.png)

## Checks

`tools/run-checks.sh` runs every check and prints one line each (exit code, name, last line); `--fast` leaves out the
ones that start headless Chromium. Set `RECUT_PYTHON=~/.recut/venv/bin/python` (a Python with numpy and scipy) for
the separation check. Run checks directly and read the exit code: a pipe into `tail` hides it. `tools/fit-check.js` is
unfinished and needs about 4 GB: do not run it.

Counts from the coordinator's run of the whole suite on 10 December 2026 (evening), on a quiet copy of the tree, all
exit 0; where a check has grown since, its row has the newer count:

| Check | Count | Check | Count |
|---|---|---|---|
| `app/engine/selfcheck.js` | 565 | `tools/browser-check.js` | 56 |
| `analysis-check` | 26 | `classics-check` | 198 |
| `drums-check` | 382 | `export-check` | 66 |
| `faces-check` | 2706 | `fx-check` | 175 |
| `import-view-check` | 137 | `importer-check` | 50 |
| `info-check` | 266 | `pages-audio-check` | 39 |
| `panels-check` | 275 | `presets-check` | 1909 |
| `processors-check` | 92 | `sampled909-check` | 116 |
| `separate-check` | 25 | `shell-files-check` | 227 |
| `shell-separate-check` | 97 | `site-check` | 132 |
| `solo-check` | 245 | `step-view-check` | 102 |
| `synths-check` | 169 | `system-editor-check` | 145 |
| `themes-browser-check` | 409 | `themes-check` | 46 |
| `transcribe-check` | 117 | `views-check` | 188 |
| `widgets-check` | 157 | `machines-check` | 68 |

`themes-browser-check` failed one row in one earlier run the same day and has passed since; the cause is not known.

`rom909-check` runs only where the owner's chip images are in the git-ignored `local/` folder. `tools/drums-score.js`
is not a check: 100 pass and 3 fail is its baseline. The archived studio has its own: `node legacy/dub-studio/selfcheck.js`
(161 checks). `tools/README.md` describes the render and scoring tools, and `app/README.md` the code.

## Repository layout

```
README.md                      this file
ROADMAP.md                     what is to be done, in order, with status
HISTORY.md                     what has been done, by date
RESEARCH.md                    what is known and held, by subject, and what is missing
memory.md                      the state to read first ("Now")
CLAUDE.md                      guidance for coding agents working in this repository
prd.md                         what the product should do and the decisions taken
THIRD_PARTY.md, LICENSE        everything that comes from elsewhere; AGPL-3.0-or-later
app/                           the program: engine/, ui/, analysis/, solo/ (instrument pages), shell/ (Electron), assets/
app/assets/brand/              the logo files (its README says which is for what)
app/assets/tr909-robroy/       the Rob Roy TR-909 sample set, under its own terms (never modified)
tools/                         serve.js, the checks, the page bundler, render, scoring and separation tools
docs/BUILD.md, docs/DEPLOY.md  building the desktop app; deploying the web app to Vercel
docs/specs/                    design specs (the archived studio's)
docs/plans/                    the build plan, the roadmap and the strategy
docs/research/                 Roundtable research: briefs, transcripts, discussion, votes, reports
docs/archive/                  earlier context dumps and notes, word for word
docs/screenshots/              screenshots used in this README
docs/manual/                   the instruction manual (`guide.md`), a tutorial, and a manual for each machine and for the processors
legacy/dub-studio/   the first studio, archived and frozen
index.html, vercel.json, hosted/   the hosting files (see docs/DEPLOY.md)
local/                         not in the repository (git-ignored): the owner's own files, such as the 909 chip images
```

The archived first studio is a separate page: with the server running, open
<http://localhost:8000/legacy/dub-studio/>. It recreates one electro track with Web Audio and no audio
files; its design notes are in [`docs/specs/2026-10-21-guidance-studio-design.md`](docs/specs/2026-10-21-guidance-studio-design.md).

## Branches

`main` holds work the coordinator has verified. `preview` holds work in progress, including agents' unfinished files in
commits labelled WIP. `main` is GitHub's default branch (read on 10 December 2026). The web app is deployed on
Vercel: production follows `main`, and each push to `preview` gets a preview deployment
([`docs/DEPLOY.md`](docs/DEPLOY.md)). Nobody has listened to anything on the hosted site.

## Desktop builds

[`docs/BUILD.md`](docs/BUILD.md) explains how to install and build the desktop app. A workflow
(`.github/workflows/build.yml`) builds installers for macOS (Apple chip and Intel), Windows and Linux. The installers are
not signed. Only a Linux build has been made and started, on 27 November, before the rename to ReCut. The macOS and
Windows builds and the workflow have never been run.

## How the work is done

Work is done by the owner with Claude. Questions are researched and built in rounds by crews of agents that write a
transcript and are checked by a coordinator before anything is committed. The crews, their reports and the transcripts
are in `docs/research/`, and `docs/research/README.md` lists them.

## Licence

ReCut is licensed under the GNU Affero General Public License, version 3 or later (`LICENSE`). Some material is not under
that licence or came from elsewhere; `THIRD_PARTY.md` lists each piece. In short:

- **The Rob Roy TR-909 sample set** (`app/assets/tr909-robroy/`): its own terms (free to copy, not to be changed, not for profit). Leave it out of any commercial release.
- **Ported code**: the RC-303's voice from Open303 (MIT) and its second filter tier from JC303 (AGPL-3.0-or-later), the RC-D's filter from ImprovedMoog (ISC), the RC-106's chorus constants from BBDDelay (BSD-3-Clause). Notices are in the source files.
- **Values read from other projects and papers**: andremichelle/tr-909 (AGPL), CA-72 and Junox (GPL-3.0), Juno60 (MIT), the TR-808 papers by Werner and others (CC BY).
- **Separation models** that `tools/separate.py` downloads when it runs (Demucs code MIT, MDX-Net weights CC BY 4.0); models with non-commercial terms are optional downloads.
- **Roland's documents and chip images** are not in this repository.

## Credits

Made by the owner with Claude.
