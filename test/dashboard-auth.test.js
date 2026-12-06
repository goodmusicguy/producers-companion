var test = require('node:test');
var assert = require('node:assert/strict');
var dashboardAuth = require('../lib/dashboard-auth');
var sessionHandler = require('../api/auth/session');

var SECRET = 'test-only-dashboard-password-that-is-not-real';
var FIXED_NOW = 1765022400000;

function createResponse() {
  return {
    headers: {},
    statusCode: 200,
    body: null,
    setHeader: function(name, value) { this.headers[name] = value; },
    status: function(value) { this.statusCode = value; return this; },
    json: function(value) { this.body = value; return this; }
  };
}

async function withSecret(secret, callback) {
  var previous = process.env.DASH_SECRET;
  if (secret === undefined) delete process.env.DASH_SECRET;
  else process.env.DASH_SECRET = secret;
  try { return await callback(); }
  finally {
    if (previous === undefined) delete process.env.DASH_SECRET;
    else process.env.DASH_SECRET = previous;
  }
}

test('creates sessions that validate only for the matching secret and before expiry', function() {
  var token = dashboardAuth.createSession(SECRET, FIXED_NOW);
  assert.equal(dashboardAuth.isValidSession(token, SECRET, FIXED_NOW), true);
  assert.equal(dashboardAuth.isValidSession(token, SECRET + '-wrong', FIXED_NOW), false);
  assert.equal(dashboardAuth.isValidSession(token, SECRET, FIXED_NOW + dashboardAuth.SESSION_SECONDS * 1000), false);
  assert.equal(dashboardAuth.isValidSession(token + 'x', SECRET, FIXED_NOW), false);
});

test('sets a persistent HttpOnly SameSite cookie and Secure on HTTPS', function() {
  var token = dashboardAuth.createSession(SECRET, FIXED_NOW);
  var cookie = dashboardAuth.createCookie(token, { headers: { 'x-forwarded-proto': 'https' } });
  assert.match(cookie, /Max-Age=2592000/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /; Secure$/);
  assert.doesNotMatch(dashboardAuth.createCookie(token, { headers: {} }), /Secure/);
});

test('issues a session cookie after server-side password verification', async function() {
  await withSecret(SECRET, async function() {
    var response = createResponse();
    sessionHandler({ method: 'POST', headers: { 'x-forwarded-proto': 'https' }, body: { password: SECRET } }, response);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body, { authenticated: true });
    assert.match(response.headers['Set-Cookie'], /HttpOnly/);
    assert.match(response.headers['Set-Cookie'], /; Secure$/);
    assert.equal(response.headers['Set-Cookie'].indexOf(SECRET), -1);
  });
});

test('rejects an incorrect password without issuing a cookie', async function() {
  await withSecret(SECRET, async function() {
    var response = createResponse();
    sessionHandler({ method: 'POST', headers: {}, body: { password: 'incorrect' } }, response);
    assert.equal(response.statusCode, 401);
    assert.equal(response.headers['Set-Cookie'], undefined);
  });
});

test('reports missing dashboard password configuration and rejects other methods', async function() {
  await withSecret(undefined, async function() {
    var missing = createResponse();
    sessionHandler({ method: 'POST', headers: {}, body: { password: SECRET } }, missing);
    assert.equal(missing.statusCode, 503);
  });
  await withSecret(SECRET, async function() {
    var wrongMethod = createResponse();
    sessionHandler({ method: 'GET', headers: {}, body: {} }, wrongMethod);
    assert.equal(wrongMethod.statusCode, 405);
    assert.equal(wrongMethod.headers.Allow, 'POST');
  });
});

test('valid session cookies are accepted by the existing Google calendar route', async function() {
  await withSecret(SECRET, async function() {
    var googleHandler = require('../api/calendar');
    var response = createResponse();
    var token = dashboardAuth.createSession(SECRET);
    await googleHandler({ method: 'GET', query: {}, headers: { cookie: dashboardAuth.COOKIE_NAME + '=' + token } }, response);
    assert.equal(response.statusCode, 503);
    assert.equal(response.body.code, 'CALENDAR_NOT_CONFIGURED');
  });
});

test('does not accept the dashboard password in a Google Calendar URL', async function() {
  await withSecret(SECRET, async function() {
    var googleHandler = require('../api/calendar');
    var response = createResponse();
    await googleHandler({ method: 'GET', query: { secret: SECRET }, headers: {} }, response);
    assert.equal(response.statusCode, 401);
    assert.equal(response.body.code, 'UNAUTHORIZED');
  });
});
