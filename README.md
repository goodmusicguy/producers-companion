# Producer's Companion

Producer's Companion is a personal dashboard for music production sessions. It brings practice tools, local time, weather, and upcoming calendar events together in a lightweight interface designed to work well on an iPad in landscape orientation. Existing GMG branding assets are retained.

## Features

- **Pocket Piano** — playable on-screen keys with synthesized audio.
- **Metronome** — adjustable tempo, meter, sound options, and audio scheduling.
- **Session Timer** — 15-minute, 30-minute, 1-hour, and 2-hour presets; timer state can recover after a refresh.
- **Live clock** — Bengaluru / India Standard Time, date, and animated waveform.
- **Weather** — Bengaluru conditions from Open-Meteo through `/api/weather`.
- **Google Calendar** — one or two ICS feeds and an optional Apps Script JSON feed through `/api/calendar`.
- **Apple Calendar** — private iCloud calendars through CalDAV at `/api/apple-calendar`.
- **Dashboard authentication** — optional password exchange for a signed, HTTP-only browser session cookie shared by protected calendar endpoints.

## Project architecture

This is a static, single-page frontend with no framework or frontend build step. `index.html` contains the interface, styles, and browser-side interactions. Serverless Node.js handlers in `api/` provide weather, Google/ICS calendar, Apple CalDAV, and session endpoints. `lib/dashboard-auth.js` contains the shared session and cookie helpers. Automated tests are in `test/`. The GMG logo variants are in `assets/`.

Vercel serves the static page and runs the API handlers locally and in compatible deployments. No Vercel project is linked by this repository.

## Technology stack

- HTML, CSS, and browser JavaScript (no frontend framework)
- Node.js 22 or later
- npm
- Vercel CLI for local API development
- `node-ical` for calendar feed parsing and `tsdav` for Apple CalDAV
- Open-Meteo for weather data

## Prerequisites

- Node.js 22 or later and npm
- Network access for weather and any configured calendar providers
- Optional calendar feed URLs, Apple credentials, or a dashboard password depending on which integrations you use

## Local installation

1. Clone this repository and enter its directory.
2. Install dependencies:

   ```sh
   npm install
   ```

3. Copy `.env.example` to `.env.local` and replace only the values for integrations you intend to use. `.env.local` is ignored by Git. Keep private ICS URLs and credentials out of source control.
4. Start the local Vercel development server:

   ```sh
   npx vercel dev
   ```

   Open the local URL printed by Vercel, usually `http://localhost:3000`. This serves the API routes as well as the dashboard. Do not link this independent project to another Vercel project as part of routine setup.

Weather is configured for Bengaluru coordinates in the existing frontend and API. It requires no API key. Calendar integrations remain unavailable until their own values are configured.

## Development and testing

Run the existing test suite with:

```sh
npm test
```

The tests cover calendar parsing and authentication behavior. For an interactive local run, use `npx vercel dev`; this project has no separate frontend build command. Check the dashboard in a browser and inspect the API response status without printing private event data. For example, `/api/weather?lat=12.9716&lon=77.5946` exercises the weather proxy. Calendar responses depend on valid local configuration and authentication.

## Environment variables

All values are optional unless you use the associated integration. `CAL_NAME_1` and `CAL_NAME_2` are display labels. Configure at least one calendar source for Google Calendar to return events.

| Variable | Purpose |
| --- | --- |
| `CAL_NAME_1` | Display name for the first ICS feed |
| `CAL_ICS_1` | First ICS feed URL |
| `CAL_NAME_2` | Display name for the second ICS feed |
| `CAL_ICS_2` | Second ICS feed URL |
| `CAL_APPS_SCRIPT_URL` | Optional Apps Script endpoint returning an `events` JSON array |
| `DASH_SECRET` | Optional dashboard password; required to protect Apple Calendar |
| `APPLE_CALDAV_USERNAME` | Apple Account email for CalDAV |
| `APPLE_CALDAV_APP_PASSWORD` | Apple app-specific password for CalDAV |

`DASH_SECRET` protects `/api/calendar` when set. Without it, that endpoint is unprotected. Apple Calendar requires all three Apple and dashboard credential variables and accepts the same signed browser session. The raw dashboard password is exchanged through `/api/auth/session`; the signed cookie is `HttpOnly`, `SameSite=Strict`, and `Secure` over HTTPS. The browser does not store the raw password.

For Apple Calendar, enable two-factor authentication on the Apple Account and create an app-specific password at [account.apple.com](https://account.apple.com/). Store it only in your private local environment or deployment settings. Do not paste credentials or private feed URLs into issues, logs, or documentation.

`.env.example` contains placeholder values only. Replace values in your ignored `.env.local`; never commit that file.

## Security considerations

- Do not commit `.env.local`, credentials, private calendar URLs, cookies, or keys.
- Keep `DASH_SECRET` strong and private. Configure it before exposing personal calendar data.
- Apple credentials are used server-side and are not returned to the browser.
- Calendar event text is escaped before display. Avoid logging private event payloads.
- Weather is fetched from Open-Meteo and does not require an API key.
- Review dependency updates and security notices before upgrading packages.

## Roadmap

- Improve responsive behavior and accessibility while retaining the existing dashboard layout.
- Add more instrument practice and session organization tools.
- Expand automated browser-level coverage for the dashboard modules.
- Consider configurable locations and calendar display options.

## Third-party licensing

The project code is licensed under MIT. Runtime and development dependencies retain their own licenses; the lockfile includes third-party packages under licenses such as MIT, Apache-2.0, and MPL-2.0. When redistributing dependency code or packaged builds, preserve each dependency's required notices and comply with its license terms. Dependency license files are installed with the packages under `node_modules/`.
