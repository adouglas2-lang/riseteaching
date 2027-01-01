// Checks optional passwords: first sign-in needs the emailed code, a password can then be set, later sign-ins need no email.
// Run against a local copy:  npm run dev   then  node scripts/smoke-test-password.mjs
const B = process.env.BASE || 'http://localhost:8787';
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
class Client {
  constructor() { this.cookie = ''; }
  async call(method, path, body) {
    const r = await fetch(B + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), cookie: this.cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc && !/Max-Age=0/.test(sc)) this.cookie = sc.split(';')[0];
    let d = {}; try { d = await r.json(); } catch {}
    return { s: r.status, d };
  }
}
const email = `pw-${Date.now()}@example.com`;
const A = new Client();
let r = await A.call('POST', '/api/auth/start', { email });
ok(r.d.exists === false, 'new address is not known yet');
r = await A.call('POST', '/api/auth/password', { email, password: 'whatever123' });
ok(r.s === 401, 'password sign-in fails for an address with no account');
r = await A.call('POST', '/api/auth/code', { email, name: 'Pat Password', campus: 'Bihar', standard: 4, language: 'English' });
ok(r.s === 200 && r.d.devCode, 'first sign-in sends a code');
r = await A.call('POST', '/api/auth/verify', { email, code: r.d.devCode });
ok(r.s === 200 && r.d.user.hasPassword === false, 'code verifies the address; no password yet');
r = await A.call('POST', '/api/auth/start', { email });
ok(r.d.exists === true && r.d.hasPassword === false, 'start says: known, no password (so a code is sent)');

r = await A.call('POST', '/api/account/password', { password: 'short' });
ok(r.s === 400, 'short password refused');
r = await A.call('POST', '/api/account/password', { password: email });
ok(r.s === 400, 'password equal to the email refused');
r = await A.call('POST', '/api/account/password', { password: 'correct horse 42' });
ok(r.s === 200 && r.d.hasPassword === true, 'password set right after the code sign-in');
r = await A.call('GET', '/api/state');
ok(r.d.user.hasPassword === true, 'state reports hasPassword');

// second sign-in: password only, no email
const B2 = new Client();
r = await B2.call('POST', '/api/auth/start', { email });
ok(r.d.exists === true && r.d.hasPassword === true, 'start says: known, has a password');
r = await B2.call('POST', '/api/auth/password', { email, password: 'wrong password' });
ok(r.s === 401, 'wrong password refused');
r = await B2.call('POST', '/api/auth/password', { email: email.toUpperCase(), password: 'correct horse 42' });
ok(r.s === 200 && r.d.user.email === email, 'right password signs in (email case ignored)');
r = await B2.call('GET', '/api/state');
ok(r.d.user && r.d.user.email === email, 'password session works');

// a password session cannot change the password without the current one
r = await B2.call('POST', '/api/account/password', { password: 'another pass 99' });
ok(r.s === 403 && r.d.needsCurrent, 'password session must give the current password to change it');
r = await B2.call('POST', '/api/account/password', { password: 'another pass 99', current: 'nope nope nope' });
ok(r.s === 403, 'wrong current password refused');
r = await B2.call('POST', '/api/account/password', { password: 'another pass 99', current: 'correct horse 42' });
ok(r.s === 200, 'password changed with the current one');
const B3 = new Client();
r = await B3.call('POST', '/api/auth/password', { email, password: 'correct horse 42' });
ok(r.s === 401, 'old password no longer works');
r = await B3.call('POST', '/api/auth/password', { email, password: 'another pass 99' });
ok(r.s === 200, 'new password works');

// forgot password: emailed code gives a fresh session that may set a new one without the old
const F = new Client();
r = await F.call('POST', '/api/auth/code', { email });
ok(r.s === 200 && r.d.devCode, 'forgot password: a code can still be sent');
r = await F.call('POST', '/api/auth/verify', { email, code: r.d.devCode });
ok(r.s === 200, 'code sign-in works for an account that has a password');
r = await F.call('POST', '/api/account/password', { password: 'brand new pass 7' });
ok(r.s === 200, 'fresh code session can set a new password without the old one');
r = await new Client().call('POST', '/api/auth/password', { email, password: 'brand new pass 7' });
ok(r.s === 200, 'the reset password signs in');

// lock-out after 5 wrong tries
const L = new Client();
for (let i = 0; i < 5; i++) r = await L.call('POST', '/api/auth/password', { email, password: 'bad' + i });
r = await L.call('POST', '/api/auth/password', { email, password: 'brand new pass 7' });
ok(r.s === 429, 'five wrong tries lock password sign-in for a while');
r = await L.call('POST', '/api/auth/code', { email });
r = await L.call('POST', '/api/auth/verify', { email, code: r.d.devCode });
ok(r.s === 200, 'an emailed code still works while password sign-in is locked');

// remove
r = await L.call('POST', '/api/account/password', { remove: true });
ok(r.s === 200 && r.d.hasPassword === false, 'password removed (fresh code session)');
r = await new Client().call('POST', '/api/auth/start', { email });
ok(r.d.hasPassword === false, 'after removal, sign-in goes back to emailed codes');
// no session, no change
r = await new Client().call('POST', '/api/account/password', { password: 'sneaky sneaky 1' });
ok(r.s === 401, 'signed-out visitors cannot set a password');
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
