# Sampler

## What it is

The sampler plays audio files. A sampler track holds a program: a list of regions, each of which plays one audio file over a range of keys and velocities, with its own tuning, gain, pan, envelope, filter and loop. It is not modelled on one machine. The project's rule is that sample-based elements of a provided track stay samples, so this is the instrument that plays them. The program format is plain data (`app/engine/programs.js`), and SFZ, a text format for sample instruments that many players read, is its interchange format. The sampler has no maker's document. Nobody has listened to the sampler against any other sampler.

## Panel tour

The sampler has no hardware-style panel. It has a face in the device window (`Faces.define('sampler')` in `app/ui/facedefs.js`): a hero drawing on top, and the controls below in sections. Drag a control to change it; double-click or double-tap returns it to its default (the value the song was opened with). Every edit is one undo step. Ranges are the engine's (`Synths.create(null, 'sampler').spec`).

### Hero and quick view

The hero shows the waveform of the selected region with handles for the start, the end and the loop, or a flat line and "no sample" when there is none. The quick view in the small window shows pitch, attack, release, level, cutoff and key.

### Zone map and region panel

| Part | What it does |
|---|---|
| Zone map | A grid of 128 keys by velocity. Each region is a rectangle. Click to select a region, drag to move or resize it. |
| Region panel | Edits the selected region: root note, lowest and highest key, lowest and highest velocity, tune (-100 to 100 ct), gain (-24 to 24 dB), pan, crossfade length (0 to 5 s), round-robin sequence position and length, choke group and the group it is cut by (off by), loop mode (none, one-shot, continuous, sustain), reverse, and "overrides: clear" to remove a region's own settings so it follows the track again. |
| Load SFZ... | Reads an SFZ file with its audio files (it needs the files chosen with it). Warnings from the reader are counted in the status line. |
| Map folder... | Maps a folder of audio files onto the keyboard by file name and detected pitch (automatic mode). |
| Slice... | Cuts the selected sample into regions on a grid or at transients. |
| Export SFZ... | Writes the program as an SFZ file. |
| Re-detect pitch | Runs the pitch detector again on the selected sample. |

### Controls by section

| Section | Control (parameter) | What it does | Range (default) |
|---|---|---|---|
| source | program | Chooses the program the track plays. | list |
| source | buffer | The audio file when there is no program. | list |
| source | key (`key`) | Root key of the file. | 0 to 127 (60) |
| source | shift, fine, pitch | Transpose in semitones, fine tune in cents, and a pitch offset in semitones. | -48 to 48 st (0), -100 to 100 ct (0), -24 to 24 st (0) |
| source | start, end | Play range inside the file, as a fraction. | 0 to 1 (0, 0) |
| source | reverse | Plays the file backwards. | off or on |
| amp | delay, attack, hold, decay, sustain, release | The amplitude envelope. | delay 0 to 10 s; attack 0.0005 to 10 s (0.002); hold 0 to 10 s; decay 0.001 to 20 s (1); sustain 0 to 1 (1); release 0.001 to 20 s (0.02) |
| amp | veltrack | How much velocity changes the level; negative reverses it. | -1 to 1 (1) |
| filter | filter | Off by default. Switches the filter on. | off |
| filter | cutoff, reso | Cutoff and resonance. | 20 to 20000 Hz (20000); 0 to 24 dB (0) |
| filter | fEnv, fAttack, fDecay, fSustain, fRelease | Filter envelope: depth in cents, then times and level. | fEnv -9600 to 9600 ct (0); times 0.0005 or 0.001 to 20 s; sustain 0 to 1 (0) |
| filter | fKey, fVel | Key following and velocity to the cutoff, in cents. | fKey 0 to 1200 (0); fVel -9600 to 9600 (0) |
| lfo | vibRate, vibDepth, vibDelay | Vibrato: rate, depth in cents and the delay before it starts. | 0.05 to 20 Hz (5); 0 to 1200 ct (0); 0 to 10 s (0) |
| lfo | lfoWave, lfoRate | A second LFO: wave (default triangle) and rate. | 0.05 to 40 Hz (2) |
| lfo | lfoCutoff, lfoAmp | How far that LFO moves the cutoff (cents) and the level. | 0 to 9600 ct (0); 0 to 1 (0) |
| voice | gate | Plays only while the key is held. | off or on |
| voice | poly | Number of voices. | 1 to 64 (32) |
| voice | choke | A group letter (A to D); a new note in a group stops the others in it. | none |
| voice | loop | Loops the file. | off or on |
| voice | level | Output gain. | 0 to 1.5 (1) |

