// The panel. Shows only 그때 없다 and 모름 — silence on everything else is the
// product. A tool that flags twenty things a paragraph gets switched off.

import { useState } from "react";

const MARK = { "그때 없다": "✕", "모름": "?", "적합": "✓", ok: "·" };

function EraChips({ era, onChange, regions, t }) {
  return (
    <div className="era">
      <label>
        <span>{t.year}</span>
        <input
          type="number"
          value={era.year}
          onChange={(e) => onChange({ ...era, year: Number(e.target.value) })}
        />
      </label>
      <label>
        <span>{t.place}</span>
        <input value={era.place} onChange={(e) => onChange({ ...era, place: e.target.value })} />
      </label>
      <label>
        <span>{t.region}</span>
        {/* The value stays Korean — it is what the lexicon is keyed by. Only
            the label the writer reads changes. */}
        <select value={era.region} onChange={(e) => onChange({ ...era, region: e.target.value })}>
          {regions.map((r) => <option key={r} value={r}>{t.regionName(r)}</option>)}
        </select>
      </label>
    </div>
  );
}

// The writer's own key, pasted here and kept by the app — never by us, and
// never by the window. It is POSTed once to 127.0.0.1, written to a file only
// the main process reads, and no response ever carries it back. What comes back
// is the last four characters, which is all this box needs to say "it's in".
//
// Any of the three key shapes works. The key itself says which company it
// belongs to, so there is no menu to pick first and no way to aim an OpenAI key
// at Anthropic.
function KeyBox({ status, onKey, t }) {
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);

  const send = async (key) => {
    setSaving(true);
    setErr(null);
    try { await onKey(key); setDraft(""); }
    catch (e) { setErr(e.message); }
    finally { setSaving(false); }
  };

  if (status.credentials) {
    return (
      <div className="keybox saved">
        <span>{t.keySaved(status.keyTail, status.provider, t.keySource(status.keySource))}</span>
        {status.keySource === "파일" && (
          <button className="link" onClick={() => send("")} disabled={saving}>{t.clear}</button>
        )}
      </div>
    );
  }

  return (
    <form className="keybox" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
      <input
        type="password"
        placeholder={t.keyPlaceholder}
        value={draft}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
      />
      <button type="submit" disabled={!draft.trim() || saving}>{t.save}</button>
      {err && <p className="keyerr">{err}</p>}
    </form>
  );
}

