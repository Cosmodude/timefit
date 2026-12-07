import { useCallback, useEffect, useRef, useState } from "react";
import Editor from "./Editor.jsx";
import Sidebar from "./Sidebar.jsx";
import { getStatus, getScenes, check, setKey } from "./backend.js";
import { strings, savedLang, saveLang } from "./i18n.js";

const DEBOUNCE_MS = 600;

export default function App() {
  const [scenes, setScenes] = useState([]);
  const [current, setCurrent] = useState("");
  const [text, setText] = useState("");
  const [era, setEra] = useState({ year: 1702, place: "제주", region: "조선" });
  const [findings, setFindings] = useState([]);
  // The text the current findings were computed from. The editor refuses to
  // draw underlines against anything else.
  const [snapshot, setSnapshot] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ms, setMs] = useState(null);
  const [error, setError] = useState(null);
  const [jumpTo, setJumpTo] = useState(null);
  // The model pass is a separate, asked-for run. Its results and its cost are
  // dropped the moment the draft moves — they describe a text that is gone.
  const [deep, setDeep] = useState(false);
  const [deepBusy, setDeepBusy] = useState(false);
  const [usages, setUsages] = useState([]);
  const [notes, setNotes] = useState([]);
  // The interface language. The manuscripts, the lexicon and the 근거 lines are
  // Korean either way — this switches what the app itself says.
  const [lang, setLang] = useState(savedLang);
  const t = strings(lang);

  const timer = useRef(null);
  const seq = useRef(0);

  useEffect(() => {
    (async () => {
      try {
        const [sc, st] = await Promise.all([getScenes(), getStatus()]);
        setScenes(sc.scenes);
        setStatus(st);
        const first = sc.scenes.find((s) => s.name === sc.samples[0]) ?? sc.scenes[0];
        if (first) {
          setCurrent(first.name);
          setText(first.text);
          setEra({ year: first.year, place: first.place, region: first.region });
        }
      } catch (e) {
        setError(strings(savedLang()).noServer(e.message));
      }
    })();
  }, []);

  const run = useCallback(async (body) => {
    const id = ++seq.current;
    setBusy(true);
    try {
      const data = await check(body);
      if (id !== seq.current) return; // a newer check started; drop this one
      setFindings(data.findings);
      setSnapshot(body.text);
      setMs(data.ms);
      setDeep(false);
      setUsages([]);
      setNotes([]);
      setError(null);
    } catch (e) {
      if (id === seq.current) setError(e.message);
    } finally {
      if (id === seq.current) setBusy(false);
    }
  }, []);

  // Asked for, never automatic: the lexicon pass runs on every pause and is
  // free, this one spends the writer's own key.
  const runDeep = useCallback(async () => {
    // The scene name only matters offline, where the fixture is keyed by it.
    const body = { text, ...era, scene: current, useModel: true, lang };
    const id = ++seq.current;
    setDeepBusy(true);
    try {
      const data = await check(body);
      if (id !== seq.current) return;
      setFindings(data.findings);
      setSnapshot(body.text);
      setMs(data.ms);
      setUsages(data.usages ?? []);
      setNotes(data.notes ?? []);
      setDeep(true);
      setError(null);
    } catch (e) {
      if (id === seq.current) setError(e.message);
    } finally {
      if (id === seq.current) setDeepBusy(false);
    }
  }, [text, era, current, lang]);

  const saveKey = useCallback(async (key) => setStatus(await setKey(key, lang)), [lang]);

  const toggleLang = useCallback(() => {
    setLang((cur) => {
      const next = cur === "ko" ? "en" : "ko";
      saveLang(next);
      document.documentElement.lang = next;
      return next;
    });
  }, []);

  // Re-check when the author pauses, or when the era changes.
  useEffect(() => {
    if (!text) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => run({ text, ...era }), DEBOUNCE_MS);
    return () => clearTimeout(timer.current);
  }, [text, era, run]);

  const pickScene = (name) => {
    const s = scenes.find((x) => x.name === name);
    if (!s) return;
    setCurrent(name);
    setText(s.text);
    setEra({ year: s.year, place: s.place, region: s.region });
    setFindings([]);
    setSnapshot(null);
  };

  // The editor marks exactly what the sidebar lists, and nothing else. Silence
  // on everything that passed is the product — a page speckled with highlights
  // on correct words is the version a writer turns off.
  const visible = showAll
    ? findings
    : findings.filter((f) => f.verdict === "그때 없다" || f.verdict === "모름");

  return (
    <div className="app">
      <main>
        <Editor
          value={text}
          onChange={setText}
          findings={visible}
          snapshot={snapshot}
          jumpTo={jumpTo}
          onJumped={() => setJumpTo(null)}
        />
      </main>
      <Sidebar
        era={era}
        onEra={setEra}
        regions={status?.regions ?? ["조선"]}
        scenes={scenes}
        current={current}
        onScene={pickScene}
        findings={findings}
        showAll={showAll}
        onShowAll={setShowAll}
        status={status}
        busy={busy}
        stale={snapshot !== null && snapshot !== text}
        ms={ms}
        error={error}
        onJump={(f) => setJumpTo({ start: f.start, end: f.end })}
        onDeep={runDeep}
        onKey={saveKey}
        deep={deep}
        deepBusy={deepBusy}
        usages={usages}
        notes={notes}
        t={t}
        onLang={toggleLang}
      />
    </div>
  );
}
