import { expect, it } from 'vitest';
import config from '../eas.json';

it('defines all three EAS profiles with environment references and distribution only', () => {
  expect(config).toEqual({
    build: {
      development: { distribution: 'internal', environment: 'development' },
      preview: { distribution: 'internal', environment: 'preview' },
      production: { distribution: 'store', environment: 'production' },
    },
  });
});
