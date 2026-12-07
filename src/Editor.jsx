// The writing surface. CodeMirror 6, minimal setup — no line numbers, no
// gutter, soft wrap. It should read as a page, not as code.
//
// The one rule here: an underline must never land on the wrong word. Findings
// are computed against a snapshot of the text, so they are applied only if the
// document still matches that snapshot; otherwise they are dropped and the next
// check (already debounced and in flight) replaces them.

import { useEffect, useRef } from "react";
import { EditorView, Decoration } from "@codemirror/view";
import { EditorState, StateField, StateEffect, RangeSetBuilder } from "@codemirror/state";
import { minimalSetup } from "codemirror";

const setMarks = StateEffect.define();

const CLASS = {
  "그때 없다": "tf-gone",
  "모름": "tf-unknown",
  "적합": "tf-fit",
  ok: "tf-ok",
};

const marksField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    // Keep existing underlines glued to their words while the author types.
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setMarks)) continue;
      const len = tr.state.doc.length;
      const b = new RangeSetBuilder();
      for (const f of e.value) {
        const from = Math.max(0, Math.min(f.start, len));
        const to = Math.max(0, Math.min(f.end, len));
        if (to <= from) continue;
        b.add(from, to, Decoration.mark({
          class: `tf-mark ${CLASS[f.verdict] ?? "tf-ok"}`,
          attributes: { title: `${f.verdict}${f.근거 ? " — " + f.근거 : ""}` },
        }));
      }
      deco = b.finish();
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "16px", backgroundColor: "transparent" },
  ".cm-scroller": {
    fontFamily: '"Noto Serif KR", "Apple SD Gothic Neo", serif',
    lineHeight: "1.9",
    padding: "32px 40px 160px",
    overflowY: "auto",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-content": { maxWidth: "62ch", margin: "0 auto", caretColor: "var(--ink)" },
  ".cm-line": { padding: "0" },
});

export default function Editor({ value, onChange, findings, snapshot, jumpTo, onJumped }) {
  const host = useRef(null);
  const view = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const v = new EditorView({
      state: EditorState.create({
        doc: value,
        extensions: [
          minimalSetup,
          EditorView.lineWrapping,
          marksField,
          theme,
          EditorView.updateListener.of((u) => {
            if (u.docChanged) onChangeRef.current(u.state.doc.toString());
          }),
        ],
      }),
      parent: host.current,
    });
    view.current = v;
    return () => v.destroy();
  }, []);

  // Replace the document only when the scene is switched from outside.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    if (v.state.doc.toString() === value) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  // Apply underlines, but only against the text they were computed from.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    if (snapshot !== null && v.state.doc.toString() !== snapshot) return;
    v.dispatch({ effects: setMarks.of(findings) });
  }, [findings, snapshot]);

  // Clicking a finding in the sidebar scrolls to it and puts the caret there.
  useEffect(() => {
    const v = view.current;
    if (!v || !jumpTo) return;
    const len = v.state.doc.length;
    const from = Math.min(jumpTo.start, len);
    const to = Math.min(jumpTo.end, len);
    v.dispatch({
      selection: { anchor: from, head: to },
      effects: EditorView.scrollIntoView(from, { y: "center" }),
    });
    v.focus();
    onJumped?.();
  }, [jumpTo]);

  return <div className="editor" ref={host} />;
}
