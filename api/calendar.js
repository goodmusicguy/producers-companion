// Calendar proxy for ICS feeds and Google Apps Script.
var dashboardAuth = require('../lib/dashboard-auth');
var TZ = 'Asia/Kolkata';
var DAYS_EN = ['SUN','MON','TUE','WED','THU','FRI','SAT'];

var ICS_CALENDARS = [
  process.env.CAL_ICS_1 && { name: process.env.CAL_NAME_1 || 'Calendar 1', url: process.env.CAL_ICS_1 },
  process.env.CAL_ICS_2 && { name: process.env.CAL_NAME_2 || 'Calendar 2', url: process.env.CAL_ICS_2 }
].filter(Boolean);
var APPS_SCRIPT_URL = process.env.CAL_APPS_SCRIPT_URL || null;

function toISTDateStr(date) {
  var parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  var values = {};
  for (var i = 0; i < parts.length; i++) values[parts[i].type] = parts[i].value;
  return values.year + '-' + values.month + '-' + values.day;
}

function dateInZone(year, month, day, hour, minute, second, zone) {
  var wanted = Date.UTC(year, month - 1, day, hour, minute, second);
  var parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(wanted));
  var values = {};
  for (var i = 0; i < parts.length; i++) values[parts[i].type] = parts[i].value;
  var observed = Date.UTC(+values.year, +values.month - 1, +values.day, +values.hour, +values.minute, +values.second);
  return new Date(wanted - (observed - wanted));
}

function parseICSDate(str, zone) {
  if (!str) return null;
  str = str.trim();
  if (/^\d{8}$/.test(str)) {
    return new Date(str.slice(0,4)+'-'+str.slice(4,6)+'-'+str.slice(6,8)+'T00:00:00+05:30');
  }
  var y = parseInt(str.slice(0,4), 10), mo = parseInt(str.slice(4,6), 10), d = parseInt(str.slice(6,8), 10);
  var h = parseInt(str.slice(9,11), 10) || 0, mi = parseInt(str.slice(11,13), 10) || 0, s = parseInt(str.slice(13,15), 10) || 0;
  if (!isFinite(y) || !isFinite(mo) || !isFinite(d)) return null;
  if (/Z$/i.test(str)) return new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  if (zone) return dateInZone(y, mo, d, h, mi, s, zone);
  return new Date(str.slice(0,4)+'-'+str.slice(4,6)+'-'+str.slice(6,8)+'T'+str.slice(9,11)+':'+str.slice(11,13)+':'+(str.slice(13,15)||'00')+'+05:30');
}

function unescapeICS(value) {
  return String(value || '').replace(/\\n/gi, ' ').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\');
}

function parseICS(icsText, calName, todayStr, limitStr) {
  var events = [];
  var lines = icsText.replace(/\r\n[ \t]/g, '').split(/\r\n|\r|\n/);
  var current = null;

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (line === 'BEGIN:VEVENT') {
      current = {};
    } else if (line === 'END:VEVENT' && current) {
      var startDate = parseICSDate(current.dtstart, current.dtstartZone);
      if (startDate && current.status !== 'CANCELLED') {
        var startStr = toISTDateStr(startDate);
        if (startStr >= todayStr && startStr <= limitStr) {
          var isAllDay = /^\d{8}$/.test(current.dtstart || '');
          var endDate = current.dtend ? parseICSDate(current.dtend, current.dtendZone) : null;
          events.push({
            title: unescapeICS(current.summary) || '(Untitled event)',
            date: startStr,
            dayLabel: DAYS_EN[new Date(startStr + 'T12:00:00Z').getUTCDay()],
            dateNum: startStr.slice(8,10) + '/' + startStr.slice(5,7),
            start: isAllDay ? null : startDate.toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit', hour12:false, timeZone: TZ }),
            end: (!isAllDay && endDate) ? endDate.toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit', hour12:false, timeZone: TZ }) : null,
            allDay: isAllDay,
            calendar: calName,
            sortKey: startStr + (isAllDay ? 'T00:00' : startDate.toISOString().slice(11,16))
          });
        }
      }
      current = null;
    } else if (current !== null) {
      var colon = line.indexOf(':');
      if (colon > 0) {
        var property = line.slice(0, colon);
        var key = property.split(';')[0].toLowerCase().replace(/-/g, '');
        var value = line.slice(colon + 1).trim();
        current[key] = value;
        if (key === 'dtstart' || key === 'dtend') {
          var zoneMatch = property.match(/(?:^|;)TZID=([^;:]+)/i);
          if (zoneMatch) current[key + 'Zone'] = zoneMatch[1];
        }
      }
    }
  }
  return events;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');

  var secret = process.env.DASH_SECRET;
  if (secret && !dashboardAuth.hasValidSession(req, secret)) {
    res.status(401).json({ error: 'Unauthorized', code: 'UNAUTHORIZED' });
    return;
  }

  if (!ICS_CALENDARS.length && !APPS_SCRIPT_URL) {
    res.status(503).json({ error: 'No calendar feeds are configured', code: 'CALENDAR_NOT_CONFIGURED' });
    return;
  }

  try {
    var now = new Date();
    var todayStr = toISTDateStr(now);
    var limitStr = toISTDateStr(new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000));
    var allEvents = [];
    var successfulFeeds = 0;
    var failedFeeds = 0;

    if (APPS_SCRIPT_URL) {
      try {
        var resp = await fetch(APPS_SCRIPT_URL, { redirect: 'follow' });
        if (!resp.ok) throw new Error('Apps Script returned a non-success status');
        var data = await resp.json();
        if (!data || Object.prototype.toString.call(data.events) !== '[object Array]') throw new Error('Apps Script response is missing events');
        successfulFeeds++;
        data.events.forEach(function(ev) {
          if (ev && typeof ev.date === 'string' && ev.date >= todayStr && ev.date <= limitStr) {
            var eventCopy = {};
            Object.keys(ev).forEach(function(key) { eventCopy[key] = ev[key]; });
            eventCopy.sortKey = eventCopy.date + 'T' + (eventCopy.allDay ? '00:00' : (eventCopy.start || '00:00'));
            allEvents.push(eventCopy);
          }
        });
      } catch(e) { failedFeeds++; }
    }

    for (var i = 0; i < ICS_CALENDARS.length; i++) {
      var cal = ICS_CALENDARS[i];
      try {
        var icsResp = await fetch(cal.url, { headers: { 'User-Agent': 'producers-companion/1.0' } });
        if (!icsResp.ok) throw new Error('ICS feed returned a non-success status');
        var icsText = await icsResp.text();
        if (icsText.indexOf('BEGIN:VCALENDAR') === -1) throw new Error('ICS feed did not return a calendar');
        successfulFeeds++;
        allEvents = allEvents.concat(parseICS(icsText, cal.name, todayStr, limitStr));
      } catch(e) { failedFeeds++; }
    }

    if (!successfulFeeds) {
      res.status(502).json({ error: 'Configured calendar feeds could not be reached', code: 'CALENDAR_FEEDS_UNAVAILABLE' });
      return;
    }

    allEvents.sort(function(a, b) { return a.sortKey.localeCompare(b.sortKey); });
    res.status(200).json({ events: allEvents, count: allEvents.length, today: todayStr, warnings: failedFeeds });
  } catch(e) {
    res.status(500).json({ error: 'Calendar service failed', code: 'SERVER_ERROR' });
  }
};
