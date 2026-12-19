import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import {
  geocodeAddress,
  getRoadRoute,
  reverseGeocode,
  validateCoordPair,
} from '../services/location.js';
import bookingRoutes, { buildTrackingSnapshot } from '../routes/booking.routes.js';
import workerRoutes from '../routes/worker.routes.js';
import customerRoutes from '../routes/customer.routes.js';
import { signAppToken } from '../middleware/auth.js';
import { ensureSeedData } from '../services/seed.js';
import { pool, query } from '../config/db.js';

test('validateCoordPair validates range and rejects invalid inputs', () => {
  assert.deepEqual(validateCoordPair(13.0827123, 80.2707456), {
    lat: 13.082712,
    lng: 80.270746,
  });
  assert.throws(() => validateCoordPair(null, 80.2), /INVALID_COORDINATES|Valid latitude/);
  assert.throws(() => validateCoordPair(91, 80.2), /Valid latitude/);
  assert.throws(() => validateCoordPair(13.0, 181), /Valid latitude/);
  assert.throws(() => validateCoordPair('', ''), /Valid latitude/);
});

test('getRoadRoute converts GeoJSON to [lat, lng] and never falls back to straight lines on errors', async () => {
  const okRes = await getRoadRoute({
    fromLat: 13.085,
    fromLng: 80.2101,
    toLat: 13.0604,
    toLng: 80.2496,
    fetchFn: async () => ({
      ok: true,
      json: async () => ({
        code: 'Ok',
        routes: [
          {
            distance: 5420,
            duration: 910,
            geometry: {
              type: 'LineString',
              coordinates: [
                [80.2101, 13.085],
                [80.23, 13.072],
                [80.2496, 13.0604],
              ],
            },
          },
        ],
      }),
    }),
  });
  assert.equal(okRes.available, true);
  assert.equal(okRes.arrived, false);
  assert.equal(okRes.distance_meters, 5420);
  assert.equal(okRes.distance_km, 5.42);
  assert.equal(okRes.eta_minutes, 15);
  assert.deepEqual(okRes.geometry, [
    [13.085, 80.2101],
    [13.072, 80.23],
    [13.0604, 80.2496],
  ]);

  const noRouteRes = await getRoadRoute({
    fromLat: 13.0851,
    fromLng: 80.2102,
    toLat: 13.0605,
    toLng: 80.2497,
    fetchFn: async () => ({
      ok: true,
      json: async () => ({ code: 'NoRoute', routes: [] }),
    }),
  });
  assert.equal(noRouteRes.available, false);
  assert.equal(noRouteRes.reason, 'NO_ROUTE');
  assert.equal(noRouteRes.geometry, undefined);

  const downRes = await getRoadRoute({
    fromLat: 13.0852,
    fromLng: 80.2103,
    toLat: 13.0606,
    toLng: 80.2498,
    fetchFn: async () => {
      throw new Error('ECONNRESET');
    },
  });
  assert.equal(downRes.available, false);
  assert.equal(downRes.reason, 'ROUTING_UNAVAILABLE');
  assert.equal(downRes.geometry, undefined);

  const arrivedRes = await getRoadRoute({
    fromLat: 13.085,
    fromLng: 80.2101,
    toLat: 13.08505,
    toLng: 80.21015,
    fetchFn: async () => {
      throw new Error('Should not be called when arrived');
    },
  });
  assert.equal(arrivedRes.available, true);
  assert.equal(arrivedRes.arrived, true);
});

