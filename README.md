# Portico – self-hosted home page / dashboard

A homelab start page and smart-home control panel, built to replace Homarr / Dashy / Homepage **and** your Home Assistant dashboard:

- **130+ integrations, searchable**: Plex, Jellyfin, the whole *arr stack, qBittorrent, Pi-hole, AdGuard, UniFi, OPNsense, Proxmox, TrueNAS, Unraid, Uptime Kuma, Immich, Nextcloud, Paperless and many more. **Add widget** has a search bar and category filters; type “dns” or “sonarr” and press Enter.
- **Device control**: Home Assistant (lights with dimming, switches, locks, covers, climate, media, vacuums, scenes and scripts), Philips Hue, WLED, Shelly, Tasmota, ESPHome, MQTT / Zigbee2MQTT, Docker containers, Wake-on-LAN, webhook buttons, plus pause/resume buttons on download clients and Pi-hole/AdGuard.
- **Cameras, calendars and news**: camera snapshots or MJPEG (Frigate, HA, any IP cam), ICS calendars (Google/Outlook/iCloud/Nextcloud), RSS/Atom feeds.
- **Drag-and-drop grid**: move and resize every widget, set the columns, row height and spacing per dashboard.
- **API stats**: poll any JSON API (TrueNAS, Proxmox, AdGuard, *arr, Jellyfin…) and show values, with history sparklines. A **Test** button lists every value the API returns so you can click one to add it, with no coding needed.
- **SSO app launcher**: a ⠿ menu in the top bar, Google-style, plus a widget. Each user sees the apps they're allowed to open, pulled from **Authentik**, a manual list, or any JSON feed.
- **Themes**: 8 presets plus custom colors, wallpaper, glass blur and opacity. You can set them site-wide, per user and per dashboard. Each widget can have its own colors too.
- **Multiple users and shared dashboards**: share with a user, a group, everyone, or publicly (no login).
- **Permissions**: global roles (admin / user / viewer) plus per-dashboard view / edit / manage.
- **Plugins**: every widget and every app source is a small drop-in folder or file. You can add your own without rebuilding.
- **Login options**: local accounts, OpenID Connect ("Sign in with Authentik/Authelia/Keycloak"), or a trusted forward-auth header.
- **Single container**: SQLite database in `/data`, no external database needed.

---

## Quick start (Docker)

The included [`docker-compose.yml`](docker-compose.yml) builds straight from this GitHub repo, so you can use it on its own:

- **Command line:** `docker compose up -d --build` in a folder containing the file
- **Portainer / Dockge:** Stacks → Add stack → paste the file
- **TrueNAS SCALE:** Apps → Discover Apps → ⋮ → Install via YAML → paste the file

Open `http://<host>:28417`. The first visit asks you to create the admin account.
A starter "Home" dashboard is created for you.

To publish on a different port, change the left side of `"28417:28417"` (or set `PORTICO_PORT`).
**Back up the `/data` volume.** It holds the database (`portico.db`) and your plugins. To keep it in a normal folder, replace `portico-data:/data` with a host path, e.g. `/mnt/tank/apps/portico:/data`. The container fixes the folder's permissions on start.

### Without Docker

Requires Node.js 22.13 or newer.

```bash
npm ci --omit=dev
npm start            # DATA_DIR=./data PORT=28417 by default
```

### Updating

**From the app (easiest):** avatar menu → **🛡️ Admin → ⬆️ Updates** → **Update & restart**. Portico downloads the latest code from GitHub, installs it into the data folder and restarts itself in a few seconds. It needs no Docker socket and doesn't recreate the container. Admins see **⬆️ Update available** in the avatar menu when there's something new (checked every 6 hours).

- Your dashboards, users and settings are kept. Database changes are applied automatically.
- If a new version fails to start, Portico puts the previous one back by itself and shows the error on the Updates page. **↩️ Roll back** does the same by hand.
- **Rebuilding or re-pulling the Docker image always wins** over in-app updates, so `docker compose build` still works as before.
- Containers built before v0.2.0 need **one** normal rebuild to get the Updates page: `docker compose build --no-cache && docker compose up -d`.
- To turn in-app updates off, set `PORTICO_UPDATES=off`. To update from a fork, set `PORTICO_UPDATE_REPO=you/your-fork` (and optionally `PORTICO_UPDATE_BRANCH`).

