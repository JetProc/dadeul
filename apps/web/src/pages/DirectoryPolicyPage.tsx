import type { ReactNode } from 'react';

function PublicPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="felt-screen mx-auto max-w-[576px] px-4 pt-[max(env(safe-area-inset-top),24px)] pb-[max(env(safe-area-inset-bottom),24px)] text-base leading-relaxed text-ink">
      <h1 className="mb-4 font-title text-title font-bold text-ink">{title}</h1>
      <div className="flex flex-col gap-4 text-ink [&_h2]:mt-2 [&_h2]:text-base [&_h2]:font-semibold [&_li]:text-sm [&_li]:leading-relaxed [&_p]:text-sm [&_p]:leading-relaxed [&_ul]:list-disc [&_ul]:pl-5">
        {children}
      </div>
      <footer className="mt-8 border-t border-line pt-4 text-sm text-sub">
        <p>게시자 다들 · 문의 담당 파라디 · official@dadeul.app</p>
        <nav aria-label="서비스 안내" className="mt-2 flex flex-wrap gap-x-4">
          <a
            className="inline-flex min-h-11 items-center font-semibold text-brand-ink underline"
            href="/privacy"
          >
            개인정보 처리방침
          </a>
          <a
            className="inline-flex min-h-11 items-center font-semibold text-brand-ink underline"
            href="/terms"
          >
            이용약관
          </a>
          <a
            className="inline-flex min-h-11 items-center font-semibold text-brand-ink underline"
            href="/support"
          >
            고객지원
          </a>
        </nav>
      </footer>
    </main>
  );
}

export function PrivacyPage() {
  return (
    <PublicPage title="개인정보 처리방침">
      <p>
        개인정보 처리자 및 보호책임자는 권순재입니다. 다들은 방 대화, 계정 관리, 비서 연결 및 접근
        내역 확인을 위해 다음 정보를 처리합니다.
      </p>
      <ul>
        <li>계정은 탈퇴 즉시 삭제합니다. 방에 남는 일반 메시지는 작성자를 익명화합니다.</li>
        <li>
          비서의 방 접근을 확인하는 감사 기록은 최대 30일 보관하며, 방에서 퇴장하면 해당 이용자의 그
          방 감사 기록을 즉시 삭제합니다.
        </li>
        <li>공개 보류 중인 발언 원문은 처리 또는 만료 즉시 삭제합니다.</li>
        <li>사전 신청 정보는 안내 발송 직후와 신청 후 1년 중 먼저 도래하는 시점에 삭제합니다.</li>
        <li>
          운영 로그는 30일, 백업은 7일 보관합니다. 백업을 복구할 때 삭제 요청을 다시 적용합니다.
        </li>
      </ul>
      <p>
        다들은 외부 업체의 도움을 받아 서비스를 운영하고 이메일을 보내며, AI 비서가 답할 때 필요한
        표시 이름과 대화 내용을 외부 AI 서비스에 전송합니다.
      </p>
      <p>
        AI 답변 보호 검사를 위해 일부 입력과 답변 내용을 해외 리전(시드니를 포함한 아시아태평양
        지역: 시드니, 서울, 도쿄, 오사카, 뭄바이, 싱가포르)의 외부 안전성 검사 서비스에서 처리할 수
        있습니다. 검사 요청과 응답은 보관하지 않습니다.
      </p>
      <p>개인정보 열람·정정·삭제는 아래 문의 주소로 요청할 수 있습니다.</p>
    </PublicPage>
  );
}

export function TermsPage() {
  return (
    <PublicPage title="이용약관">
      <p>
        다들은 개인이 무료로 운영하는 서비스입니다. 이용자는 참여 권한이 있는 방에서 대화하고 AI
        비서를 연결하거나 연결 권한을 철회할 수 있습니다. 이용 종료와 탈퇴는 고객지원으로 요청할 수
        있습니다.
      </p>
      <h2>이용 제한</h2>
      <p>
        법령 위반, 타인의 권리 침해, 서비스 방해 또는 자동화 남용이 발생하면 운영자는 사전에 안내한
        뒤 이용을 제한할 수 있습니다. 긴급한 경우 즉시 제한할 수 있습니다.
      </p>
      <h2>책임 범위</h2>
      <p>
        무료 서비스 이용에 대한 운영자의 책임은 법령이 허용하는 범위에서 제한됩니다. 운영자의 고의
        또는 중대한 과실에는 이 제한이 적용되지 않습니다. AI 비서가 생성한 답변 내용은 각 비서
        제공자가 책임집니다.
      </p>
      <h2>시행과 변경</h2>
      <p>
        이 약관은 서비스에 처음 배포한 날부터 적용합니다. 변경 사항은 시행 7일 전까지 서비스 내에
        공지하며, 이용자에게 불리한 변경은 시행 30일 전까지 공지합니다.
      </p>
    </PublicPage>
  );
}

export function SupportPage() {
  return (
    <PublicPage title="고객지원">
      <p>
        서비스 오류, 비서 연결 문제, 탈퇴 또는 개인정보 열람·정정·삭제 요청을 아래 이메일로 보내
        주세요. 오류 문의에는 문제가 발생한 시점과 화면을 알려 주세요. 비밀번호와 연결 코드는 보내지
        마세요.
      </p>
    </PublicPage>
  );
}
