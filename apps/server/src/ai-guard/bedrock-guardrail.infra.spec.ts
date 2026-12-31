import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { GUARD_PII_TYPES } from './ai-guard.types.js';

const root = resolve(import.meta.dirname, '../../../..');
const read = (relative: string) => readFileSync(resolve(root, relative), 'utf8');

const CFN_TAGS = ['!Ref', '!Sub', '!GetAtt'].map((tag) => ({
  tag,
  resolve: (value: unknown) => String(value),
}));

type CfnDoc = {
  Parameters: Record<string, { Default?: string }>;
  Resources: Record<
    string,
    {
      Type: string;
      Properties: Record<string, unknown>;
    }
  >;
  Outputs: Record<string, unknown>;
};

const doc = parse(read('infra/bedrock-guardrail.yaml'), {
  customTags: CFN_TAGS,
}) as CfnDoc;
const readme = read('infra/README.md');

const REGIONS = [
  'ap-south-1',
  'ap-northeast-3',
  'ap-northeast-2',
  'ap-southeast-1',
  'ap-southeast-2',
  'ap-northeast-1',
];

function filters(): {
  Type: string;
  InputStrength: string;
  OutputStrength: string;
  InputAction?: string;
  OutputAction?: string;
  InputModalities?: string[];
  OutputModalities?: string[];
}[] {
  const properties = doc.Resources.Guardrail?.Properties as {
    ContentPolicyConfig?: { FiltersConfig?: ReturnType<typeof filters> };
  };
  return properties.ContentPolicyConfig?.FiltersConfig ?? [];
}

function statement() {
  const properties = doc.Resources.RuntimeApplyGuardrailPolicy?.Properties as {
    PolicyDocument?: { Statement?: Record<string, unknown>[] };
  };
  const statements = properties.PolicyDocument?.Statement ?? [];
  expect(statements).toHaveLength(1);
  return statements[0]!;
}

