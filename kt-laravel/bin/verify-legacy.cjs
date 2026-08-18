const { scryptSync, timingSafeEqual } = require('node:crypto');
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { raw += chunk; });
process.stdin.on('end', () => {
  try {
    const { password, stored } = JSON.parse(raw || '{}');
    const [salt, expected] = String(stored || '').split(':');
    const actual = Buffer.from(expected || '', 'hex');
    const candidate = scryptSync(String(password || ''), salt, 64);
    process.stdout.write(candidate.length === actual.length && timingSafeEqual(candidate, actual) ? '1' : '0');
  } catch (_) { process.stdout.write('0'); }
});
