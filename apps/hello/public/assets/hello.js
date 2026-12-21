// dadeul.app/hello (spec 025): interactive example rooms and the email pre-signup form. No dependencies.

// Example conversations only; none of this is real usage. `ai` marks an assistant message.
const ROOMS = {
  trip: {
    messages: [
      { from: '지수', text: '우리 내일 뭐 챙겨 가면 돼?' },
      { from: '나', text: '다들 자기 비서한테 물어보자', mine: true },
      {
        from: '민수의 피클',
        ai: 'pickle',
        text: '민수가 보조배터리를 챙긴대요. 멀티탭도 필요할까요?',
      },
      { from: '지수의 뮤즈', ai: 'muse', text: '그럼 멀티탭은 지수가 챙길게요.' },
    ],
  },
  family: {
    messages: [
      { from: '엄마', text: '집에 올 때 우유랑 계란 좀 사 와' },
      { from: '나', text: '내 장보기 목록에 추가해 줘', mine: true, mention: '@카나나' },
      {
        from: '내 카나나',
        ai: 'kanana',
        text: '추가했어요.',
        card: { kind: 'list', title: '장보기 목록', items: ['우유', '계란'] },
      },
    ],
  },
  friends: {
    messages: [
      { from: '하린', text: '아까 보내준 여행 영상 어디 갔지' },
      { from: '나', text: '찾아서 다시 올려줘', mine: true, mention: '@닷' },
      {
        from: '내 닷',
        ai: 'dots',
        text: '지난주에 공유한 영상이에요.',
        card: { kind: 'link', title: '제주 여행 브이로그', meta: ['영상', '지난주 대화'] },
      },
    ],
  },
  couple: {
    messages: [
      { from: '윤', text: '저번에 먹었던 파스타 또 먹고 싶다' },
      { from: '나', text: '어디였지', mine: true, mention: '@에이닷' },
      {
        from: '내 에이닷',
        ai: 'adot',
        text: '지난달 성수동 식당이에요.',
        card: { kind: 'map', title: '성수동 파스타집', meta: ['지도', '지난달 대화'] },
      },
    ],
  },
};

/** Thin rule between short facts (instead of a middle dot); screen readers hear a comma. */
function metaSep() {
  const rule = el('span', 'meta-sep');
  rule.setAttribute('aria-hidden', 'true');
  return [rule, el('span', 'sr-only', ', ')];
}

