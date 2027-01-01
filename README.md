# Singing Coach AI

A local-first, browser-based singing coach for adult beginners who think they are "tone deaf":
vocal range test, live pitch training, ear training, song practice and karaoke song recommendations
(OPM + US karaoke staples), with an encouraging coaching summary after each session.

- Runs entirely in your browser. Your audio never leaves your device.
- Ships no songs, lyrics or charts. You bring your own.
- MIT licensed.

Status: **week 2**: the first-run journey (welcome, mic check, warm-up, a pitch-matching and listening baseline, and an encouraging result), saved in the browser with backup export and import. Free practice uses the live pitch line from week 1 (`docs/adr/0002-live-pitch-engine.md`).

## Run locally

Needs Node 22 (>=22.18).

```bash
npm install
npm run dev
```

Then open http://localhost:5173 (the mic works on localhost).

## Use it

**The first run.** The first time you open the app it walks you through about 6 minutes of setup:

1. **Welcome**, then **Let's start**.
2. **Mic check**: say hello at your normal volume and watch the level bar, then stay quiet for 2 seconds while the app listens to the room. If it's noisy you get a tip, and you can carry on anyway. Your mic choice is remembered.
3. **Warm-up**: four short cards (lip trills, humming glides, optional straw slides, yawn-sighs). You can skip it, but the app asks once first.
4. **Listen and sing**: two short games, and neither is a test. First, hum any comfortable note, then sing back 5 notes played in your own range (sliding around until it feels like the same note is fine). Second, listen to pairs of notes and pick the higher one, for a minute or two. Some pairs are very close on purpose, so guessing is part of it.
5. **Your starting point**: a plain-words summary of how your ear and voice are doing today, plus one thing to work on next. The numbers in cents are under **Advanced details**. You can do a 30-second cool-down here.

Nothing is sent anywhere: the results are saved in your browser. If you close the tab part-way, the first run starts over next time.

**Free practice.** From Home, choose **Free practice**, pick a target note with − and +, and press **Start**. The line shows your voice against the target as you hum or sing, and a few plain words tell you which way to go. Slide gently until it says "Right on!". Any octave counts, and quiet is fine.

**Find your range.** From Home, choose **Find your range (about 5 minutes)**. It needs a warm-up from the last 30 minutes; if there isn't one, **Warm up first** takes you through it and brings you back. Count from 1 to 5 in your speaking voice, slide up and down like a siren, then hold some notes. Stop when it starts to feel like effort: **That's enough** is always there during the slides and held notes. The result shows your comfortable notes on a piano keyboard strip (a first guess if it caught only a few held notes) and, with enough held notes, which voice type those notes fit. It is a snapshot: your range grows with training, and you can check your range again from Home. Note numbers are under **Advanced details**, and the result stays in your browser.

**Keep it easy.** Sing at a comfortable, speaking-level volume and stop when it starts to feel like effort. If singing hurts, stop. Hoarseness that lasts more than 2 weeks is worth checking with a doctor (ENT).

**Settings → backup.** Your progress lives only in this browser, so export a backup now and then. In **Settings**, **Export backup** downloads a file; **Import backup** replaces your current progress with one (it asks first, and a file that isn't a valid backup is refused without touching your data). Settings also lets you choose the tone you copy: soft (voice-like) or pure.

To redo the welcome steps, choose **Redo the welcome steps** on Home.
