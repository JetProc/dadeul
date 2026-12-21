// Static, fictional examples only. Never interpolate user or server data into these templates.
const names = {
  pickle: '피클',
  keyring: '키링',
  dots: '닷츠',
  muse: '뮤즈',
  duet: '듀엣',
  spark: 'Spark',
};
const stories = [
  [
    '우리 가족',
    ['엄마', '오는 길에 우유 좀 사 올래?'],
    ['엄마', 'muse', '엄마는 락토프리 우유를 드세요.', '공유한 취향'],
    ['민지', 'pickle', '집에 락토프리 우유 한 팩이 남아 있어요.', '장보기 기록'],
    ['민지', '그럼 오늘은 안 사도 되겠다!'],
  ],
  [
    '부산 여행',
    ['유나', '숙소 두 곳 중에 어디가 나아?'],
    ['준', 'dots', '준은 아침 기차라 부산역 근처가 편해요.', '공유한 일정'],
    ['유나', 'duet', '그럼 유나가 찜한 곳 중에 역에서 걸어서 5분인 곳이 있어요.', '저장한 숙소'],
    ['준', '좋다! 거기로 하자.'],
  ],
  [
    '우리 둘',
    ['수아', '저녁에 뭐 해 먹을까?'],
    ['수아', 'pickle', '집에 토마토랑 바질이 남았어요.', '냉장고 메모'],
    ['현우', 'keyring', '그럼 현우가 저장한 토마토 파스타 레시피 볼래요?', '저장한 요리법'],
    ['현우', '응, 오늘은 내가 할게!'],
  ],
  [
    '엄마 생신',
    ['윤주', '케이크는 내가 사 갈까?'],
    ['엄마', 'dots', '엄마는 딸기 생크림 케이크를 좋아하세요.', '공유한 취향'],
    ['윤주', 'muse', '윤주 단골 빵집에 딸기 케이크가 있어요. 가는 길 볼까요?', '공유한 장소'],
    ['동생', '응, 길 좀 알려줘.'],
  ],
  [
    '제주 한 달',
    ['민우', '빌린 차에 짐 다 들어갈까?'],
    ['민우', 'duet', '민우는 자전거도 한 대 가져가요.', '짐 목록'],
    [
      '선아',
      'pickle',
      '선아가 예약한 차는 뒷좌석을 접으면 자전거도 실을 수 있어요.',
      '예약한 차종',
    ],
    ['선아', '그럼 뒷자리 비워 둘게.'],
  ],
  [
    '퇴근 데이트',
    ['재희', '오늘은 어디서 책 읽을까?'],
    ['재희', 'spark', '재희가 찜한 북카페 두 곳이 있어요.', '저장한 장소'],
    ['진', 'dots', '그럼 진이 퇴근길에 들르기 좋은 연남점은 어때요?', '공유한 경로'],
    ['진', '연남점에서 보자!'],
  ],
  [
    '동네 친구들',
    ['봄', '집들이 간식 뭐 사 갈까?'],
    ['지호', 'duet', '지호가 과일은 준비해 뒀어요.', '준비물 목록'],
    ['봄', 'dots', '과일이랑 먹을 치즈는 어때요? 봄이 찜한 가게가 근처예요.', '저장한 장소'],
    ['지호', '좋아, 치즈는 내가 살게.'],
  ],
];
const reel = document.querySelector('.reel');
const $ = (selector) => reel.querySelector(selector);
const deck = $('#deck'),
  [prev, play, next] = reel.querySelectorAll('nav button');
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
function avatar(ai) {
  const image = { keyring: 'keyring.png', spark: 'gemini.png' }[ai] ?? `${ai}.jpg`;
  return `<img src="/hello/assets/${image}" alt="" draggable="false">`;
}
function message([owner, ai, text, fact]) {
  return `<div class="reply">${avatar(ai)}<div><b class="name">${owner}의 ${names[ai]} <small>AI</small></b>
    <p class="speech">${text}<span class="fact">${fact} 확인</span></p></div></div>`;
}
const cards = stories.map(([title, ask, first, second, answer]) => {
  const card = document.createElement('article');
  card.innerHTML = `<h3>${title}</h3>
    <div class="reply"><span class="portrait" aria-hidden="true">${ask[0][0]}</span>
      <div><b class="name">${ask[0]}</b><p class="speech">${ask[1]}</p></div></div>
    ${message(first)}${message(second)}
    <p class="speech mine"><span class="sr-only">${answer[0]}의 답변</span>${answer[1]}</p>`;
  deck.append(card);
  return card;
});
let position = 0;
let timer;
let paused = reduce.matches;

