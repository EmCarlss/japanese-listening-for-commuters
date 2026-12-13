import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { canonicalJson } from "../../shared/audio/speech.ts";
import type { NewsReport } from "../../shared/news/model.ts";
import { type Database, getSetting, setSetting } from "../db.ts";

// Signs the news reports this server verified, so that it can recognise them when a lesson is requested later
// without keeping a copy. The catalogue lives on the learner's device; a report sent back with a lesson request is
// accepted only if its signature matches, so a client cannot add sources, dates or facts that were never retrieved.
// The key is generated on first use and kept in the server's own database on the durable volume. It is not a provider
// credential and never leaves the server. If the database is replaced, earlier reports no longer verify and the
// learner is asked to refresh.

const settingKey = "news_signing_key";
const domain = "jlc-news-report-v1\n";

export type UnsignedReport = Omit<NewsReport, "signature">;

export class ReportSigner {
  readonly #key: Buffer;

  constructor(db: Database) {
    let hex = getSetting<string | null>(db, settingKey, null);
    if (typeof hex !== "string" || !/^[0-9a-f]{64}$/u.test(hex)) {
      hex = randomBytes(32).toString("hex");
      setSetting(db, settingKey, hex);
    }
    this.#key = Buffer.from(hex, "hex");
  }

  #mac(report: UnsignedReport) {
    return createHmac("sha256", this.#key).update(domain + canonicalJson(report)).digest();
  }

  sign(report: UnsignedReport): NewsReport {
    return { ...report, signature: this.#mac(report).toString("base64url") };
  }

  verify(report: NewsReport) {
    const { signature, ...rest } = report;
    if (typeof signature !== "string") return false;
    const given = Buffer.from(signature, "base64url");
    const expected = this.#mac(rest);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }
}
