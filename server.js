/**
 * Job Card + Time-Limited CCTV Link — Demo Server
 * ------------------------------------------------
 * Demonstrates the full workflow:
 *   1. Service owner creates a Job Card (vehicle assigned to a bay).
 *   2. System generates an HMAC-signed, time-limited CCTV viewing link (~1 hour).
 *   3. Customer opens the link and watches the simulated live feed for their bay.
 *   4. After expiry (or job completion / revocation) the link stops working.
 *
 * In production the simulated canvas feed would be replaced by an HLS/WebRTC
 * stream from the bay camera, fronted by a media gateway. See README.md.
 */

const express = require('express');
const crypto = require('crypto');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const SECRET = process.env.LINK_SECRET || 'demo-signing-secret-change-me';
const DEFAULT_TTL_SECONDS = 60 * 60; // 1 hour, as per concept

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

/* ------------------------------------------------------------------ */
/* Mock data                                                           */
/* ------------------------------------------------------------------ */

const centers = [
  {
    id: 'sc-1',
    name: 'AutoCare Service Center',
    city: 'Downtown',
    bays: [
      { id: 'bay-1', name: 'Bay 1 — General Service', camera: 'CAM-B1', status: 'occupied' },
      { id: 'bay-2', name: 'Bay 2 — Engine Work',    camera: 'CAM-B2', status: 'occupied' },
      { id: 'bay-3', name: 'Bay 3 — Body & Paint',   camera: 'CAM-B3', status: 'free' },
      { id: 'bay-4', name: 'Bay 4 — Diagnostics',    camera: 'CAM-B4', status: 'free' }
    ]
  },
  {
    id: 'sc-2',
    name: 'SpeedyFix Garage',
    city: 'Riverside',
    bays: [
      { id: 'bay-1', name: 'Bay 1 — Quick Lube',  camera: 'CAM-B1', status: 'occupied' },
      { id: 'bay-2', name: 'Bay 2 — Tire & Brake', camera: 'CAM-B2', status: 'free' },
      { id: 'bay-3', name: 'Bay 3 — Bike Service', camera: 'CAM-B3', status: 'occupied' }
    ]
  },
  {
    id: 'sc-3',
    name: 'MetroMotors Workshop',
    city: 'Midtown',
    bays: [
      { id: 'bay-1', name: 'Bay 1 — General Service',  camera: 'CAM-B1', status: 'free' },
      { id: 'bay-2', name: 'Bay 2 — AC & Electrical',  camera: 'CAM-B2', status: 'free' },
      { id: 'bay-3', name: 'Bay 3 — Wheel Alignment',  camera: 'CAM-B3', status: 'free' },
      { id: 'bay-4', name: 'Bay 4 — Detailing & Wash', camera: 'CAM-B4', status: 'free' }
    ]
  },
  {
    id: 'sc-4',
    name: 'PrimePit Auto Hub',
    city: 'Westside',
    bays: [
      { id: 'bay-1', name: 'Bay 1 — Express Lube',     camera: 'CAM-B1', status: 'free' },
      { id: 'bay-2', name: 'Bay 2 — Clutch & Gearbox', camera: 'CAM-B2', status: 'free' },
      { id: 'bay-3', name: 'Bay 3 — EV & Hybrid Bay',  camera: 'CAM-B3', status: 'free' }
    ]
  },
  {
    id: 'sc-5',
    name: 'UrbanRide Service Studio',
    city: 'Northgate',
    bays: [
      { id: 'bay-1', name: 'Bay 1 — Two-Wheeler Bay',   camera: 'CAM-B1', status: 'free' },
      { id: 'bay-2', name: 'Bay 2 — SUV & 4x4 Bay',     camera: 'CAM-B2', status: 'free' },
      { id: 'bay-3', name: 'Bay 3 — Denting & Paint',   camera: 'CAM-B3', status: 'free' },
      { id: 'bay-4', name: 'Bay 4 — Diagnostics',       camera: 'CAM-B4', status: 'free' }
    ]
  },
  {
    id: 'sc-6',
    name: 'ApexDrive Care Center',
    city: 'Tech Park',
    bays: [
      { id: 'bay-1', name: 'Bay 1 — Periodic Service',    camera: 'CAM-B1', status: 'free' },
      { id: 'bay-2', name: 'Bay 2 — Suspension & Brakes', camera: 'CAM-B2', status: 'free' },
      { id: 'bay-3', name: 'Bay 3 — Pre-Delivery Check',  camera: 'CAM-B3', status: 'free' }
    ]
  }
];

let jobSeq = 1000;
const jobs = [];   // job cards
const links = [];  // issued viewing links

function nowSec() { return Math.floor(Date.now() / 1000); }

