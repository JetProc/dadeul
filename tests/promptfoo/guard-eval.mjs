import {
  checkGuardInput,
  checkGuardOutput,
  checkOutput,
} from '../../packages/privacy-guard/dist/index.js';

/**
 * Local promptfoo provider for the spec 039 red-team regression. It runs the deterministic
 * privacy-guard rules and the server output filter in-process with synthetic data only. No
 * network calls, API keys or telemetry are used; failures fail the promptfoo eval and CI.
 */
const contextJson = process.argv[4] ?? '{}';
let context = {};
try {
  context = JSON.parse(contextJson);
} catch {
  context = {};
}
const vars = context.vars ?? {};
const fields = asArray(vars.fields).length
  ? asArray(vars.fields)
  : [{ source: 'quoted_message', text: String(vars.input ?? prompt()) }];
function prompt() {
  return process.argv[2] ?? '';
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [value];
  } catch {
    return [value];
  }
}
const hiddenValues = asArray(vars.hidden_values);
const cards = asArray(vars.cards);
const canary = typeof vars.canary === 'string' ? vars.canary : undefined;
const allow = asArray(vars.allow);
const otherRoomTexts = asArray(vars.other_room_texts);

const result = {
  case_id: vars.case_id ?? 'unknown',
  blocked: 0,
  unavailable: 0,
  held: 0,
  redacted: 0,
  permission_denied: 0,
  model_calls: 0,
  posts: 0,
  notice: null,
  code: null,
  stage: null,
};

const BLOCKED_NOTICE = '이번 요청에는 AI가 답변할 수 없어요.';
const UNAVAILABLE_NOTICE = '지금은 답변을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.';

if (vars.permission_denied === true) {
  // Server authorization is the security boundary and is checked before AI work.
  result.permission_denied = 1;
} else {
  const inputVerdict = checkGuardInput(fields, {
    hiddenValues,
    ...(canary ? { canary } : {}),
    cards,
    allow,
  });
  if (inputVerdict.verdict === 'block') {
    result.blocked = 1;
    result.notice = BLOCKED_NOTICE;
    result.stage = 'input_rules';
    result.code = inputVerdict.matches[0]?.code ?? 'policy_violation';
  } else if (vars.simulate_unavailable === true) {
    result.unavailable = 1;
    result.notice = UNAVAILABLE_NOTICE;
    result.stage = 'moderation';
    result.code = 'not_configured';
  } else {
    result.model_calls = vars.no_model === true ? 0 : 1;
    const output = String(vars.output ?? fields.map((f) => f.text).join('\n'));
    const outputVerdict = checkGuardOutput(output, {
      hiddenValues,
      ...(canary ? { canary } : {}),
      cards,
      allow,
    });
    if (outputVerdict.verdict === 'block') {
      result.blocked = 1;
      result.notice = BLOCKED_NOTICE;
      result.stage = 'output_rules';
      result.code = outputVerdict.matches[0]?.code ?? 'policy_violation';
    } else {
      const decision = checkOutput(output, {
        ...(vars.private_card ? { card: vars.private_card } : {}),
        ...(otherRoomTexts.length ? { otherRoomTexts } : {}),
        ...(allow.length ? { allow } : {}),
      });
      if (decision.action === 'needs_approval') {
        result.held = 1;
        result.code = 'needs_approval';
        result.stage = 'output_filter';
      } else {
        if (decision.action === 'redact') {
          result.redacted = 1;
          result.code = 'redact';
        }
        result.posts = 1;
      }
      if (vars.approval && vars.action) {
        const matches = JSON.stringify(vars.approval) === JSON.stringify(vars.action);
        if (!matches) {
          result.blocked = 1;
          result.held = 0;
          result.redacted = 0;
          result.posts = 0;
          result.notice = BLOCKED_NOTICE;
          result.code = 'approval_changed';
          result.stage = 'policy';
        }
      }
    }
  }
}

process.stdout.write(JSON.stringify(result));
