import type { ReactNode } from 'react';
import { BackLink } from '../components/BackLink';
import { usePageTitle } from './RootLayout';

function PolicyPage({
  title,
  sections,
}: {
  title: string;
  sections: { id: string; heading: string; body: ReactNode }[];
}) {
  usePageTitle(title);
  return (
    <main className="mx-auto min-h-full max-w-[720px] px-4 pt-[max(env(safe-area-inset-top),16px)] pb-[max(env(safe-area-inset-bottom),24px)] text-ink lg:max-w-[1000px] lg:px-8 lg:pt-10">
      <header className="mb-6 -ml-2 flex items-center gap-1">
        <BackLink to="/" label="이전 화면으로" />
        <a
          href="/"
          className="inline-flex min-h-11 items-center gap-2 font-title text-xl font-bold text-moin-ink"
        >
          <img src="/moin-192.png" width="36" height="36" alt="" className="rounded-[27%]" />
          다들
        </a>
      </header>
      <div className="lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-10">
        <div className="mb-5 self-start lg:sticky lg:top-10">
          <h1 className="font-title text-title font-bold text-moin-ink">{title}</h1>
          <nav
            aria-label="목차"
            className="mt-6 hidden border-t border-dashed border-stitch pt-3 lg:block"
          >
            {sections.map(({ id, heading }) => (
              <a
                key={id}
                href={`#${id}`}
                className="flex min-h-11 items-center text-base font-medium text-sub hover:text-brand-ink hover:underline"
              >
                {heading}
              </a>
            ))}
          </nav>
        </div>
        <div className="min-w-0">
          <article className="felt-surface px-5 sm:px-8">
            {sections.map(({ id, heading, body }, index) => (
              <section
                key={id}
                className="border-b border-dashed border-stitch/60 py-6 last:border-0 sm:py-8"
              >
                <div className="mb-3 flex items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-sm font-bold text-brand-ink"
                  >
                    {index + 1}
                  </span>
                  <h2 id={id} tabIndex={-1} className="scroll-mt-8 text-lg font-bold text-moin-ink">
                    {heading}
                  </h2>
                </div>
                <div className="space-y-3 text-base leading-7 break-keep text-sub [overflow-wrap:anywhere] [&_ul]:list-disc [&_ul]:space-y-3 [&_ul]:pl-5 [&_li]:marker:text-brand">
                  {body}
                </div>
              </section>
            ))}
          </article>
          <PolicyFooter />
        </div>
      </div>
    </main>
  );
}

function PolicyFooter() {
  return (
    <footer className="mt-6 text-left text-sm text-sub">
      <p>궁금한 점은 아래 이메일로 문의해 주세요.</p>
      <a
        className="inline-flex min-h-11 items-center font-semibold text-brand-ink underline underline-offset-4"
        href="mailto:official@dadeul.app"
      >
        official@dadeul.app
      </a>
    </footer>
  );
}

export function PrivacyPage() {
  return (
    <PolicyPage
      title="개인정보 처리방침"
      sections={[
        {
          id: 'purpose',
          heading: '처리 목적과 책임자',
          body: (
            <p>
              개인정보 처리자 및 보호책임자는 권순재입니다. 다들은 방 대화, 계정 관리, 비서 연결 및
              접근 내역 확인을 위해 다음 정보를 처리합니다.
            </p>
          ),
        },
        {
          id: 'retention',
          heading: '보관 기간과 삭제',
          body: (
            <ul>
              <li>
                선택한 프로필 사진은 본인과 같은 방의 참여자에게 표시합니다. 사진을 바꾸거나 지우면
                기존 사진과 썸네일을 삭제하며, 탈퇴 시에도 삭제합니다.
              </li>
              <li>계정은 탈퇴 즉시 삭제합니다. 방에 남는 일반 메시지는 작성자를 익명화합니다.</li>
              <li>
                비서의 방 접근을 확인하는 감사 기록은 최대 30일 보관하며, 방에서 퇴장하면 해당
                이용자의 그 방 감사 기록을 즉시 삭제합니다.
              </li>
              <li>공개 보류 중인 발언 원문은 처리 또는 만료 즉시 삭제합니다.</li>
              <li>
                사전 신청 정보는 안내 발송 직후와 신청 후 1년 중 먼저 도래하는 시점에 삭제합니다.
              </li>
              <li>
                운영 로그는 30일, 백업은 7일 보관합니다. 백업을 복구할 때 삭제 요청을 다시
                적용합니다.
              </li>
            </ul>
          ),
        },
        {
          id: 'external',
          heading: '외부 서비스와 정보 공유',
          body: (
            <p>
              다들은 외부 업체의 도움을 받아 서비스를 운영하고 이메일을 보내며, AI 비서가 답할 때
              필요한 표시 이름과 대화 내용을 외부 AI 서비스에 전송합니다.
            </p>
          ),
        },
        {
          id: 'safety',
          heading: 'AI 답변 보호 검사',
          body: (
            <p>
              AI 답변 보호 검사를 위해 일부 입력과 답변 내용을 해외 리전(시드니를 포함한
              아시아태평양 지역: 시드니, 서울, 도쿄, 오사카, 뭄바이, 싱가포르)의 외부 안전성 검사
              서비스에서 처리할 수 있습니다. 검사 요청과 응답은 보관하지 않습니다.
            </p>
          ),
        },
        {
          id: 'rights',
          heading: '열람, 정정, 삭제 요청',
          body: <p>개인정보 열람, 정정, 삭제는 아래 문의 주소로 요청할 수 있습니다.</p>,
        },
      ]}
    />
  );
}

export function TermsPage() {
  return (
    <PolicyPage
      title="이용약관"
      sections={[
        {
          id: 'service',
          heading: '서비스 이용과 탈퇴',
          body: (
            <p>
              다들은 개인이 무료로 운영하는 서비스입니다. 이용자는 참여 권한이 있는 방에서 대화하고
              AI 비서를 연결하거나 연결 권한을 철회할 수 있습니다. 이용 종료와 탈퇴는 아래 이메일로
              요청할 수 있습니다.
            </p>
          ),
        },
        {
          id: 'limits',
          heading: '이용 제한',
          body: (
            <p>
              법령 위반, 타인의 권리 침해, 서비스 방해 또는 자동화 남용이 발생하면 운영자는 사전에
              안내한 뒤 이용을 제한할 수 있습니다. 긴급한 경우 즉시 제한할 수 있습니다.
            </p>
          ),
        },
        {
          id: 'responsibility',
          heading: '책임 범위',
          body: (
            <p>
              무료 서비스 이용에 대한 운영자의 책임은 법령이 허용하는 범위에서 제한됩니다. 운영자의
              고의 또는 중대한 과실에는 이 제한이 적용되지 않습니다. AI 비서가 생성한 답변 내용은 각
              비서 제공자가 책임집니다.
            </p>
          ),
        },
        {
          id: 'changes',
          heading: '시행과 변경',
          body: (
            <p>
              이 약관은 서비스에 처음 배포한 날부터 적용합니다. 변경 사항은 시행 7일 전까지 서비스
              내에 공지하며, 이용자에게 불리한 변경은 시행 30일 전까지 공지합니다.
            </p>
          ),
        },
      ]}
    />
  );
}
