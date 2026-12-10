import fs from 'fs';
import path from 'path';

const requiredFiles = [
  'server.js',
  'lib/sheets.js',
  'lib/db.js',
  'lib/schedule.js',
  'lib/whatsapp-relay.js',
  'lib/medlink/whatsapp.js',
  'lib/medlink/queue.js',
  'lib/medlink/store.js',
  'lib/medlink/router.js',
  'lib/medlink/formatter.js',
  'lib/medlink/media.js',
  'lib/medlink/phone.js',
  'lib/medlink/validation.js',
  'public/index.html',
  'public/css/styles.css',
  'public/js/config.js',
  'public/js/storefront.js',
  'public/js/timezones.js',
  'public/887chef999/index.html',
  'public/js/chef.js',
  'public/887med-link999/index.html',
  'public/js/med-link.js',
  'public/manifest.webmanifest',
  'public/sw.js',
  'public/pwa-192x192.png',
  'public/pwa-512x512.png',
  'public/pwa-maskable-512x512.png',
  'public/apple-touch-icon.png',
  'supabase-schema.sql',
];

const missing = [];
for (const rel of requiredFiles) {
  const full = path.resolve(process.cwd(), rel);
  if (!fs.existsSync(full) || fs.statSync(full).size === 0) {
    missing.push(rel);
  }
}

if (missing.length > 0) {
  console.error('Static verification failed. Missing or empty files:\n' + missing.map((f) => ` - ${f}`).join('\n'));
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public/manifest.webmanifest'), 'utf8'));
if (!manifest.id || !manifest.name || !manifest.short_name || !manifest.display || !Array.isArray(manifest.icons) || manifest.icons.length < 3) {
  console.error('Static verification failed: invalid manifest.webmanifest');
  process.exit(1);
}

console.log(`Static verification passed: ${requiredFiles.length} files verified.`);
