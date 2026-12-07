// 문장이 낱말을 변호할 때.
//
// 지금까지 이 도구는 낱말만 보았다. 「단종 대왕」은 묘호이고 숙종 24년(1698)에
// 올린 것이니 1441년 장면에 있을 수 없다 — 연대만 보면 맞는 말이다. 그런데
// 이광수가 쓴 문장은 이렇다:
//
//   그는 세종대왕의 맏손자님이시고, 장차 단종 대왕이 되실 아기시었다.
//
// 「장차 … 되실」. 작가는 이것이 그때의 이름이 아님을 문장 안에서 이미 말했다.
// 여기에 빨간 밑줄을 긋는 것은 틀린 지적이고, 한 번 보면 끝나는 오탐이 아니라
// 도구가 글을 읽지 못한다는 증거로 읽힌다.
//
// 같은 대문의 첫 문장도 그렇다:
//
//   지금부터 사백 구십년 전 조선을 … 한글과 음악과 시표(時表)를 지으시기로
//   유명하신 세종대왕 이십삼년 칠월 이십삼일.
//
// 한글은 1443년 창제, 1446년 반포라 1441년보다 늦다. 그러나 이 문장은 1929년의
// 화자가 세종을 소개하는 말이지 1441년 칠월의 방 안에 놓인 물건이 아니다.
// 「지금부터 … 전」이 그 말을 하고 있다.
//
// 그래서 이 파일은 밑줄이 그일 낱말마다 그 문장을 읽고, 문장이 스스로 「이것은
// 장면 바깥이다」라고 말하는지 본다. 모델도 돈도 쓰지 않는다 — 단서는 눈에 보이는
// 말이고, 눈에 보이는 말은 정규식이 셀 수 있다.
//
// **지우지는 않는다.** 단서가 맞아도 낱말은 그대로 밑줄이 남고, 판정만 그때 없다
// 에서 모름으로 내려간다. 이 규칙이 언젠가 진짜 오류를 변호할 수도 있기 때문이다
// (「장차 성냥을 켜게 될」). 놓치는 것이 오탐보다 나쁘다는 원칙은 여기서도 같다.
// 도구는 목소리를 낮출 뿐, 입을 다물지 않는다.

const TERMINATOR = /[.!?。？！\n]/;

// 문장 하나를 잘라 낸다. 한국어 산문은 마침표로 끝나므로 앞뒤로 가장 가까운
// 종결 부호까지 걸어가면 된다. 약어에 찍는 마침표(Mr. / St.)는 영어에서 문장을
// 일찍 끊지만, 그렇게 끊긴 조각에도 단서는 그대로 들어 있으므로 손해가 없다.
export function sentenceAt(text, start, end) {
  let a = start;
  while (a > 0 && !TERMINATOR.test(text[a - 1])) a--;
  let b = end;
  while (b < text.length && !TERMINATOR.test(text[b])) b++;
  if (b < text.length) b++; // 종결 부호까지 포함한다
  return { start: a, end: b, text: text.slice(a, b).trim() };
}

// 문장이 장면 바깥을 가리킨다고 말하는 표시들.
//
// 모두 **눈에 보이는 낱말**이다. 「지금」 하나로는 안 된다 — 대사에서 너무 흔하다
// (「지금 가자」). 「지금부터」, 「지금의」처럼 화자의 시점을 분명히 묶는 꼴만 센다.
export const CUES = [
  { kind: "미래", re: /장차|훗날|뒷날|후일|장래에|뒤에 가서/ },
  { kind: "화자", re: /지금부터|지금의|오늘날|현재의|지금 우리|이제 와서 보면/ },
  { kind: "부재", re: /아직 없었|있을 리 없|없던 시절|생기기 전|나오기 전/ },
  { kind: "미래", re: /\b(?:would (?:later |one day )?become|was to become|later (?:known|called) as|in years to come)\b/i },
  { kind: "화자", re: /\b(?:what we (?:now )?call|nowadays|in our own time|to this day)\b/i },
  { kind: "부재", re: /\b(?:there (?:was|were) no|had not yet been|was yet to be|not yet invented)\b/i },
];

export const FRAME_NOTE = {
  미래: "장면보다 뒤를 가리킨다",
  화자: "글쓴이의 현재를 가리킨다",
  부재: "그것이 없었다고 말한다",
};

// 첫 단서 하나만 돌려준다. 몇 개가 맞든 판정은 같고, 작가에게 보여 줄 말은
// 하나면 된다.
export function frameOf(sentence) {
  for (const { kind, re } of CUES) {
    const m = re.exec(sentence);
    if (m) return { kind, cue: m[0] };
  }
  return null;
}

// 밑줄이 그일 낱말 하나를 그 문장에 비추어 본다. 문장이 아무 말도 하지 않으면
// null — 판정은 그대로 둔다.
export function frameFor(text, finding) {
  const s = sentenceAt(text, finding.start, finding.end);
  const hit = frameOf(s.text);
  return hit && { ...hit, sentence: s.text };
}
