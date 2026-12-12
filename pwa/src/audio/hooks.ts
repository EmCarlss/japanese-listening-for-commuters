import { useEffect, useState } from "react";
import { activeTokenIndex } from "../../shared/audio/timing.ts";
import { useApp } from "../app/context.tsx";
import type { PlaybackState } from "./controller.ts";

export function usePlayback(): PlaybackState {
  const { controller } = useApp();
  const [state, setState] = useState(controller.state);
  useEffect(() => controller.subscribe(setState), [controller]);
  return state;
}

/**
 * The index of the word being spoken, read from the playing engine's clock on every animation frame and published
 * only when it changes, so highlighting follows the audio itself rather than a separate timer.
 */
export function useSpokenIndex(state: PlaybackState) {
  const [index, setIndex] = useState(-1);
  useEffect(() => {
    if (state.status !== "playing" || !state.tokens) {
      setIndex(-1);
      return;
    }
    const tokens = state.tokens;
    const handle = state.handle;
    let frame = 0;
    let last = -2;
    const tick = () => {
      const next = activeTokenIndex(tokens, handle.position());
      if (next !== last) {
        last = next;
        setIndex(next);
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [state]);
  return index;
}

/** The playback position in recording time, updated every animation frame while playing. */
export function usePosition(state: PlaybackState) {
  const [position, setPosition] = useState<number | null>(null);
  useEffect(() => {
    if (state.status !== "playing") {
      setPosition(null);
      return;
    }
    let frame = 0;
    const tick = () => {
      setPosition(state.handle.position());
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [state]);
  return position;
}

/**
 * The beats of a word articulation that are sounding now: from the recording's own timing when it has it (read from
 * the engine's clock every animation frame), otherwise the beats the current part sounds as a whole. During the
 * natural word every beat is lit. Null when no articulation is playing.
 */
export function useActiveBeats(state: PlaybackState): readonly number[] | null {
  const [beats, setBeats] = useState<readonly number[] | null>(null);
  useEffect(() => {
    if (state.status !== "articulating") {
      setBeats(null);
      return;
    }
    if (state.role === "natural") {
      setBeats(Array.from({ length: state.plan.beats }, (_, index) => index));
      return;
    }
    const times = state.beatTimes;
    const handle = state.handle;
    if (!times || !handle) {
      setBeats(state.wholeBeats);
      return;
    }
    let frame = 0;
    let last = -2;
    const tick = () => {
      const position = handle.position();
      let active = -1;
      for (const [index, time] of times.entries()) if (time.start <= position) active = index;
      if (active !== last) {
        last = active;
        setBeats(active === -1 ? [] : [times[active].beat]);
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [state]);
  return beats;
}
