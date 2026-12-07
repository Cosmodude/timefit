// Pure judging. No node imports, so the browser bundle and the server share
// this file instead of keeping two copies that drift apart.
//
// Dates are per REGION. 성냥 is 1830 in 러시아 and 1880 in 조선; 커피 is 1700 and
// 1890. A single global "invention year" answers neither question.

export const key = (region, term) => `${region}\u0000${term}`;

// --- Korean compounds --------------------------------------------------------
//
// 고추 + 가루 is written 고춧가루. Korean inserts a 사이시옷 — a final ㅅ — into the
// last syllable of the first noun, so 추 (U+CD94) becomes 춧 (U+CD27). That is a
// different character: neither indexOf("고추") nor thingByKey.get("고추") can see
// the compound. Until this was handled, a manuscript that wrote 고춧가루 got no
// underline at all and the 1600 date curated for 고추 never applied — the term
// went to the model as an unknown and came back a guess.

const SYL_FIRST = 0xac00; // 가
const SYL_LAST = 0xd7a3;  // 힣
const FINALS = 28;        // syllables are laid out in blocks of 28 finals
const SIOT = 19;          // ㅅ's index in that table

const isSyl = (cp) => cp >= SYL_FIRST && cp <= SYL_LAST;
const finalOf = (cp) => (cp - SYL_FIRST) % FINALS;
const lastCp = (s) => (s ? s.codePointAt(s.length - 1) : 0);

// --- Latin script ------------------------------------------------------------
//
// English manuscripts go through the same pipeline. The extraction step returns
// English spans unchanged (verified: it gives back "ballpoint pen", not 볼펜),
// so what the lexicon needs is English surface forms for entries it already
// dates — `aliases` on the entry, not a second copy of the row.
//
// Matching English is not matching Korean. Case varies, plurals inflect, and
// word boundaries are real: "pen" inside "open" is not a pen. What English does
// NOT get is the head-word decomposition 고춧가루 gets — "ballpoint pen" must
// never resolve through "pen", or a quill in 1812 would be dated 1938.

export const isLatin = (s) => /[A-Za-z]/.test(s) && !/[\uAC00-\uD7A3]/.test(s);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Drop one English plural: clocks -> clock, watches -> watch.
const singular = (s) =>
  /(ch|sh|s|x|z)es$/i.test(s) ? s.slice(0, -2)
  : /[^s]s$/i.test(s) ? s.slice(0, -1)
  : null;

// 고추 -> 고춧, 뒤 -> 뒷. Null unless the word ends in an open hangul syllable:
// 사이시옷 only lands where there is no final consonant already.
export function addSiot(term) {
  const cp = lastCp(term);
  if (!isSyl(cp) || finalOf(cp) !== 0) return null;
  return term.slice(0, -1) + String.fromCodePoint(cp + SIOT);
}

// 고춧 -> 고추, 담뱃 -> 담배. Null unless the word ends in a bare ㅅ.
export function dropSiot(term) {
  const cp = lastCp(term);
  if (!isSyl(cp) || finalOf(cp) !== SIOT) return null;
  return term.slice(0, -1) + String.fromCodePoint(cp - SIOT);
}

// The lexicon keys a flagged surface form might be a compound of, longest first.
// 고춧가루 -> 고춧가 -> 고춧 -> 고추. Prefixes shorter than two syllables are not
// tried: with one syllable containment is coincidence (차 is tea, 기차 a train),
// and 활 would claim 활동사진. A compound headed by an anachronism is itself
// anachronistic, so inheriting the head's date is the right answer, not a guess.
export function baseForms(term) {
  const out = [];
  // The two-character floor is for the PREFIX candidates only. The term itself
  // always goes in: 갓 and 활 are one syllable and are real lexicon entries, and
  // gating them here made judgeSpan miss them entirely, so every Joseon scene
  // sent 갓 out to the judge and got 모름 back on a hat that was always there.
  const push = (s, min = 2) => { if (s && s.length >= min && !out.includes(s)) out.push(s); };
  push(term, 1);
  if (isLatin(term)) {
    const low = term.toLowerCase().replace(/^(a|an|the)\s+/, "").trim();
    push(low);
    push(singular(low));
    return out;
  }
  // Published Korean prose glosses its own nouns: 내불당(內佛堂), 성삼문(成三問).
  // The extraction step hands back the gloss with the word, which is a second
  // string the lexicon has never heard of — so the curated entry is skipped and
  // the term goes out to the judge to be paid for and guessed at.
  const bare = term.replace(/[(（][^)）]*[)）]/g, "").trim();
  push(bare);
  const tokens = bare.split(/\s+/).filter(Boolean);
  for (const t of tokens) push(t);
  for (let n = (tokens[0] ?? "").length - 1; n >= 2; n--) {
    const pre = tokens[0].slice(0, n);
    if (!isSyl(lastCp(pre))) break;
    push(pre);
    push(dropSiot(pre));
  }
  return out;
}