function metaLine(tag, className, parts) {
  const node = el(tag, className);
  parts.forEach((part, index) => {
    if (index > 0) node.append(...metaSep());
    node.append(part);
  });
  return node;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderCard(card) {
  const box = el('div', `card card-${card.kind}`);
  if (card.kind === 'map') box.append(el('div', 'map-art'));
  if (card.kind === 'link') box.append(el('div', 'video-art'));
  const body = el('div', 'card-body');
  body.append(el('p', 'card-title', card.title));
  if (card.items) {
    const ul = el('ul', 'card-list');
    for (const item of card.items) ul.append(el('li', '', item));
    body.append(ul);
  }
  if (card.meta) body.append(metaLine('p', 'card-meta', card.meta));
  box.append(body);
  return box;
}

function renderRoom(chat, key) {
  chat.replaceChildren();
  ROOMS[key].messages.forEach((m) => {
    const li = el('li', `msg${m.mine ? ' mine' : ''}${m.ai ? ' ai' : ''}`);
    const who = el('p', 'who');
    const avatar = el('img', 'avatar');
    const portrait = m.mine || key === 'couple' ? 'partner' : 'friend';
    avatar.src = `/hello/assets/${m.ai || portrait}.jpg`;
    avatar.alt = '';
    who.append(avatar, document.createTextNode(m.from));
    li.append(who);
    const bubble = el('div', 'bubble');
    if (m.mention) bubble.append(el('span', 'mention', `${m.mention} `));
    bubble.append(document.createTextNode(m.text));
    li.append(bubble);
    if (m.card) li.append(renderCard(m.card));
    chat.append(li);
  });
}

function setupStories() {
  const preview = document.getElementById('stories');
  const buttons = preview.querySelectorAll('[data-room]');
  const title = document.getElementById('try-title');
  const chat = preview.querySelector('.chat');
  const back = preview.querySelector('.try-back');
  const wide = window.matchMedia('(min-width: 760px)');
  let selected = buttons[0];

  function show(button) {
    selected = button;
    for (const item of buttons) item.setAttribute('aria-pressed', String(item === button));
    title.textContent = button.querySelector('b').textContent;
    renderRoom(chat, button.dataset.room);
  }

  for (const button of buttons) {
    button.addEventListener('click', () => {
      show(button);
      if (!wide.matches) {
        preview.classList.add('reading');
        back.focus({ preventScroll: true });
        preview.scrollIntoView({ block: 'start' });
      }
    });
  }
  back.addEventListener('click', () => {
    preview.classList.remove('reading');
    selected.focus({ preventScroll: true });
  });
  show(selected);
}

const EMAIL_RE =
  /^[^\s@<>"',;:()[\]\\]{1,64}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

const MESSAGES = {
  closed: '사전 신청은 곧 열려요.',
  email: '이메일 주소를 다시 확인해 주세요.',
  consent: '필수 동의 두 가지에 체크해 주세요.',
  rate_limited: '요청이 많아요. 잠시 후 다시 시도해 주세요.',
  failed: '신청을 저장하지 못했어요. 입력한 내용은 그대로 있어요.',
  network: '연결이 불안정해 신청하지 못했어요. 입력한 내용은 그대로 있어요.',
};

function mailLink(address) {
  const a = el('a', 'mail-link', address);
  a.href = `mailto:${address}`;
  return a;
}

async function setupSignup() {
  const form = document.getElementById('signup');
  const email = document.getElementById('email');
  const submit = document.getElementById('submit');
  const consent = document.getElementById('consent');
  const notice = document.getElementById('notice');
  const website = document.getElementById('website');
  const status = document.getElementById('status');
  const retry = document.getElementById('retry');
  const done = document.getElementById('done');

  const show = (text, kind) => {
    status.textContent = text;
    status.dataset.kind = kind ?? '';
  };

  let info;
  try {
    const res = await fetch('/hello/api/status', { headers: { Accept: 'application/json' } });
    info = res.ok ? await res.json() : { open: false };
  } catch {
    info = { open: false };
  }
  if (!info.open || !info.policy) {
    show(MESSAGES.closed);
    return;
  }

  form.closest('.apply').hidden = false;
  document.getElementById('policy-operator').textContent = info.policy.operator;
  document.getElementById('policy-contact').append(mailLink(info.policy.contact));
  document
    .getElementById('foot-operator')
    .replaceChildren(...metaSep(), `운영 ${info.policy.operator}`);
  document.getElementById('foot-contact').append(mailLink(info.policy.contact));
  document.getElementById('foot-contact-line').hidden = false;
  // The legal name appears only in the privacy policy (controller and officer), nowhere else.
  for (const n of document.querySelectorAll('#privacy .officer-name'))
    n.textContent = info.policy.officer;
  for (const n of document.querySelectorAll('#privacy .operator-name'))
    n.textContent = info.policy.operator;
  for (const n of document.querySelectorAll('#privacy .contact-link'))
    n.append(mailLink(info.policy.contact));
  document.getElementById('privacy').hidden = false;
  document.getElementById('consents').hidden = false;
  email.disabled = false;
  submit.disabled = false;
  show('');

  let busy = false;
  const send = async () => {
    if (busy) return;
    const value = email.value.trim().toLowerCase();
    retry.hidden = true;
    if (!EMAIL_RE.test(value) || value.length > 254) {
      email.setAttribute('aria-invalid', 'true');
      show(MESSAGES.email, 'error');
      email.focus();
      return;
    }
    email.removeAttribute('aria-invalid');
    if (!consent.checked || !notice.checked) {
      show(MESSAGES.consent, 'error');
      (consent.checked ? notice : consent).focus();
      return;
    }
    busy = true;
    submit.disabled = true;
    submit.textContent = '신청하는 중…';
    show('');
    try {
      const res = await fetch('/hello/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ email: value, consent: true, notice: true, website: website.value }),
      });
      if (res.ok) {
        form.hidden = true;
        done.hidden = false;
        done.focus();
        return;
      }
      const err = await res.json().catch(() => ({}));
      if (err.error === 'email') show(MESSAGES.email, 'error');
      else if (err.error === 'consent') show(MESSAGES.consent, 'error');
      else if (err.error === 'not_open') show(MESSAGES.closed, 'error');
      else if (err.error === 'rate_limited') show(MESSAGES.rate_limited, 'error');
      else {
        show(MESSAGES.failed, 'error');
        retry.hidden = false;
      }
    } catch {
      show(MESSAGES.network, 'error');
      retry.hidden = false;
    } finally {
      busy = false;
      submit.disabled = false;
      submit.textContent = '출시 알림 받기';
    }
  };

  // A stale error should not linger once the person fixes the input.
  for (const input of [email, consent, notice]) {
    input.addEventListener('input', () => {
      if (status.dataset.kind === 'error') show('');
    });
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    send();
  });
  retry.addEventListener('click', send);
}

// Mobile browsers can defer :active until a tap has already finished.
for (const control of document.querySelectorAll(
  '.top-cta, .btn, .field button, .retry, [data-room]',
)) {
  control.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch' && event.isPrimary) control.dataset.pressed = '';
  });
  const release = () => delete control.dataset.pressed;
  control.addEventListener('pointerup', release);
  control.addEventListener('pointercancel', release);
}

setupStories();
setupSignup();
