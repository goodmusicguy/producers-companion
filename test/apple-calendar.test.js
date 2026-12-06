var test = require('node:test');
var assert = require('node:assert/strict');
var handler = require('../api/apple-calendar');
var dashboardAuth = require('../lib/dashboard-auth');

var ENV = {
  APPLE_CALDAV_USERNAME: 'gmg-test@example.invalid',
  APPLE_CALDAV_APP_PASSWORD: 'not-a-real-apple-password',
  DASH_SECRET: 'test-dashboard-password'
};
var NOW = '2026-12-06T12:00:00.000Z';
var FIXTURE = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:recurring-test',
  'DTSTART;TZID=America/New_York:20261205T090000',
  'DTEND;TZID=America/New_York:20261205T100000',
  'RRULE:FREQ=DAILY;COUNT=4',
  'SUMMARY:Mock recurring meeting',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:all-day-test',
  'DTSTART;VALUE=DATE:20261208',
  'DTEND;VALUE=DATE:20261209',
  'SUMMARY:Mock all day event',
  'END:VEVENT',
  'END:VCALENDAR',
  ''
].join('\r\n');
var OVERRIDE_FIXTURE = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:recurring-test',
  'RECURRENCE-ID;TZID=America/New_York:20261207T090000',
  'DTSTART;TZID=America/New_York:20261207T110000',
  'DTEND;TZID=America/New_York:20261207T120000',
  'SUMMARY:Moved recurring meeting',
  'END:VEVENT',
  'END:VCALENDAR',
  ''
].join('\r\n');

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

function createRequest(secret) {
  var headers = {};
  if (secret) headers.cookie = dashboardAuth.COOKIE_NAME + '=' + dashboardAuth.createSession(secret);
  return { method: 'GET', headers: headers };
}

async function withEnvironment(values, callback) {
  var keys = ['APPLE_CALDAV_USERNAME', 'APPLE_CALDAV_APP_PASSWORD', 'DASH_SECRET'];
  var previous = {};
  var i;
  for (i = 0; i < keys.length; i++) {
    previous[keys[i]] = process.env[keys[i]];
    if (Object.prototype.hasOwnProperty.call(values, keys[i])) process.env[keys[i]] = values[keys[i]];
    else delete process.env[keys[i]];
  }
  try {
    return await callback();
  } finally {
    for (i = 0; i < keys.length; i++) {
      if (previous[keys[i]] === undefined) delete process.env[keys[i]];
      else process.env[keys[i]] = previous[keys[i]];
    }
  }
}

function runHandler(env, request, response, dependencies) {
  return withEnvironment(env, function() { return handler(request, response, dependencies); });
}

function fakeClient(objects, fetchError) {
  return async function(options) {
    assert.equal(options.serverUrl, 'https://caldav.icloud.com');
    assert.equal(options.authMethod, 'Basic');
    assert.equal(options.defaultAccountType, 'caldav');
    assert.equal(options.credentials.username, ENV.APPLE_CALDAV_USERNAME);
    assert.equal(options.credentials.password, ENV.APPLE_CALDAV_APP_PASSWORD);
    return {
      fetchCalendars: async function() {
        return [{ url: 'https://mock.invalid/discovered/family/', displayName: 'Family' }];
      },
      fetchCalendarObjects: async function(query) {
        assert.equal(query.calendar.displayName, 'Family');
        assert.equal(query.timeRange.start, NOW);
        assert.equal(query.timeRange.end, '2026-12-13T12:00:00.000Z');
        assert.equal(query.useMultiGet, false);
        if (fetchError) throw fetchError;
        return objects;
      }
    };
  };
}

