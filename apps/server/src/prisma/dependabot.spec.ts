import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

const config = parse(
  readFileSync(resolve(import.meta.dirname, '../../../../.github/dependabot.yml'), 'utf8'),
);
const npm = config.updates.find(
  (entry: { 'package-ecosystem': string; directory: string }) =>
    entry['package-ecosystem'] === 'npm' && entry.directory === '/',
);

it.each(['prisma', '@prisma/client', '@prisma/adapter-pg'])(
  'holds only major version updates for %s until the Prisma migration',
  (name) => {
    // Dependabot's * also matches the slash in scoped package names.
    const matching = npm.ignore.filter((rule: { 'dependency-name': string }) => {
      const pattern = rule['dependency-name']
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replaceAll('*', '.*');
      return new RegExp(`^${pattern}$`, 'i').test(name);
    });
    expect(matching).toEqual([
      { 'dependency-name': name, 'update-types': ['version-update:semver-major'] },
    ]);
  },
);
