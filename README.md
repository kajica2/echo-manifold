# ECHO · Harmonic Manifold 5.0

A standalone generative audio engine. WebAudio only — no media library, no
audio file, no microphone. The browser generates everything in real time.

Designed **mobile-first**: the control deck is a floating glass island, the
macro field (all 5 sliders + global tune) lives in a collapsible bottom dock
on phones, and the layout stacks cleanly from 320px up to desktop.

## What it does

- **30 formulas** across 9 sections (Spacetime, Cosmic Scale, Genesis,
  Quantum Field, Tesla Manifold, Vortex Ecology, Fundamental Flux, Harmonic
  Laws, The Omega)
- **7 generative modes** layered on top of any active formula, chosen from a
  grouped mode picker (`M`):
  - **∞ Ambient (Eno)** — asynchronous drifting cloud layers
  - **◴ Euclidean** — geometric polyrhythms (Bjorklund algorithm)
  - **@ Chaos** — fluid melodies driven by the Lorenz attractor
  - **Φ Phi** — recursive timing based on the golden ratio
  - **▦ Cellular** — evolving arpeggios using Rule 30 automata
  - **⊞ Turing Machine** — 16-bit shift register; Thermal sets drift / lock
  - **⇄ Markov Chain** — weighted scale transitions; Thermal sets gravity / leap
- **Perlin Drift modulation layer** — smooth 1-D noise that slowly moves
  Thermal, Polarity, Density and Tune over any mode; toggle it in the picker
- **Modulation matrix (`?` → Mod)** — up to 4 continuous modulation slots:
  Source (Perlin Drift, LFO Sine, Chaos Lorenz, Random Walk) → Target
  (Thermal, Polarity, Resonance, Density, Tune) with bipolar Depth (±100%)
  and Rate (Slow / Medium / Fast). Sources layer on top of macro settings in
  real time (100% depth = ±12 st on Tune, ±0.5 on macros), run alongside the
  independent Perlin Drift layer, and persist in saved state, presets and
  shared URLs.
- **Intent sessions** — one-tap presets that pick formula, mode and macros for
  you: Meditation, Awareness, Calm Abiding, Timed Session and Random. A
  second group — **Improvisation · Five Modes of Creative Flow** — adds
  practice backdrops, each with a one-line prompt:
  - **◌ Listen** — Dark Matter + Ambient, sparse and spacious; *wait two
    breaths, answer with one long tone, leave space.*
  - **∿ Pulse** — Vortex 3-6-9 + Euclidean polyrhythms; *lock one rhythm,
    add a second voice, take one away.*
  - **⇄ Weave** — The Present + Markov chain; *trade two-bar phrases with
    the engine and leave room for its reply.*
  - **↝ Drift** — Duality + Lorenz chaos with Perlin Drift on; *work only
    with texture, dynamics and articulation.*
  - **▲ Surge** — Radiant Energy + Turing Machine; *start locked and quiet,
    raise intensity in waves, peak once, then let it fall away.*
  **Session length** is selectable for every intent in the Sessions tab:
  presets 5/10/15/20/30/45/60/90 min, any custom value from 1–240 min, or
  open-ended `∞`. Timed sessions self-fade over the final 8 seconds and stop
  cleanly. **Composition forms** shape the session over its length:
  - **Steady** — no structural change
  - **Arc** — sparse intro → build → peak → release (Density, Thermal,
    Resonance, Polarity and Tune)
  - **Wave** — three slow swells of density and brightness
  - **A/B** — alternates the starting formula with its paired formula in the
    same section (A · B · A · B) via crossfades
  - **Odyssey** — steps through four formulas of the active section at even
    boundaries

  Sessions pin the formula (unless the form changes it), keep the screen awake,
  and remember your last intent so you can resume it. Deep links accept
  `?intent=…`, any `minutes=1–240`, and `form=steady|arc|wave|ab|odyssey` for
  every intent. Creative-flow modes deep-link with
  `?intent=flow-listen|flow-pulse|flow-weave|flow-drift|flow-surge`.