test('returns upcoming recurring and all-day events in Asia/Kolkata', async function() {
  var response = createResponse();
  var seenOptions;
  await runHandler(ENV, createRequest(ENV.DASH_SECRET), response, {
    now: NOW,
    createClient: async function(options) {
      seenOptions = options;
      var client = await fakeClient([{ data: FIXTURE }, { data: OVERRIDE_FIXTURE }]) (options);
      return client;
    }
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.timezone, 'Asia/Kolkata');
  assert.equal(response.body.today, '2026-12-06');
  assert.equal(response.body.count, 4);
  assert.deepEqual(response.body.events[0], {
    title: 'Mock recurring meeting', date: '2026-12-06', start: '19:30', end: '20:30', allDay: false, calendar: 'Family'
  });
  assert.deepEqual(response.body.events.filter(function(event) { return event.allDay; })[0], {
    title: 'Mock all day event', date: '2026-12-08', start: null, end: null, allDay: true, calendar: 'Family'
  });
  assert.deepEqual(response.body.events.filter(function(event) { return event.title === 'Moved recurring meeting'; })[0], {
    title: 'Moved recurring meeting', date: '2026-12-07', start: '21:30', end: '22:30', allDay: false, calendar: 'Family'
  });
  assert.equal(typeof seenOptions.credentials.password, 'string');
  assert.equal(JSON.stringify(response.body).indexOf(ENV.APPLE_CALDAV_APP_PASSWORD), -1);
  assert.equal(JSON.stringify(response.body).indexOf(ENV.APPLE_CALDAV_USERNAME), -1);
});

test('returns an empty event list when discovered calendars contain no events', async function() {
  var response = createResponse();
  await runHandler(ENV, createRequest(ENV.DASH_SECRET), response, {
    now: NOW,
    createClient: await fakeClient([{ data: 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR' }])
  });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.events, []);
  assert.equal(response.body.count, 0);
});

test('rejects callers without the dashboard password before connecting', async function() {
  var response = createResponse();
  var contactedApple = false;
  await runHandler(ENV, createRequest(''), response, {
    createClient: async function() { contactedApple = true; throw new Error('must not connect'); }
  });
  assert.equal(response.statusCode, 401);
  assert.equal(response.body.code, 'UNAUTHORIZED');
  assert.equal(contactedApple, false);
});

test('does not accept the dashboard password as a raw Apple API header', async function() {
  var response = createResponse();
  await runHandler(ENV, { method: 'GET', headers: { 'x-dashboard-secret': ENV.DASH_SECRET } }, response, {
    createClient: async function() { throw new Error('must not connect'); }
  });
  assert.equal(response.statusCode, 401);
  assert.equal(response.body.code, 'UNAUTHORIZED');
});

test('accepts a valid HttpOnly dashboard session cookie', async function() {
  var response = createResponse();
  var request = createRequest('');
  request.headers.cookie = dashboardAuth.COOKIE_NAME + '=' + dashboardAuth.createSession(ENV.DASH_SECRET);
  await runHandler(ENV, request, response, {
    now: NOW,
    createClient: await fakeClient([], null)
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.events.length, 0);
});

test('returns a clear Apple authentication error and never returns the credentials', async function() {
  var response = createResponse();
  await runHandler(ENV, createRequest(ENV.DASH_SECRET), response, {
    now: NOW,
    createClient: await fakeClient([], new Error('PROPFIND failed: 401 Unauthorized'))
  });
  assert.equal(response.statusCode, 401);
  assert.equal(response.body.code, 'APPLE_AUTH_FAILED');
  assert.equal(JSON.stringify(response.body).indexOf(ENV.APPLE_CALDAV_APP_PASSWORD), -1);
});

test('returns a safe connection error when CalDAV cannot be reached', async function() {
  var response = createResponse();
  await runHandler(ENV, createRequest(ENV.DASH_SECRET), response, {
    createClient: async function() { throw new Error('private transport detail'); }
  });
  assert.equal(response.statusCode, 502);
  assert.equal(response.body.code, 'APPLE_CONNECTION_FAILED');
  assert.equal(JSON.stringify(response.body).indexOf('private transport detail'), -1);
});

test('returns a timeout error for an aborted CalDAV request', async function() {
  var response = createResponse();
  var timeout = new Error('aborted');
  timeout.name = 'AbortError';
  await runHandler(ENV, createRequest(ENV.DASH_SECRET), response, {
    createClient: async function() { throw timeout; }
  });
  assert.equal(response.statusCode, 504);
  assert.equal(response.body.code, 'APPLE_TIMEOUT');
});

test('refuses to serve Apple data if dashboard password protection is not configured', async function() {
  var response = createResponse();
  await runHandler({ APPLE_CALDAV_USERNAME: ENV.APPLE_CALDAV_USERNAME, APPLE_CALDAV_APP_PASSWORD: ENV.APPLE_CALDAV_APP_PASSWORD }, createRequest(''), response, {
    createClient: async function() { throw new Error('must not connect'); }
  });
  assert.equal(response.statusCode, 503);
  assert.equal(response.body.code, 'DASH_SECRET_NOT_CONFIGURED');
});

test('reports missing Apple credentials without attempting a CalDAV connection', async function() {
  var response = createResponse();
  var contactedApple = false;
  await runHandler({ DASH_SECRET: ENV.DASH_SECRET }, createRequest(ENV.DASH_SECRET), response, {
    createClient: async function() { contactedApple = true; throw new Error('must not connect'); }
  });
  assert.equal(response.statusCode, 503);
  assert.equal(response.body.code, 'APPLE_CALENDAR_NOT_CONFIGURED');
  assert.equal(contactedApple, false);
});
