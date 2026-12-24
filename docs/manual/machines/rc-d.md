# RC-D monophonic synthesizer

## What it is

The RC-D is a monophonic analogue-style synthesizer with three oscillators, a mixer, a four-pole low-pass filter with its own contour, a loudness contour, a keyboard and a built-in step sequencer. It is modelled on the Moog Minimoog Model D. The project's main document for it is the "Minimoog Model D User's Manual Version 2" (2022, 84 pages), which describes the 2022 reissue and not the instrument of the 1970s. Its numbers for the oscillators, filter and contours come from CA-72, an open recreation project that measured a modern recreation of a Model D. Nobody has listened to this machine, and it has not been compared with a real Model D.

## Panel tour

The panel is one landscape page (1400 by 908 units) of five sections, the step sequencer and a keyboard bed. A knob is dragged up or down (Shift for fine steps); the arrow keys move a focused knob by 1 percent of its range, PageUp and PageDown by 10 percent, Home and End go to the ends; double-click, double-tap or Delete returns it to its default (the value the song was opened with). A readout shows the value while you adjust. Rockers are clicked. A dotted ring marks a control whose value is a by-ear guess (`basis: prior`). Every edit is one undo step. Dials are marked 0 to 10 unless a row says otherwise; the marks are the dial's numbers and the engine's rows use the same scale.

### Controllers

| Control | Parameter | What it does |
|---|---|---|
| TUNE | `tune` | Master tune of all oscillators, -100 to 100 ct (default 0). |
| GLIDE | `glide` | Glide rate, 0 to 10 (default 3). Glide is a constant rate in octaves per second, and it acts only between notes that overlap or are slid. |
| MOD MIX | `modMix` | Blend of the modulation source from oscillator 3 (0) to noise (1) (default 0). |
| OSC MOD (rocker) | `oscMod` | Sends the modulation to oscillators 1 and 2. |
| FILT MOD (rocker) | `filterMod` | Sends the modulation to the filter cutoff. |
| LOW / LAST (rocker) | `priority` | Note priority: low means the lowest held note sounds (the default); last means the newest note. The original keyboard is low-note priority; the second choice is an addition. |

### Oscillator bank

Three rows, one per oscillator.

