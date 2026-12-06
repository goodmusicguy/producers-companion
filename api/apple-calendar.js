var createDAVClient = require('tsdav').createDAVClient;
var ical = require('node-ical');
var dashboardAuth = require('../lib/dashboard-auth');

var TIME_ZONE = 'Asia/Kolkata';
var CALDAV_SERVER = 'https://caldav.icloud.com';
var REQUEST_TIMEOUT_MS = 9000;

function partsInTimeZone(date, timeZone) {
  var parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date);
  var values = {};
  var i;
  for (i = 0; i < parts.length; i++) values[parts[i].type] = parts[i].value;
  return values;
}

function dateStringInZone(date, timeZone) {
  var p = partsInTimeZone(date, timeZone);
  return p.year + '-' + p.month + '-' + p.day;
}

function allDayDateString(date) {
  // VALUE=DATE is a calendar date, not a UTC instant. node-ical represents it
  // at local midnight, so use local date fields instead of converting zones.
  return String(date.getFullYear()) + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

function pad(value) {
  return value < 10 ? '0' + value : String(value);
}

function timeStringInZone(date) {
  var p = partsInTimeZone(date, TIME_ZONE);
  return p.hour + ':' + p.minute;
}

function requestWithTimeout(timeoutMs) {
  return function timedFetch(url, options) {
    var controller = new AbortController();
    var timer = setTimeout(function() { controller.abort(); }, timeoutMs);
    var requestOptions = Object.assign({}, options || {}, { signal: controller.signal });
    if (options && options.signal) {
      if (options.signal.aborted) controller.abort();
      else options.signal.addEventListener('abort', function() { controller.abort(); }, { once: true });
    }
    return fetch(url, requestOptions).then(function(response) {
      clearTimeout(timer);
      return response;
    }, function(error) {
      clearTimeout(timer);
      throw error;
    });
  };
}

function eventOccurrences(event, from, to) {
  if (event.rrule || event.rdate) {
    return ical.expandRecurringEvent(event, {
      from: from,
      to: to,
      includeOverrides: true,
      excludeExdates: true,
      expandOngoing: true,
      maxIterations: 10000
    });
  }
  return [event];
}

function normalizeEvent(event, calendarName, from, to) {
  var start = event.start;
  var end = event.end;
  if (!(start instanceof Date) || isNaN(start.getTime())) return null;

  var isAllDay = !!(event.isFullDay || start.dateOnly || event.datetype === 'date');
  var date = isAllDay ? allDayDateString(start) : dateStringInZone(start, TIME_ZONE);
  var fromDate = dateStringInZone(from, TIME_ZONE);
  var toDate = dateStringInZone(to, TIME_ZONE);
  if (date < fromDate || date > toDate) {
    if (isAllDay || !end || !(end instanceof Date) || end.getTime() < from.getTime()) return null;
  }
  if (!isAllDay && start.getTime() > to.getTime()) return null;

  return {
    title: String(event.summary || '(Untitled event)'),
    date: date,
    start: isAllDay ? null : timeStringInZone(start),
    end: isAllDay || !(end instanceof Date) ? null : timeStringInZone(end),
    allDay: isAllDay,
    calendar: calendarName
  };
}

function calendarName(calendar) {
  var name = calendar && (calendar.displayName || calendar.name || calendar.calendarName);
  if (name && typeof name === 'object') name = name._text || name['#text'] || '';
  return typeof name === 'string' && name ? name : 'iCloud Calendar';
}

function combineCalendarObjects(objects) {
  var components = [];
  var objectIndex;
  for (objectIndex = 0; objectIndex < objects.length; objectIndex++) {
    var text = objects[objectIndex] && objects[objectIndex].data;
    if (typeof text !== 'string' || text.indexOf('BEGIN:VCALENDAR') === -1) {
      throw new Error('Invalid CalDAV calendar object');
    }
    var lines = text.split(/\r\n|\r|\n/);
    var depth = 0;
    var capturing = false;
    var lineIndex;
    for (lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      var line = lines[lineIndex];
      if (!capturing && /^BEGIN:(VEVENT|VTIMEZONE)$/i.test(line)) {
        capturing = true;
        depth = 1;
        components.push(line);
      } else if (capturing) {
        components.push(line);
        if (/^BEGIN:/i.test(line)) depth++;
        else if (/^END:/i.test(line)) depth--;
        if (depth === 0) capturing = false;
      }
    }
  }
  return 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\n' + components.join('\r\n') + '\r\nEND:VCALENDAR\r\n';
}

function getStatus(error) {
  if (!error) return 0;
  var status = error.status || error.statusCode || (error.response && error.response.status) || 0;
  if (!status && error.message) {
    var match = String(error.message).match(/(?:^|\s)(401|403)(?:\s|$)/);
    if (match) status = parseInt(match[1], 10);
  }
  return status;
}

function classifyError(error) {
  var status = getStatus(error);
  var name = error && error.name;
  var code = error && error.code;
  if (status === 401 || status === 403) return { status: 401, code: 'APPLE_AUTH_FAILED', message: 'Apple Calendar authentication failed' };
  if (name === 'AbortError' || name === 'TimeoutError' || code === 'ETIMEDOUT' || code === 'ECONNABORTED') {
    return { status: 504, code: 'APPLE_TIMEOUT', message: 'Apple Calendar request timed out' };
  }
  return { status: 502, code: 'APPLE_CONNECTION_FAILED', message: 'Apple Calendar could not be reached' };
}

async function getUpcomingAppleEvents(options) {
  var clientFactory = options.createClient || createDAVClient;
  var now = options.now ? new Date(options.now) : new Date();
  var until = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  var calendars;
  var allEvents = [];
  var successes = 0;
  var failures = [];
  var client = await clientFactory({
    serverUrl: CALDAV_SERVER,
    credentials: { username: options.username, password: options.password },
    authMethod: 'Basic',
    defaultAccountType: 'caldav',
    fetch: requestWithTimeout(REQUEST_TIMEOUT_MS)
  });

  calendars = await client.fetchCalendars();
  if (!Array.isArray(calendars)) throw new Error('Invalid CalDAV calendar collection');

  var calendarResults = await Promise.all(calendars.map(async function(calendar) {
    try {
      var objects = await client.fetchCalendarObjects({
        calendar: calendar,
        timeRange: { start: now.toISOString(), end: until.toISOString() },
        useMultiGet: false,
        urlFilter: function() { return true; }
      });
      if (!Array.isArray(objects)) throw new Error('Invalid CalDAV object response');
      var calendarText = combineCalendarObjects(objects);
      var parsed = await ical.async.parseICS(calendarText);
      var keys = Object.keys(parsed);
      var eventIndex;
      for (eventIndex = 0; eventIndex < keys.length; eventIndex++) {
        var event = parsed[keys[eventIndex]];
        if (!event || event.type !== 'VEVENT') continue;
        var occurrences = eventOccurrences(event, now, until);
        var occurrenceIndex;
        for (occurrenceIndex = 0; occurrenceIndex < occurrences.length; occurrenceIndex++) {
          var normalized = normalizeEvent(occurrences[occurrenceIndex], calendarName(calendar), now, until);
          if (normalized) allEvents.push(normalized);
        }
      }
      successes++;
      return { success: true };
    } catch (error) {
      return { success: false, error: error };
    }
  }));

  var resultIndex;
  for (resultIndex = 0; resultIndex < calendarResults.length; resultIndex++) {
    if (!calendarResults[resultIndex].success) failures.push(calendarResults[resultIndex].error);
  }

  if (calendars.length && !successes) throw failures[0] || new Error('Apple Calendar query failed');
  allEvents.sort(function(a, b) {
    var aTime = a.date + 'T' + (a.start || '00:00');
    var bTime = b.date + 'T' + (b.start || '00:00');
    return aTime < bTime ? -1 : (aTime > bTime ? 1 : 0);
  });
  return {
    events: allEvents,
    count: allEvents.length,
    today: dateStringInZone(now, TIME_ZONE),
    timezone: TIME_ZONE,
    warnings: failures.length
  };
}

function respond(res, status, body) {
  res.status(status).json(body);
}

async function handler(req, res, dependencies) {
  var env = process.env;
  var createClient = dependencies && dependencies.createClient;

  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    respond(res, 405, { error: 'Method not allowed', code: 'METHOD_NOT_ALLOWED' });
    return;
  }
  if (!env.APPLE_CALDAV_USERNAME || !env.APPLE_CALDAV_APP_PASSWORD) {
    respond(res, 503, { error: 'Apple Calendar is not configured', code: 'APPLE_CALENDAR_NOT_CONFIGURED' });
    return;
  }
  if (!env.DASH_SECRET) {
    respond(res, 503, { error: 'Dashboard password must be configured to protect Apple Calendar', code: 'DASH_SECRET_NOT_CONFIGURED' });
    return;
  }
  if (!dashboardAuth.hasValidSession(req, env.DASH_SECRET)) {
    respond(res, 401, { error: 'Dashboard password required', code: 'UNAUTHORIZED' });
    return;
  }

  try {
    var result = await getUpcomingAppleEvents({
      username: env.APPLE_CALDAV_USERNAME,
      password: env.APPLE_CALDAV_APP_PASSWORD,
      createClient: createClient,
      now: dependencies && dependencies.now
    });
    respond(res, 200, result);
  } catch (error) {
    var failure = classifyError(error);
    respond(res, failure.status, { error: failure.message, code: failure.code });
  }
}

module.exports = handler;