test('reverseGeocode and geocodeAddress format responses and handle upstream errors safely', async () => {
  const revOk = await reverseGeocode(13.08511, 80.21022, {
    fetchFn: async () => ({
      ok: true,
      json: async () => ({
        display_name: 'Anna Nagar West, Chennai, Tamil Nadu',
        address: { road: '2nd Avenue', suburb: 'Anna Nagar West', city: 'Chennai', state: 'Tamil Nadu' },
      }),
    }),
  });
  assert.equal(revOk.unavailable, false);
  assert.ok(revOk.address?.includes('Anna Nagar West'));
  assert.ok(revOk.address?.includes('Chennai'));

  const revFail = await reverseGeocode(13.08533, 80.21044, {
    fetchFn: async () => {
      throw new Error('timeout');
    },
  });
  assert.equal(revFail.unavailable, true);
  assert.ok(revFail.fallback_label.includes('13.08533'));

  const searchRes = await geocodeAddress('T Nagar Chennai', {
    fetchFn: async () => ({
      ok: true,
      json: async () => [
        {
          lat: '13.0418',
          lon: '80.2341',
          display_name: 'T. Nagar, Chennai, Tamil Nadu',
          type: 'suburb',
          address: { suburb: 'T. Nagar', city: 'Chennai', state: 'Tamil Nadu' },
        },
      ],
    }),
  });
  assert.equal(searchRes.unavailable, false);
  assert.equal(searchRes.results.length, 1);
  assert.equal(searchRes.results[0].lat, 13.0418);
  assert.equal(searchRes.results[0].lng, 80.2341);
});