- **Complete-session MP3** — arm **Record complete session → MP3** in the
  Sessions tab before starting a timed session, or use the **Complete session
  MP3** panel in the Export tab to pick an intent, composition form and length
  and press **Start & record session MP3**. ECHO records the full arrangement
  from the master bus — length, composition changes and the final fade — then
  auto-encodes and downloads an MP3 named
  `echo-<formula>-<form>-<minutes>m-<timestamp>.mp3`, ready to use as the
  foundation for a complete song.
- **Capture & share** — record live output to MP3 (128–320 kbps, 192 default;
  encoded in a worker, auto-download on stop) or export 15/30/60 s WAV (16-bit
  stereo); save browser-local presets or share exact patches with a URL.
- **DDSP VST bridge + auto-detected instruments (optional, macOS)** —
  render through Magenta's **DDSP-VST** and other Audio Units installed on
  the Mac. The bridge auto-detects:
  - **DDSP Effect** (timbre transfer from a live capture) and **DDSP Synth**
    (neural instrument, plays an auto-generated slow pentatonic phrase) with
    their shape/envelope controls;
  - every other third-party **AU instrument** installed (Kontakt, Reaktor,
    bx_oberhausen, etc.) — rendered with the same generated phrase and the
    plugin's default patch, with graceful near-silent/peak warnings;
  - **11 embedded DDSP models** (Flute, Violin, Trumpet, Saxophone, Bassoon,
    Clarinet, Melodica, Sitar, Trombone, Tuba, Vowels) plus any user-trained
    `*.tflite` models dropped into `~/Documents/Magenta/DDSP/Models`;
  - **VST3 bundles** in `/Library/Audio/Plug-Ins/VST3` and
    `~/Library/Audio/Plug-Ins/VST3`, listed in the field guide's Detected
    panel (hosting runs through the matching Audio Unit build).
  The **DDSP** tab captures a short WAV for DDSP Effect (no capture needed
  for instruments), renders through the loopback bridge, and auto-downloads
  the 44.1 kHz 16-bit stereo WAV.
- **Harmonic base tuning** — set the reference frequency (100–999 Hz, default
  432) by typing a 3-digit number or selecting a preset in the field guide's
  **Tuning** tab (432 Natural · Earth, 440 Concert, 528 Transformation, 639
  Connection, 741 Expression, 852 Intuition, 963 Unity, 396 Liberation, 417
  Change, 285 Vitality, 174 Foundation, 369 Tesla 3-6-9). The same value is
  editable in the header/dock Tune cluster, and the welcome screen points to
  `? → Tuning`. Every formula and generator scales by `base / 432`, semitone
  Tune transposes on top, the status pill updates (`528HZ ALIGNED`), and the
  setting persists with sessions/presets/URLs.
- **Per-frame visualizer** that maps the active formula to a Canvas 2D
  shape (black hole, DNA helix, torus, cymatics, chaos attractor, etc.)
- **Installable PWA** — works offline with no runtime CDN; light / dark themes
  persist and follow the system preference.
