import { test, expect } from '@playwright/test';
import { getShareOrigin } from '../src/frontend/shareOrigin.js';

function shareOriginFor(origin, configured) {
  const previous = globalThis.window;
  try {
    globalThis.window = { location: { origin }, CBQ_SHARE_ORIGIN: configured };
    return getShareOrigin();
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
}

test('production uses the dedicated public share hostname', () => {
  expect(shareOriginFor('https://www.congobrazza-quiz.com'))
    .toBe('https://share.congobrazza-quiz.com');
});

test('other hosts never implicitly use the production service', () => {
  expect(shareOriginFor('https://dev.congobrazza-quiz.com')).toBeNull();
  expect(shareOriginFor('http://127.0.0.1:4173')).toBeNull();
});

test('explicit HTTPS origin remains available for Dev and test fixtures', () => {
  expect(shareOriginFor('https://dev.congobrazza-quiz.com', 'https://share-dev.congobrazza-quiz.com'))
    .toBe('https://share-dev.congobrazza-quiz.com');
});

test('rejects invalid overrides including origins with a path', () => {
  expect(shareOriginFor('https://www.congobrazza-quiz.com', 'http://example.test')).toBeNull();
  expect(shareOriginFor('https://www.congobrazza-quiz.com', 'https://example.test/r')).toBeNull();
});