// Grammatical tails, longest first. A compound runs on into its particle —
// 고춧가루를, 담뱃대가 — and underlining the particle reads as a slipped offset.
// This is a short list on purpose: it only has to cover what follows a noun.
// A noun whose own last syllable is one of these (고양이) loses it, which is
// why nothing here is stripped twice and why the stem must survive as a word.
const TAILS = ["에서는", "으로는", "에게서", "에게", "에서", "으로", "까지", "부터", "보다",
  "처럼", "이나", "라도", "만큼", "와", "과", "을", "를", "은", "는", "이", "가", "의",
  "에", "로", "도", "만", "나"];

// Find every occurrence of a term, with offsets. The model is never asked for
// offsets — it returns surface strings and we locate them ourselves, because
// character arithmetic is exactly the kind of thing a model gets quietly wrong
// and an off-by-two underline lands on the wrong word.
//
// A lexicon term also matches the compounds it heads through its 사이시옷 form,
// and the underline then covers the whole compound: marking 고춧 and leaving
// 가루 bare would read as a bug.
export function occurrences(text, term) {
  const hits = [];
  if (isLatin(term)) {
    // Case-insensitive, whole words, one optional plural. The lookbehind keeps
    // "clock" from matching inside "o'clock", which is a time, not a machine.
    const re = new RegExp(`(?<!['\u2019\\w])${esc(term)}(?:e?s)?(?![\\w'\u2019])`, "gi");
    for (let m; (m = re.exec(text)) !== null; ) hits.push({ start: m.index, end: m.index + m[0].length });
    return hits;
  }
  const scan = (needle, compound) => {
    if (!needle) return;
    for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + 1)) {
      let end = i + needle.length;
      if (compound) {
        if (!isSyl(text.codePointAt(end) ?? 0)) continue; // 고춧 is not a word by itself
        while (isSyl(text.codePointAt(end) ?? 0)) end++;
        const tail = TAILS.find((p) => text.startsWith(p, end - p.length));
        if (tail) end -= tail.length;
        if (end <= i + needle.length) continue; // 사이시옷 form plus a particle is no compound
      }
      hits.push({ start: i, end });
    }
  };
  scan(term, false);
  scan(addSiot(term), true);
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  // Keep the widest hit at each spot; drop anything nested inside one we have.
  return hits.filter((h, i) => !hits.some((o, j) => j < i && o.start <= h.start && o.end >= h.end));
}

export function judgeThing(t, { year, place }) {
  // Gone and back again. A building or an institution can exist, be pulled
  // down, and be rebuilt: 내불당 was removed from the palace in 1433 and not
  // rebuilt until 1448, so 이광수 putting it in a 1441 scene is an error even
  // though it existed on both sides of that gap. available_from cannot say
  // this — one number cannot describe a hole — and the gap is checked before
  // the null case, so "we do not know when it first appeared, but we know it
  // was not there in those years" is sayable.
  for (const [from, until] of t.absent_between ?? []) {
    if (year >= from && year <= (until ?? 9999)) {
      return {
        verdict: "그때 없다",
        근거: t.absent_note ?? `${from}년부터 ${until ? `${until}년까지` : ""} 없었다.`,
        axis: "시간",
      };
    }
  }
  if (t.available_from === null || t.available_from === undefined) {
    return { verdict: "모름", 근거: "이 물건이 그 지역에 언제 들어왔는지 확인되지 않았다." };
  }
  // Right century, wrong map. A well-researched manuscript's remaining errors
  // tend to be spatial, not temporal — 부랴트인 by the 퉁구스카, a 철도역 visible
  // from a forest 400km off the line. The year check cannot see these.
  if (t.places_absent?.includes(place)) {
    return { verdict: "모름", 근거: t.place_note ?? `${place}에는 없었을 것이다.`, axis: "장소" };
  }
  if (year < t.available_from) {
    return { verdict: "그때 없다", 근거: t.note ?? `${t.region}에서는 ${t.available_from}년 이후로 확인된다.` };
  }
  // Existed, but not yet in this role. The writer may well be right, so this is
  // 모름 — a question, not an accusation.
  if (t.usage_from != null && year < t.usage_from) {
    return { verdict: "모름", 근거: t.usage_note ?? `${t.usage_from}년 이전의 쓰임새는 확인되지 않았다.` };
  }
  return { verdict: "ok", 근거: t.note ?? null };
}

