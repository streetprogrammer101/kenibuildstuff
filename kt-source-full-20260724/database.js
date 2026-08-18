const mysql = require('mysql2/promise');

let pool;

async function initDatabase(){
  pool = mysql.createPool({host:process.env.MYSQL_HOST || '127.0.0.1', port:Number(process.env.MYSQL_PORT || 3306), user:process.env.MYSQL_USER, password:process.env.MYSQL_PASSWORD, database:process.env.MYSQL_DATABASE, waitForConnections:true, connectionLimit:10, queueLimit:0, charset:'utf8mb4'});
  await pool.query(`CREATE TABLE IF NOT EXISTS kt_state (user_id VARCHAR(64) PRIMARY KEY, payload LONGTEXT NOT NULL, updated_at DATETIME(3) NOT NULL)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS accounts (id VARCHAR(64) PRIMARY KEY, email VARCHAR(254) UNIQUE NOT NULL, password_hash VARCHAR(255) NOT NULL, created_at DATETIME(3) NOT NULL)`);
  try { await pool.query(`ALTER TABLE accounts ADD COLUMN email_verified_at DATETIME(3) NULL`); } catch (error) { if (!String(error.message).includes('Duplicate column')) throw error; }
  await pool.query(`CREATE TABLE IF NOT EXISTS user_state (user_id VARCHAR(64) PRIMARY KEY, payload LONGTEXT NOT NULL, updated_at DATETIME(3) NOT NULL)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS state_backups (id BIGINT AUTO_INCREMENT PRIMARY KEY, user_id VARCHAR(64) NOT NULL, payload LONGTEXT NOT NULL, created_at DATETIME(3) NOT NULL, INDEX(user_id, id))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS sessions (token VARCHAR(128) PRIMARY KEY, user_id VARCHAR(64) NOT NULL, expires_at BIGINT NOT NULL, INDEX(user_id), INDEX(expires_at))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS push_subscriptions (endpoint VARCHAR(768) PRIMARY KEY, subscription LONGTEXT NOT NULL, created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL, user_id VARCHAR(64) NOT NULL, INDEX(user_id))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS reminder_deliveries (endpoint VARCHAR(768) NOT NULL, delivery_day DATE NOT NULL, sent_at DATETIME(3) NOT NULL, PRIMARY KEY(endpoint, delivery_day))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS auth_tokens (token_hash CHAR(64) PRIMARY KEY, user_id VARCHAR(64) NOT NULL, token_type ENUM('verify','reset') NOT NULL, expires_at DATETIME(3) NOT NULL, used_at DATETIME(3) NULL, INDEX(user_id), INDEX(expires_at))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(32) PRIMARY KEY, applied_at DATETIME(3) NOT NULL)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS app_events (id BIGINT AUTO_INCREMENT PRIMARY KEY, event_type VARCHAR(64) NOT NULL, user_id VARCHAR(64) NULL, details VARCHAR(255) NULL, created_at DATETIME(3) NOT NULL, INDEX(event_type, created_at))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS shared_branches (token_hash CHAR(64) PRIMARY KEY, user_id VARCHAR(64) NOT NULL, title VARCHAR(160) NOT NULL, payload LONGTEXT NOT NULL, created_at DATETIME(3) NOT NULL, expires_at DATETIME(3) NULL, revoked_at DATETIME(3) NULL, INDEX(user_id), INDEX(expires_at))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS admin_sessions (token VARCHAR(128) PRIMARY KEY, expires_at BIGINT NOT NULL, INDEX(expires_at))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS documents (id CHAR(36) PRIMARY KEY, user_id VARCHAR(64) NOT NULL, concept_id VARCHAR(128) NULL, original_name VARCHAR(255) NOT NULL, stored_name VARCHAR(255) NOT NULL, mime_type VARCHAR(80) NOT NULL, size_bytes BIGINT NOT NULL, created_at DATETIME(3) NOT NULL, INDEX(user_id), INDEX(user_id, concept_id))`);
  return pool;
}

async function one(sql, params=[]){ const [rows] = await pool.execute(sql, params); return rows[0] || null; }
async function many(sql, params=[]){ const [rows] = await pool.execute(sql, params); return rows; }
async function run(sql, params=[]){ const [result] = await pool.execute(sql, params); return result; }
async function close(){ if(pool) await pool.end(); }

module.exports = {initDatabase,one,many,run,close};
