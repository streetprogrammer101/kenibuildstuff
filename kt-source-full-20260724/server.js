const http = require('http');
const fs = require('fs');
const path = require('path');
const {spawn} = require('node:child_process');
const {randomBytes, scryptSync, timingSafeEqual} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const webpush = require('web-push');

const root = __dirname;
const database = new DatabaseSync(path.join(root, 'kt.sqlite3'));
database.exec('CREATE TABLE IF NOT EXISTS kt_state (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL, updated_at TEXT NOT NULL)');
database.exec('CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL)');
database.exec('CREATE TABLE IF NOT EXISTS user_state (user_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL)');
database.exec('CREATE TABLE IF NOT EXISTS state_backups (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL)');
database.exec('CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL)');
database.exec('CREATE TABLE IF NOT EXISTS push_subscriptions (endpoint TEXT PRIMARY KEY, subscription TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)');
try { database.exec("ALTER TABLE push_subscriptions ADD COLUMN user_id TEXT NOT NULL DEFAULT 'local'"); } catch(error) {}
database.exec('CREATE TABLE IF NOT EXISTS reminder_deliveries (endpoint TEXT NOT NULL, delivery_day TEXT NOT NULL, sent_at TEXT NOT NULL, PRIMARY KEY(endpoint, delivery_day))');
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
const port = Number(process.env.PORT || 8765);
const provider = process.env.KT_PROVIDER || (process.env.GROQ_API_KEY ? 'groq' : 'openai');
const model = process.env[provider === 'groq' ? 'GROQ_MODEL' : 'OPENAI_MODEL'] || (provider === 'groq' ? 'llama-3.3-70b-versatile' : 'gpt-4o-mini');
const pushConfigured = Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
if (pushConfigured) webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:you@example.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
const authAttempts = new Map();
const MAX_BODY_BYTES = 2 * 1024 * 1024;

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'SAMEORIGIN', 'Referrer-Policy':'same-origin', 'Permissions-Policy':'camera=(), microphone=(), geolocation=()'}); res.end(body);
}