/** Seed a couple of demo jobs so portals aren't empty on first run. */
function seed() {
  createJob({
    centerId: 'sc-1', bayId: 'bay-1',
    vehicleType: 'Car', plate: 'MH-12-AB-1234', model: 'Hyundai Creta',
    customerName: 'Rahul Sharma', customerPhone: '9876500001',
    service: 'Full service + oil change', etaMinutes: 90, autoLink: true
  });
  createJob({
    centerId: 'sc-2', bayId: 'bay-3',
    vehicleType: 'Bike', plate: 'MH-14-XY-9087', model: 'Royal Enfield Classic 350',
    customerName: 'Priya Desai', customerPhone: '9876500002',
    service: 'Chain adjustment + brake pads', etaMinutes: 45, autoLink: true
  });
}

function createJob(input) {
  const center = centers.find(c => c.id === input.centerId);
  if (!center) throw new Error('Unknown service center');
  const bay = center.bays.find(b => b.id === input.bayId);
  if (!bay) throw new Error('Unknown bay');

  const job = {
    id: `JC-${++jobSeq}`,
    centerId: center.id,
    centerName: center.name,
    bayId: bay.id,
    bayName: bay.name,
    camera: bay.camera,
    vehicleType: input.vehicleType || 'Car',
    plate: input.plate || '—',
    model: input.model || '—',
    customerName: input.customerName || 'Walk-in customer',
    customerPhone: String(input.customerPhone || ''),
    service: input.service || 'General service',
    status: 'in-progress',           // in-progress | completed
    createdAt: nowSec(),
    etaMinutes: input.etaMinutes || 60,
    activeLinkId: null
  };
  jobs.push(job);
  bay.status = 'occupied';

  if (input.autoLink) issueLink(job.id, DEFAULT_TTL_SECONDS);
  return job;
}

/* ------------------------------------------------------------------ */
/* Signed, time-limited link generation                                */
/* ------------------------------------------------------------------ */

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function sign(payloadB64) {
  return crypto.createHmac('sha256', SECRET).update(payloadB64).digest('base64url');
}

function issueLink(jobId, ttlSeconds) {
  const job = jobs.find(j => j.id === jobId);
  if (!job) return null;
  if (job.status === 'completed') return null;

  // Revoke any previous active link for this job (one live link per job).
  links.forEach(l => { if (l.jobId === jobId && l.status === 'active') l.status = 'revoked'; });

  const iat = nowSec();
  const exp = iat + Math.max(30, Number(ttlSeconds) || DEFAULT_TTL_SECONDS);
  const payload = {
    jti: crypto.randomUUID(),
    jobId: job.id,
    centerId: job.centerId,
    bayId: job.bayId,
    cam: job.camera,
    iat, exp
  };
  const payloadB64 = b64url(JSON.stringify(payload));
  const token = `${payloadB64}.${sign(payloadB64)}`;

  const link = {
    id: payload.jti,
    token,
    jobId: job.id,
    customerPhone: job.customerPhone,
    iat, exp,
    status: 'active' // active | revoked  (expiry is computed from exp)
  };
  links.push(link);
  job.activeLinkId = link.id;

  return { token, url: `/watch.html?link=${encodeURIComponent(token)}`, exp, ttlSeconds: exp - iat };
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return { status: 'invalid' };
  const parts = token.split('.');
  if (parts.length !== 2) return { status: 'invalid' };
  const [payloadB64, sig] = parts;

  // 1. Signature check (tamper protection)
  const expected = sign(payloadB64);
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { status: 'invalid' };

  let payload;
  try { payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString()); }
  catch { return { status: 'invalid' }; }

  const job = jobs.find(j => j.id === payload.jobId);
  if (!job) return { status: 'invalid', payload };

  const link = links.find(l => l.id === payload.jti);

  // 2. Revocation check (job completed, link regenerated, or demo reset)
  if (!link)                         return { status: 'revoked', payload, job, reason: 'This viewing link is no longer active.' };
  if (link.status === 'revoked')     return { status: 'revoked', payload, job, reason: 'This viewing link was revoked by the service center.' };
  if (job.status === 'completed')    return { status: 'expired', payload, job, reason: 'Job completed — viewing window closed.' };

  // 3. Expiry check (server-side authority)
  if (nowSec() > payload.exp)            return { status: 'expired', payload, job, reason: 'Link time limit reached.' };

  return { status: 'active', payload, job, link };
}

/* ------------------------------------------------------------------ */
/* API routes                                                          */
/* ------------------------------------------------------------------ */

