const fs = require('fs');
const path = require('path');
const {DatabaseSync} = require('node:sqlite');
const webpush = require('web-push');

const root = __dirname;
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const match = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
  if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
}

if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
  console.error('VAPID keys are not configured. Add them to .env first.');
  process.exitCode = 1;
} else {
  const database = new DatabaseSync(path.join(root, 'kt.sqlite3'));
  database.exec('CREATE TABLE IF NOT EXISTS push_subscriptions (endpoint TEXT PRIMARY KEY, subscription TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)');
  try { database.exec("ALTER TABLE push_subscriptions ADD COLUMN user_id TEXT NOT NULL DEFAULT 'local'"); } catch(error) {}
  database.exec('CREATE TABLE IF NOT EXISTS reminder_deliveries (endpoint TEXT NOT NULL, delivery_day TEXT NOT NULL, sent_at TEXT NOT NULL, PRIMARY KEY(endpoint, delivery_day))');
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:you@example.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);

  const stateRows = []; const localState = database.prepare('SELECT payload FROM kt_state WHERE id = 1').get(); if(localState) stateRows.push({user_id:'local',payload:localState.payload}); stateRows.push(...database.prepare('SELECT user_id,payload FROM user_state').all());
  const toMinutes = value => { const [hours, minutes] = String(value || '00:00').split(':').map(Number); return (hours * 60) + minutes; };
  const currentMinutes = new Date().getHours() * 60 + new Date().getMinutes(); const now = Date.now();
  const work = stateRows.map(row => { const state = JSON.parse(row.payload); const concepts = Object.fromEntries((state.concepts || []).map(concept => [concept.id, concept])); const reviewState = state.reviewState || {}; const reminderSettings = state.reminderSettings || {time:'09:00', quietStart:'22:00', quietEnd:'07:00'}; const reminderTime = toMinutes(reminderSettings.time); const quietStart = toMinutes(reminderSettings.quietStart); const quietEnd = toMinutes(reminderSettings.quietEnd); const quiet = quietStart === quietEnd ? false : quietStart < quietEnd ? currentMinutes >= quietStart && currentMinutes < quietEnd : currentMinutes >= quietStart || currentMinutes < quietEnd; const due = Object.keys(concepts).filter(id => { const review = reviewState[id]; return review ? review.nextReview <= now : concepts[id].progress < 60; }); return {userId:row.user_id,due,quiet,waiting:currentMinutes < reminderTime}; });

  const day = new Date().toISOString().slice(0, 10); let totalDue = 0;
  for (const job of work) { if (!job.due.length) continue; totalDue += job.due.length; if (job.quiet || job.waiting) continue; const subscriptions = database.prepare('SELECT endpoint, subscription FROM push_subscriptions WHERE user_id = ?').all(job.userId); for (const row of subscriptions) {
      if (database.prepare('SELECT 1 FROM reminder_deliveries WHERE endpoint = ? AND delivery_day = ?').get(row.endpoint, day)) continue;
      try {
        webpush.sendNotification(JSON.parse(row.subscription), JSON.stringify({title:'Knowledge Tree review', body:`${job.due.length} concept${job.due.length === 1 ? '' : 's'} ready for review. Keep your brain growing.`, tag:'kt-review', url:'/?view=review'}), {TTL: 86400}).then(() => {
          database.prepare('INSERT OR IGNORE INTO reminder_deliveries(endpoint, delivery_day, sent_at) VALUES (?,?,?)').run(row.endpoint, day, new Date().toISOString());
          console.log(`Reminder sent to ${row.endpoint.slice(0, 36)}…`);
        }).catch(error => { if(error.statusCode === 404 || error.statusCode === 410) database.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(row.endpoint); console.error(`Could not send reminder: ${error.message}`); });
      } catch(error) { console.error(`Invalid subscription: ${error.message}`); }
    }
    console.log(`${job.due.length} due concept(s) for ${job.userId}, ${subscriptions.length} subscription(s) checked.`); }
  if (!totalDue) console.log('No Knowledge Tree reviews are due.');
}
