# JobCard · CCTV — Live Bay Viewing Demo

A demo of a **job card system for vehicle service centers** that generates
**secure, time-limited CCTV viewing links** so customers can watch their car/bike
being worked on — in real time — until the link expires (default **1 hour**).

## Quick start

```bash
npm install
npm start        # http://localhost:3000
```

| Portal | URL | What it shows |
|---|---|---|
| Landing | `http://localhost:3000/` | Concept overview (4-step flow) |
| **Service Owner** | `/owner.html` | Create job cards, live bay map, generate/revoke links, complete jobs |
| **Customer** | `/customer.html` | Look up jobs by phone number, watch live feed, see expired/revoked states |
| Watch page | `/watch.html?link=<token>` | Simulated live CCTV player with countdown to expiry |

Seeded demo logins (customer phone numbers): `9876500001`, `9876500002`.

## Demo script (5 minutes)

1. **Owner portal** → create a job card: pick a center, a free bay, vehicle, customer
   name + phone. Choose link duration **1 hour** (production default) or **30 s / 1 min**
   to demonstrate expiry live. A signed link is generated automatically — copy it.
2. Open the link (or log into the **Customer portal** with the phone number) →
   the simulated bay camera feed plays with a live countdown and CCTV-style OSD.
3. Wait for the short TTL to elapse (or click **Complete Job** / **Revoke** on the
   owner side) → the watch page **immediately blocks the feed** and shows
   "Link Expired / Revoked". The customer portal shows the same state.
4. Point out the security properties: the token is **HMAC-signed** (tampering →
   `invalid`), expiry is enforced **server-side** (re-validated every 2 s), and
   only **one active link per job** (regenerating revokes the old one).

## How it works

### Link token format (mini-JWT, zero dependencies)

```
base64url(payload) + "." + HMAC-SHA256(payload, secret)

payload = { jti, jobId, centerId, bayId, cam, iat, exp }
```

Validation order in `verifyToken()` (server.js):
1. **Signature** — constant-time compare; tampered token → `invalid`
2. **Revocation** — link regenerated or job completed → `revoked`
3. **Expiry** — `now > exp` → `expired`
4. Otherwise → `active` (feed served)

### Architecture (demo)

```
┌──────────────┐     ┌──────────────────────────┐     ┌──────────────┐
│ Owner Portal │────▶│  Express API (server.js) │◀────│ Customer     │
│ (job cards,  │     │  • in-memory mock DB     │     │ Portal       │
│  bay map)    │     │  • HMAC link issuance    │     │ (phone login)│
└──────────────┘     │  • expiry/revocation     │     └──────┬───────┘
                     └────────────┬─────────────┘            │ signed link
                                  │                          ▼
                     ┌────────────┴─────────────┐     ┌──────────────┐
                     │ Mock camera metadata     │     │ Watch page   │
                     │ (bay → CAM-Bx mapping)   │     │ (canvas feed │
                     └──────────────────────────┘     │  simulation) │
                                                      └──────────────┘
```

### Mapping to production

| Demo component | Production equivalent |
|---|---|
| Canvas-drawn bay scene | Real camera stream: RTSP from IP camera → media server (MediaMTX / nginx-rtmp / SRS / Wowza) → **HLS** (simple, 5–10 s latency) or **WebRTC** (sub-second) to the browser |
| Signed token in URL | Same pattern — signed URLs are exactly how CDN/stream auth works (e.g. HLS with signed playlist URLs, `hls.js` + token, or short-lived JWT in the WebRTC signaling handshake) |
| In-memory mock DB | PostgreSQL (job cards, centers, bays, cameras, links) + Redis for revocation lists |
| Phone-number "login" | OTP verification (SMS/WhatsApp) before revealing links; link delivery via SMS/WhatsApp deep link |
| 2 s re-validation poll | Keep poll + optionally WebSocket push for instant revocation |
| Single Node process | API service + media gateway per center; NVR/DVR integration where cameras already exist |

**Key production considerations**
- Bind the stream to the token at the media gateway: the playlist/segment URLs
  must also carry the signed token, otherwise the video endpoint is open.
- Cameras must be positioned so only the customer's bay/vehicle is visible
  (privacy of other customers' vehicles) — or apply per-bay crop/masking.
- Recording retention & signage/consent per local CCTV regulations.
- One active link per job, revocation on job completion, and rate limiting on
  the validate endpoint.

## Project layout

```
server.js            Express API: mock data, HMAC links, expiry/revocation
public/index.html    Landing page (concept overview)
public/owner.html    Service owner portal (job cards + link management)
public/customer.html Customer portal (phone lookup + link states)
public/watch.html    Live view page (simulated CCTV canvas + countdown)
public/styles.css    Shared light & dark theme styles
public/theme.js      Light/dark theme toggle (persisted in localStorage)
```

## Configuration

| Env var | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `LINK_SECRET` | `demo-signing-secret-change-me` | HMAC signing secret |

Default link TTL is 1 hour (`DEFAULT_TTL_SECONDS` in `server.js`); the owner UI
offers 30 s–3 min options so expiry can be demonstrated live.