test('buildTrackingSnapshot enforces lifecycle and staleness rules', () => {
  const nowIso = new Date().toISOString();
  const staleIso = new Date(Date.now() - 180_000).toISOString();

  for (const status of ['REQUESTED', 'COMPLETED', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_WORKER']) {
    const snap = buildTrackingSnapshot({
      status,
      worker_lat: 13.08,
      worker_lng: 80.21,
      worker_location_updated_at: nowIso,
    });
    assert.equal(snap.worker_lat, null);
    assert.equal(snap.worker_lng, null);
    assert.equal(snap.tracking.active, false);
  }

  const liveSnap = buildTrackingSnapshot({
    status: 'ACCEPTED',
    tracking_lat: 13.081,
    tracking_lng: 80.211,
    tracking_updated_at: nowIso,
  });
  assert.equal(liveSnap.worker_lat, 13.081);
  assert.equal(liveSnap.worker_lng, 80.211);
  assert.equal(liveSnap.tracking.active, true);
  assert.equal(liveSnap.tracking.is_stale, false);

  const staleSnap = buildTrackingSnapshot({
    status: 'ACTIVE',
    tracking_lat: 13.082,
    tracking_lng: 80.212,
    tracking_updated_at: staleIso,
  });
  assert.equal(staleSnap.tracking.active, true);
  assert.equal(staleSnap.tracking.is_stale, true);
});

test('End-to-end DB tracking access control and lifecycle synchronization', async () => {
  await ensureSeedData();

  const app = express();
  app.use(express.json());
  app.use('/api/customers', customerRoutes);
  app.use('/api/workers', workerRoutes);
  app.use('/api/bookings', bookingRoutes);
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({ error: err.message, code: err.code || 'ERROR' });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  const ts = Date.now();
  let cust1Id;
  let cust2Id;
  let workerId;
  let bookingId;

  try {
    const c1 = await query(
      `INSERT INTO customers (full_name, email, phone, password_hash, default_address, latitude, longitude)
       VALUES (?, ?, ?, 'hash', 'Old Addr', 13.08, 80.21)`,
      ['Track Cust 1', `track_c1_${ts}@example.com`, `91000${String(ts).slice(-5)}`]
    );
    cust1Id = c1.insertId;

    const c2 = await query(
      `INSERT INTO customers (full_name, email, phone, password_hash, default_address, latitude, longitude)
       VALUES (?, ?, ?, 'hash', 'Other Addr', 13.05, 80.22)`,
      ['Track Cust 2', `track_c2_${ts}@example.com`, `92000${String(ts).slice(-5)}`]
    );
    cust2Id = c2.insertId;

    const w1 = await query(
      `INSERT INTO workers (full_name, email, phone, password_hash, primary_service_slug, latitude, longitude, is_available, verification_status)
       VALUES (?, ?, ?, 'hash', 'ac', 13.070, 80.220, 1, 'APPROVED')`,
      ['Track Worker 1', `track_w1_${ts}@example.com`, `93000${String(ts).slice(-5)}`]
    );
    workerId = w1.insertId;

    const bRes = await query(
      `INSERT INTO bookings (customer_id, worker_id, service_slug, status, problem_description, address_text, customer_lat, customer_lng, quoted_amount)
       VALUES (?, ?, 'ac', 'REQUESTED', 'AC service check', 'Office Dest', 13.0604, 80.2496, 450)`,
      [cust1Id, workerId]
    );
    bookingId = bRes.insertId;

    const cust1Token = signAppToken({ id: cust1Id, role: 'customer', email: `track_c1_${ts}@example.com` });
    const cust2Token = signAppToken({ id: cust2Id, role: 'customer', email: `track_c2_${ts}@example.com` });
    const workerToken = signAppToken({ id: workerId, role: 'worker', email: `track_w1_${ts}@example.com` });

    // 1. Customer updates profile location with address + coordinates
    const profResp = await fetch(`${baseUrl}/customers/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1Token}` },
      body: JSON.stringify({
        full_name: 'Track Cust 1',
        phone: `91000${String(ts).slice(-5)}`,
        default_address: 'Guindy Industrial Estate, Chennai',
        latitude: 13.0067,
        longitude: 80.2206,
      }),
    });
    assert.equal(profResp.status, 200);
    const profData = await profResp.json();
    assert.equal(Number(profData.customer.latitude), 13.0067);
    assert.equal(Number(profData.customer.longitude), 80.2206);

    // 2. REQUESTED booking hides worker coordinates
    const reqTrackResp = await fetch(`${baseUrl}/bookings/${bookingId}/tracking`, {
      headers: { Authorization: `Bearer ${cust1Token}` },
    });
    assert.equal(reqTrackResp.status, 200);
    const reqTrackData = await reqTrackResp.json();
    assert.equal(reqTrackData.tracking.active, false);
    assert.equal(reqTrackData.tracking.worker_lat, null);

    // 3. Unrelated customer gets 403
    const forbidResp = await fetch(`${baseUrl}/bookings/${bookingId}/tracking`, {
      headers: { Authorization: `Bearer ${cust2Token}` },
    });
    assert.equal(forbidResp.status, 403);

    // 4. Transition to ACCEPTED & update worker GPS -> live coordinates appear
    await query('UPDATE bookings SET status = "ACCEPTED" WHERE id = ?', [bookingId]);
    const locResp = await fetch(`${baseUrl}/workers/location`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${workerToken}` },
      body: JSON.stringify({ latitude: 13.0655, longitude: 80.2412 }),
    });
    assert.equal(locResp.status, 200);
    const locData = await locResp.json();
    assert.equal(locData.active_bookings_updated, 1);

    const accTrackResp = await fetch(`${baseUrl}/bookings/${bookingId}/tracking`, {
      headers: { Authorization: `Bearer ${cust1Token}` },
    });
    assert.equal(accTrackResp.status, 200);
    const accTrackData = await accTrackResp.json();
    assert.equal(accTrackData.tracking.active, true);
    assert.equal(accTrackData.tracking.worker_lat, 13.0655);
    assert.equal(accTrackData.tracking.worker_lng, 80.2412);
    assert.equal(accTrackData.tracking.is_stale, false);

    // 5. COMPLETED stops tracking
    await query('UPDATE bookings SET status = "COMPLETED" WHERE id = ?', [bookingId]);
    await query('UPDATE booking_tracking SET is_active = 0 WHERE booking_id = ?', [bookingId]);

    const doneTrackResp = await fetch(`${baseUrl}/bookings/${bookingId}/tracking`, {
      headers: { Authorization: `Bearer ${cust1Token}` },
    });
    assert.equal(doneTrackResp.status, 200);
    const doneTrackData = await doneTrackResp.json();
    assert.equal(doneTrackData.tracking.active, false);
    assert.equal(doneTrackData.tracking.worker_lat, null);
  } finally {
    if (bookingId) {
      await query('DELETE FROM booking_tracking WHERE booking_id = ?', [bookingId]).catch(() => {});
      await query('DELETE FROM bookings WHERE id = ?', [bookingId]).catch(() => {});
    }
    if (workerId) await query('DELETE FROM workers WHERE id = ?', [workerId]).catch(() => {});
    if (cust1Id) await query('DELETE FROM customers WHERE id = ?', [cust1Id]).catch(() => {});
    if (cust2Id) await query('DELETE FROM customers WHERE id = ?', [cust2Id]).catch(() => {});
    await new Promise((resolve) => server.close(resolve));
  }
});

test.after(async () => {
  await pool.end();
});
