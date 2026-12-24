# ReCut instruction manual

This manual says what ReCut does today. Every statement comes from the app's source or from a document in this repository. Nobody has listened to the instruments in a considered way, and none has been compared with a real unit, so this manual describes what the controls do, not how anything sounds. Control labels are quoted as they appear on screen. Where a point could not be confirmed it says so.

## What ReCut is

ReCut is a remix program. It takes a record apart, or starts from nothing, and builds music with its own instruments: the RC-303, RC-808, RC-909, RC-D and RC-106 and a sampler. It runs in a web browser and as an Electron desktop app.

## Starting

Open the app page (`/app/` on the server; `node tools/serve.js` serves it at `http://localhost:8000/app/`). A card with a **Start audio** button comes first, because browsers start sound only after a click. If audio cannot start, the card offers **Continue without audio**: you can still edit the song.

**The blank project.** The app opens on an empty project: no tracks, one empty section of 8 bars, 120 BPM, with a delay return and a reverb return already in place. The empty System Editor shows a start panel titled "An empty project" with three choices:

- **Import audio…** picks an audio file. It becomes the reference, and its stems, or the mix, are placed on the timeline. See "Importing audio".
- **Add a machine** opens the same menu as **+ track**: a drum kit, a synth or a sampler track.
- **Open the demo song** loads the demo, a recreation of an electro track that the app is tested on. You can also start on it by opening `/app/?demo=1`. **New** in the toolbar returns to an empty project.

If your last session was kept in the browser, the app restores it when it starts and shows "Restored your last session".

## The toolbar and transport

The toolbar runs along the top. Below 760 px wide it folds behind **More ▾** (and **Less ▴** unfolds it back).

| Control | What it does |
|---|---|
| ReCut logo | The app's mark. |
| **System Editor**, **Step View**, **Mixer**, **Sections** | The four views of one song. |
| ⏮, **Play** / **Pause**, ■ | Rewind to the start; play or pause (the button changes its label); stop. |
| **BPM** | Tempo, 40 to 240. Type a number and press Enter or leave the field. |
| **Swing** | 0 to 0.6. |
| Position readout | Bar, step and section name of the playhead (for example `001 · 01 · section 1`). |
| **A/B** group | **Song**, **Ref**, **Match**, a **Ref** gain field in dB. See "A/B with the original". |
| Level meter | The master level. |
| **Release held knobs (n)** | A control moved by hand keeps your value and ignores the arrangement's changes to it. This button hands all held controls back. It is greyed out when none is held. |
| ↶ and ↷ | Undo and redo. |
| **New**, **Save**, **Open**, **Import…** | New empty project, save, open, import a track. |
| **Report** | Shows the analysis report of an imported track. It says why when there is none. |
| **Export…** | Opens the export dialog. |
| **Audio…** | Adds audio files as audio tracks at the playhead. |
| **Windows** | A menu for the device windows: hide or show all, **Tile**, **Cascade**, **Close all**, and a **Link** mode (Off, Single, Multi). |
| **Settings** | Opens Settings. |

## The System Editor

The first view. From top to bottom:

