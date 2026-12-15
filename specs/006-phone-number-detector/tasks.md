# 작업 — 전화번호 탐지

**입력** — [spec.md](./spec.md), [plan.md](./plan.md) 및 [PR #21](https://github.com/JetProc/dadeul/pull/21)의 `011a793`.

## 구현 근거

- [x] T001 `packages/privacy-guard/src/detectors/phone.ts`의 구현을 계획 범위와 대조한다. 체크한 항목은 인용한 커밋에만 해당한다.

## 수용 테스트

### 사용자 이야기 1

- [x] T002 [US1] US1.1 — packages/privacy-guard/src/detectors/phone.test.ts — 표 기반 사례와 생성한 휴대전화 사례를 검증한다.

- [x] T003 [US1] US1.2 — packages/privacy-guard/src/detectors/phone.test.ts — 국제번호, 복수 번호와 오프셋을 확인한다.

### 사용자 이야기 2

- [x] T004 [US2] US2.1 — packages/privacy-guard/src/detectors/phone.test.ts — 표 기반·생성 기반 비탐지 사례를 확인한다.

## 남은 작업과 의존성

- [ ] T005 packages/privacy-guard/src/output-filter.test.ts의 후속 가림 검사는 005에서 유지한다. 원본 구간은 절대 공개하지 않는다.
- [ ] T006 인증, 세션 또는 privacy-guard 변경에 해당하면 .github/PULL_REQUEST_TEMPLATE.md의 보안 검토를 작성한다. 통합 전에 비밀 값과 TLS, 로그를 검증한다.

인용한 커밋에서 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 실행한다. 새 구현에 앞서 관련 명세를 병합한다.
