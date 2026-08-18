const fs = require('fs');
const path = require('path');
const webpush = require('web-push');
const db = require('./database');

const root = __dirname;
for (const line of (fs.existsSync(path.join(root, '.env')) ? fs.readFileSync(path.join(root, '.env'), 'utf8') : '').split(/\r?\n/)) {
  const match = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
  if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
}

(async () => {
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    console.log(JSON.stringify({ sent: 0, total: 0, error: 'Push keys are not configured.' }));
    return;
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  await db.initDatabase();
  const subscriptions = await db.many('SELECT endpoint,subscription FROM push_subscriptions');
  let sent = 0;
  for (const row of subscriptions) {
    try {
      await webpush.sendNotification(JSON.parse(row.subscription), JSON.stringify({ title: 'Knowledge Tree test', body: 'Background reminders are working.', tag: 'kt-test', url: '/?view=review' }), { TTL: 3600 });
      sent += 1;
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) await db.run('DELETE FROM push_subscriptions WHERE endpoint=?', [row.endpoint]);
    }
  }
  await db.close();
  console.log(JSON.stringify({ sent, total: subscriptions.length }));
})().catch(error => { console.error(error.message); process.exitCode = 1; });