| Control | Parameter | What it does |
|---|---|---|
| RANGE (wedge choice) | `osc1Range`, `osc2Range`, `osc3Range` | LO, 32', 16', 8', 4', 2' (default 8', concert pitch). Each step is an octave; LO sits 4.74 octaves under 32'. With oscillator 3 free-running, LO is the low-frequency band (about 0.25 to 13.6 Hz). |
| WAVE | `osc1Wave`, `osc2Wave`, `osc3Wave` | Oscillators 1 and 2: TRI, SHK (a shark-fin made of triangle and saw), SAW, SQR (50 percent), WIDE (30 percent), NAR (18 percent). Oscillator 3 has RSAW (reverse saw) in place of SHK. Default saw. |
| FREQUENCY (oscillators 2 and 3) | `osc2Detune`, `osc3Detune` | -8.35 to 8.35 semitones of travel (16.7 in all); defaults 0.06 and -0.06. |
| OSC 3 CONTROL (rocker on oscillator 1's row) | `osc3Keys` | On: oscillator 3 follows the keyboard. Off: it free-runs, which makes it a low-frequency oscillator in its low range. |

### Mixer

| Control | Parameter | What it does |
|---|---|---|
| OSC 1, OSC 2, OSC 3, EXT INPUT, NOISE volumes | `mixOsc1`, `mixOsc2`, `mixOsc3`, `mixFeedback`, `mixNoise` | Level of each source into the filter, 0 to 10 (defaults 7, 7, 5, 0, 0). The law is -16.51, -9.42, -5.19, -2.10 and 0 dB at 2, 4, 6, 8 and 10. The noise sits 6 dB below the triangle. The EXT INPUT knob feeds the instrument's own output back in; the instrument has no outside input. |
| ON / OFF rockers (five) | `mixOsc1On` ... `mixFeedbackOn` | Mutes a source and keeps its knob where it is. They are drawn only when the engine has the row; in the working tree on 10 December 2026 it has them. |
| WHITE / PINK (rocker) | `noiseType` | The noise colour into the mixer. The modulation always gets pink or red noise. |
| OVERLOAD lamp | not a row | Lights while the mixer is driven into overload (a threshold the engine marks as a prior), held for 100 ms. It is drawn dim if the engine does not report overload. |

### Modifiers: filter and contours

| Control | Parameter | What it does |
|---|---|---|
| CUTOFF | `cutoff` | Filter cutoff, -5 to +5 (default 0). The dial is printed with numbers at -4, -2, 0, 2 and 4 and has eleven ticks. At 0 the corner is about C2; 70, 131, 299, 680, 1485 and 3288 Hz at -3 to +2, and 19 kHz at +5. |
| EMPHASIS | `emphasis` | Resonance, 0 to 10 (default 2). The filter sings (self-oscillates) from about 8. |
| AMOUNT OF CONTOUR | `contour` | How far the filter contour opens the cutoff, 0 to 10 (default 4); 9.7 octaves at full. |
| KBD 1, KBD 2 (rockers) | `keyTrack1`, `keyTrack2` | Keyboard control of the cutoff: one third of an octave per octave with the first, two thirds with the second, 0.967 with both. |
| FILTER CONTOUR: ATTACK, DECAY, SUSTAIN | `fAttack`, `fDecay`, `fSustain` | Time and level of the filter contour, 0 to 10 (defaults 0.5, 4, 3). Attack reaches 294 ms at 6, 4.18 s at 8.5 and 5.92 s at 10. |
| LOUDNESS CONTOUR: ATTACK, DECAY, SUSTAIN | `attack`, `decay`, `sustain` | The same for the amplifier, 0 to 10 (defaults 0.3, 5, 7). Attack reaches 457 ms at 6, 6.78 s at 8.5 and 9.47 s at 10. |

### Output

| Control | Parameter | What it does |
|---|---|---|
| VOLUME | `level` | Output gain, 0 to 1.5 (default 1). |
| MAIN OUT (rocker) | `mainOn` | Output on or off, with a 5 ms ramp. Drawn when the engine has the row. |
| A-440 (rocker) | `a440` | A reference tone into the output, before the main switch. Drawn when the engine has the row. Its level is a prior. |
| Model strip | | "RC-D". |

### Keyboard bed

| Control | Parameter | What it does |
|---|---|---|
| DECAY (rocker) | `decaySwitch` | One switch for both contours. On, the release equals the decay; off, a 10 ms dump. |
| GLIDE (rocker) | `glideOn` | Glide on or off. |
| PITCH wheel | `pitchWheel` | Bends oscillators 1 and 2 (and 3 when it follows the keys) by up to 7 semitones down or up; the centre is no bend; it does not touch the filter. Drawn live when the engine has the row; otherwise dim. |
| MOD wheel | `modAmount` | Modulation amount, 0 to 1 (default 0.5): at 1, a full square swings oscillators 1 and 2 by 13.5 semitones and the cutoff by 4 octaves peak to peak. |
| Keyboard | | MIDI notes 41 to 84, played with a pointer. |

On the page (`app/solo/d.html`) a bar above the panel adds Play (Space does the same), a Backing kick (off at the start), Drive (distortion on the line, not volume), tempo (124 BPM at the start), undo and redo, and a Presets menu.

### Factory presets and patterns

Patches (`Presets.list('modeld')`): Fat saw bass, Plucked square bass, Hollow square lead, Brassy saws, Whistle lead, Noise snap, Slow filter pad, Wobble bass. Patterns: Octave pump, Long glide, Ratchet run, Minor lead, Bounce, Slow walk. The page's own patterns are Drive, Tied, Ratchet, Climb, Glider and Pulse. They are original work written for this project.

## The sequencer

The step sequencer is one voice. A pattern has 16 or 32 steps, shown as two pages of sixteen keys (PAGE 1/2 and 2/2); LENGTH switches between 16 and 32. Each step is a note, a rest or a tie, and can carry an accent, a glide and a ratchet (2, 3 or 4 hits in the step).

| Control | What it does |
|---|---|
| REC | With REC on, a keyboard key writes the selected step and the selection moves on. The solo pages start with REC on; a window in the main app starts with it off. |
| BACK, NEXT | Select the previous or next step. |
| REST, TIE | Make the selected step a rest, or a tie to the note before it. |
| ACCENT | Accent on the selected step. The engine reads an accent as velocity 1; Shift-click on a step key does the same. |
| GLIDE | Glide into the next note on the selected step. |
| RATCHET | Cycles 2, 3, 4 and off for the selected step. |
| PAGE, LENGTH | Choose the page shown and 16 or 32 steps. |
| -OCT, -1, +1, +OCT | Move the selected step down or up an octave or a semitone. |
| CLEAR | Clears the pattern. |
| RUN / STOP | Starts or stops the song. |

Under each step key the flags A (accent), G (glide) and a multiplication sign with the ratchet count light when set. Velocity is not otherwise written: the engine reads velocity and an accent is velocity 1.

## Quick start

1. Open the RC-D page and tap the start button (browsers start sound only after a tap). Press Play to hear the first pattern.
2. Press CLEAR. Check that REC is lit.
3. Press a keyboard key for each of steps 1, 3, 5 and 7 and use NEXT or REST to move over the others. Press BACK to return to step 3 and press ACCENT.
4. Press RUN / STOP. While it plays, move CUTOFF, EMPHASIS and AMOUNT OF CONTOUR, then the filter contour's DECAY.
5. Turn OSC 2's FREQUENCY slightly away from 0 and raise its mixer volume for a thicker sound. Try the DECAY rocker and the PITCH and MOD wheels. Open Presets for the factory patches.

## How it differs from the original

What follows is from the project's research (`docs/research/2026-12-08-operator-crew/transcripts/A4-D-documents.md`, `A6-D-circuit.md`, the studio crew's channel of 10 December 2026, and `RESEARCH.md`). Nobody has listened to this machine, and nothing has been compared with a real unit.

