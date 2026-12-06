'use strict';

var crypto = require('crypto');

var COOKIE_NAME = 'gmg-dashboard-session';
var SESSION_SECONDS = 30 * 24 * 60 * 60;
var SESSION_PREFIX = 'gmg-dashboard-session:';

function safeEqual(left, right) {
  var leftBuffer = Buffer.from(String(left));
  var rightBuffer = Buffer.from(String(right));
  if (leftBuffer.length !== rightBuffer.length) return false;
  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function sessionSignature(expiry, secret) {
  return crypto.createHmac('sha256', secret).update(SESSION_PREFIX + expiry).digest('hex');
}

function createSession(secret, now) {
  var issuedAt = Math.floor((now === undefined ? Date.now() : now) / 1000);
  var expiry = String(issuedAt + SESSION_SECONDS);
  return expiry + '.' + sessionSignature(expiry, secret);
}

function isValidSession(token, secret, now) {
  if (!token || !secret) return false;
  var parts = String(token).split('.');
  if (parts.length !== 2 || !/^\d+$/.test(parts[0])) return false;
  var currentTime = Math.floor((now === undefined ? Date.now() : now) / 1000);
  var expiry = parseInt(parts[0], 10);
  if (expiry <= currentTime || expiry > currentTime + SESSION_SECONDS + 60) return false;
  return safeEqual(parts[1], sessionSignature(parts[0], secret));
}

function getCookie(req, name) {
  var header = req && req.headers && req.headers.cookie;
  if (!header) return '';
  var entries = String(header).split(';');
  var i;
  for (i = 0; i < entries.length; i++) {
    var entry = entries[i].trim();
    var equals = entry.indexOf('=');
    if (equals > 0 && entry.slice(0, equals) === name) return entry.slice(equals + 1);
  }
  return '';
}

function hasValidSession(req, secret) {
  return isValidSession(getCookie(req, COOKIE_NAME), secret);
}

function isSecureRequest(req) {
  var forwarded = req && req.headers && req.headers['x-forwarded-proto'];
  if (forwarded && String(forwarded).split(',')[0].trim().toLowerCase() === 'https') return true;
  return !!(req && req.socket && req.socket.encrypted);
}

function createCookie(token, req) {
  var cookie = COOKIE_NAME + '=' + token + '; Max-Age=' + SESSION_SECONDS + '; Path=/; HttpOnly; SameSite=Strict';
  if (isSecureRequest(req)) cookie += '; Secure';
  return cookie;
}

module.exports = {
  COOKIE_NAME: COOKIE_NAME,
  SESSION_SECONDS: SESSION_SECONDS,
  createCookie: createCookie,
  createSession: createSession,
  hasValidSession: hasValidSession,
  isValidSession: isValidSession,
  safeEqual: safeEqual
};
