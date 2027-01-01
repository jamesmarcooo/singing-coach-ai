/** The app's single ToneGenerator, on the shared engine (screens and debug hooks share it). */
import { audioEngine } from "./engine-instance";
import { createToneGenerator } from "./tone";

export const toneGenerator = createToneGenerator(audioEngine);
