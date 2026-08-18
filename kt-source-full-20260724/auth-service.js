const fs = require('fs');
const path = require('path');
const {randomBytes, scryptSync, timingSafeEqual} = require('node:crypto');

function cookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map(part => part.trim().split('=').map(decodeURIComponent)).filter(pair => pair.length === 2));
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return JSON.parse(raw || '{}');
}

function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

function matchesPassword(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(hash, 'hex'));
}

function secureCookie(res) {
  const forwarded = String(res.req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim();
  return forwarded === 'http' ? '' : '; Secure';
}

function clearSession(res) {
  res.setHeader('Set-Cookie', 'kt_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
}

function validation(body) {
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (!/^\S+@\S+\.\S+$/.test(email)) return {error:'Enter a valid email address.'};
  if (password.length < 8) return {error:'Password must be at least 8 characters.'};
  return {email, password};
}

function createAuthService({db, send, uploadsRoot}) {
  async function currentUser(req) {
    const token = cookies(req).kt_session;
    if (!token) return null;
    const session = await db.one('SELECT user_id,expires_at FROM sessions WHERE token=?',[token]);
    if (!session || Number(session.expires_at) < Date.now()) {
      if (session) await db.run('DELETE FROM sessions WHERE token=?',[token]);
      return null;
    }
    return session.user_id;
  }

  async function establishSession(req, res, userId) {
    const token = randomBytes(32).toString('hex');
    await db.run('INSERT INTO sessions(token,user_id,expires_at) VALUES (?,?,?)',[token,userId,Date.now() + 30 * 86400000]);
    res.setHeader('Set-Cookie', `kt_session=${token}; HttpOnly${secureCookie(res)}; SameSite=Lax; Path=/; Max-Age=${30 * 86400}`);
  }

  async function signup(req, res) {
    try {
      const data = validation(await readJson(req));
      if (data.error) return send(res,400,JSON.stringify(data),'application/json');
      const id = randomBytes(12).toString('hex');
      await db.run('INSERT INTO accounts(id,email,password_hash,created_at) VALUES (?,?,?,?)',[id,data.email,hashPassword(data.password),new Date()]);
      await establishSession(req,res,id);
      return send(res,201,JSON.stringify({authenticated:true,email:data.email}),'application/json');
    } catch (error) {
      const duplicate = String(error.message).includes('Duplicate') || String(error.message).includes('UNIQUE');
      return send(res,duplicate ? 409 : 400,JSON.stringify({error:duplicate ? 'An account with that email already exists.' : 'Could not create the account.'}),'application/json');
    }
  }

  async function login(req, res) {
    try {
      const data = validation(await readJson(req));
      if (data.error) return send(res,400,JSON.stringify(data),'application/json');
      const account = await db.one('SELECT id,email,password_hash FROM accounts WHERE email=?',[data.email]);
      if (!account || !matchesPassword(data.password, account.password_hash)) return send(res,401,JSON.stringify({error:'Email or password is incorrect.'}),'application/json');
      await establishSession(req,res,account.id);
      return send(res,200,JSON.stringify({authenticated:true,email:account.email}),'application/json');
    } catch (error) { return send(res,400,JSON.stringify({error:'Could not sign in right now.'}),'application/json'); }
  }

  async function me(req, res) {
    const userId = await currentUser(req);
    const account = userId ? await db.one('SELECT email FROM accounts WHERE id=?',[userId]) : null;
    return send(res,200,JSON.stringify(account ? {authenticated:true,email:account.email} : {authenticated:false}),'application/json');
  }

  async function logout(req, res) {
    const token = cookies(req).kt_session;
    if (token) await db.run('DELETE FROM sessions WHERE token=?',[token]);
    clearSession(res);
    return send(res,200,JSON.stringify({authenticated:false}),'application/json');
  }

  async function deleteAccount(req, res) {
    const userId = await currentUser(req);
    if (!userId) return send(res,401,JSON.stringify({error:'Sign in to delete your account.'}),'application/json');
    await fs.promises.rm(path.join(uploadsRoot,userId),{recursive:true,force:true});
    for (const table of ['documents','push_subscriptions','state_backups','user_state','kt_state','sessions','auth_tokens','shared_branches','app_events']) await db.run(`DELETE FROM ${table} WHERE user_id=?`,[userId]);
    await db.run('DELETE FROM accounts WHERE id=?',[userId]);
    clearSession(res);
    return send(res,200,JSON.stringify({deleted:true}),'application/json');
  }

  return {currentUser,signup,login,me,logout,deleteAccount};
}

module.exports = {createAuthService};
