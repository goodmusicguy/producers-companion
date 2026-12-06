'use strict';

var dashboardAuth = require('../../lib/dashboard-auth');

function respond(res, status, body) {
  res.status(status).json(body);
}

module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    respond(res, 405, { error: 'Method not allowed', code: 'METHOD_NOT_ALLOWED' });
    return;
  }

  var secret = process.env.DASH_SECRET;
  if (!secret) {
    respond(res, 503, { error: 'Dashboard password is not configured', code: 'DASH_SECRET_NOT_CONFIGURED' });
    return;
  }

  var password = req.body && typeof req.body.password === 'string' ? req.body.password : '';
  if (!dashboardAuth.safeEqual(password, secret)) {
    respond(res, 401, { error: 'Dashboard password not accepted', code: 'UNAUTHORIZED' });
    return;
  }

  var token = dashboardAuth.createSession(secret);
  res.setHeader('Set-Cookie', dashboardAuth.createCookie(token, req));
  respond(res, 200, { authenticated: true });
};
