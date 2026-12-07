// Verdict cache, backed by node:sqlite (built in — no dependency).
//
// Two reasons this exists, and the second matters more:
//   1. cost — a term is adjudicated once, ever.
//   2. the demo — a warm cache makes the whole pipeline instant, deterministic
//      and offline. On 12월 11일 the network is not in the critical path.
//
// Cached rows are DATES, not verdicts, so re-running with a different year or
// place re-judges locally without touching the model.

import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { ROOT } from "./lexicon.mjs";

// Rows the offline fixture wrote. They are stand-ins, not answers, and they must
// never be read back: a run with a real key would find 동헌 cached as "연대 모름"
// and never ask, which is how a fixture turns into a permanent wrong answer.
// Nothing is lost by refusing them — lib/model.mjs reads the fixture file
// directly, so the offline path does not need the cache at all.
const FIXTURE = "offline-fixture";

export function openCache(file = join(ROOT, "data/cache.sqlite")) {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS term_dates (
      region         TEXT NOT NULL,
      term           TEXT NOT NULL,
      category       TEXT,
      available_from INTEGER,       -- NULL = the model said 모름
      usage_from     INTEGER,
      usage_note     TEXT,
      note           TEXT,
      confidence     TEXT,
      model          TEXT NOT NULL,
      created_at     TEXT NOT NULL,
      PRIMARY KEY (region, term)
    );
    CREATE TABLE IF NOT EXISTS spans (
      scene_hash  TEXT NOT NULL,    -- text + era, so an edit re-runs extraction
      payload     TEXT NOT NULL,
      model       TEXT NOT NULL,
      created_at  TEXT NOT NULL,
      PRIMARY KEY (scene_hash)
    );
  `);

  // Caches written before the rule above still hold fixture rows. Clear them
  // on open rather than leaving a trap for the first run with a key.
  db.prepare("DELETE FROM term_dates WHERE model = ?").run(FIXTURE);
  db.prepare("DELETE FROM spans WHERE model = ?").run(FIXTURE);

  const getTerm = db.prepare("SELECT * FROM term_dates WHERE region = ? AND term = ? AND model <> ?");
  const putTerm = db.prepare(`
    INSERT INTO term_dates (region, term, category, available_from, usage_from, usage_note, note, confidence, model, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(region, term) DO UPDATE SET
      category=excluded.category, available_from=excluded.available_from,
      usage_from=excluded.usage_from, usage_note=excluded.usage_note,
      note=excluded.note, confidence=excluded.confidence,
      model=excluded.model, created_at=excluded.created_at
  `);
  const getSpans = db.prepare("SELECT payload FROM spans WHERE scene_hash = ? AND model <> ?");
  const putSpans = db.prepare(`
    INSERT INTO spans (scene_hash, payload, model, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(scene_hash) DO UPDATE SET
      payload=excluded.payload, model=excluded.model, created_at=excluded.created_at
  `);

  return {
    db,
    term(region, term) {
      const row = getTerm.get(region, term, FIXTURE);
      if (!row) return null;
      return {
        term: row.term,
        region: row.region,
        category: row.category,
        available_from: row.available_from, // null survives the round-trip as 모름
        usage_from: row.usage_from,
        usage_note: row.usage_note,
        note: row.note,
        confidence: row.confidence,
        model: row.model,
      };
    },
    saveTerm(region, t, model) {
      putTerm.run(
        region, t.term, t.category ?? null,
        t.available_from ?? null, t.usage_from ?? null, t.usage_note ?? null,
        t.note ?? null, t.confidence ?? null,
        model, new Date().toISOString(),
      );
    },
    spans(hash) {
      const row = getSpans.get(hash, FIXTURE);
      return row ? JSON.parse(row.payload) : null;
    },
    saveSpans(hash, spans, model) {
      putSpans.run(hash, JSON.stringify(spans), model, new Date().toISOString());
    },
    stats() {
      return {
        terms: db.prepare("SELECT COUNT(*) AS n FROM term_dates").get().n,
        scenes: db.prepare("SELECT COUNT(*) AS n FROM spans").get().n,
      };
    },
    close() { db.close(); },
  };
}
