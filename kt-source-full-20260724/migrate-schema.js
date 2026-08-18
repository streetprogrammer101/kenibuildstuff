const db = require('./database');
const fs = require('fs');
const path = require('path');

for (const line of (fs.existsSync(path.join(__dirname,'.env')) ? fs.readFileSync(path.join(__dirname,'.env'),'utf8') : '').split(/\r?\n/)) {
  const match = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
  if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g,'');
}

(async () => {
  await db.initDatabase();
  const migrations = [
    ['20260722-auth-hardening', 'Account verification, reset tokens, and audit tables'],
    ['20260722-monitoring', 'Operational event and health-check support']
  ];
  for (const [version, description] of migrations) {
    const existing = await db.one('SELECT version FROM schema_migrations WHERE version=?', [version]);
    if (!existing) {
      await db.run('INSERT INTO schema_migrations(version,applied_at) VALUES (?,?)', [version, new Date()]);
      console.log(`Applied ${version}: ${description}`);
    }
  }
  console.log('Schema is current.');
  await db.close();
})().catch(error => { console.error(error.message); process.exitCode = 1; });
