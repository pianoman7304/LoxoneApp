import fs from 'node:fs';
import path from 'node:path';

/** Minimal .env.local loader. Real environment variables win. Returns false when the file is missing. */
export function loadEnvLocal(): boolean {
  const f = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(f)) return false;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*(?:#.*)?$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return true;
}