- **Why page** — the marketing/field-guide page lives at `why.html`
  (<https://kajica2.github.io/echo-manifold/why.html>) with its own light/dark
  toggle synced to the app; its session cards deep-link into the app with
  `?intent=meditation|awareness|calm|timed&minutes=20|random`.
- **Reload behaviour** — ENGAGE resumes the last active formula (or starts the
  `intent` from the URL), and sessions remember the last intent for one-tap
  resume from the Sessions pane.

## Design system

- **Self-hosted type** — Geist Variable + Geist Mono (OFL) served from
  `public/fonts/`, no runtime CDN (per the no-runtime-CDN constraint).
- **Ethereal glass** language: OLED blacks, hairline borders, double-bezel
  (nested shell + core) cards, ambient orb field + film grain.
- **Motion** — custom cubic-bezier springs, staggered entry reveals,
  magnetic button physics; `prefers-reduced-motion` disables drift and
  freezes the visualizer.
- **Mobile-first layout** — floating island header (detached, not
  edge-to-edge), mobile-only **Studio dock** (macro sliders + tune,
  collapsible, safe-area aware), horizontal section chips, `100dvh` shell.
- **Light / dark themes** — `data-theme` token system; toggle in the island
  header (sun/moon), persisted to `localStorage`, honors system preference
  when unset, no theme-flash (inline head bootstrap). The visualizer stage
  and waveform strip stay dark in both themes — glow synthesis doesn't
  survive on white — framed as a deliberate "dark portal."
- **Accessibility** — real `<label>`s on all sliders, keyboard-operable
  formula cards, labeled icon buttons, focus-managed dialog, live regions
  for title/description, contrast-checked tokens in both themes.

## Run locally

```bash
npm install
npm run dev      # http://localhost:5174
```

## Build for production

```bash
npm run build    # outputs dist/ (HTML minified with inline CSS/JS)
npm run preview  # http://localhost:4173
```

### Test

```bash
npx playwright install chromium   # once
npm test                          # builds dist/ then runs Playwright smoke tests
```

Playwright covers boot/crossfade/stop, mode picker + Turing/Markov/Perlin Drift
persistence, restored-formula resume + `?intent=` deep links, selectable
session lengths (preset/custom/open-ended/deep-link), composition forms
(Arc/Wave automation, A/B + Odyssey formula crossfades, reset on end),
complete-session auto MP3 recording, worker MP3
recording + fallback, DDSP bridge health/model persistence/capture + download
and offline state, auto-detected instrument engines + user models + instrument
rendering without capture, offline auto-recheck/heartbeat, modulation matrix
(Perlin/LFO to targets, bipolar depth, persistence and reset) (with a mocked local bridge), creative-flow session
modes, theme sync between app and
`why.html`, keyboard shortcuts, responsive overflow at 320–1440 px and PWA
precache contents. CI runs the suite before the Pages deploy.

The build pipeline minifies `dist/index.html` and `dist/why.html` with
`html-minifier-terser` before the PWA service worker hashes its precache
manifest, so shipped files stay small (~36% smaller app HTML) and offline
caches stay consistent.

## Deploy

Deployed to **GitHub Pages** via GitHub Actions (`.github/workflows/deploy.yml`).
Push to `main` and the site rebuilds + publishes automatically:

<https://kajica2.github.io/echo-manifold/>

## DDSP VST integration (macOS)

Browsers cannot load native VST/AU plugins, so ECHO talks to a tiny local
bridge that auto-detects and hosts the plugins installed on your Mac:

1. Install [Magenta DDSP-VST](https://github.com/magenta/ddsp-vst) — the
   `DDSP Effect` and `DDSP Synth` Audio Units in
   `~/Library/Audio/Plug-Ins/Components` or
   `/Library/Audio/Plug-Ins/Components` (Xcode Command Line Tools required for
   `swiftc`). Other installed Audio Unit instruments are detected
   automatically; nothing else is required to try them.
2. Start the bridge (Python 3.9+ stdlib only; it compiles the Swift host
   helper on first run):

   ```bash
   python3 scripts/ddsp_bridge.py            # http://127.0.0.1:8721
   python3 scripts/ddsp_bridge.py --port 9000
   ```

3. Open ECHO → `?` → **DDSP** → wait for **Bridge online**. The **Engine**
   dropdown lists **DDSP Effect**, **DDSP Synth** and every other detected AU
   instrument; **Timbre model** lists embedded + user-trained DDSP models;
   **Detected VST / AU plugins on this Mac** shows the full scan (AU
   instruments + VST3 bundles). Pick a setup and render — the WAV downloads
   automatically. Rendering runs in real time; instruments do not need the
   engine to be playing or a capture.

How it works:

- `scripts/ddsp_bridge.py` — loopback-only (`127.0.0.1`) HTTP service with
  `GET /health` (models, engines, detected AUs/VST3s) and `POST /render`;
  validates payloads/parameters and calls the host helper. User models are
  read from `~/Documents/Magenta/DDSP/Models/*.tflite` by their `export_time`
  metadata; VST3 bundles are scanned from the standard macOS folders. CORS
  headers include `Access-Control-Allow-Private-Network` for public-origin →
  loopback requests from GitHub Pages.
- `scripts/ddsp-host.swift` — native macOS host (`AVAudioEngine` +
  `AVAudioUnit`) that:
  - lists DDSP plugins and every third-party `kAudioUnitType_MusicDevice`
    instrument via `AVAudioUnitComponentManager`;
  - renders **effects** by playing a 44.1 kHz stereo WAV buffer through the AU
    (DDSP model picked via the plugin's `modelTimestamp` state, normalized AU
    parameters applied);
  - renders **instruments** via `AVAudioUnitMIDIInstrument` — a slow E-minor
    pentatonic phrase (root E4) is sent as MIDI notes for the chosen length,
    with DDSP Synth's Attack/Decay/Sustain/Release envelope exposed;
  - trims plugin latency and writes a 16-bit stereo 44.1 kHz WAV.
  It runs the AU in real time because DDSP-VST skips model loading in
  offline/non-realtime hosts (which is why offline renderers like `pedalboard`
  return silence for DDSP Effect).
- The web app's DDSP tab persists engine/model/slider/length settings in
  `localStorage` (`echo-ddsp-settings`), shows a **Bridge offline** state with
  the setup command when the bridge is not running, and lets you override the
  bridge URL with `localStorage['echo-ddsp-bridge-url']` or
  `window.ECHO_DDSP_BRIDGE`. While the DDSP pane is open it keeps checking the
  bridge automatically — every 2.5 s when offline (so it reconnects as soon as
  the helper starts) and an 8 s heartbeat while online — and also rechecks on
  window focus/visibility. Polling pauses when you leave the pane or hide the
  tab.

## Controls

| Key | Action |
|---|---|
| `←` / `→` | Previous / next formula |
| `↑` / `↓` | Global tune (semitones) |
| `Space` / `Enter` | Engage / Null |
| **Base Hz** | Type or select in **? → Tuning** (or the Tune cluster): any 3-digit reference (100–999 Hz); all formula frequencies scale by base/432 (default 432), semitone Tune stacks on top |

| Slider | Effect |
|---|---|
| Thermal | Chaos & jitter |
| Polarity | Stereo width & hue shift |
| Resonance | Filter Q & bloom |
| Density | Harmonics & particle count |
| Master | Output gain |
| Gen mode (top-right pill) | Cycles through Off → Eno → Euclid → Chaos → Phi → Cell |

## Credits

Verbatim port of a Gemini Canvas artifact titled "Harmonic Manifold 5.0
(Definitive)" / "ECHO: Aetheric Manifold — Quantum Resonance Engine v5.0".

Math + audio synthesis + visualizer branches ported as-is. The CDN
dependencies in the original (Tailwind script + Google Fonts) were
inlined as static CSS with self-hosted fonts (Geist / Geist Mono), per the
no-runtime-CDN constraint of the parent project (Sainted Word Records / SWR
engine).

## License

The audio synthesis, visualizer code, and visual design are released under
the MIT license. The conceptual framing (e.g. "432Hz alignment", "Tesla
3-6-9 vortex") is the original author's creative writing and ships
unchanged.

## Related

- Parent project: [kajica2/sainted-word-records](https://github.com/kajica2/sainted-word-records)
- The ECHO engine also lives in that repo as a variant at
  `/versions/echo-manifold.html`.
