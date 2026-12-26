function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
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
    if (res.ok) info = await res.json();
  } catch {
    // A failed status lookup does not mean signup is closed.
  }
  if (typeof info?.open !== 'boolean' || (info.open && !info.policy)) {
    show('신청 상태를 확인하지 못했어요. 새로고침해 다시 시도해 주세요.', 'error');
    return;
  }
  if (!info.open) {
    show(MESSAGES.closed);
    return;
  }

  document.getElementById('policy-operator').textContent = info.policy.operator;
  document.getElementById('policy-contact').append(mailLink(info.policy.contact));
  document.getElementById('foot-operator').textContent = `운영 ${info.policy.operator}`;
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

if (globalThis.matchMedia?.('(display-mode: standalone)').matches) {
  const brand = document.querySelector('.brand');
  brand.href = '/';
  brand.setAttribute('aria-label', '다들 처음 화면으로');
}

setupSignup();