## The sequencer

The sampler has no sequencer of its own. A sampler track is a track of the song like any other, and its notes come from the song's sequencer. A track of type `sampler` plays one audio file from the song's audio list (`params.buffer`) or a program (`params.program`). Audio files are stored by reference: the song holds their names, never their bytes. In the host, a sampler track is filed in the drums family.

Separate from the sampler, an audio track (`app/engine/audiotrack.js`) plays a whole file on the timeline as a clip. A clip is not stretched in time.

Not built: slicing a sample straight into a new track (`sliceToTrack`). The Slice button makes regions in a program instead.

## Quick start

1. Add a sampler track to a song and open its device window.
2. Press Load SFZ... and choose an SFZ file with its audio files, or press Map folder... and choose a folder of audio files.
3. Check the zone map shows rectangles for the regions. Click one and look at its root key and key range in the region panel.
4. Put a few notes on the track (or audition a key) and press play.
5. Move AMP release and attack, switch FILTER on and move CUTOFF. Press Export SFZ... to save the program.

## How it differs from the original

There is no original. These are the limits of what has been checked, from the Box Crew's research (`docs/research/2026-11-09-box-crew/transcripts/B1-sampler.md`) and `RESEARCH.md`. Nobody has listened to the sampler against any other.

- **Measured.** The SFZ reader and writer round-trip 60 opcodes; the YIN pitch detector found the pitch within 3 cents on test tones from 41 to 1046 Hz; the baked loop crossfade cut the seam error from 0.399 to 0.0003.
- **Not checked.** The chunk layout used to read loop and root information from WAV files (`smpl` and `acid`) and several SFZ defaults are assumptions from the author's knowledge and were not checked against the SFZ specification. The research could not fetch the SFZ documentation pages directly; it saw search results only.
- **Not built.** `sliceToTrack`. A pitch or time stretch of a clip.
- **Settings left at SFZ conventions.** The units on the face follow the engine's rows; SFZ uses dB, percent and cents, and `toSfz` and `parseSfz` convert them.

## How it is made

The instrument is `Synths.create(ctx, 'sampler')` in `app/engine/synths.js`. It plays decoded audio buffers through ordinary Web Audio nodes (buffer sources, a filter and gain nodes). Regions, SFZ reading and writing, folder mapping, slicing and pitch detection are plain code in `app/engine/programs.js`, which has no audio context and runs in Node. The Host gives the sampler its buffer resolver (`app/engine/host.js`). The face is drawn by `app/ui/facedefs.js`. It is checked by `tools/synths-check.js`, `tools/faces-check.js` and the engine's `selfcheck.js`.

## The original's documents

The sampler has no maker's document. SFZ is a format specified by a community; the research saw these pages only as search results, because direct fetches were refused. They are named here so a reader can find the specification; none was read in full.

| Document | Where it can be read |
|---|---|
| SFZ format opcode pages, for example loop mode | https://sfzformat.com/opcodes/loopmode |
| SFZ format, loop crossfade | https://sfzformat.com/opcodes/loop_crossfade |
| LinuxSampler SFZ opcode table | https://linuxsampler.org/sfz |

## Sources

Repository files used: `app/engine/synths.js` (the sampler instrument and its spec), `app/engine/programs.js`, `app/engine/host.js`, `app/engine/songdoc.js`, `app/engine/audiotrack.js`, `app/ui/facedefs.js` (`Faces.define('sampler')`), `RESEARCH.md` (the sampler section), `docs/research/2026-11-09-box-crew/transcripts/B1-sampler.md`.

## Not explained from the code

- The two pitch offsets `shift` (semitones) and `pitch`: the spec has both and the code gives no note on how they differ for a user.
- The `start` and `end` rows are fractions of the file in the instrument's spec, while a region's `offset` and `end` are frames of the original file; this manual could not state from the code which the hero's handles edit in each case.
