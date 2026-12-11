// Minimal WAV handling: reading the duration of a RIFF/WAVE file and wrapping raw 16-bit PCM in a WAV header.

export function isWav(bytes: Uint8Array) {
  return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WAVE";
}

/** Duration in seconds of a PCM WAV file, or undefined when the header cannot be read. */
export function wavDuration(bytes: Uint8Array): number | undefined {
  if (!isWav(bytes)) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let byteRate: number | undefined;
  while (offset + 8 <= bytes.length) {
    const id = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    let size = view.getUint32(offset + 4, true);
    if (id === "fmt " && offset + 16 <= bytes.length) byteRate = view.getUint32(offset + 16, true);
    if (id === "data") {
      // Streaming encoders may write 0 or 0xFFFFFFFF; use the bytes actually present.
      if (size === 0 || size === 0xffffffff || offset + 8 + size > bytes.length) size = bytes.length - offset - 8;
      return byteRate ? size / byteRate : undefined;
    }
    offset += 8 + size + (size % 2);
  }
  return undefined;
}

/** A WAV file around raw little-endian 16-bit PCM. */
export function pcm16ToWav(pcm: Uint8Array, sampleRate: number, channels = 1): Uint8Array {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const write = (offset: number, text: string) => [...text].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  write(0, "RIFF");
  view.setUint32(4, 36 + pcm.length, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, pcm.length, true);
  const result = new Uint8Array(44 + pcm.length);
  result.set(new Uint8Array(header), 0);
  result.set(pcm, 44);
  return result;
}

export function samplesToWav(samples: Float32Array, sampleRate: number) {
  const pcm = new Uint8Array(samples.length * 2);
  const view = new DataView(pcm.buffer);
  samples.forEach((sample, index) => view.setInt16(index * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true));
  return pcm16ToWav(pcm, sampleRate);
}
