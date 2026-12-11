import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'packages', 'rules', 'src');
const destDir = path.join(root, 'supabase', 'functions', '_shared', 'rules');

fs.mkdirSync(destDir, { recursive: true });

for (const file of fs.readdirSync(srcDir)) {
  if (!file.endsWith('.ts')) continue;
  const raw = fs.readFileSync(path.join(srcDir, file), 'utf8');
  // Rewrite relative extensionless imports to explicit .ts for Deno Edge Functions
  const denoReady = raw.replace(
    /(from\s+['"])(\.\/[^'"]+?)(['"])/g,
    (_, pre, spec, post) => (spec.endsWith('.ts') ? `${pre}${spec}${post}` : `${pre}${spec}.ts${post}`)
  );
  const banner = '// AUTO-GENERATED from packages/rules/src — run `npm run sync:rules` to update.\n\n';
  fs.writeFileSync(path.join(destDir, file), banner + denoReady, 'utf8');
}

console.log(`Synced rules engine to ${path.relative(root, destDir)}`);
