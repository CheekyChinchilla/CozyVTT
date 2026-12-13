/**
 * express-rate-limit warns at start when its default export is used, and its
 * next major version has none. Every limiter is made from the named export.
 */

import fs from 'fs';
import path from 'path';

const SRC = path.join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : [];
  });
}

describe('the rate limit library', () => {
  const importing = sourceFiles(SRC).filter((file) => fs.readFileSync(file, 'utf8').includes("from 'express-rate-limit'"));

  it('is imported somewhere, so this test reads something', () => {
    expect(importing.length).toBeGreaterThan(0);
  });

  it('is imported by name in every file, never by its default export', () => {
    const byDefault = importing.filter((file) => /import\s+[A-Za-z_$][\w$]*\s*(,|from)[^;]*'express-rate-limit'/.test(fs.readFileSync(file, 'utf8')));
    expect(byDefault.map((file) => path.relative(SRC, file))).toEqual([]);
  });

  it('makes a limiter from the named export without a warning', () => {
    const warnings: string[] = [];
    const heard = (warning: Error): void => {
      warnings.push(warning.message);
    };
    process.on('warning', heard);
    try {
      const { rateLimit } = require('express-rate-limit') as typeof import('express-rate-limit');
      expect(typeof rateLimit({ windowMs: 1000, limit: 1 })).toBe('function');
    } finally {
      process.off('warning', heard);
    }
    expect(warnings.filter((message) => message.includes('express-rate-limit'))).toEqual([]);
  });
});
