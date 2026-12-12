import type { ProviderInfo } from "../../shared/api.ts";
import type { SpeechForm, SpeechSpeed } from "../../shared/audio/speech.ts";
import type { SpeechProvider, Synthesis, SynthesisRequest } from "./provider.ts";
import { samplesToWav } from "./wav.ts";

// A mock speech provider for development and automated tests. It renders each character as a short tone, with
// pauses at punctuation, and returns exact character timing like a provider with alignment. It is not speech and is
// labelled as such everywhere it appears. It makes no network request and costs nothing.

const sampleRate = 24_000;
const stretch: Record<SpeechSpeed, number> = { natural: 1, slow: 1.45, "very-slow": 2 };
const voices: Record<string, number> = { "tone-low": 150, "tone-high": 230 };

function characterDuration(char: string) {
  if (/[、,]/u.test(char)) return 0.26;
  if (/[。.!?！？]/u.test(char)) return 0.34;
  if (/[\p{P}\p{S}]/u.test(char)) return 0.12;
  if (/\s/u.test(char)) return 0.08;
  if (/\p{Script=Han}/u.test(char)) return 0.2;
  return 0.12;
}

export class MockSpeechProvider implements SpeechProvider {
  readonly info: ProviderInfo = {
    id: "mock",
    label: "Mock voice (tones, not speech)",
    mock: true,
    models: [{
      id: "mock-tones",
      label: "Mock tones",
      generatedSpeeds: ["natural", "slow", "very-slow"],
      alignment: true,
      unitPauses: true,
      estimatedUsdPer1kChars: 0,
      note: "Synthetic tones with exact timing, for development and tests. Not speech.",
    }],
    voices: [{ id: "tone-low", label: "Low tone" }, { id: "tone-high", label: "High tone" }],
  };

  params(model: string, speed: SpeechSpeed, form?: SpeechForm) {
    if (model !== "mock-tones") return undefined;
    return { stretch: stretch[speed], sampleRate, ...(form ? { pauses: "gaps" } : {}) };
  }

  estimate() {
    return 0;
  }

  async synthesize(request: SynthesisRequest): Promise<Synthesis> {
    const factor = stretch[request.speed];
    const base = voices[request.voice] ?? 180;
    const characters = Array.from(request.text);
    const lead = 0.15;
    const starts: number[] = [];
    const ends: number[] = [];
    let time = lead;
    // Units: a pause after the last character of each unit but the last.
    const unitEnds = new Set<number>();
    if (request.form) {
      let offset = 0;
      request.form.units.forEach((unit, index) => {
        offset += Array.from(unit).length;
        if (index < request.form!.units.length - 1) unitEnds.add(offset - 1);
      });
    }
    characters.forEach((char, index) => {
      const duration = characterDuration(char) * factor;
      starts.push(Number(time.toFixed(4)));
      time += duration;
      ends.push(Number(time.toFixed(4)));
      if (request.form && unitEnds.has(index)) time += request.form.pauseMs / 1000;
    });
    const total = time + 0.2;
    const samples = new Float32Array(Math.ceil(total * sampleRate));
    characters.forEach((char, index) => {
      if (/[\p{P}\p{S}\s]/u.test(char)) return;
      const code = char.codePointAt(0) ?? 0;
      const frequency = base * (1 + ((code % 9) - 4) * 0.035);
      const from = Math.floor(starts[index] * sampleRate);
      const to = Math.floor(ends[index] * sampleRate);
      const length = to - from;
      for (let sample = 0; sample < length; sample++) {
        const t = sample / sampleRate;
        const envelope = Math.min(1, sample / (0.012 * sampleRate), (length - sample) / (0.03 * sampleRate));
        const wave = Math.sin(2 * Math.PI * frequency * t) + 0.45 * Math.sin(4 * Math.PI * frequency * t) + 0.2 * Math.sin(6 * Math.PI * frequency * t);
        samples[from + sample] = 0.22 * envelope * wave;
      }
    });
    return {
      audio: samplesToWav(samples, sampleRate),
      mimeType: "audio/wav",
      alignment: { characters, starts, ends },
      durationSec: samples.length / sampleRate,
      costUsd: 0,
    };
  }
}
