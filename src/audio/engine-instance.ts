/** The app's single AudioEngine. Screens and debug hooks share this one object. */
import { createAudioEngine } from "./engine";

export const audioEngine = createAudioEngine();