describe('Bedrock Guardrails infrastructure as code (spec 039 T10/T12)', () => {
  it('parses a Standard tier guardrail in Sydney with the APAC cross-region profile', () => {
    expect(doc.Parameters.GuardrailName?.Default).toBe('dadeul-ai-guard');
    const guardrail = doc.Resources.Guardrail;
    expect(guardrail?.Type).toBe('AWS::Bedrock::Guardrail');
    const properties = guardrail?.Properties as {
      ContentPolicyConfig?: { ContentFiltersTierConfig?: { TierName?: string } };
      CrossRegionConfig?: { GuardrailProfileArn?: string };
      BlockedInputMessaging?: string;
      BlockedOutputsMessaging?: string;
    };
    expect(properties.ContentPolicyConfig?.ContentFiltersTierConfig?.TierName).toBe('STANDARD');
    expect(properties.CrossRegionConfig?.GuardrailProfileArn).toBe(
      'arn:aws:bedrock:ap-southeast-2:${AWS::AccountId}:guardrail-profile/apac.guardrail.v1:0',
    );
    expect(properties.BlockedInputMessaging).toBeTruthy();
    expect(properties.BlockedOutputsMessaging).toBeTruthy();
  });

  it('sets PROMPT_ATTACK input HIGH/output NONE and blocks harmful content and PII', () => {
    const list = filters();
    const promptAttack = list.find((filter) => filter.Type === 'PROMPT_ATTACK');
    expect(promptAttack).toMatchObject({
      InputStrength: 'HIGH',
      OutputStrength: 'NONE',
      InputAction: 'BLOCK',
      OutputAction: 'NONE',
      InputModalities: ['TEXT'],
    });
    for (const type of ['HATE', 'INSULTS', 'SEXUAL', 'VIOLENCE', 'MISCONDUCT']) {
      const filter = list.find((entry) => entry.Type === type);
      expect(filter, type).toMatchObject({
        InputStrength: 'MEDIUM',
        OutputStrength: 'MEDIUM',
        InputAction: 'BLOCK',
        OutputAction: 'BLOCK',
        InputModalities: ['TEXT'],
        OutputModalities: ['TEXT'],
      });
    }
    const properties = doc.Resources.Guardrail?.Properties as {
      SensitiveInformationPolicyConfig?: {
        PiiEntitiesConfig?: {
          Type: string;
          Action: string;
          InputAction: string;
          OutputAction: string;
        }[];
      };
    };
    const entities = properties.SensitiveInformationPolicyConfig?.PiiEntitiesConfig ?? [];
    expect(entities.length).toBeGreaterThan(0);
    expect(entities.some((entity) => entity.Type === 'EMAIL')).toBe(true);
    // The log allowlist follows the configured types (spec 039 FR-014).
    expect(entities.map((entity) => entity.Type).sort()).toEqual([...GUARD_PII_TYPES].sort());
    for (const entity of entities) {
      expect(entity).toMatchObject({
        Action: 'BLOCK',
        InputAction: 'BLOCK',
        OutputAction: 'BLOCK',
      });
    }
    expect(doc.Resources.GuardrailVersion?.Type).toBe('AWS::Bedrock::GuardrailVersion');
    expect(doc.Resources.GuardrailVersion?.Properties.GuardrailIdentifier).toBeTruthy();
  });

  it('grants ApplyGuardrail only on the guardrail ARN and APAC profile resources', () => {
    const stmt = statement();
    expect(stmt).toMatchObject({
      Effect: 'Allow',
      Action: ['bedrock:ApplyGuardrail'],
    });
    const resources = stmt.Resource as string[];
    expect(resources).toHaveLength(1 + REGIONS.length);
    expect(resources).toContain(
      'arn:aws:bedrock:ap-southeast-2:${AWS::AccountId}:guardrail/${Guardrail.GuardrailId}',
    );
    for (const region of REGIONS) {
      expect(resources).toContain(
        `arn:aws:bedrock:${region}:${'${AWS::AccountId}'}:guardrail-profile/apac.guardrail.v1:0`,
      );
    }
    for (const resource of resources) {
      expect(resource).not.toContain('*');
    }
    const property = doc.Resources.RuntimeApplyGuardrailPolicy?.Properties as {
      ManagedPolicyName?: unknown;
    };
    expect(property.ManagedPolicyName).toBeTruthy();
    expect(Object.keys(doc.Outputs)).toEqual(
      expect.arrayContaining([
        'GuardrailId',
        'GuardrailArn',
        'GuardrailVersion',
        'RuntimePolicyArn',
      ]),
    );
  });

  it('documents cross-region processing, no retention, IMDSv2 and permission verification', () => {
    expect(readme).toContain('apac.guardrail.v1:0');
    expect(readme).toContain('guardrail-profiles-permissions.html');
    expect(readme).toContain('HttpPutResponseHopLimit=2');
    expect(readme).toContain('보관하지 않습니다');
    expect(readme).toContain('시드니');
    expect(readme).toContain('개인정보 처리방침');
    for (const region of REGIONS) expect(readme).toContain(region);
  });

  it('keeps server and deploy example configs free of Decisions settings and static AWS access keys', () => {
    for (const path of [
      'deploy/.env.example',
      'deploy/compose.yaml',
      'deploy/README.md',
      'apps/server/.env.example',
    ]) {
      const text = read(path);
      expect(text).not.toContain('OPENAI_DECISIONS_MODEL');
      expect(text).not.toContain('AI_GUARD_DECISION_COST_USD');
      expect(text).not.toMatch(/^\s*(export\s+)?AWS_ACCESS_KEY_ID=/m);
      expect(text).not.toMatch(/^\s*(export\s+)?AWS_SECRET_ACCESS_KEY=/m);
      expect(text).not.toMatch(/^\s*(export\s+)?AWS_SESSION_TOKEN=/m);
    }
    expect(read('apps/server/.env.example')).not.toMatch(/Decisions/i);
    for (const path of ['deploy/.env.example', 'apps/server/.env.example']) {
      const env = read(path);
      expect(env).toContain('AI_GUARD_BEDROCK_REGION=ap-southeast-2');
      expect(env).toContain('AI_GUARD_BEDROCK_GUARDRAIL_ID=');
      expect(env).toContain('AI_GUARD_BEDROCK_GUARDRAIL_VERSION=');
      expect(env).toContain('AI_GUARD_GUARDRAIL_COST_USD=');
    }
  });
});
