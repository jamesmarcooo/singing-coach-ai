// Writes the synthetic WAV fixtures (git-ignored). Runs as Playwright's globalSetup and as
// `npm run fixtures`.
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { constant, silence, synth } from "../../tests/support/signals";
import { encodeWavPcm16 } from "../../tests/support/wav";

const SAMPLE_RATE = 48000;
const OUT_DIR = new URL("../../tests/fixtures/generated/", import.meta.url);

export default async function generateFixtures() {
  const fixtures = {
    "tone-224hz.wav": synth("sine", constant(224), 3, SAMPLE_RATE, 0.3),
    "silence.wav": silence(3, SAMPLE_RATE),
  };
  await mkdir(OUT_DIR, { recursive: true });
  for (const [name, samples] of Object.entries(fixtures)) {
    await writeFile(new URL(name, OUT_DIR), encodeWavPcm16(samples, SAMPLE_RATE));
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  await generateFixtures();
  console.log(`Fixtures written to ${fileURLToPath(OUT_DIR)}`);
}
