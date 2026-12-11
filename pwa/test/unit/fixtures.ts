import { labMaterial, materialAsOutput } from "../../shared/lab/material.ts";
import type { Lesson } from "../../shared/lesson/model.ts";
import type { LessonSettings } from "../../shared/lesson/settings.ts";
import { validateLesson } from "../../server/lesson/validate.ts";

export const today = () => new Date().toISOString().slice(0, 10);

export function settings(overrides: Partial<LessonSettings> = {}): LessonSettings {
  return { source: "topic", topic: "Test", sentenceCount: 3, supportLanguage: "en", register: "natural", date: today(), ...overrides };
}

/** Lesson output in the model's format: `count` sentences cycled from the authored material. */
export function output(count = 3) {
  return {
    title: "Test lesson",
    topic: "Authored sentences",
    stories_used: [],
    sentences: Array.from({ length: count }, (_, index) => materialAsOutput(labMaterial[index % labMaterial.length])),
  };
}

export function lesson(count = 3, overrides: Partial<LessonSettings> = {}): Lesson {
  const result = validateLesson({
    id: "11111111-1111-4111-8111-111111111111",
    createdAt: new Date().toISOString(),
    settings: settings({ sentenceCount: count, ...overrides }),
    output: output(count),
    sources: [],
    provenance: { generator: "test", promptVersion: "test", repaired: false },
  });
  if (!result.ok) throw new Error(result.issues.join("; "));
  return result.lesson;
}

/** A fake fetch that answers each request with the next handler's response and records the requests. */
export function fakeFetch(handlers: ((url: string, init: RequestInit) => Response | Promise<Response>)[]) {
  const calls: { url: string; init: RequestInit; body: unknown }[] = [];
  const fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    let body: unknown = init.body;
    if (typeof init.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    calls.push({ url, init, body });
    const handler = handlers[Math.min(calls.length - 1, handlers.length - 1)];
    return handler(url, init);
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
