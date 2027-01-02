// What the checks of caught errors read: the app's own sources, and the names
// an error goes by in one (errorLogging.test.ts, errorWords.test.ts).

/** Every source file, by its path under src/, tests left out. */
export const SOURCES = import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/__tests__/**', '!/src/**/*.test.{ts,tsx}', '!/src/test/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** The names a catch block, a .catch handler, an error callback or listener binds. */
export function caughtNames(src: string): Set<string> {
  const names = new Set<string>();
  for (const m of src.matchAll(/catch\s*\(\s*(\w+)/g)) names.add(m[1]);
  for (const m of src.matchAll(/\.catch\(\s*(?:async\s*)?\(?\s*(\w+)/g)) names.add(m[1]);
  for (const m of src.matchAll(/componentDidCatch\(\s*(\w+)/g)) names.add(m[1]);
  for (const m of src.matchAll(/\.on\(\s*'(?:connect_error|error)',\s*\(?\s*(\w+)/g)) names.add(m[1]);
  for (const m of src.matchAll(/\bon(?:Error|Reject\w*)\s*[:=(]\s*(?:async\s*)?\(?\s*(\w+)\s*\)?\s*=>/g)) names.add(m[1]);
  for (const m of src.matchAll(/\.then\([^;]*?,\s*\(?\s*(\w+)\s*\)?\s*=>/g)) names.add(m[1]);
  return names;
}
