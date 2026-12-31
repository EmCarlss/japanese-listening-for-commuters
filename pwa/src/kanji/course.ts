import { buildKanjiCourse, type CourseData, type KanjiCourse } from "../../shared/learner/course.ts";
import { loadKanjiData } from "./data.ts";

// First 12 hex digits of the file's SHA-256. The service worker versions its cache by file name.
export const courseDataUrl = "/data/reading-course-27dcb88fe635.json";
let loading: Promise<KanjiCourse> | undefined;

async function readCourse() {
  const [kanji, response] = await Promise.all([loadKanjiData(), fetch(courseDataUrl)]);
  if (!response.ok) throw new Error(`Kanji course unavailable (${response.status}).`);
  return buildKanjiCourse(kanji, await response.json() as CourseData);
}

/** Local, read-only catalogue. Opening it does not imply exposure or change any review card. */
export function loadKanjiCourse(): Promise<KanjiCourse> {
  loading ??= readCourse().catch(error => {
    loading = undefined;
    throw error;
  });
  return loading;
}
