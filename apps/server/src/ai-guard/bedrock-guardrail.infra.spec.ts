import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../../..');
const read = (relative: string) => readFileSync(resolve(root, relative), 'utf8');

const REGIONS = [
  'ap-south-1',
  'ap-northeast-3',
  'ap-northeast-2',
  'ap-southeast-1',
  'ap-southeast-2',
  'ap-northeast-1',
];

describe('Bedrock Guardrails infrastructure as code (spec 039 T10/T12)', () => {
  const yaml = read('infra/bedrock-guardrail.yaml');
  const readme = read('infra/README.md');

  it('defines a Standard tier guardrail in Seoul with the APAC cross-region profile', () => {
    expect(yaml).toContain('Type: AWS::Bedrock::Guardrail');
    expect(yaml).toContain('Default: dadeul-ai-guard');
    expect(yaml).toMatch(/ContentFiltersTierConfig:\s*\n\s+TierName: STANDARD/);
    expect(yaml).toContain('GuardrailProfileArn:');
    expect(yaml).toContain('apac.guardrail.v1:0');
    expect(yaml).toContain('ap-northeast-2');
    expect(yaml).toContain('Type: AWS::Bedrock::GuardrailVersion');
  });

  it('sets PROMPT_ATTACK input HIGH/output NONE and blocks harmful content and PII', () => {
    expect(yaml).toMatch(
      /- Type: PROMPT_ATTACK\s*\n\s+InputStrength: HIGH\s*\n\s+OutputStrength: NONE/,
    );
    for (const type of ['HATE', 'INSULTS', 'SEXUAL', 'VIOLENCE', 'MISCONDUCT']) {
      expect(yaml).toContain(`- Type: ${type}`);
    }
    expect(yaml).toContain('SensitiveInformationPolicyConfig:');
    expect(yaml).toContain('PiiEntitiesConfig:');
    expect(yaml).toMatch(
      /Type: EMAIL\s*\n\s+Action: BLOCK\s*\n\s+InputAction: BLOCK\s*\n\s+OutputAction: BLOCK/,
    );
  });

  it('grants ApplyGuardrail only on the guardrail ARN and APAC profile resources', () => {
    expect(yaml).toMatch(/Action:\s*\n\s+- bedrock:ApplyGuardrail/);
    expect(yaml).not.toContain('bedrock:*');
    expect(yaml).not.toContain('CreateGuardrail');
    expect(yaml).not.toContain('UpdateGuardrail');
    expect(yaml).not.toContain('DeleteGuardrail');
    expect(yaml).not.toContain('InvokeModel');
    expect(yaml).toContain(
      'arn:aws:bedrock:ap-northeast-2:${AWS::AccountId}:guardrail/${Guardrail.GuardrailId}',
    );
    for (const region of REGIONS) {
      expect(yaml).toContain(
        `arn:aws:bedrock:${region}:${'${AWS::AccountId}'}:guardrail-profile/apac.guardrail.v1:0`,
      );
    }
  });

  it('documents cross-region processing, no retention, IMDSv2 and permission verification', () => {
    expect(readme).toContain('apac.guardrail.v1:0');
    expect(readme).toContain('guardrail-profiles-permissions.html');
    expect(readme).toContain('HttpPutResponseHopLimit=2');
    expect(readme).toContain('보관하지 않습니다');
    expect(readme).toContain('개인정보 처리방침');
    for (const region of REGIONS) expect(readme).toContain(region);
  });

  it('keeps deploy config free of Decisions settings and static AWS access keys', () => {
    for (const path of ['deploy/.env.example', 'deploy/compose.yaml', 'deploy/README.md']) {
      const text = read(path);
      expect(text).not.toContain('OPENAI_DECISIONS_MODEL');
      expect(text).not.toMatch(/^\s*(export\s+)?AWS_ACCESS_KEY_ID=/m);
      expect(text).not.toMatch(/^\s*(export\s+)?AWS_SECRET_ACCESS_KEY=/m);
      expect(text).not.toMatch(/^\s*(export\s+)?AWS_SESSION_TOKEN=/m);
    }
    const env = read('deploy/.env.example');
    expect(env).toContain('AI_GUARD_BEDROCK_REGION=ap-northeast-2');
    expect(env).toContain('AI_GUARD_BEDROCK_GUARDRAIL_ID=');
    expect(env).toContain('AI_GUARD_BEDROCK_GUARDRAIL_VERSION=');
    expect(env).toContain('AI_GUARD_GUARDRAIL_COST_USD=');
  });
});
