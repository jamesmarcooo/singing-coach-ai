# Singing Coach AI

A local-first, browser-based singing coach for adult beginners who think they are "tone deaf":
vocal range test, live pitch training, ear training, song practice and karaoke song recommendations
(OPM + US karaoke staples), with an encouraging coaching summary after each session.

- Runs entirely in your browser. Your audio never leaves your device.
- Ships no songs, lyrics or charts. You bring your own.
- MIT licensed.

Status: **week 1**: the live pitch line (mic to note name and pitch line). See `docs/adr/0002-live-pitch-engine.md`.

## Run locally

Needs Node 22 (>=22.18).

```bash
npm install
npm run dev
```

Then open http://localhost:5173 (the mic works on localhost).