- **OVERVIEW**: one block per section; click a block to jump to that section.
- **SECTIONS** ruler with a **Loop** button (loops the current section) and a block per section name (click to jump).
- **TRACKS** header with **+ track** and a status line. A grey line at the right says you can drop audio files, a folder or an `.sfz` on the track list to add sampler tracks.
- The reference lane, labelled `REFERENCE`, appears above the tracks when a reference exists.
- A row per track: the track's name, **M** (mute) and **S** (solo), a meter, and the step marks of its pattern. Click a row to select it. Mute and solo last for the session; they are not saved with the song (the Mixer says so). The one exception: instrument tracks that an import builds beside the stems start muted in the song, so it plays as the recording does. **M** on such a track unmutes it, and that is saved (Undo puts the mute back).
- The device row at the bottom (drag the bar above it to share the height; double-click the bar to return to 40 percent). It shows the selected track: **PATTERN · name** with its variant buttons (A, B and so on), then the instrument, any inserts, a sidechain and the channel. An instrument that has a hardware-style panel has an **Open panel** button. At the right, **RETURNS** and **MASTER** show a chip for each return and master unit: click to expand it, double-click to open it in a window. The last master chip, **tp**, is a true-peak stage after the limiter, off unless the song turns it on: its **Off**/**On** button beside the chip switches it, and the setting is saved with the song.

The **+ track** menu lists: Import track…, Sampler track from file…, Sampler track from folder…, **RC-808 kit**, **RC-909 kit**, **RC-909 kit (sampled)**, **Drum voice…** (one voice at a time), **Bass line synth (RC-303)**, **Mono synth (RC-D)**, **Poly synth (RC-106)**, **Import SFZ…**, and a last item that removes the selected sampler, drum or synth track.

The kit items are labelled **RC-808 kit**, **RC-909 kit** and **RC-909 kit (sampled)**. A kit's tracks are named after its voices with 808 or 909 on the end (`bd909`, `sd909`, and so on).

## The Step View

Press the **Step View** button (or Tab from the System Editor). It edits one bar of one section at a time.

- The top bar shows the section's name and bars, **<** and **>** (previous and next bar), a "bar within the section" menu, the longest pattern, **follow** (the view follows the playhead), and **Undo** and **Redo**.
- The header counts steps 1 to 16 and shows one numbered button per section; click one to view that section.
- Each track has a row: its name, **M**, **S**, a variant chip (a letter with ▾; its menu lists the variants, **+ new empty** and **+ copy of this**), and 16 cells for the viewed bar.
- Cell gestures (the hint under the editor says): click switches a step on or off; drag up or down changes its level (for a melody track, its pitch); Shift+click makes an accent; Alt+click makes it soft; double-click clears it. With the keyboard, Space or Enter toggles the focused cell and Shift+Space or Shift+Enter accents it.
- Clicking a cell of a track that has no pattern in this section makes a new pattern, plays it in this section and sets the clicked steps. One Undo undoes all of it.
- The Step Editor band below shows the selected track: lanes **VEL**, **GATE**, **NOTE**, **PROB**, **NUDGE**, **REP**, and more through **+ lane ▾** (a condition lane, or a lock on a voice parameter). Drag a lane value to change it, double-click to clear, Shift for fine steps.
- **VARIANT FOR THIS SECTION**: chips for each variant, **+ new**, **+ copy**, a button that copies the pattern to the sections where the track is empty, an "Edit scope" choice (**this section only** or **all n sections**) and a "Pattern length" menu.

Edits made with "this section only" fork a variant when other sections share it; with "all n sections" they change the shared pattern.

## The Sections view

**Sections** shows the song as a grid: tracks down the side, sections across the top. A cell shows the variant a track plays in that section. Click a cell or press Enter for a menu (Variant letters and **Silent in this section**), or type the variant's letter; Delete makes it silent. Arrow keys, Home and End move around the grid. Each section header has a launch button that jumps to the section and loops it. Free clip launching is not in the engine.

## Adding a machine and opening its panel

1. In the System Editor press **+ track** (or **Add a machine** on the start panel) and choose a machine.
2. When a track with a hardware-style panel is added, its device window opens on the panel once, and a message names the model ("RC-303 panel opened for track RC-303…"). A drum kit of eleven voices opens one window.
3. To open the panel again, press **Open panel** in the device row, or double-click the device's head. The **Windows** menu and the V key hide and show every window.

A synth track is named after its model (RC-303, then RC-303_2 and so on).

A device window has a head with a preset menu, a view switch **Panel**, **Editor**, **Controls**, **Info**, **Link**, a pin button and a close button (×). **Panel** is the instrument drawn after the hardware. **Editor** is the designed face. **Controls** lists every parameter as a plain control. The footer reads "V hide all · Esc close · Space play". On a panel, drag a knob up or down (Shift for fine steps), use the arrow keys on a focused knob (1 percent; Shift for finer), or double-click or double-tap to return it to its default (the value the song was opened with). Settings, under Views, "Open on", chooses whether a device window you have not opened before opens on the panel or on the controls.

For what each machine's controls do, see the machine manuals in `machines/`.

## The mixer and inserts

**Mixer** shows one strip per track, then the returns and the master at the right. A track strip has, from the top: the track's name (click to open its device window), a **Pan** knob, a knob for each send (labelled with the send's name: `delay` and `reverb` in a blank project), **M** and **S**, a level fader with a meter, and the held peak in dBFS (click it to clear). Faders and knobs: drag, arrow keys (Shift for fine steps), double-click to reset; each move is one undo step. Send knobs run 0 to 1.5.

A return strip (`RETURNS`) has **Bypass**, a level fader on the return's wet mix and a meter. The **Master** strip opens the master limiter and shows the gain reduction of the glue compressor and the limiter, and the correlation.

**Inserts** are effect units on a track, before the channel strip. The System Editor's device row shows the inserts a track has, and a double-click on an insert's head opens it in a window with **Bypass** (or **Mute** for an instrument) as the toggle. To add one, select the track and click **+ Insert** after its last insert in the device row, then pick a unit; each insert's bar has buttons to move it earlier or later and to remove it, and a comp has a **Key** menu that picks the track it listens to. The units are described in `processors/processors.md`.

A keyed compressor (the `comp` unit) cannot yet be given its key from the interface. That piece is being built on 10 December 2026.

## Importing audio

**Import…** in the toolbar (or **Import audio…** on the start panel, or **Import track…** in the **+ track** menu) picks an audio file and opens a dialog titled "Import <file name>". The file becomes the reference track. The app reads its tempo and first downbeat and places audio on the timeline from the first downbeat. The project is saved at once. What the dialog offers depends on whether stem separation is available:

- **Stem separation: ready** (in the desktop app, or in a browser served by `node tools/serve.js` after `tools/setup-separation.sh` has built the local Python separator): the buttons are **Separate into stems**, **Analyse the mix** and **Cancel**. **Separate into stems** runs the separator HT-Demucs (the dialog says a few minutes) and places the stems drums, bass, other and vocals, each as an audio track named `stem_<name>`, plus a `residual` lane for what the separator left out. **Analyse the mix** skips separation and places the whole file as one audio track named `mix`.
- **Stem separation: not set up**: the dialog says why. It then offers a drop zone ("Drop stem files here"), **Pick stem files…**, **Use these stems** (each file's role comes from its name and can be changed) and **Skip: analyse the mix**. If you separated the song elsewhere, add the stems here.

A box reads "Also build instrument tracks from the analysis (a rough first guess; they come in muted, so the song plays as the stems do; press M on one to hear it)". Left off, only audio is placed. Ticked, the app also builds instrument tracks that the analysis suggests.

Under it a second box reads "Match each instrument track's level to its stem (renders the whole song once: a minute or two more for a full record)". It is greyed until the first box is ticked, and it is off unless you tick it. Ticked, the import measures each built track against its own stem, sets the track's level so the built tracks keep the balance of their stems, and lowers them together if they would clip; the report says what it did. Left off, the built tracks come in at the level they were built with and you set them by ear or in the Mixer. On the two records it was timed on, the match added about 90 and 110 seconds to imports that took about 150 and 170 seconds without it.

**Stem separation needs the local Python separator and is not available on the hosted page.** It runs on your own computer, in the desktop app or through the local server. A hosted copy of the app has no separator, so there you place the mix, or add stems you made elsewhere.

While it works the dialog lists the stages: Decode the audio, Separate stems, Estimate the tempo, Analyse each element, Build tracks, Save the project. **Cancel** (or Esc) restores the project as it was. When it ends, a message says the analysis is under **Report**. The report guesses what made each part (a synth or a sample, mono or poly, which of the app's instruments it suggests), each with a confidence. Those are first guesses.

On the two recordings tried so far, the app read the tempo and the beat but could not tell which beat starts the bar. When it cannot tell, the report and the finishing message say "bar 1 is not settled". The **REFERENCE** row of the System Editor then has two buttons, **‹ beat** and **beat ›**, that move bar 1 one beat earlier or later in the recording. One press moves the reference and the imported audio lanes together, so only the bar lines move. Instrument tracks the import built move with them, unless you have edited them since. Each press is one undo step and is saved with the song. Nobody has listened to check where bar 1 should be on any recording.

The master effects start switched off in an imported project (README).

**Audio…** is the other way in: it adds audio files as audio tracks at the playhead, one undo step per file. Clips are not time-stretched.

## A/B with the original

After an import the song has a reference. The **A/B** group in the toolbar compares them:

- **Song** plays the tracks; **Ref** plays the reference (the original file). The **A** key toggles between them.
- **Ref** with a number field in dB sets the reference's gain, from -24 to 12.
- **Match** sets the reference gain so both read the same loudness.
- A line of text beside them reports the state. With no reference, the control says "No reference: import a track (Import…) to compare against it."

The reference is never exported.

## Export

**Export…** (or Ctrl or Cmd with Shift and E) opens the dialog "Export audio".

- **What**: **The mix (one file)**; **Stems: one file per track (n), plus each return**; or **Chosen tracks** (a checklist appears). A box, "Stems through the master chain (EQ, glue, limiter)", is off by default. The mix always goes through the master chain.
- **Span**: **The whole song (n bars)**; **One section** (with a menu); or **Bars** with **First bar** and **Last bar (included)**, counted from 1.
- **Format**: **Bit depth** (16-bit, 24-bit or 32-bit float), **Sample rate** (Engine rate, or 44.1, 48, 88.2 or 96 kHz) and **Tail (s)** (0 to 30; the time rendered after the last bar so a reverb or delay can ring out). The defaults come from Settings, Audio tab, "Export defaults" (24-bit, engine rate, 2 s). Dither applies at 16-bit only; 32-bit float keeps peaks above 0 dBFS. Every file has the same length and starts at the span's first bar, so stems line up.

Press **Export**. Progress shows Rendering, Encoding, Saved or Skipped (silent). A table then lists each file's length, peak and loudness, with **Export again** and **Close**. In the browser the files go to the downloads folder; the desktop app writes to a folder you choose. If the export dialog did not load, **Export…** renders the whole song as one 16-bit WAV.

## Saving and opening project files

- **Save** (Ctrl or Cmd with S) writes `<name>.recut.json`. In the browser the file goes to the downloads folder and a message says so; in the desktop app a save dialog asks where.
- **Open** (Ctrl or Cmd with O) reads a project file. Project files written under the app's earlier name still open. If the song has a missing audio file, a message offers **Re-add…**.
- **New**, **Open**, **Import…** and the demo ask first when the song has changes that are not saved in a file: the question "Replace this song?" offers **Save first**, **Replace** and **Cancel**.
- The app also keeps your last session in the browser and restores it at start.
- The desktop app can keep audio beside the document in a project folder (README; not confirmed in the interface).

## Settings

**Settings** (Ctrl or Cmd with a comma) has four tabs. Changes are saved as you make them.

- **Audio**: Output (**Output device**, with **Show device names…** to let the browser name devices), **Sample rate**, **Latency** (Interactive, Balanced, Playback), a "What the engine reports" block (sample rate, base latency, output latency, state, output, synth engine), **Play test tone** (a 1 kHz tone at -18 dBFS for one second) and "Export defaults" (**Bit depth**, **Sample rate**, **Tail (seconds)**).
- **Appearance**: **Theme** (System, ReCut dark, Paper, High contrast, Tape, Graphite, Night), **Interface font**, **Numbers font**, **Text size** (Small, Default, Large) and **Reset appearance**. Fonts are those already on the computer; none are downloaded. Instrument panels keep their own look.
- **View**: **View on start**, **Density** (Compact, Normal, Large), **Interface zoom** (80 to 150 percent), **Meter fall**, **Peak hold**, and "Open on" for device windows.
- **About**: version, whether it runs as a web page or the desktop app, the licence (AGPL-3.0-or-later) and **Show third-party notices**.

## The Info button

A device window has an **Info** button in its head. It opens that machine's or effect unit's manual from this folder in a window of its own, with a contents list. The button is hidden for a device that has no manual. Esc closes the manual window. The window keeps the app's own keys (Space, V, Tab) out while it is focused.

## Keyboard shortcuts

Found in the source; Ctrl and Cmd are interchangeable.

| Keys | Action | File |
|---|---|---|
| Space | Play and pause | `app/ui/app.js` |
| Tab | Switch within a pair of views (System Editor and Step View; Mixer and Sections) | `app/ui/app.js` |
| Ctrl or Cmd with 1, 2, 3, 4 (or Alt with 1 to 4) | System Editor, Step View, Mixer, Sections | `app/ui/app.js` |
| V | Hide or show all device windows | `app/ui/app.js` |
| A | A/B: toggle song and reference | `app/ui/app.js` |
| Ctrl or Cmd with S, O | Save, Open | `app/ui/app.js` |
| Ctrl or Cmd with Z; with Shift and Z, or with Y | Undo; redo | `app/ui/app.js` |
| Ctrl or Cmd with comma | Settings | `app/ui/app.js` |
| Ctrl or Cmd with Shift and E | Export… | `app/ui/app.js` |
| Esc, or Ctrl or Cmd with W | Close the focused device window | `app/ui/windows.js` |
| Esc | Close a menu, dialog or the manual window | `app/ui/system-editor.js`, `step-view.js`, `import-view.js`, `export-dialog.js`, `settings.js`, `info.js`, `clip-view.js` |
| Arrows, Page Up and Down, Home, End, Enter, Delete | Move, step, set to the end, type a value, reset on a focused knob or slider | `app/ui/widgets.js`, `panels.js` |
| Space or Enter; with Shift | Toggle or accent a Step View cell | `app/ui/step-view.js` |
| Arrows, Home, End, Enter, Delete, a letter | Move in, open, clear or set the Sections grid | `app/ui/clip-view.js` |
| Up and Down arrows | Move between rows in the System Editor's track list | `app/ui/system-editor.js` |

The app's shortcuts (Space, Tab, V, A) do not act while a text field has focus or while a dialog is open.

## Known limits

From the README and the source on 10 December 2026:

- Audio clips are not time-stretched, so a clip whose tempo differs from the song's drifts against the grid.
- A song whose tempo changes gets one tempo on import. Audio before the first downbeat is not placed.
- Stem separation needs the local Python separator (1 to 3 GB of downloads, Python 3.9 or newer, run on Linux only) and is not on the hosted page. It was scored only on the app's own synthetic material.
- The analysis report's guesses were tested only on the app's own renders. On two real recordings the importer's kick reading found fewer kicks than a second count did (about 5 to 7 a bar against 6 to 8), and its hat reading on one of them found twice as many; the downbeat is a guess. An import reads the tempo grid, chords and pitched lines with newer readers that were checked on made-up audio only; what they read on a real recording has no truth to compare with, and an imported song is still one section.
- A compressor's key is taken after the source track's fader only; the pre-fader tap is not offered in the interface. The compressor's lookahead adds a delay that is not compensated on other tracks.
- The instrument pages of the RC-303, RC-D and RC-106 were reported to go silent after a few seconds in some cases; the cause was not found. Those pages now default to the plain Web Audio engine.
- Nothing has been run on macOS or Windows, and the desktop app has not been run on this tree. The toolbar folds below 760 px but the app has not been checked on a real phone.
- Nobody has listened to the instruments in a considered way, and no instrument has been compared with a real unit.
