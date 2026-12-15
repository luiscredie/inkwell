import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const cssPath = resolve(dirname(fileURLToPath(import.meta.url)), '../experience.css');
const css = readFileSync(cssPath, 'utf8');

test('mobile hero glass blur is disabled without affecting desktop', () => {
  const mobileRules = [...css.matchAll(/@media\s*\(\s*max-width\s*:\s*(\d+)px\s*\)\s*\{([^{}]*\{[^{}]*\}[^{}]*)\}/g)];
  const scoped = mobileRules.filter(([, width, rules]) => Number(width) >= 430 && Number(width) <= 850 && /\.hero-stories/.test(rules));
  assert(scoped.some(([, , rules]) => /\.hero-stories(?:\.glass)?\s*(?:,\s*\.hero-stories)?\s*\{\s*backdrop-filter\s*:\s*none\s*;\s*-webkit-backdrop-filter\s*:\s*none\s*;?\s*\}/.test(rules)), 'Missing mobile-only standard and WebKit backdrop blur override');
  assert(!/\.hero-stories[^{}]*\{[^{}]*\bfilter\s*:\s*blur\s*\(/i.test(css), 'Hero cards must not receive a blur filter');
});
