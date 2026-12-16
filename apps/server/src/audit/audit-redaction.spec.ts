import { checkOutput } from '@dadeul/privacy-guard';
import { toAuditFindings } from './audit-redaction.js';

describe('toAuditFindings', () => {
  it('keeps no text copied from another room in a held decision (spec 018 US2.3)', () => {
    const copied = '다른 방에서 정한 비밀 장소는 합성역 3번 출구 앞 카페입니다';
    const decision = checkOutput(`그쪽 방 얘기로는 ${copied}`, { otherRoomTexts: [copied] });
    expect(decision.action).toBe('needs_approval');
    expect(decision.findings.some((f) => f.kind === 'other_room')).toBe(true);

    const stored = JSON.stringify(toAuditFindings(decision.findings));
    expect(stored).not.toContain('합성역');
    expect(stored).not.toContain('비밀 장소');
    expect(toAuditFindings(decision.findings).map((f) => f.kind)).toContain('other_room');
  });

  it('keeps the label but not the matched value of a redaction (A-02)', () => {
    const decision = checkOutput('연락은 010-0000-1234 로 주세요');
    expect(decision.action).toBe('redact');
    const findings = toAuditFindings(decision.findings);
    expect(findings).toEqual([{ kind: 'phone', label: decision.findings[0]?.label }]);
    expect(JSON.stringify(findings)).not.toContain('1234');
  });

  it('collapses repeated findings of the same kind and label', () => {
    const decision = checkOutput('010-0000-1234, 010-0000-5678');
    expect(toAuditFindings(decision.findings)).toHaveLength(1);
  });
});