- **The document is for the reissue.** The 2022 manual describes features that exist only on the reissue (for example the CCW and CW source switches, an LFO from 0.05 to 200 Hz and an external trigger). The RC-D does not have them.
- **Panel scale.** The cutoff dial runs -5 to +5 (the coordinator's correction of 10 December 2026; the research note had -4 to +4, where -4 and +4 are only the outermost printed numbers).
- **Differences in the numbers.** The engine's filter contour spans 9.7 octaves (a figure derived from CA-72's measurements); the manual's text says 4 octaves. Keyboard tracking with both rockers on is 0.967 against 1.0. Glide is a constant rate in octaves per second, as measured on a modern recreation.
- **Not in the engine.** A real external input (the EXT INPUT knob feeds the output back), the reissue-only switches above, an external trigger, high-note priority and a multi-trigger switch (the engine is single-triggered).
- **Added.** The note-priority rocker (LOW / LAST); the step sequencer; the drive and backing kick on the page.
- **What was not read.** The Folkman "Minimoog Model D Technical Service Manual" (82 pages) was seen only as a search result and not read, so nothing about the filter, contour or supply counts as read from a service manual. The early oscillator drawing (board 1441, dated 21 December 1970) latches in the project's simulation.
- **Circuit decks.** A6's decks (`tools/spice/modeld/`) show the filter ladder self-oscillating at a loop gain of about 4. No decks exist for the amplifier, contours, DECAY switch, glide or noise.
- **Calibration.** CA-72 was calibrated against a modern recreation, not an original unit.

## How it is made

The voice is one AudioWorklet (`rc-modeld`, `app/engine/worklets/classics-processor.js`) driven by `app/engine/classics.js`. Notes are written as parameter automation at their event times, so an offline render is deterministic. The oscillators, the mixer law, the contours, glide and the keyboard constants follow CA-72 (GPL-3.0-or-later; data only, listed in `THIRD_PARTY.md`). The filter is a four-pole transistor-ladder model, the ImprovedMoog structure (ISC licence). When the worklet cannot load, the instrument is built from ordinary Web Audio nodes: an approximation. The panel is `app/ui/panels.js` (`Panels.define('rcd')`). It was tested by `tools/classics-check.js` and measured against the project's own simulations; none of that is a comparison with a real unit.

## The original's documents

These are other people's documents and are not copied here.

| Document | Date | Where it can be read |
|---|---|---|
| Minimoog Model D User's Manual Version 2, 84 pages (for the 2022 reissue) | 2022 | The maker's content network: https://cdn.inmusicbrands.com/Moog/Model%20D/Minimoog_Model_D_Manual.pdf |
| VCO board drawing 1441 (early) | 21 December 1970 | not linked here; found only as a third party's scan. |
| Filter drawing, "Circuit No. 6" | not dated | not linked here; found only as a third party's scan. |
| Folkman, "The Minimoog Model D Technical Service Manual", 82 pages | not read | Not read; seen only as a search result. not linked here; found only as a third party's scan. |
| The 1970s operation manual | not read | Not linked: no source address on record. |

A host can move or refuse a connection.

## Sources

Repository files used: `app/engine/classics.js` (the `modeld` spec), `app/engine/worklets/classics-processor.js`, `app/ui/panels.js` (the `rcd` panel), `app/solo/d.js` and `app/solo/d.html`, `app/engine/presets.js`, `THIRD_PARTY.md`, `RESEARCH.md`, `docs/research/2026-12-08-operator-crew/transcripts/A4-D-documents.md`, `A6-D-circuit.md` (the Model D circuit decks), and the channel (`channel.md`) of 10 December 2026, including B3's post of 02:48 EST on the new rows.

## Not explained from the code

- The mixer's EXT INPUT: the code feeds the instrument's own output back in. Why the original's external input is used that way is not in the code.
- The engine's `level` row has a panel knob (VOLUME), but the original's output section has more controls (a PHONES jack and its own volume) that the panel notes as not drawn.
- The OVERLOAD threshold is marked a prior; what level the original's lamp lights at is not in the code.
