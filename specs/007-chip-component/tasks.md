# 작업 — Chip과 ChipRow

**입력** — [spec.md](./spec.md), [plan.md](./plan.md) 및 [PR #19](https://github.com/JetProc/dadeul/pull/19)의 `efd5d98`.

## 구현 근거

- [x] T001 `apps/web/src/components/Chip.tsx`의 구현을 계획 범위와 대조한다. 체크한 항목은 인용한 커밋에만 해당한다.

## 수용 테스트

### 사용자 이야기 1

- [x] T002 [US1] US1.1 — apps/web/src/components/Chip.test.tsx — 유형별 표를 검증한다.

- [x] T003 [US1] US1.2 — apps/web/src/components/Chip.test.tsx — 기본 유형을 확인한다.

### 사용자 이야기 2

- [x] T004 [US2] US2.1 — apps/web/src/components/Chip.test.tsx — 그룹 역할, 이름과 배치 클래스를 확인한다.

## 남은 작업과 의존성

- [ ] T005 apps/web/src/components/Chip.tsx의 계산된 크기, 줄바꿈, 대비 테스트를 추가한다. apps/web/src/index.css에서 의미를 유지하며 guard와 mute 대비를 개선한다. #13 검토용으로 세 유형을 캡처한다.

### 사용자 이야기 3 — 미충족 수용 조건

- [ ] T006 [US3] US3.1 — apps/web/src/components/Chip.test.tsx — 모든 유형의 실제 렌더링 대비를 검사한다.

인용한 커밋에서 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 실행한다. 새 구현에 앞서 관련 명세를 병합한다.