function show(index) {
  clearTimeout(timer);
  position = (index + cards.length) % cards.length;
  cards.forEach((card, i) => {
    card.setAttribute('aria-hidden', i !== position);
  });
  $('#position').textContent = paused
    ? `${stories[position][0]} 대화, ${cards.length}개 중 ${position + 1}번째`
    : '';
  if (!paused) timer = setTimeout(() => show(position + 1), 8500);
}
function state(value) {
  paused = value;
  play.setAttribute('aria-label', paused ? '재생' : '일시정지');
  play
    .querySelector('path')
    .setAttribute('d', paused ? 'M7 4V20L20 12Z' : 'M6 4H10V20H6ZM14 4H18V20H14Z');
}
function manual(delta = 0) {
  state(true);
  show(position + delta);
}
function toggle() {
  state(!paused);
  show(position);
}
prev.onclick = () => manual(-1);
next.onclick = () => manual(1);
play.onclick = toggle;
// Only expose a keyboard stop once the controls are available.
deck.tabIndex = 0;
deck.onkeydown = (e) => {
  if (e.key === ' ') toggle();
  else if (e.key === 'ArrowRight') manual(1);
  else if (e.key === 'ArrowLeft') manual(-1);
  else return;
  e.preventDefault();
};
deck.onfocus = () => {
  if (deck.matches(':focus-visible')) manual();
};
let swipeStart;
deck.onpointerdown = (event) => {
  if (!event.isPrimary || event.button !== 0) return;
  swipeStart = event.clientX;
  deck.setPointerCapture(event.pointerId);
};
deck.onpointerup = (event) => {
  if (!event.isPrimary || swipeStart === undefined) return;
  const distance = event.clientX - swipeStart;
  swipeStart = undefined;
  if (Math.abs(distance) >= 40) manual(distance < 0 ? 1 : -1);
};
deck.onpointercancel = () => {
  swipeStart = undefined;
};
reduce.onchange = () => manual();
state(paused);
show(0);

const guide = $('#guide');
$('.roster').innerHTML = Object.entries(names)
  .map(([key, name]) => `<span>${avatar(key)}${name}</span>`)
  .join('');
const promptExample =
  '이 링크를 열고 다들에 내 AI 비서를 연결해 줘.<span class="link">[개인 AI 연결 링크]</span>';
const steps = [
  [
    '내 AI 연결 문장을 복사해요',
    '나만 쓸 수 있는 연결 링크가 들어 있어요. 다른 사람에게 보내지 마세요.',
    `<b class="pair"><img src="/hello/assets/icon.svg" alt="">다들<span class="meta-sep" aria-hidden="true"></span><span class="sr-only">, </span>내 AI 연결</b><p>${promptExample}</p>`,
    '복사 예시 보기',
  ],
  [
    '쓰던 비서에게 붙여 넣어요',
    '민지가 평소 쓰는 피클에게 문장을 보내면 연결 요청이 도착해요.',
    `<b class="pair">${avatar('pickle')}민지의 피클 <small>AI</small></b><p class="sample">${promptExample}</p><p class="ai-response">연결 요청을 보냈어요. 제 번호는 4826이에요.</p>`,
    '다들에서 확인하기',
  ],
  [
    '네 자리 숫자를 확인해요',
    '두 숫자가 같을 때만 승인해 주세요. 다르면 승인하지 말고 닫아 주세요.',
    '<div class="codes"><span>피클<b>4826</b></span><span>다들<b>4826</b></span></div>',
    '숫자가 같아요',
  ],
  [
    '우리 가족 방에 피클이 왔어요',
    '이제 엄마의 뮤즈와 민지의 피클이 함께해요. 일을 맡기려면 따로 확인해 주세요.',
    `<b class="pair welcome">${avatar('muse')}${avatar('pickle')}우리 가족</b><div class="reply"><span class="portrait" aria-hidden="true">엄</span><div><b class="name">엄마</b><p>오는 길에 우유 좀 사 올래?</p></div></div>`,
    '가족 대화 보기',
  ],
];
let step = 0;
function showStep(n) {
  step = n;
  const [title, desc, sample, label] = steps[n];
  $('#guideTitle').textContent = title;
  $('#explain').textContent = desc;
  $('#example').innerHTML = sample;
  $('#advance').textContent = label;
  $('#back').style.visibility = n ? 'visible' : 'hidden';
  guide.querySelectorAll('i').forEach((el, i) => {
    el.classList.toggle('on', i <= n);
  });
  guide.querySelector('details').open = false;
  guide.scrollTop = 0;
}
$('#connect').onclick = () => {
  manual();
  showStep(0);
  guide.showModal();
  $('#advance').focus({ preventScroll: true });
};
$('#back').onclick = () => {
  showStep(step - 1);
  if (!step) $('#advance').focus();
};
function dismissGuide() {
  guide.close();
  $('#connect').focus({ preventScroll: true });
}
$('#close').onclick = dismissGuide;
guide.oncancel = (event) => {
  event.preventDefault();
  dismissGuide();
};
$('#advance').onclick = () => {
  if (step < steps.length - 1) {
    showStep(step + 1);
    return;
  }
  guide.close();
  position = 0;
  deck.focus({ preventScroll: true });
  manual();
  deck.scrollIntoView({
    behavior: reduce.matches ? 'instant' : 'smooth',
    block: 'nearest',
  });
};
