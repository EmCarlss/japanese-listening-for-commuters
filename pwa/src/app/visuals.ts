import { useEffect, useState } from "react";
import { canonicalJson, sha256Hex } from "../../shared/audio/speech.ts";
import type { Lesson } from "../../shared/lesson/model.ts";
import { lessonKind } from "../../shared/lesson/model.ts";
import type { SentenceVisual, VisualAsset, VisualPlan, VisualStyle } from "../../shared/visual/model.ts";
import { api } from "./api.ts";
import { get, put } from "./db.ts";

// Illustrations on the device. A lesson's visual plan is requested only when the learner asks to prepare images (one
// bounded call), and an image only when the learner reaches a sentence the plan marks as helpful. Images and plans
// are kept in IndexedDB; the server stores neither. One image serves every sentence of its group.

const planKey = (lessonId: string) => `visual-plan:${lessonId}`;

export async function loadPlan(lessonId: string) {
  return (await get("kv", planKey(lessonId))) as VisualPlan | undefined;
}

/** Asks the server where images would help in this lesson, and keeps the answer. */
export async function preparePlan(lesson: Lesson): Promise<VisualPlan> {
  const plan = await api.visualPlan({
    lessonId: lesson.id,
    kind: lessonKind(lesson),
    sentences: lesson.sentences.slice(0, 20).map(sentence => ({
      id: sentence.id,
      text: sentence.text,
      translation: sentence.translation,
      words: sentence.phrases.flatMap(phrase => phrase.tokens).flatMap(token => (token.kind === "word" ? [{ tokenId: token.id, text: token.text, meaning: token.meaning, ...(token.pos ? { pos: token.pos } : {}) }] : [])),
    })),
  });
  await put("kv", planKey(lesson.id), plan);
  return plan;
}

/** The image request for a sentence: the first sentence of its group decides the scene, so the group shares one. */
export function sentenceRequest(plan: VisualPlan, sentenceId: string): { scene: string; style: VisualStyle; alt: string } | undefined {
  const entry = plan.sentences.find(item => item.sentenceId === sentenceId);
  if (!entry?.helpful) return undefined;
  const lead = (entry.group ? plan.sentences.find(item => item.group === entry.group && item.helpful) : entry) as SentenceVisual;
  return lead.scene && lead.style ? { scene: lead.scene, style: lead.style, alt: lead.scene } : undefined;
}

/**
 * Deterministic assignment for the optional comparison: half of the helpful sentences, by a hash of lesson and
 * sentence, are heard without their image. The same sentence is always in the same condition.
 */
export async function withheld(lessonId: string, sentenceId: string) {
  return Number.parseInt((await sha256Hex(`${lessonId}|${sentenceId}`)).slice(0, 2), 16) % 2 === 1;
}

const imageKey = async (provider: string, request: { scene: string; style: VisualStyle }) => `${provider}:${await sha256Hex(canonicalJson({ scene: request.scene, style: request.style }))}`;

/** An image from the device, or generated once by the server and kept. */
export async function imageFor(provider: string, request: { scene: string; style: VisualStyle; alt: string }, allowGenerate: boolean): Promise<{ asset: VisualAsset; url: string } | undefined> {
  const key = await imageKey(provider, request);
  let stored = await get("visuals", key);
  if (!stored && allowGenerate) {
    const result = await api.visualImage(request);
    const bytes = Uint8Array.from(atob(result.data), char => char.charCodeAt(0)).buffer;
    stored = { asset: result.asset, bytes };
    await put("visuals", key, stored);
  }
  if (!stored) return undefined;
  return { asset: stored.asset, url: URL.createObjectURL(new Blob([stored.bytes], { type: stored.asset.mimeType })) };
}

/** The image for a sentence while it should be shown, with its object URL released afterwards. */
export function useSentenceImage(provider: string | undefined, request: { scene: string; style: VisualStyle; alt: string } | undefined, allowGenerate: boolean) {
  const [state, setState] = useState<{ asset: VisualAsset; url: string } | { error: string } | null>(null);
  const scene = request?.scene;
  const style = request?.style;
  useEffect(() => {
    if (!provider || !request) {
      setState(null);
      return;
    }
    let active = true;
    let url: string | undefined;
    imageFor(provider, request, allowGenerate).then(result => {
      if (!active) {
        if (result) URL.revokeObjectURL(result.url);
        return;
      }
      url = result?.url;
      setState(result ?? null);
    }, error => active && setState({ error: error instanceof Error ? error.message : String(error) }));
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, scene, style, allowGenerate]);
  return state;
}
