// Static, fictional examples only. Never interpolate user or server data into these templates.
const [bag, trip, heart, cup] = [
  '<path fill="#ae562c" d="M11 34Q0 3 13 3T26 32M32 28Q42 0 56 11T40 45"/><path fill="#56834b" d="M25 32Q1 4 29 9Q50 1 39 35"/><path fill="#f69436" d="M5 22H59L53 59H11Z"/><path d="M21 26V35A11 11 0 0 0 43 35V26" fill="none" stroke="white" stroke-width="5"/>',
  '<rect x="21" y="4" width="22" height="22" rx="4" stroke="#4a5385" fill="none" stroke-width="5"/><rect x="6" y="15" width="52" height="43" rx="10" fill="#4076ba"/><path stroke="#ffc361" stroke-width="6" d="M18 15V58M46 15V58"/><circle cx="32" cy="34" r="8" fill="white"/>',
  '<path fill="#ca2758" d="M32 58Q-9 30 7 13Q19 0 32 16Q47 0 58 14Q72 31 32 58"/><path d="M12 23Q13 16 20 16" stroke="#ffafa8" stroke-width="6" fill="none" stroke-linecap="round"/>',
  '<circle cx="49" cy="35" r="11" fill="none" stroke="#fffaf1" stroke-width="7"/><path fill="#fffaf1" d="M5 17H49V39Q49 56 27 56T5 39Z"/><ellipse cx="27" cy="18" rx="22" ry="10" fill="#bc7345" stroke="#fffaf1" stroke-width="3"/><path fill="#ffe7bf" d="M27 24Q5 12 27 15Q48 12 27 24"/>',
];
const names = {
  dots: 'Dots',
  duet: 'Duet',
  pickle: '피클',
  kanana: '카나나',
  muse: '뮤즈',
};
const stories = [
  [
    '우리 가족',
    bag,
    '#f9dfaa',
    ['엄마', '오는 길에 우유 좀 사 올래?'],
    ['엄마', 'muse', '엄마는 락토프리 우유를 드세요.'],
    ['민지', 'pickle', '그럼 민지의 장보기 목록에 락토프리 우유 한 팩 추가할까요?'],
    ['민지', '응, 한 팩만!'],
  ],
  [
    '부산 여행',
    trip,
    '#cde5f6',
    ['유나', '숙소 두 곳 중에 어디가 나아?'],
    ['준', 'dots', '준은 아침 기차라 부산역 근처가 편해요.'],
    ['유나', 'duet', '그럼 유나가 찜한 곳 중에 역에서 걸어서 5분인 곳이 있어요.'],
    ['유나', '좋다! 거기로 하자.'],
  ],
  [
    '우리 둘',
    heart,
    '#facfd9',
    ['수아', '저녁에 뭐 해 먹을까?'],
    ['수아', 'pickle', '집에 토마토랑 바질이 남았어요.'],
    ['현우', 'kanana', '그럼 현우가 저장한 토마토 파스타 레시피 볼래요?'],
    ['현우', '응, 오늘은 내가 할게!'],
  ],
  [
    '엄마 생신',
    bag,
    '#e3d9fb',
    ['윤주', '케이크는 내가 사 갈까?'],
    ['엄마', 'dots', '엄마는 딸기 생크림 케이크를 좋아하세요.'],
    ['윤주', 'muse', '윤주 단골 빵집에 딸기 케이크가 있어요. 가는 길 볼까요?'],
    ['윤주', '응, 길 좀 알려줘.'],
  ],
  [
    '제주 한 달',
    trip,
    '#ccebe6',
    ['민우', '빌린 차에 짐 다 들어갈까?'],
    ['민우', 'duet', '민우는 자전거도 한 대 가져가요.'],
    ['선아', 'pickle', '선아가 예약한 차는 뒷좌석을 접으면 자전거도 실을 수 있어요.'],
    ['선아', '그럼 뒷자리 비워 둘게.'],
  ],
  [
    '퇴근 데이트',
    heart,
    '#ffdbbc',
    ['재희', '오늘은 어디서 책 읽을까?'],
    ['재희', 'kanana', '재희가 찜한 북카페 두 곳이 있어요.'],
    ['진', 'dots', '그럼 진이 퇴근길에 들르기 좋은 연남점은 어때요?'],
    ['진', '연남점에서 보자!'],
  ],
  [
    '동네 친구들',
    cup,
    '#d8eac7',
    ['봄', '집들이 간식 뭐 사 갈까?'],
    ['지호', 'duet', '지호가 과일은 준비해 뒀어요.'],
    ['봄', 'dots', '과일이랑 먹을 치즈는 어때요? 봄이 찜한 가게가 근처예요.'],
    ['봄', '좋아, 치즈는 내가 살게.'],
  ],
];
const reel = document.querySelector('.reel');
const $ = (selector) => reel.querySelector(selector);
const deck = $('#deck'),
  [prev, play, next] = reel.querySelectorAll('nav button');
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
function avatar(ai) {
  return `<img src="/hello/assets/${ai}.jpg" alt="" draggable="false">`;
}
function message([owner, ai, text]) {
  return `<div class="reply">${avatar(ai)}<div><b class="name">${owner}의 ${names[ai]}</b><p class="speech">${text}</p></div></div>`;
}
const cards = stories.map(([title, icon, color, ask, first, second, answer]) => {
  const card = document.createElement('article');
  card.style.backgroundColor = color;
  card.innerHTML = `<figure><svg viewBox="0 0 64 64" aria-hidden="true">${icon}</svg>${title}</figure>
 <div class="person"><b>${ask[0]}</b><p class="speech">${ask[1]}</p></div>
 ${message(first)}${message(second)}
 <div class="person mine"><b>${answer[0]}</b><p class="speech">${answer[1]}</p></div>`;
  deck.append(card);
  return card;
});
let initialized = false,
  position = 0,
  pitch,
  radius,
  lift,
  frame,
  timer,
  drag,
  paused = reduce.matches;