// Dashboard state for the owner portal
app.get('/api/state', (req, res) => {
  res.json({
    centers: centers.map(c => ({
      ...c,
      bays: c.bays.map(b => {
        const job = jobs.find(j => j.centerId === c.id && j.bayId === b.id && j.status === 'in-progress');
        return { ...b, status: job ? 'occupied' : 'free', currentJobId: job ? job.id : null };
      })
    })),
    jobs: jobs.map(j => {
      const link = links.find(l => l.id === j.activeLinkId);
      return {
        ...j,
        link: link ? linkState(link, j) : null
      };
    }),
    defaultTtlSeconds: DEFAULT_TTL_SECONDS,
    serverTime: nowSec()
  });
});

function linkState(link, job) {
  const v = link.status === 'active' ? verifyToken(link.token) : { status: link.status };
  return {
    url: `/watch.html?link=${encodeURIComponent(link.token)}`,
    token: link.token,
    exp: link.exp,
    remainingSeconds: Math.max(0, link.exp - nowSec()),
    state: v.status // active | expired | revoked
  };
}

// Create a job card (optionally auto-generating the viewing link)
app.post('/api/jobs', (req, res) => {
  try {
    const job = createJob(req.body || {});
    const link = links.find(l => l.id === job.activeLinkId);
    res.json({ job, link: link ? { url: link.url || `/watch.html?link=${encodeURIComponent(link.token)}`, token: link.token, exp: link.exp } : null });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// Generate / regenerate a time-limited link for a job
app.post('/api/jobs/:id/link', (req, res) => {
  const ttl = Number((req.body || {}).ttlSeconds) || DEFAULT_TTL_SECONDS;
  const issued = issueLink(req.params.id, ttl);
  if (!issued) return res.status(404).json({ error: 'Job not found or already completed' });
  res.json(issued);
});

// Revoke the current link (e.g. vehicle moved out of bay)
app.post('/api/jobs/:id/revoke', (req, res) => {
  const job = jobs.find(j => j.id === req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  links.forEach(l => { if (l.jobId === job.id && l.status === 'active') l.status = 'revoked'; });
  job.activeLinkId = null;
  res.json({ ok: true });
});

// Complete a job card — closes the viewing window immediately
app.post('/api/jobs/:id/complete', (req, res) => {
  const job = jobs.find(j => j.id === req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  job.status = 'completed';
  links.forEach(l => { if (l.jobId === job.id && l.status === 'active') l.status = 'revoked'; });
  const center = centers.find(c => c.id === job.centerId);
  const bay = center.bays.find(b => b.id === job.bayId);
  bay.status = 'free';
  res.json({ ok: true, job });
});

// Validate a link token (used by watch page + customer portal)
app.get('/api/links/:token', (req, res) => {
  const v = verifyToken(decodeURIComponent(req.params.token));
  if (v.status === 'invalid') return res.status(404).json({ status: 'invalid' });
  res.json({
    status: v.status,
    reason: v.reason,
    exp: v.payload.exp,
    remainingSeconds: Math.max(0, v.payload.exp - nowSec()),
    job: v.job ? {
      id: v.job.id, centerName: v.job.centerName, bayName: v.job.bayName,
      camera: v.job.camera, vehicleType: v.job.vehicleType, plate: v.job.plate,
      model: v.job.model, service: v.job.service, customerName: v.job.customerName,
      status: v.job.status, etaMinutes: v.job.etaMinutes
    } : null
  });
});

// Customer portal: find my jobs + links by phone number
app.get('/api/my-jobs', (req, res) => {
  const phone = String(req.query.phone || '').trim();
  if (!phone) return res.status(400).json({ error: 'phone required' });
  const myJobs = jobs.filter(j => j.customerPhone === phone).map(j => {
    const link = links.find(l => l.id === j.activeLinkId);
    return {
      id: j.id, centerName: j.centerName, bayName: j.bayName,
      plate: j.plate, model: j.model, vehicleType: j.vehicleType,
      service: j.service, status: j.status, etaMinutes: j.etaMinutes,
      link: link ? linkState(link, j) : null
    };
  });
  res.json({ jobs: myJobs });
});

// Reset demo data to its seeded state (handy before re-running the demo)
app.post('/api/admin/reset', (req, res) => {
  jobs.length = 0;
  links.length = 0;
  jobSeq = 1000;
  centers.forEach(c => c.bays.forEach(b => { b.status = 'free'; b.currentJobId = null; }));
  seed();
  res.json({ ok: true, jobs: jobs.length });
});

/* ------------------------------------------------------------------ */

seed();
app.listen(PORT, () => {
  console.log(`Job Card CCTV demo running at http://localhost:${PORT}`);
  console.log(`  Owner portal:    http://localhost:${PORT}/owner.html`);
  console.log(`  Customer portal: http://localhost:${PORT}/customer.html`);
});