export default function Sidebar({
  era, onEra, regions, scenes, current, onScene,
  findings, showAll, onShowAll, status, busy, stale, ms, onJump, error,
  onDeep, onKey, deep, deepBusy, usages, notes, t, onLang,
}) {
  const shown = showAll
    ? findings
    : findings.filter((f) => f.verdict === "그때 없다" || f.verdict === "모름");
  const counts = findings.reduce((a, f) => ((a[f.verdict] = (a[f.verdict] ?? 0) + 1), a), {});

  // What the lexicon alone would have missed — the number the whole model path
  // exists to produce.
  const beyondLexicon = new Set(
    findings.filter((f) => f.origin === "model" || f.origin === "cache").map((f) => f.term),
  ).size;
  const tok = usages.reduce(
    (a, u) => ({
      in: a.in + u.input,
      out: a.out + u.output,
      cache: a.cache + u.cacheRead,
      // null for a model with no published price here — then show no figure
      // rather than a wrong one.
      cost: u.cost === null ? a.cost : (a.cost ?? 0) + u.cost,
    }),
    { in: 0, out: 0, cache: 0, cost: null },
  );

  return (
    <aside className="sidebar">
      <header>
        <h1>Timefit</h1>
        <select
          className="scene-pick"
          value={current}
          onChange={(e) => onScene(e.target.value)}
        >
          {scenes.map((s) => (
            <option key={s.name} value={s.name}>
              {s.isSample ? "● " : "○ "}{s.name}
            </option>
          ))}
        </select>
        <button className="lang-pick" onClick={onLang} title={t.langTitle}>
          {t.langLabel}
        </button>
      </header>

      <EraChips era={era} onChange={onEra} regions={regions} t={t} />

      <div className="bar">
        <span className={busy || deepBusy ? "dot busy" : stale ? "dot stale" : "dot"} />
        <span className="bar-text">
          {error ? t.error : busy ? t.reading : t.counts(shown.length, findings.length)}
        </span>
        {ms !== null && !busy && !deepBusy && !error && <span className="ms">{ms}ms</span>}
      </div>

      {error && <p className="error">{error}</p>}

      <div className="findings">
        {!error && shown.length === 0 && !busy && (
          <p className="empty">
            {t.nothing}
            {findings.length > 0 && t.passed(findings.length)}
          </p>
        )}

        {shown.map((f, i) => (
          <button
            key={`${f.term}-${f.start}-${i}`}
            className={`finding v-${f.verdict === "그때 없다" ? "gone" : f.verdict === "모름" ? "unknown" : f.verdict === "적합" ? "fit" : "ok"}`}
            onClick={() => onJump(f)}
          >
            <div className="finding-head">
              <span className="mk">{MARK[f.verdict] ?? "·"}</span>
              <span className="term">{f.term}</span>
              {/* 고춧가루 is dated through the 고추 entry — 사이시옷 makes them
                  different strings. Show which entry answered. */}
              {(f.listed ?? f.via) && <span className="via">← {f.listed ?? f.via}</span>}
              <span className="verdict">{t.verdict(f.verdict)}</span>
              {f.axis && <span className="axis">{t.axis(f.axis)}</span>}
              {/* The sentence spoke up for the word: 「장차 … 되실」,
                  「지금부터 … 전」. The underline stays; this says why it
                  is amber and not red. */}
              {f.frame && <span className="axis frame">{t.frame(f.frame)}</span>}
            </div>
            {/* Not translated, on purpose: this line is quoted from a Korean
                source or written by the model about Korean prose. */}
            {f.근거 && <p className="reason">{f.근거}</p>}
            <div className="meta">
              <span>{t.category(f.category)}</span>
              {f.source && <span className="src">{f.source}</span>}
              {f.origin === "model" && <span className="warn">{t.modelGuess}</span>}
              {f.verify && <span className="warn">{t.verify}</span>}
              {f.disputed && <span className="warn">{t.disputed}</span>}
            </div>
          </button>
        ))}
      </div>

      <footer>
        {/* Four fixed slots, zeros included. The old line rendered whatever
            verdicts happened to occur, in whatever order they first appeared,
            so it changed shape between runs and read as noise. The loud row is
            the two verdicts that put an underline on the page; the quiet one is
            what the tool looked at and let through. */}
        <div className="tally">
          <div className="tally-row loud">
            <span className="gone">{MARK["그때 없다"]} {t.verdict("그때 없다")} {counts["그때 없다"] ?? 0}</span>
            <span className="unknown">{MARK["모름"]} {t.verdict("모름")} {counts["모름"] ?? 0}</span>
          </div>
          <div className="tally-row quiet">
            <span>{MARK["적합"]} {t.verdict("적합")} {counts["적합"] ?? 0}</span>
            <span>{MARK.ok} {t.verdict("ok")} {counts.ok ?? 0}</span>
          </div>
        </div>

        <label className="toggle">
          <input type="checkbox" checked={showAll} onChange={(e) => onShowAll(e.target.checked)} />
          {t.showAll}
        </label>

        {/* Deliberate, never automatic. The lexicon pass runs on every pause and
            costs nothing; this one spends the writer's money, so it waits to be
            asked. */}
        <button
          className="deep-run"
          onClick={onDeep}
          disabled={busy || deepBusy}
        >
          {deepBusy ? t.deepBusy : deep ? t.deepAgain : t.deepRun}
          {!deepBusy && status && !status.credentials && t.fixture}
        </button>

        {deep && !deepBusy && (
          <p className="deep-note">
            {notes.map((x, i) => <span key={i}>{x}<br /></span>)}
            {t.beyond(beyondLexicon)}
            {usages.length === 0
              ? status?.credentials ? t.fromCache : t.fromFixture
              : t.tokens(
                  t.num(tok.in),
                  t.num(tok.out),
                  tok.cache ? t.num(tok.cache) : 0,
                  tok.cost === null ? "" : ` · $${tok.cost.toFixed(4)}`,
                )}
          </p>
        )}

        {/* The plumbing: whose key, which model, what it has cost. Below a rule
            and below the button, because it is the least of what the writer is
            here for. It used to sit on top, which made the key look like the
            point of the panel. */}
        <div className="plumbing">
          {status?.keyEditable && <KeyBox status={status} onKey={onKey} t={t} />}
          {status && (
            <p className="status">
              {t.status(
                status.things,
                status.regions.map((r) => t.regionName(r)).join("/"),
                status.credentials
                  ? status.split ? `${status.modelFind} → ${status.model}` : status.model
                  : t.lexiconOnly,
              )}
              {/* The ceiling the app keeps for itself. Shown next to the model
                  because that is where the money goes. */}
              {status.budget !== null && status.budget !== undefined && status.credentials && (
                <>
                  {t.spend(status.spent.total.toFixed(4), status.budget.toFixed(2))}
                  {/* Known spend first, then what had to be assumed. The two
                      are never added together here: the writer is told what we
                      know, and separately what we had to charge the ceiling. */}
                  {status.spent.unpriced > 0 && (
                    (status.spent.assumed ?? 0) > 0
                      ? t.spendUnpriced(status.spent.unpriced, status.spent.assumed.toFixed(4))
                      : t.spendUncounted(status.spent.unpriced))}
                </>
              )}
            </p>
          )}
        </div>
      </footer>
    </aside>
  );
}