const count = cards.length;
const wrap = (n) => ((n % count) + count) % count;
const current = () => wrap(Math.round(position));
function layout() {
  deck.style.removeProperty('--height');
  const height = Math.ceil(Math.max(...cards.map((c) => c.offsetHeight)));
  deck.style.setProperty('--height', `${height}px`);
  pitch = cards[0].offsetWidth + parseFloat(getComputedStyle(deck).getPropertyValue('--gap'));
  radius = Math.max(pitch * 1.25, deck.clientWidth / 2);
  lift = (deck.clientHeight - height) / 2 - 5;
  draw();
}
function draw() {
  const active = current();
  cards.forEach((card, i) => {
    const dx = wrap(i - position + count / 2) - count / 2;
    const x = dx * pitch;
    const offscreen = Math.abs(x) > radius + pitch;
    card.style.visibility = offscreen ? 'hidden' : 'visible';
    card.setAttribute('aria-hidden', i !== active);
    if (offscreen) return;
    const d = Math.sign(x) * Math.min(Math.abs(x) / radius, 1);
    const curve = d * d;
    card.style.transform = `translate(-50%,-50%) translate3d(${x * (1 + 0.042 * curve)}px,${-lift * 0.63 * curve}px,0) rotate(${-d * lift * 0.085}deg) scale(${1 + 0.045 * curve},${1 + 0.05 * curve})`;
  });
}
function stop() {
  clearTimeout(timer);
  cancelAnimationFrame(frame);
  for (const card of cards) card.classList.remove('arrive', 'cue');
}
function state(value) {
  paused = value;
  play.setAttribute('aria-label', paused ? '재생' : '일시정지');
  play
    .querySelector('path')
    .setAttribute('d', paused ? 'M7 4V20L20 12Z' : 'M6 4H10V20H6ZM14 4H18V20H14Z');
}
function settled() {
  position = current();
  draw();
  if (paused) {
    $('#position').textContent =
      `${stories[position][0]} 대화, ${stories.length}개 중 ${position + 1}번째`;
  } else {
    cards[position].classList.add(initialized ? 'cue' : 'arrive');
    initialized = true;
    timer = setTimeout(() => move(position + 1), 8500);
  }
}
function move(target, duration = 740) {
  stop();
  const from = position,
    start = performance.now();
  if (reduce.matches || Math.abs(target - from) < 0.001) {
    position = target;
    settled();
    return;
  }
  function tick(now) {
    const t = Math.min(1, Math.max(0, (now - start) / duration));
    position = from + (target - from) * t * t * (3 - 2 * t);
    if (t === 1) settled();
    else {
      draw();
      frame = requestAnimationFrame(tick);
    }
  }
  frame = requestAnimationFrame(tick);
}
function manual(delta = 0) {
  state(true);
  move(Math.round(position) + delta, 320);
}
function toggle() {
  if (!paused) manual();
  else {
    state(false);
    move(Math.round(position));
  }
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
deck.onpointerdown = (e) => {
  if (!e.isPrimary || e.button !== 0) return;
  stop();
  state(true);
  deck.setPointerCapture(e.pointerId);
  drag = { id: e.pointerId, x: e.clientX, time: e.timeStamp, v: 0 };
};
deck.onpointermove = (e) => {
  if (drag?.id !== e.pointerId) return;
  const dx = drag.x - e.clientX;
  position += dx / pitch;
  drag.v = dx / Math.max(5, e.timeStamp - drag.time);
  drag.time = e.timeStamp;
  drag.x = e.clientX;
  draw();
};
deck.onlostpointercapture = (e) => {
  if (drag?.id !== e.pointerId) return;
  const coast = e.timeStamp - drag.time < 90 ? Math.min(0.72, Math.max(-0.72, drag.v * 0.5)) : 0;
  drag = null;
  move(Math.round(position + coast), 330);
};
window.addEventListener('resize', layout);
window.addEventListener('load', layout, { once: true });
reduce.onchange = () => manual();
layout();
state(paused);
settled();

const guide = $('#guide');
$('.roster').innerHTML = Object.entries(names)
  .map(([key, name]) => `<span>${avatar(key)}${name}</span>`)
  .join('');
const promptExample =
  '이 링크를 열고 다들에 내 AI 비서를 연결해 줘.<span class="link">[우리 가족 방 연결 링크]</span>';
const steps = [
  [
    '우리 가족 방에서 문장을 복사해요',
    '나만 쓸 수 있는 연결 링크가 들어 있어요. 다른 사람에게 보내지 마세요.',
    `<b class="pair"><img src="/hello/assets/icon.svg" alt="">다들 · 우리 가족</b><p>${promptExample}</p>`,
    '복사 예시 보기',
  ],
  [
    '쓰던 비서에게 붙여 넣어요',
    '민지가 평소 쓰는 피클에게 문장을 보내면 연결 요청이 도착해요.',
    `<b class="pair">${avatar('pickle')}민지의 피클</b><p class="sample">${promptExample}</p><p>연결 요청을 보냈어요. 제 번호는 4826이에요.</p>`,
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
    `<b class="pair welcome">${avatar('muse')}${avatar('pickle')}우리 가족</b><p>엄마　오는 길에 우유 좀 사 올래?</p>`,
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
  stop();
  state(true);
  position = current();
  draw();
  showStep(0);
  guide.showModal();
  $('#advance').focus({ preventScroll: true });
};
$('#back').onclick = () => {
  showStep(step - 1);
  if (!step) $('#advance').focus();
};
$('#close').onclick = () => guide.close();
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