**By rebuilding the image:** `docker compose build --no-cache --pull && docker compose up -d`. In Portainer, use **Update the stack** with *Re-pull image* on.

---

## Using it

| Want to… | Do this |
|---|---|
| Move or resize widgets | **✏️ Edit** (top right) → drag a widget to move it, drag the blue corner to resize. Other widgets get pushed down automatically. |
| Add a widget | Edit → **＋ Add widget** → search or pick a category → configure → **🔌 Test connection** → **Add widget**. |
| Change look | **Profile → Your theme** (just you), **Dashboard settings → Look & feel** (everyone viewing that dashboard), **Admin → Site** (default for everyone). Each widget also has its own colors under **Appearance**. |
| Share a dashboard | Edit → **👥 Share** → add users/groups/everyone/public with *view*, *edit* or *manage*. |
| Fill the ⠿ app launcher | **Admin → App sources** → add Authentik (or a manual list). |
| Back up or copy a dashboard | Edit → **📤 Export** / avatar menu → **📥 Import**. Exports never include passwords or tokens. |

Press **/** anywhere to jump to the search bar widget.

### Permissions model

**Global role** (Admin → Users):

| Role | Can do |
|---|---|
| `admin` | Everything: all dashboards, users, groups, app sources, site settings |
| `user` | Create their own dashboards; access whatever is shared with them |
| `viewer` | Read-only everywhere, even if a share says "edit" |

**Per-dashboard share level:**

| Level | Can do |
|---|---|
| `view` | See the dashboard |
| `edit` | + add, configure, move and remove widgets; rename; change theme |
| `manage` | + change who it's shared with (can't grant more than they have) |
| owner | + delete the dashboard |

Share targets: a **user**, a **group**, **everyone** (anyone signed in), or **public** (no login, view only).
To make a public dashboard the landing page for logged-out visitors, share it as Public. Then pick it in **Admin → Site → Public home page**.

**Your tabs, your boards.** The top bar shows only dashboards you own and ones shared with you. That's true for admins too. Admins look at someone else's boards under **Admin → Users → 📋 Dashboards** (there's a search box to find the person). Opening one shows a temporary 👁 tab while you're on it.

**Tidying shared tabs (per person).** If someone shares a dashboard with you, you choose how it appears in *your* top bar:
- **Show tab:** the normal full tab.
- **Icon only:** just the icon.
- **Hide tab:** it moves under the **⋯** button at the end of the tabs.

To change it, right-click the tab, or click its **⋮** while it's open, or go to **Profile → Shared dashboard tabs**. This only changes your own view. The dashboard itself and everyone else's tabs stay the same.

**Secrets** (API tokens and passwords in widgets and app sources) are kept on the server only. Browsers, including those of people who can edit, see only a placeholder. Exports strip them. If someone changes a widget's URL to a different host, the saved secret is dropped and has to be typed in again. This stops an editor from redirecting your token to a server they control.

---

## Integrations

Every integration has a default URL, the right login fields for that service, a checklist of values to show, and often a list (upcoming episodes, active downloads, failing monitors…) and buttons. Click **🔌 Test connection** in the editor before saving.

| Category | Integrations |
|---|---|
| Media servers (11) | Plex, Jellyfin, Emby, Tautulli, Audiobookshelf, Komga, Immich, Navidrome / Subsonic, Jellystat, Stash, Kavita |
| Media management (12) | Sonarr, Radarr, Lidarr, Readarr, Whisparr, Prowlarr, Bazarr, Overseerr, Jellyseerr, Tdarr, autobrr, Maintainerr |
| Downloads (9) | SABnzbd, NZBGet, qBittorrent, Transmission, Deluge, aria2, Flood, pyLoad, JDownloader (local API) |
| Network & DNS (21) | Pi-hole (v6), Pi-hole (v5, legacy), AdGuard Home, Technitium DNS, Blocky, NextDNS, UniFi Network, OPNsense, pfSense, MikroTik RouterOS, OpenWrt, Nginx Proxy Manager, Traefik, Caddy, Tailscale, Headscale, WireGuard (wg-easy), Cloudflare Tunnels, Speedtest Tracker, MySpeed, Public IP |
| Monitoring (18) | Uptime Kuma, Gatus, Healthchecks.io, UptimeRobot, Scrutiny, Glances, Netdata, Prometheus query, Grafana, Beszel, dash., PeaNUT (UPS), Server BMC (Redfish), changedetection.io, LibreNMS, Zabbix, Checkmk, CrowdSec |
| Infrastructure (13) | Proxmox VE, Proxmox Backup Server, TrueNAS, Synology DSM, Unraid, OpenMediaVault, Portainer, Docker summary, Coolify, Komodo, Kopia, Backrest (restic), MinIO |
| Smart home (10) | Home Assistant – summary, Home Assistant – template, Frigate NVR, OctoPrint, Klipper (Moonraker), Homebridge, evcc, Enphase Envoy, openHAB item, Domoticz |
| Apps (26) | Nextcloud, Paperless-ngx, Mealie, Tandoor Recipes, Grocy, Homebox, Vikunja, Firefly III, Ghostfolio, Linkding, Karakeep (Hoarder), Miniflux, FreshRSS, Gitea / Forgejo, GitLab, Authentik, Mailcow, Syncthing, n8n, BookStack, Wiki.js, Gotify, ntfy, Vaultwarden, Calibre-Web, Pterodactyl / Pelican |
| Web & public data (9) | GitHub repository, Docker Hub image, Crypto price (CoinGecko), Exchange rate, Minecraft server, npm package, Air quality, Sunrise & sunset, Stock quote |
| Built-in widgets | Clock, Weather, Search bar, Bookmarks, Notes, Embed page, App launcher, Calendar (ICS), RSS / news, Free games & game deals (Epic + Steam), Service status, Host stats, **API stats** (any JSON API, for anything not listed) |

Not listed? **API stats** works with any service that has a JSON API. It also takes about ten lines to add a real integration (see [Extending](#extending-add-an-integration-no-browser-code)).

> These integrations are written against each project's documented API but haven't all been tried against a live server. If one shows an error with your version, the message tells you which request failed. Please open an issue.

### Device control (replacing Home Assistant dashboards)

| Widget | What it controls | Notes |
|---|---|---|
| **Home Assistant** | lights (on/off + brightness), switches, fans, locks, covers, climate (±), media players, vacuums, alarm panels, buttons, scenes, scripts, input_boolean/number/select; sensors shown as values | Long-lived token. Test connection lists every entity: click to add. `light.*` adds them all. |
| **Philips Hue** | rooms/zones and lights, brightness | Leave the key empty, press the bridge's link button, then Test connection: it pairs and fills in the key. |
| **WLED** | on/off, brightness, presets | |
| **Shelly** | relays/plugs, Gen1 and Gen2+, power readings | Gen2 devices with a password (digest auth) aren't supported yet. |
| **Tasmota** | relays, power readings | |
| **ESPHome** | switches, lights, buttons, covers, sensors | Needs `web_server:` in the device YAML. |
| **MQTT** | any topic: values, on/off switches, buttons | Works with Zigbee2MQTT, Tasmota, Frigate, etc. |
| **Docker containers** | start / stop / restart | See below. |
| **Calagopus servers** | game servers: status, CPU/RAM/disk/network, uptime, address; start / stop / restart / kill and custom console-command buttons | API key from your Calagopus account (Account → API keys). Cards, list, tiles or summary layouts; pick servers, sort, choose details and thresholds. |
| **Wake-on-LAN** | wake PCs/servers, shows online/offline | See below. |
| **Webhook buttons** | call any URL (n8n, Node-RED, HA webhooks, scripts) | |
| **Camera** | snapshot or MJPEG | Proxied through Portico, so camera passwords never reach browsers. Double-click for full screen. |

**Who can press buttons?** Every control widget has a *“Who can use the buttons / switches”* setting. By default, anyone signed in who can **view** the dashboard can use them. Set it to **edit** to allow only people who can edit the dashboard. Visitors to a *public* dashboard can never use controls.

**Docker containers:** mount the socket in `docker-compose.yml`:

```yaml
    volumes:
      - portico-data:/data
      - /var/run/docker.sock:/var/run/docker.sock   # Docker widget (read + start/stop)
```

For tighter security, run a socket proxy (e.g. `tecnativa/docker-socket-proxy` with `CONTAINERS=1 POST=1`) and set the widget's URL to `http://socket-proxy:2375`.

**Wake-on-LAN:** broadcasts don't leave Docker's bridge network. Add `network_mode: host` to the service (and remove its `ports:` section; the app then listens on 28417 directly).

### Steam widget

A single **Steam** widget (search “steam” in the widget picker). Pick a **View**:

| View | What it shows | Needs |
|---|---|---|
| 👤 Profile card | Online / in-game status, Steam level and XP, games owned, total hours, years on Steam, most played, VAC/game bans, recently played. Add extra accounts for family or friends. | API key + Steam ID |
| 📚 Library | Games, hours, % played, “pile of shame”, Steam Deck hours, **library value** (like SteamDB's calculator). Sort and filter, list or art grid, optional ▶ Play buttons. | API key + Steam ID |
| 🕒 Recently played | Last two weeks' playtime per game | API key + Steam ID |
| 👥 Friends | Who's online and in which game, plus a “friends are playing” summary | API key + Steam ID |
| 🏆 Achievements | Progress, latest unlocks, rarest ones you have, easiest still to get (with global %), hidden ones kept spoiler-free | API key + Steam ID |
| 📈 Game tracker | **SteamDB-style:** players now, 24 h / 30 day / all-time peaks, a player-count chart (24 h to 6 months), price with discount and lowest price seen, reviews, Metacritic, release/developer/platforms, news | nothing |
| 👀 Watch list | Several games side by side: players, 24 h trend, peak, price, lowest seen, reviews | nothing |
| 🔥 Top charts | Steam's most-played games with rank changes and live player counts | nothing |
| 🛒 Store | Specials, top sellers, new releases, coming soon (filter by minimum discount) | nothing |
| 💝 Wishlist | Your wishlist with sale prices, sorted by biggest discount. Can show only games on sale. | Steam ID (wishlist must be public) |
| 📰 News | Patch notes and news for chosen games, or for whatever you've been playing | nothing (or Steam ID) |
| 💰 Market | Community-market prices for items you list, plus the total value of what you own | nothing |

- **API key:** free at steamcommunity.com/dev/apikey (any domain name works). It stays on the server.
- **Steam ID:** paste your profile link, the 17-digit ID, or your custom URL name. For library, playtime and achievements, set the profile's **Game details** to Public in Steam's privacy settings.
- **Games:** type a name (“hades”), an App ID (1145360), or paste the store link.
- **History:** Steam doesn't publish player-count or price history, so Portico records its own. Every game in a tracker or watch list is checked every 10 minutes, even when nobody has the dashboard open. History is kept for 6 months. Charts start filling in from the moment you add a game.
- **Clicks:** clicking a game can open the store page, the Steam app or SteamDB.

### Image / photo frame widget

Show one picture, a slideshow, a gallery grid or a mosaic collage.

- **Where pictures come from:** paste image URLs, **upload** pictures from the widget editor (click ⬆ Upload or drag a file onto the field; JPG, PNG, GIF, WebP, AVIF, BMP, up to 25 MB, stored in `/data/uploads`), or point it at a **folder** you mount into the container. Folder mode picks up new photos on its own (newest/oldest/name order, sub-folders optional).
- **Slideshow:** interval, sequential or shuffled, fade / slide / zoom / Ken Burns transitions, arrows, dots, progress bar, pause on hover, swipe on phones.
- **Look:** fit (cover/contain/stretch…), blurred backdrop behind letterboxed pictures, rounded corners, border, shadow, opacity, zoom, rotate, flip, filter presets (B&W, vintage, warm, cool, dim…) or custom brightness/contrast/saturation/blur, hover zoom.
- **Captions:** your own text or the file name, top / bottom / below, optional date.
- **Clicking:** full-screen viewer (arrow keys and swipe), open a link, next picture, or nothing.
- **Cameras & changing images:** “Reload every N seconds” refreshes a snapshot URL. Turn on **proxy** to load the picture through Portico, with an optional username/password or token that never reaches the browser (good for LAN-only images and camera snapshots).

To use a folder, mount it under `/media` (read-only is fine) and type the sub-folder name in the widget, e.g. `photos`:

```yaml
    volumes:
      - portico-data:/data
      - /mnt/tank/photos:/media/photos:ro
```

---

## API Stats widget, a worked example (TrueNAS)

1. In TrueNAS, open the user menu → **API Keys** → Add, and copy the key.
2. In Portico: Edit → Add widget → **API Stats** → preset **"TrueNAS SCALE – system info"**.
3. Fix the URL host, paste the key into **Token**, then click **🔌 Test connection**.
4. Every value in the response is listed. Click any line to add it as a displayed value, then pick a format (bytes, percent, duration…).

Path syntax for "JSON path":

| Path | Meaning |
|---|---|
| `data.cpu` | property |
| `loadavg[0]` | first item of an array |
| `items.length` | number of items |
| `disks.*.size` | that field from every item |
| `disks.*.size.$sum` | total of them (`$avg`, `$min`, `$max`, `$count`, `$first`, `$last` also work) |

Formats: auto, number, bytes, percent (0-100), ratio (0-1 → %), duration (seconds), up/down, date, text.
**Multiply by** scales values (for example, 1000 to turn seconds into ms). **Warn above** turns the number red.

Turn on **Ignore TLS certificate errors** for self-signed certs. It's on by default for homelab convenience.

---

## SSO

There are two separate features here. You can use either or both.

### 1. Logging in to Portico with SSO (OIDC)

Create an OAuth2/OpenID provider and application in your IdP:

- **Redirect URI**: `https://<your-portico>/auth/oidc/callback`
- **Scopes**: `openid profile email` (+ `groups` if you want group sync)

Then set the environment variables:

| Variable | Purpose |
|---|---|
| `OIDC_ISSUER` | Issuer URL. In Authentik it's `https://auth.example.com/application/o/<app-slug>` |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | From the provider |
| `OIDC_REDIRECT_URI` | Optional. Set it if Portico can't work out its public URL (behind a proxy) |
| `OIDC_LABEL` | Button text |
| `OIDC_AUTO_CREATE` | `false` = only existing Portico users may sign in (default `true`) |
| `OIDC_DEFAULT_ROLE` | Role for new SSO users (`user` by default, or `viewer`) |
| `OIDC_ADMIN_GROUP` | Members of this IdP group become Portico admins |
| `OIDC_SYNC_GROUPS` | `true` = mirror IdP groups into Portico groups on each login, so you can share dashboards with IdP groups |
| `OIDC_SCOPES` | Default `openid profile email groups` |
| `OIDC_INSECURE_TLS` | `true` if your IdP uses a self-signed cert |

SSO users are matched to existing Portico accounts by **username**. Only point Portico at an IdP you control.

**Forward-auth alternative:** if Authelia or Authentik's proxy outpost already protects Portico, set `AUTH_PROXY_HEADER=Remote-User`. Portico then trusts that header. **Also set `AUTH_PROXY_TRUSTED` to your proxy's IP.** Otherwise anyone who can reach port 28417 directly could fake the header.

### 2. Pulling SSO applications into the app launcher

**Admin → App sources → ＋ Authentik**:

- **URL**: `https://auth.example.com`
- **API token**: Authentik → Directory → Tokens and App passwords → create an *API Token* for an admin or service account
- **Filter apps per signed-in user** (on): Portico finds the Authentik user with the same username (or email) and shows only the apps their Authentik policies allow. Icons, descriptions and groups (shown as categories) come straight from Authentik.

You can also use **Manual list** sources, with *Visible to groups* to show different lists to different people. A **JSON feed** source works with any other system that can output a list of apps as JSON.

---

## Other environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `28417` | Listen port |
| `HOST` | `0.0.0.0` | Listen address |
| `DATA_DIR` | `./data` (`/data` in Docker) | Database and plugins |
| `TRUST_PROXY` | – | `true` behind a reverse proxy, so client IPs and https detection work |
| `COOKIE_SECURE` | – | `true` when served over HTTPS |
| `PORTICO_MEDIA_DIR` | `/media` | Folder the Image widget may read pictures from |
| `PORTICO_UPDATES` | on | `off` hides in-app updates |
| `PORTICO_UPDATE_REPO` / `PORTICO_UPDATE_BRANCH` | `Nulljayden/Home` / `main` | where in-app updates come from |

---

## Extending: write your own widget

A widget is a folder with two files, plus an optional stylesheet:

```
data/plugins/widgets/pihole-top/
  index.js     ← runs on the server: settings form + data fetching
  client.js    ← runs in the browser: draws the widget
  style.css    ← optional
```

**index.js**
```js
export default {
  type: 'pihole-top',                 // unique id
  name: 'Pi-hole top domains',
  icon: '🕳️',
  description: 'Shows the most-queried domains',
  defaultSize: { w: 4, h: 3 },        // grid cells
  refresh: 60,                        // seconds between fetches
  schema: [                           // becomes the settings form automatically
    { key: 'url', label: 'Pi-hole URL', type: 'url', required: true },
    { key: 'token', label: 'API token', type: 'secret' },   // never sent to browsers
    { key: 'count', label: 'How many', type: 'number', default: 5 },
  ],
  async fetch(config, { http, user }) {          // optional; return value → client
    const r = await http.request(`${config.url}/api/stats/top_domains?count=${config.count}`, {
      headers: { 'X-FTL-SID': config.token }, insecure: true,
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);   // shown in the widget
    return r.json;
  },
};
```

**client.js**
```js
export function render(el, { config, data, h, fmt, icon, meter, sparkline }) {
  el.append(h('ul', {}, (data?.domains || []).map((d) => h('li', {}, `${d.domain} – ${fmt.number(d.count)}`))));
  // return a function here if you start timers; it's called before the next redraw
}
```

Restart Portico and it shows up in **Add widget**. Notes:

- Field types for `schema`: `text`, `url`, `number`, `textarea`, `checkbox`, `select` (`options: [['value','Label'], …]`), `color`, `secret`, `icon`, `kv` (header list), `list` (repeatable rows with their own `fields`), `section`. Show a field only when another field has a certain value with `showIf: { authType: ['bearer','basic'] }`. Add `help: '…'` for hint text.
- The `fetch` context gives you `http.request(url, {method, headers, body, insecure, timeout})`, `http.ping(url)`, `http.getPath(obj, 'a.b[0]')`, `http.authHeaders(config)`, `history.push(number)` / `history.get(n)` (stored sparkline data), `getApps(user)`, `user`, and `test` (true when the editor's Test button runs it).
- Optional extras: `category` and `keywords` (for the Add widget search), `action()` (buttons/switches, see below), `stream(config, { req, res })` (proxy an image or stream at `/api/widgets/:id/stream`).
- Set `testable: true` to get a Test button in the editor, and `perUser: true` if the data depends on who's viewing (results are cached per user).
- Presets: `presets: [{ name, help, config: {...} }]`.

The built-in widgets in `./widgets/` are good examples to copy from.

## Extending: add an integration (no browser code)

Most integrations are a short description of the service's API. Drop a file into `data/plugins/integrations/` (or `integrations/` in the repo). It exports an array, and each entry becomes a searchable item in **Add widget**:

```js
export default [
  {
    id: 'myservice', name: 'My Service', category: 'Apps', icon: 'myservice',   // dashboard-icons name, emoji or URL
    description: 'Things and stuff.', keywords: 'extra search words',
    url: 'http://myservice:8080',                                          // default URL
    auth: { type: 'header', name: 'X-Api-Key', help: 'Settings → API' },  // none | header | bearer | basic | query | login | password
    fields: [{ key: 'user', label: 'User id', type: 'text' }],             // extra settings, same types as widget schemas
    stats: [
      { key: 'items', label: 'Items', get: '/api/items', path: 'length' },
      { key: 'used', label: 'Used', get: (c) => `/api/users/${c.user}`, path: 'quota.used', format: 'bytes' },
      { key: 'busy', label: 'Busy', get: '/api/jobs', fn: (json) => json.filter((j) => j.running).length, default: false },
    ],
    list: { label: 'Show recent items', fn: async (c, api) => (await api.get('/api/items?limit=10')).map((i) => ({ title: i.name, sub: i.owner, right: i.size })) },
    actions: [{ key: 'scan', label: 'Rescan', confirm: 'Start a rescan?', run: (c, api) => api.post('/api/scan') }],
  },
];
```

- **`path`** syntax: `a.b`, `items[0].name`, `items.length`, `items.*.size.$sum` (also `$avg $min $max $count $first $last $truthy`). Use **`fn: (json, config) => value`** for anything more complex. Requests shared by several stats are only made once.
- **`format`**: `number` (default), `text`, `bytes`, `speed` (bytes/s), `bitrate` (bits/s), `percent`, `ratio` (0–1 → %), `duration` (seconds), `date`. Optional `unit`, `decimals`, `warn` (threshold shown in orange).
- **`fetch: async (config, api) => ({ statKey: value, … })`** replaces the per-stat requests (useful for logins, GraphQL, or several calls).
- **`api`** gives you `api.get(path, opts)`, `api.post(path, body, opts)`, `api.req(path, { method, headers, query, form, body, raw })` and `api.withSession(login, use)`. That logs in once, caches the cookie/token for 20 minutes and logs in again on a 401/403. Auth headers are added for you.
- List rows: `{ title, sub, right, progress (0–100), status ('ok'|'warn'|'down'), url }`.

## Extending: controls in your own widget

Give a widget an `action(config, { item, action, value, http, user })` function and return `items` from `fetch` in this shape. The browser side is one line: `import { renderControls } from '/js/controls.js'; export const render = (el, ctx) => renderControls(el, ctx);`

```js
{ id, name, icon, kind: 'toggle' | 'button' | 'buttons' | 'value' | 'select' | 'number' | 'climate',
  on, sub, value, unit, level /* 0–100 → slider */, min, max, step, options /* select */, buttons: [{ op, label, confirm }] }
```

Portico adds the *“Who can use the buttons / switches”* setting and checks permissions before it calls `action`. **Always check that `item` is one the widget is configured for.** The value comes from the browser.

## Extending: write your own app source

Drop a single file into `data/plugins/appsources/`:

```js
export default {
  type: 'my-idp',
  name: 'My IdP',
  description: 'Apps from my identity provider',
  schema: [{ key: 'url', label: 'URL', type: 'url' }, { key: 'token', label: 'Token', type: 'secret' }],
  async list(config, { user, http }) {
    // return [{ name, url, icon, description, category }]
  },
};
```

---

## Project layout

```
server/        Express API, auth, OIDC, permissions, SQLite (node:sqlite); launcher.js + updater.js = in-app updates
widgets/       built-in widget plugins (index.js = server, client.js = browser)
integrations/  the integration catalog (one file per category)
appsources/    built-in app-launcher sources (authentik, manual, json-feed)
public/        the web UI (plain JavaScript modules, no build step)
```

Icons: type an emoji, an image URL, or a name from [dashboard-icons](https://github.com/walkxcode/dashboard-icons) such as `proxmox`, `plex` or `home-assistant`. Those load from the jsDelivr CDN.
