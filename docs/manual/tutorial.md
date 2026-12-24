# First session

Two short routes. Route A starts from nothing and builds a small beat and a bass line. Route B starts from a song you already have. Control labels are quoted as they appear on screen. The steps say what the controls do; they do not say how anything sounds, because nobody has listened to these instruments in a considered way. The full manual is `guide.md`.

You need ReCut open in Chrome or Edge (only Chromium has been tested): `node tools/serve.js`, then `http://localhost:8000/app/`.

## Before either route

1. Press **Start audio**. Browsers make sound only after a click.
2. The app opens on an empty project. The System Editor shows "An empty project" with **Import audio…**, **Add a machine** and **Open the demo song**.

## Route A: a drum kit, a bass line, a reverb send, eight bars

### 1. Add an RC-909 kit

1. Press **+ track** in the TRACKS header (or **Add a machine** on the start panel).
2. Choose **RC-909 kit**. The item below it, **RC-909 kit (sampled)**, plays recordings and is not needed here.
3. Eleven drum tracks appear (named `bd909`, `sd909`, `cp909`, `ch909`, `oh909` and so on), and the RC-909 panel opens in a window with a message. Close the window with × (or press V to hide all windows). To open it again, select a drum track and press **Open panel** in the device row.

### 2. Program one bar of drums in the Step View

1. Press **Step View** (or Tab). The top bar shows the section name and "bar 1/8".
2. In the row `bd909`, click the cells under steps 1, 5, 9 and 13. The first click makes a new pattern (A) for that track in this section and sets the step.
3. In the row `sd909`, click steps 5 and 13.
4. In the row `ch909`, click steps 3, 7, 11 and 15.
5. To make a step louder, Shift+click it (an accent); Alt+click makes it soft; double-click clears it.
6. Press **Play**. The pattern repeats across the eight bars of the section. Press **Pause** (or Space) to stop for now.

If you stop and wonder whether a track plays in the section, open **Sections**: the cell for the track in `section 1` shows the variant it plays (a variant is named by a letter) or that it is silent there.

### 3. Add an RC-303 and program one bar

1. Go back to the **System Editor**. Press **+ track** and choose **Bass line synth (RC-303)**. A track named `RC-303` is added and its panel opens.
2. On the panel, check that WRITE MODE shows STEP. Press CLEAR if you wish to start from an empty pattern.
3. Click step key 1, then a note key (say the A key). Click step key 3 and press another note key; do the same for step keys 5 and 7. Click step key 5 and press ACCENT.
4. Press **Play** in the toolbar. While it plays, move CUT OFF FREQ, RESONANCE, ENV MOD and DECAY on the panel. A knob moves with a vertical drag (Shift for fine steps); double-click or double-tap returns it to its default (the value the song was opened with).
5. To hear only the bass, press **S** on the `RC-303` row in the System Editor; press it again to release. Solo is for the session and is not saved.

The 303's other controls (PITCH and TIME write modes, SLIDE, TIE) are in `machines/rc-303.md`.

### 4. Add a reverb send

1. Press **Mixer**. The `RC-303` strip has two send knobs, labelled `delay` and `reverb`, and the right of the view shows the returns (`RETURNS (2)`) and the master.
2. Raise the `reverb` knob of the `RC-303` strip. Drag it up, or click it and press the arrow keys; it runs from 0 to 1.5.
3. The `reverb` return strip has a level fader and **Bypass**. Move the fader to set how loud the return is.

### 5. Export eight bars

1. Press **Export…** (or Ctrl or Cmd with Shift and E).
2. Under **What**, keep **The mix (one file)**.
3. Under **Span**, the blank project's one section is 8 bars, so **The whole song (8 bars)** is eight bars. To be exact, choose **Bars** and type 1 in **First bar** and 8 in **Last bar (included)**.
4. Under **Format**, choose **Bit depth** and **Sample rate** (the defaults are 24-bit and Engine rate) and leave **Tail (s)** at 2 so the reverb can ring out.
5. Press **Export**. The dialog shows Rendering, Encoding and Saved, then a table with the file's length, peak and loudness. In the browser the WAV goes to your downloads folder.
6. Press **Save** to keep the project as `<name>.recut.json` (Ctrl or Cmd with S).

## Route B: import a song, compare, replace the kick

### 1. Import and analyse

1. Press **Import…** in the toolbar, or **Import audio…** on the start panel. If the current song has unsaved changes, the question "Replace this song?" appears first.
2. Pick an audio file (WAV, mp3, m4a, flac and the like). The dialog "Import <file name>" opens.
3. Press **Analyse the mix**. (If the dialog says "Stem separation: ready", you may press **Separate into stems** instead; that needs the local separator and is not available on the hosted page. If it says "not set up", press **Skip: analyse the mix**.)
4. The stages run: Decode the audio, Separate stems (skipped), Estimate the tempo, Analyse each element, Build tracks, Save the project. A message says the analysis is under **Report**. The song's tempo and its first downbeat are set from the file; the whole file becomes one section; a track named `mix` carries the audio. If the message says bar 1 is not settled and the bar lines sit a beat off the music, press **‹ beat** or **beat ›** on the **REFERENCE** row (one beat per press; Undo puts it back).

### 2. Listen A/B

1. Press **Play**.
2. In the A/B group, **Song** plays the tracks and **Ref** plays the original file. Press A on the keyboard to switch between them.
3. Press **Match** to set the reference gain so both read the same loudness; the **Ref** field shows the gain in dB.
4. Press **Report** to read the analysis: what the app thinks each part is, each with a confidence. These are first guesses.

### 3. Mute the original

In the System Editor, press **M** on the `mix` row. The mix track is silent; **Ref** still plays the original. This mute is for the session and is not saved. (Instrument tracks that an import builds beside stems are the exception: they come in muted in the song, and **M** on one unmutes it in the saved song too.)

With **Analyse the mix** there are no stems, so this mutes the kick together with everything else on the record. With stems you can mute only the drums: press **M** on the `stem_drums` row.

### 4. Replace the kick pattern

1. Press **+ track** and choose **RC-909 kit**, then close the panel window that opens.
2. Open the **Step View**. The imported section may be long: use **<** and **>** or the "bar within the section" menu to choose a bar.
3. In the `bd909` row click steps 1, 5, 9 and 13. Press **Play**.
4. Use **Song** and **Ref** to compare your kick against the original. A drag up or down on a filled cell changes its level.
5. Press **Save** to keep the project.

The pattern you made lasts one bar and repeats across the section. To change it for one section only, use the "Edit scope" choice **this section only** in the Step View; **all n sections** changes every section that shares it.