export function judgePerson(p, { year, place }) {
  if (p.born === null || p.born === undefined) {
    return {
      verdict: "모름",
      근거: p.ambiguous
        ? `같은 이름의 인물이 ${p.wikidata_matches?.length ?? 0}명 있어 특정할 수 없다.`
        : "생몰년을 확인하지 못했다.",
    };
  }
  if (year < p.born) {
    return { verdict: "그때 없다", 근거: `${p.born}년생이다. ${year}년에는 태어나지 않았다.` };
  }
  if (p.died != null && year > p.died) {
    return { verdict: "그때 없다", 근거: `${p.died}년에 죽었다. ${year}년에는 생존하지 않았다.` };
  }
  const here = p.places?.find((x) => x.place === place && year >= x.from && year <= (x.until ?? 9999));
  if (here) return { verdict: "적합", 근거: p.note ?? `${year}년에 ${place}에 있었다.` };
  if (p.places) return { verdict: "모름", 근거: `${year}년에 생존했으나 ${place}와의 연고는 확인되지 않는다.` };
  return { verdict: "모름", 근거: p.note ?? `${year}년에 생존했으나 ${place}에 있었는지는 확인되지 않는다.` };
}

// Build the lookup maps a lexicon needs. Shared so the server and the browser
// index the same way.
// Every surface form an entry answers to: its Korean term plus any aliases.
// Latin forms are keyed lowercase, since case carries no meaning in a lookup.
export const formsOf = (e) => [e.term, ...(e.aliases ?? [])];
const normal = (t) => (isLatin(t) ? t.toLowerCase() : t);

export function indexLexicon(lex) {
  const index = (rows) => {
    const m = new Map();
    for (const e of rows) for (const f of formsOf(e)) m.set(key(e.region, normal(f)), e);
    return m;
  };
  return {
    ...lex,
    thingByKey: index(lex.things),
    personByKey: index(lex.people),
    regions: [...new Set(lex.things.map((t) => t.region))],
    // Aliases are included: these are the strings we go looking for in the
    // text, so an English draft has to be searched with English words.
    termsIn(region) {
      return [
        ...lex.things.filter((t) => t.region === region).flatMap(formsOf),
        ...lex.people.filter((p) => p.region === region).flatMap(formsOf),
      ];
    },
  };
}

// Judge one term against one era. `origin` records where the date came from —
// curated lexicon, cache, or the model this run — so a model-sourced claim is
// never mistaken for a verified one in the output.
// `via` names the lexicon entry a compound was resolved through, so the panel
// can say 고춧가루 → 고추 instead of implying we curated 고춧가루 itself.
export function judgeSpan(term, lex, era) {
  for (const form of baseForms(term)) {
    const k = key(era.region, normal(form));
    // `via` names the entry that answered, not the string we tried, so the
    // panel can say 고춧가루 → 고추 and "ballpoint pen" → 볼펜.
    const person = lex.personByKey.get(k);
    if (person) return { ...judgePerson(person, era), kind: "person", category: "사람", origin: "lexicon", source: person.source, entry: person, via: person.term === term ? undefined : person.term };
    const thing = lex.thingByKey.get(k);
    if (thing) return { ...judgeThing(thing, era), kind: "thing", category: thing.category, origin: "lexicon", source: thing.source, entry: thing, via: thing.term === term ? undefined : thing.term };
  }
  return null; // unknown in this region -> caller asks the model
}
