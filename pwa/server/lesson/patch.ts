import * as z from "zod";
import type { Problem } from "./diagnostics.ts";
import { object, phrase as phraseFormat, token as tokenFormat } from "./schemas.ts";
import { phrase, token, type LessonOutput } from "./validate.ts";

type Word = z.infer<typeof token>;
type Field = Exclude<keyof Word, "text">;
type Target = {
  context: { path: string; [key: string]: unknown };
  schema: object;
  apply: (value: unknown) => boolean;
  priority: number;
  replaces?: (index: number) => boolean;
};

const record = z.record(z.string(), z.unknown());
const fields = Object.keys(tokenFormat.properties).filter((k): k is Field => k !== "text");

function sameKeys(data: Record<string, unknown>, keys: string[]) {
  return Object.keys(data).length === keys.length && keys.every(key => Object.hasOwn(data, key));
}

// Protect the matching prefix and suffix. Only ask for a segmentation of the exact
// uncovered span of the parent's text. No generated offsets, replacement prose or IDs.
function segmentTarget<T extends { text: string }>(
  path: string, sentence: string, text: string, parts: T[], format: object, validator: z.ZodType<T>, max: number,
): Target | undefined {
  let first = 0, end = parts.length, left = 0, right = text.length;
  while (first < end && text.startsWith(parts[first].text, left)) left += parts[first++].text.length;
  while (end > first && right - parts[end - 1].text.length >= left && text.endsWith(parts[end - 1].text, right)) {
    right -= parts[--end].text.length;
  }
  const span = text.slice(left, right);
  // A deletion needs a linguistic decision. Never silently remove an extra word.
  if (!span) return;
  return {
    priority: 0,
    replaces: index => index >= first && index < end,
    context: { path, sentence, exact_span: span, split_into: path.endsWith(".phrases") ? "phrases" : "tokens" },
    schema: { type: "array", items: format },
    apply(value) {
      const replacement = z.array(validator).min(1).max(max - first - (parts.length - end)).safeParse(value);
      if (!replacement.success || replacement.data.map(item => item.text).join("") !== span) return false;
      parts.splice(first, end - first, ...replacement.data);
      return true;
    },
  };
}

function wordTarget(path: string, sentence: string, phrase: string, word: Word, selected: Field[], priority: number): Target {
  return {
    priority,
    context: { path, sentence, phrase, word, fields: selected },
    schema: object(Object.fromEntries(selected.map(field => [field, tokenFormat.properties[field]]))),
    apply(value) {
      const parsed = record.safeParse(value);
      if (!parsed.success || !sameKeys(parsed.data, selected)) return false;
      const changes: Partial<Word> = {};
      for (const key of selected) {
        const field = token.shape[key].safeParse(parsed.data[key]);
        if (!field.success || !field.data?.trim()) return false;
        changes[key] = field.data;
      }
      Object.assign(word, changes);
      return true;
    },
  };
}

/** A one-use response contract built from trusted validator paths. The provider cannot choose where to write.
 * The copy is private to this attempt. Even a partially applied reply must pass full validation. */
export function planPatch(original: LessonOutput, problems: Problem[], issues: readonly string[], inputBudget: number) {
  const draft = structuredClone(original);
  const invalid = new Map(problems.map(p => [p.path, p.category]));
  const targets: Target[] = [];
  for (const [s, sentence] of draft.sentences.entries()) {
    const phrases = `sentences[${s}].phrases`;
    let phraseGap: Target | undefined;
    if (invalid.has(phrases)) {
      phraseGap = segmentTarget(phrases, sentence.text, sentence.text, sentence.phrases, phraseFormat, phrase, 12);
      if (!phraseGap) return;
      targets.push(phraseGap);
    }
    for (const [p, part] of sentence.phrases.entries()) {
      if (phraseGap?.replaces?.(p)) continue;
      const tokens = `${phrases}[${p}].tokens`;
      let tokenGap: Target | undefined;
      if (invalid.has(tokens)) {
        tokenGap = segmentTarget(tokens, sentence.text, part.text, part.tokens, tokenFormat, token, 100);
        if (!tokenGap) return;
        targets.push(tokenGap);
      }
      for (const [t, word] of part.tokens.entries()) {
        if (tokenGap?.replaces?.(t)) continue;
        const path = `${tokens}[${t}]`;
        const selected = fields.filter(f => invalid.has(`${path}.${f}`));
        if (!selected.length) continue;
        const core = selected.some(f => invalid.get(`${path}.${f}`) === "core");
        targets.push(wordTarget(path, sentence.text, part.text, word, selected, core ? 1 : 2));
      }
    }
  }
  const selected: Target[] = [];
  let input = "";
  for (const target of targets.sort((a, b) => a.priority - b.priority)) {
    const context = JSON.stringify(target.context);
    const reasons = issues.filter(issue => issue.startsWith(target.context.path + ":") ||
      issue.startsWith(target.context.path + ".")).join("\n");
    const next = `${input}fix${selected.length}: ${context}\n${reasons}\n`;
    if (Buffer.byteLength(next) > inputBudget || selected.length >= 25) break;
    selected.push(target);
    input = next;
  }
  if (!selected.length) return;
  const keys = selected.map((_, i) => `fix${i}`);
  const schema = object(Object.fromEntries(selected.map((t, i) => [keys[i], t.schema])));
  return {
    input,
    schema: { name: "lesson_corrections", schema },
    apply(answer: unknown) {
      const parsed = record.safeParse(answer);
      if (!parsed.success || !sameKeys(parsed.data, keys)) return;
      const accepted = selected.map((t, i) => t.apply(parsed.data[keys[i]]));
      return accepted.some(Boolean) ? draft : undefined;
    },
  };
}