function cookies(req){ return Object.fromEntries((req.headers.cookie || '').split(';').map(part => part.trim().split('=').map(decodeURIComponent)).filter(pair => pair.length === 2)); }
function currentUser(req){ const token = cookies(req).kt_session; if(!token) return null; const session = database.prepare('SELECT user_id, expires_at FROM sessions WHERE token = ?').get(token); if(!session || session.expires_at < Date.now()){ if(session) database.prepare('DELETE FROM sessions WHERE token = ?').run(token); return null; } return session.user_id; }
function readState(userId = 'local'){ const row = userId === 'local' ? database.prepare('SELECT payload FROM kt_state WHERE id = 1').get() : database.prepare('SELECT payload FROM user_state WHERE user_id = ?').get(userId); return row ? JSON.parse(row.payload) : null; }
async function readBody(req){ if(Number(req.headers['content-length'] || 0) > MAX_BODY_BYTES) throw new Error('Request body too large.'); let raw = ''; for await (const chunk of req) { raw += chunk; if(Buffer.byteLength(raw) > MAX_BODY_BYTES) throw new Error('Request body too large.'); } return JSON.parse(raw || '{}'); }
async function saveState(req, res){ try { const payload = await readBody(req); const userId = currentUser(req) || 'local'; const now = new Date().toISOString(); const previous = readState(userId); if(previous && userId !== 'local') database.prepare('INSERT INTO state_backups(user_id,payload,created_at) VALUES (?,?,?)').run(userId, JSON.stringify(previous), now); if(userId === 'local') database.prepare('INSERT INTO kt_state (id,payload,updated_at) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at').run(JSON.stringify(payload), now); else database.prepare('INSERT INTO user_state (user_id,payload,updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at').run(userId, JSON.stringify(payload), now); if(userId !== 'local') database.prepare('DELETE FROM state_backups WHERE user_id = ? AND id NOT IN (SELECT id FROM state_backups WHERE user_id = ? ORDER BY id DESC LIMIT 10)').run(userId,userId); return send(res, 200, JSON.stringify({saved:true,account:userId !== 'local'}), 'application/json'); } catch(error) { return send(res, 400, JSON.stringify({error:'Invalid KT state payload.'}), 'application/json'); } }
function accountRequired(req,res){ const userId = currentUser(req); if(!userId) { send(res,401,JSON.stringify({error:'Sign in to use account recovery.'}),'application/json'); return null; } return userId; }
function listBackups(req,res){ const userId = accountRequired(req,res); if(!userId) return; const rows = database.prepare('SELECT id,created_at FROM state_backups WHERE user_id = ? ORDER BY id DESC LIMIT 10').all(userId); return send(res,200,JSON.stringify({backups:rows}),'application/json'); }
async function restoreBackup(req,res){ const userId = accountRequired(req,res); if(!userId) return; try { const body = await readBody(req); const backup = database.prepare('SELECT payload FROM state_backups WHERE id = ? AND user_id = ?').get(Number(body.id),userId); if(!backup) return send(res,404,JSON.stringify({error:'Backup not found.'}),'application/json'); database.prepare('INSERT INTO user_state(user_id,payload,updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at').run(userId,backup.payload,new Date().toISOString()); return send(res,200,JSON.stringify({restored:true}),'application/json'); } catch(error) { return send(res,400,JSON.stringify({error:'Could not restore backup.'}),'application/json'); } }
function passwordHash(password, salt = randomBytes(16).toString('hex')){ return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`; }
function passwordMatches(password, stored){ const [salt, hash] = stored.split(':'); const candidate = scryptSync(password, salt, 64); return timingSafeEqual(candidate, Buffer.from(hash, 'hex')); }
function setSession(res, userId){ const token = randomBytes(32).toString('hex'); database.prepare('INSERT INTO sessions(token,user_id,expires_at) VALUES (?,?,?)').run(token, userId, Date.now() + 30 * 86400000); const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''; res.setHeader('Set-Cookie', `kt_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${30 * 86400}${secure}`); }
function authRateAllowed(req){ const key = req.socket.remoteAddress || 'unknown'; const now = Date.now(); const recent = (authAttempts.get(key) || []).filter(time => now - time < 15 * 60 * 1000); if(recent.length >= 10){ authAttempts.set(key,recent); return false; } recent.push(now); authAttempts.set(key,recent); return true; }
async function auth(req, res, action){ try { const body = await readBody(req); const email = String(body.email || '').trim().toLowerCase(); const password = String(body.password || ''); if(!/^\S+@\S+\.\S+$/.test(email) || password.length < 8) return send(res, 400, JSON.stringify({error:'Use a valid email and a password of at least 8 characters.'}), 'application/json'); if(action === 'signup'){ const id = randomBytes(12).toString('hex'); database.prepare('INSERT INTO accounts(id,email,password_hash,created_at) VALUES (?,?,?,?)').run(id,email,passwordHash(password),new Date().toISOString()); setSession(res,id); return send(res,201,JSON.stringify({authenticated:true,email}), 'application/json'); } const account = database.prepare('SELECT id,email,password_hash FROM accounts WHERE email = ?').get(email); if(!account || !passwordMatches(password,account.password_hash)) return send(res,401,JSON.stringify({error:'Email or password is incorrect.'}), 'application/json'); setSession(res,account.id); return send(res,200,JSON.stringify({authenticated:true,email:account.email}), 'application/json'); } catch(error) { if(String(error.message).includes('UNIQUE')) return send(res,409,JSON.stringify({error:'An account with that email already exists.'}), 'application/json'); return send(res,400,JSON.stringify({error:'Could not create the account.'}), 'application/json'); } }
function logout(req,res){ const token = cookies(req).kt_session; if(token) database.prepare('DELETE FROM sessions WHERE token = ?').run(token); res.setHeader('Set-Cookie','kt_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'); return send(res,200,JSON.stringify({authenticated:false}),'application/json'); }
async function savePushSubscription(req, res){ try { const subscription = await readBody(req); if(!subscription.endpoint || !subscription.keys?.p256dh || !subscription.keys?.auth) return send(res, 400, JSON.stringify({error:'Invalid push subscription.'}), 'application/json'); const now = new Date().toISOString(); database.prepare('INSERT INTO push_subscriptions (endpoint,subscription,created_at,updated_at,user_id) VALUES (?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET subscription=excluded.subscription, updated_at=excluded.updated_at, user_id=excluded.user_id').run(subscription.endpoint, JSON.stringify(subscription), now, now, currentUser(req) || 'local'); return send(res, 200, JSON.stringify({saved:true,account:Boolean(currentUser(req))}), 'application/json'); } catch(error) { return send(res, 400, JSON.stringify({error:'Invalid push subscription payload.'}), 'application/json'); } }
async function removePushSubscription(req, res){ try { const body = await readBody(req); if(body.endpoint) database.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(body.endpoint); return send(res, 200, JSON.stringify({removed:true}), 'application/json'); } catch(error) { return send(res, 400, JSON.stringify({error:'Invalid push subscription payload.'}), 'application/json'); } }
async function sendTestPush(req, res){ if(!pushConfigured) return send(res, 503, JSON.stringify({error:'Push keys are not configured.'}), 'application/json'); const subscriptions = database.prepare('SELECT endpoint, subscription FROM push_subscriptions').all(); if(!subscriptions.length) return send(res, 404, JSON.stringify({error:'No device subscription found. Enable reminders first.'}), 'application/json'); const payload = JSON.stringify({title:'Knowledge Tree test', body:'Background reminders are working. Your next review will appear here.', tag:'kt-test', url:'/?view=review'}); const results = await Promise.allSettled(subscriptions.map(row => webpush.sendNotification(JSON.parse(row.subscription), payload, {TTL:3600}))); const sent = results.filter(result => result.status === 'fulfilled').length; return send(res, 200, JSON.stringify({sent, total:subscriptions.length}), 'application/json'); }

function tutorPrompt(action, concept) {
  const task = action === 'quiz' ? 'Return ONLY valid JSON, with no markdown, in this shape: {"questions":[{"question":"...","answer":"..."},{"question":"...","answer":"..."},{"question":"...","answer":"..."}]}. Make three short active-recall questions.' : action === 'grade' ? 'Grade the learner response against the expected answer. Return ONLY valid JSON in this shape: {"correct":true,"score":0.8,"feedback":"Short concise feedback"}. Be generous when the core idea is present.' : action === 'gaps' ? 'Identify the most important prerequisite or knowledge gap to study next, and explain why.' : action === 'import' ? 'Analyze this note. Return a concise summary, 3 to 6 key concepts, the best Knowledge Tree branch for it, and 2 questions the learner should investigate next.' : action === 'path' ? 'Design a practical 6-step learning path for this goal. Include concepts in order, one small practice task per step, and a clear outcome.' : action === 'project' ? 'Turn this project idea into a practical build plan with 5 milestones, the knowledge needed for each milestone, and one concrete first task.' : 'Explain this concept clearly for a curious beginner, using one practical example and one connection to a related idea.';
  return `You are the KT learning tutor. ${task}\n\nConcept: ${concept.title}\nLearner note: ${concept.description}`;
}

async function tutor(req, res) {
  const apiKey = provider === 'groq' ? process.env.GROQ_API_KEY : process.env.OPENAI_API_KEY;
  if (!apiKey) return send(res, 503, JSON.stringify({error:`${provider.toUpperCase()}_API_KEY is not configured. Add it before using the AI tutor.`}), 'application/json');
  let raw = ''; for await (const chunk of req) raw += chunk;
  try {
    const body = JSON.parse(raw); const prompt = tutorPrompt(body.action || 'explain', body.concept || {});
    const endpoint = provider === 'groq' ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions';
    const response = await fetch(endpoint, {method:'POST', headers:{'Content-Type':'application/json','Authorization':`Bearer ${apiKey}`}, body:JSON.stringify({model, messages:[{role:'system',content:'Be concise, practical, and educational. Use short paragraphs and bullets.'},{role:'user',content:prompt}], temperature:.4})});
    const data = await response.json(); if (!response.ok) return send(res, response.status, JSON.stringify({error:data.error?.message || `${provider} request failed.`}), 'application/json');
    return send(res, 200, JSON.stringify({text:data.choices?.[0]?.message?.content || 'No response returned.'}), 'application/json');
  } catch (error) { return send(res, 400, JSON.stringify({error:error.message}), 'application/json'); }
}

const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.md':'text/plain; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml'};
const server = http.createServer((req,res) => {
  if ((req.method === 'POST' && (req.url === '/api/auth/signup' || req.url === '/api/auth/login')) && !authRateAllowed(req)) return send(res,429,JSON.stringify({error:'Too many account attempts. Try again later.'}),'application/json');
  if (req.method === 'POST' && req.url === '/api/tutor') return tutor(req,res);
  if (req.method === 'GET' && req.url === '/api/status') return send(res, 200, JSON.stringify({provider, model, database:true, version:'0.1', push:{configured:Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY), subscriptions:database.prepare('SELECT COUNT(*) AS count FROM push_subscriptions').get().count}}), 'application/json');
  if (req.method === 'GET' && req.url === '/api/push/config') return send(res, 200, JSON.stringify({publicKey:process.env.VAPID_PUBLIC_KEY || null}), 'application/json');
  if (req.method === 'POST' && req.url === '/api/push/subscribe') return savePushSubscription(req,res);
  if (req.method === 'DELETE' && req.url === '/api/push/subscribe') return removePushSubscription(req,res);
  if (req.method === 'POST' && req.url === '/api/push/test') return sendTestPush(req,res);
  if (req.method === 'POST' && req.url === '/api/auth/signup') return auth(req,res,'signup');
  if (req.method === 'POST' && req.url === '/api/auth/login') return auth(req,res,'login');
  if (req.method === 'POST' && req.url === '/api/auth/logout') return logout(req,res);
  if (req.method === 'GET' && req.url === '/api/auth/me') { const userId = currentUser(req); const account = userId ? database.prepare('SELECT email FROM accounts WHERE id = ?').get(userId) : null; return send(res,200,JSON.stringify(account ? {authenticated:true,email:account.email} : {authenticated:false}),'application/json'); }
  if (req.method === 'GET' && req.url === '/api/backups') return listBackups(req,res);
  if (req.method === 'POST' && req.url === '/api/backups/restore') return restoreBackup(req,res);
  if (req.method === 'GET' && req.url === '/api/state') return send(res, 200, JSON.stringify(readState(currentUser(req) || 'local') || {}), 'application/json');
  if ((req.method === 'POST' || req.method === 'PUT') && req.url === '/api/state') return saveState(req,res);
  const requested = decodeURIComponent(req.url.split('?')[0]); const file = path.resolve(root, requested === '/' ? 'index.html' : `.${requested}`);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res,404,'Not found');
  send(res,200,fs.readFileSync(file),mime[path.extname(file)] || 'application/octet-stream');
});
server.listen(port, '127.0.0.1', () => console.log(`KT running at http://127.0.0.1:${port}`));
const shutdown = signal => { console.log(`Received ${signal}; shutting down KT.`); database.close(); server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 5000).unref(); };
process.once('SIGTERM', () => shutdown('SIGTERM')); process.once('SIGINT', () => shutdown('SIGINT'));
setInterval(() => database.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now()), 60 * 60 * 1000);
if (process.env.KT_REMINDER_WORKER !== 'off') {
  const runReminderWorker = () => { const worker = spawn(process.execPath, [path.join(root, 'reminder-worker.js')], {stdio:'inherit'}); worker.on('error', error => console.error(`Reminder worker error: ${error.message}`)); };
  runReminderWorker();
  setInterval(runReminderWorker, 15 * 60 * 1000);
}
