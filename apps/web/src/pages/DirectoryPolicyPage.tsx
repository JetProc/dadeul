import { Children, isValidElement, type ReactNode } from 'react';
import { BackLink } from '../components/BackLink';
import { MetaList } from '../components/MetaList';
import { usePageTitle } from './RootLayout';

function PublicPage({
  title,
  children,
  outline = false,
}: {
  title: string;
  children: ReactNode;
  outline?: boolean;
}) {
  usePageTitle(title);
  return (
    <main className="felt-screen mx-auto max-w-[640px] px-5 sm:px-8 pb-[max(env(safe-area-inset-bottom),24px)] text-base leading-relaxed text-ink">
      <header className="felt-strip sticky top-0 z-10 -mx-5 mb-5 flex min-h-14 items-center gap-1 border-b border-line px-1 pt-[max(env(safe-area-inset-top),4px)] pb-1 sm:-mx-8">
        <BackLink to="/" label="이전 화면으로" />
        <h1 className="min-w-0 flex-1 truncate text-headline leading-tight font-semibold text-ink">
          {title}
        </h1>
      </header>
      {outline && (
        <ol
          aria-label="목차"
          className="felt-card mb-6 list-decimal space-y-1 pl-10 pr-4 py-4 text-[15px] font-medium marker:font-bold marker:text-brand"
        >
          {Children.map(children, (child) =>
            isValidElement<{ children: ReactNode }>(child) && child.type === 'h2' ? (
              <li>{child.props.children}</li>
            ) : null,
          )}
        </ol>
      )}
      <div className="flex flex-col gap-3 break-keep leading-[1.8] [overflow-wrap:anywhere] [&_h2]:mt-5 [&_h2]:border-t [&_h2]:border-dashed [&_h2]:border-stitch [&_h2]:pt-5 [&_h2]:font-title [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-brand [&_h3]:mt-3 [&_h3]:text-lg [&_ul]:list-disc [&_ul]:space-y-3 [&_ul]:pl-5 [&_li]:marker:text-brand">
        {children}
      </div>
      <footer className="mt-8 border-t border-line pt-4 text-sm text-sub">
        <p>
          <MetaList
            items={['게시자 다들', '문의 담당 파라디', 'official@dadeul.app']}
            className="flex-wrap"
          />
        </p>
        <nav aria-label="서비스 안내" className="mt-2 flex flex-wrap gap-x-4">
          <a
            className="inline-flex min-h-12 items-center font-semibold text-brand-ink underline underline-offset-4"
            href="/privacy"
          >
            개인정보 처리방침
          </a>
          <a
            className="inline-flex min-h-12 items-center font-semibold text-brand-ink underline underline-offset-4"
            href="/terms"
          >
            이용약관
          </a>
          <a
            className="inline-flex min-h-12 items-center font-semibold text-brand-ink underline underline-offset-4"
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
    <PublicPage title="개인정보 처리방침" outline>
      <p>시행일 2026년 12월 28일</p>
      <h2>수집하는 정보와 이용 목적</h2>
      <ul>
        <li>
          로그인과 계정 관리를 위해 카카오 회원번호 또는 구글 오픈아이디 식별자, 표시 이름과 로그인
          세션 정보를 저장합니다. 기존 이메일 계정을 연결할 때는 이메일 주소와 인증 기록도
          사용합니다.
        </li>
        <li>
          방에서 대화하고 요청을 주고받을 수 있도록 방 이름, 참여 내역, 메시지, 요청과 투표 내용을
          저장합니다.
        </li>
        <li>
          비서의 답변 범위를 정하고 접근 내역을 확인할 수 있도록 비서 연결과 권한, 공개 범위 설정,
          사정 카드와 접근 기록을 저장합니다.
        </li>
        <li>
          기억장(모인이 아는 나)에 본인이 적은 기억을 저장합니다. 분류(시간과 일정, 먹는 것,
          좋아하는 것, 챙길 날, 심부름과 집안일, 장소와 이동, 연락과 말투 7가지), 200자 이내의 내용,
          만든 시각과 고친 시각을 함께 저장합니다. 본인이 다시 보고 고치거나 지울 수 있게 하고, 나만
          보는 기억이 비서의 답변이나 방의 AI 읽기에 섞이지 않도록 비교해 가리는 데 씁니다. 지금은
          기억 내용을 비서의 답변에 쓰지 않습니다.
        </li>
        <li>
          본인이 공개 범위 안의 대화에 &quot;나 요즘 ○○ 끊었어&quot;라고 쓰면 그 메시지를 기억
          후보로 보여 줍니다. 후보에는 메시지 원문을 복사하지 않고 방과 메시지를 가리키는 값, 분류와
          만료 시각만 저장하며, 본인이 &quot;기억해&quot;를 누를 때만 메시지 내용과 그 메시지를
          가리키는 값을 기억으로 저장합니다. &quot;틀렸어&quot;를 누르면 같은 메시지가 다시 후보가
          되지 않도록 그 메시지를 가리키는 값을 저장합니다.
        </li>
        <li>
          기억을 만들고 고치고 지운 일과 후보에 답한 일을 대상, 동작, 방, 시각으로 변경 이력에
          남깁니다. 변경 이력에는 기억 내용을 넣지 않습니다.
        </li>
        <li>
          비서가 답할 때 본인이 비공개로 둔 정보가 필요하면, 보내도 되는지 본인에게 확인받기 위해
          전할 문장과 전하지 않는 항목의 이름을 저장합니다. 이 내용은 본인만 볼 수 있고, 확인하기
          전에는 방이나 외부 AI 서비스에 보내지 않습니다. 본인이 &quot;이번만 보내기&quot;를 누르면
          그 문장과 본인이 확인했다는 표시를 방 메시지로 저장하고 방 참여자에게 보여 줍니다. 보낸
          문장도 비서나 외부 AI 서비스에 전달하지 않습니다.
        </li>
        <li>
          사전 신청을 하면 출시 안내를 위해 이메일 주소, 동의한 안내문 버전과 신청 시각을
          저장합니다.
        </li>
      </ul>
      <h2>처리 위탁과 국외 이전</h2>
      <p>
        서비스 이용 계약을 체결하고 이행하기 위해 해외 업체에 개인정보 처리를 맡기거나 해외에 정보를
        보관해야 합니다. 개인정보 보호법 제28조의8 제1항 제3호에 따라 별도 동의를 받는 대신 이
        처리방침에 공개해 알려드립니다.
      </p>
      <p>
        다들은 서비스 이용 중 아래 정보를 암호화된 통신으로 전송합니다. 국외 이전을 거부하려면
        이용을 중단하고 탈퇴할 수 있습니다. 이 경우 로그인과 방 대화를 이용할 수 없습니다.
      </p>
      <h3 className="font-semibold">아마존 웹 서비스</h3>
      <p>한국 계정 계약사 Amazon Web Services Korea LLC, 문의 aws-korea-privacy@amazon.com</p>
      <p>
        가입하거나 대화할 때 계정 정보와 방 참여 내역, 메시지 등 위 정보를 호주 시드니 서버에 전송해
        아래 보관 기간 동안 저장합니다.
      </p>
      <p>
        기존 계정을 연결할 때 인증 메일을 보내기 위해 이메일 주소와 인증 메일 내용을 호주 시드니의
        Amazon SES로 전송합니다.
      </p>
      <p>
        AI 입력과 답변을 검사할 때 베드록 가드레일 표준 등급은 호주 시드니를 포함한 아시아태평양
        지역(한국 서울, 일본 도쿄와 오사카, 인도 뭄바이, 싱가포르)에서 검사할 수 있습니다. 검사
        요청과 응답은 보관하지 않습니다.
      </p>
      <h3 className="font-semibold">OpenAI OpCo, LLC</h3>
      <p>개인정보 문의 privacy@openai.com</p>
      <p>
        비서가 답변을 생성할 때 표시 이름과 대화 내용, 방 이름과 공개한 카드 내용을 외부 AI 서비스에
        전송합니다. 유해성 검사 때는 검사 대상 문구를 보냅니다.
      </p>
      <p>
        미국 등 여러 국가에서 처리할 수 있습니다.{' '}
        <a className="underline" href="https://platform.openai.com/subprocessors/">
          업체별 처리 국가 보기
        </a>
      </p>
      <p>
        답변은 저장하지 않도록 요청하지만, 오남용 감시 기록은 기본적으로 최대 30일 보관될 수
        있습니다. 유해성 검사 요청과 결과는 보관하지 않습니다.
      </p>
      <h2>보관 기간과 파기</h2>
      <ul>
        <li>
          계정은 탈퇴 즉시 삭제합니다. 일반 메시지는 방이 유지되는 동안 남고, 작성자가 탈퇴하면
          작성자를 익명화합니다.
        </li>
        <li>
          비서의 방 접근을 확인하는 감사 기록은 최대 30일 보관하며, 방에서 퇴장하면 해당 이용자의 그
          방 감사 기록을 즉시 삭제합니다. 기억장 변경 이력과 &quot;틀렸어&quot;로 막은 기록은 이와
          별도로 30일 보관하며, 방에서 나가도 바로 삭제하지 않습니다.
        </li>
        <li>
          기억은 본인이 지우거나 탈퇴할 때까지 보관하며 방에서 나가도 남습니다. 기억은 하나씩 지울
          수 있습니다. 확인하지 않은 기억 후보는 본인이 답하거나 방에서 나가면 바로, 답하지 않으면
          메시지 작성 후 7일이 지나 삭제합니다. 기한이 지난 후보와 기록은 1시간마다 정리하며,
          탈퇴하면 기억과 후보, 변경 이력을 모두 삭제합니다.
        </li>
        <li>
          선택한 프로필 사진은 본인과 같은 방의 참여자에게 표시합니다. 사진을 바꾸거나 지우면 기존
          사진과 썸네일을 삭제하며, 탈퇴 시에도 삭제합니다.
        </li>
        <li>공개 보류 중인 발언 원문은 처리 또는 만료 즉시 삭제합니다.</li>
        <li>
          본인의 확인을 기다리는 문장과 항목 이름은 보내거나 보내지 않기로 하면 바로 삭제하고,
          답하지 않으면 늦어도 1시간 뒤에 삭제합니다. 방에서 나가거나 탈퇴해도 바로 삭제합니다.
          삭제한 문장도 백업에는 최대 7일 남을 수 있습니다. 보낸 문장은 일반 메시지와 같이
          보관합니다. 확인을 요청하고 보내거나 보내지 않은 기록은 문장 없이 최대 30일 보관합니다.
        </li>
        <li>사전 신청 정보는 안내 발송 직후와 신청 후 1년 중 먼저 도래하는 시점에 삭제합니다.</li>
        <li>
          운영 로그는 30일, 백업은 7일 보관합니다. 백업을 복구하면 탈퇴한 계정과 지우거나 바꾼
          프로필 사진은 다시 삭제합니다. 그 밖에 백업 이후에 지운 내용은 되돌아올 수 있으며, 다시
          지울 수 있습니다.
        </li>
      </ul>
      <p>
        백업을 복구할 때 탈퇴한 계정이 되살아나는 것을 막고 분쟁에 대응하기 위해 계정 식별자를
        일방향으로 변환한 값과 삭제 시각을 탈퇴일부터 30일간 보관한 뒤 파기합니다.
      </p>
      <p>
        백업을 복구할 때 지우거나 바꾼 프로필 사진과 탈퇴로 삭제한 사진이 되살아나는 것을 막기 위해
        사진 식별자를 일방향으로 변환한 값과 삭제 시각을 삭제일부터 8일간 보관한 뒤 파기합니다.
      </p>
      <h2>안전성 확보 조치와 쿠키</h2>
      <p>
        통신을 암호화하고 방 참여 여부와 비서의 접근 권한을 확인합니다. 서버에는 로그인 세션을
        확인하는 값을 일방향으로 변환해 저장합니다.
      </p>
      <p>
        로그인 상태를 유지하고 위조된 요청을 막기 위해 쿠키를 사용합니다. 브라우저 설정에서 쿠키를
        삭제하거나 차단할 수 있습니다. 차단하면 로그인이 제한될 수 있습니다.
      </p>
      <h2>개인정보 보호책임자와 문의 방법</h2>
      <p>
        다들 운영자 권순재가 개인정보 처리자이자 보호책임자입니다. 개인정보 열람, 정정, 삭제, 처리
        정지는 official@dadeul.app으로 요청해 주세요.
      </p>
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
        이 약관은 2026년 12월 28일부터 적용합니다. 변경 사항은 시행 7일 전까지 서비스 내에 공지하며,
        이용자에게 불리한 변경은 시행 30일 전까지 공지합니다.
      </p>
    </PublicPage>
  );
}

export function SupportPage() {
  return (
    <PublicPage title="고객지원">
      <p>
        서비스 오류, 비서 연결 문제, 탈퇴 또는 개인정보 열람, 정정, 삭제 요청을 아래 이메일로 보내
        주세요. 오류 문의에는 문제가 발생한 시점과 화면을 알려 주세요. 비밀번호와 연결 코드는 보내지
        마세요.
      </p>
    </PublicPage>
  );
}
