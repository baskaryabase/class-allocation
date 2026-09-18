// Vitest global setup. The domain suites run in the node environment and need
// nothing; component suites get jest-dom matchers and per-test DOM cleanup.
//
// Cleanup is registered explicitly because Testing Library's automatic
// afterEach hook only installs itself when Vitest runs with `globals: true`,
// which this config does not.
import { afterEach } from 'vitest';

if (typeof document !== 'undefined') {
  await import('@testing-library/jest-dom/vitest');
  const { cleanup } = await import('@testing-library/react');
  afterEach(cleanup);
}
