import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import { formatDialPhone } from '../utils/helpers.js';
import bookingRoutes, { sanitizeBookingForViewer } from '../routes/booking.routes.js';
import { signAppToken } from '../middleware/auth.js';
import { ensureSeedData } from '../services/seed.js';
import { pool, query } from '../config/db.js';

test('formatDialPhone normalizes numbers without duplicating country codes', () => {
  assert.equal(formatDialPhone('9876543210', '+91'), '+919876543210');
  assert.equal(formatDialPhone('+919876543210', '+91'), '+919876543210');
  assert.equal(formatDialPhone('919876543210', '+91'), '+919876543210');
  assert.equal(formatDialPhone('09876543210', '+91'), '+919876543210');
  assert.equal(formatDialPhone('+91 98765-43210', '+91'), '+919876543210');
  assert.equal(formatDialPhone('+447700900123', '+91'), '+447700900123');
  assert.equal(formatDialPhone('7700900123', '+44'), '+447700900123');
  assert.equal(formatDialPhone(null, '+91'), null);
  assert.equal(formatDialPhone('', '+91'), null);
  assert.equal(formatDialPhone('12345', '+91'), null);
  assert.equal(formatDialPhone('0000000000', '+91'), null);
});

test('sanitizeBookingForViewer hides peer phones before acceptance and after cancellation', () => {
  const base = {
    id: 50,
    status: 'REQUESTED',
    arrival_code: '4321',
    customer_phone: '9876543210',
    customer_phone_country_code: '+91',
    worker_phone: '9123456789',
    worker_phone_country_code: '+91',
  };

  const wReq = sanitizeBookingForViewer(base, 'worker');
  assert.equal(wReq.customer_phone, null);
  assert.equal(wReq.customer_phone_country_code, null);
  assert.equal(wReq.arrival_code, null);

  const cReq = sanitizeBookingForViewer(base, 'customer');
  assert.equal(cReq.worker_phone, null);
  assert.equal(cReq.worker_phone_country_code, null);

  const accepted = { ...base, status: 'ACCEPTED' };
  const wAcc = sanitizeBookingForViewer(accepted, 'worker');
  assert.equal(wAcc.customer_phone, '9876543210');
  assert.equal(wAcc.arrival_code, null);

  const cAcc = sanitizeBookingForViewer(accepted, 'customer');
  assert.equal(cAcc.worker_phone, '9123456789');

  const cancelled = { ...base, status: 'CANCELLED_BY_WORKER' };
  assert.equal(sanitizeBookingForViewer(cancelled, 'customer').worker_phone, null);
  assert.equal(sanitizeBookingForViewer(cancelled, 'worker').customer_phone, null);
});

test('Booking phone exposure enforces authorization and lifecycle via live Express routes', async () => {
  await ensureSeedData();

  const app = express();
  app.use(express.json());
  app.use('/api/bookings', bookingRoutes);
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({ error: err.message, code: err.code || 'ERROR' });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  const ts = Date.now();
  const tail = String(ts).slice(-5);
  const custPhone = `97100${tail}`;
  const wrkPhone = `98200${tail}`;

  let cust1Id;
  let cust2Id;
  let workerId;
  let bookingId;

  try {
    const c1 = await query(
      `INSERT INTO customers (full_name, email, phone, phone_country_code, password_hash, default_address, latitude, longitude)
       VALUES (?, ?, ?, '+91', 'hash', 'Call Cust Addr', 13.08, 80.21)`,
      ['Call Cust 1', `call_c1_${ts}@example.com`, custPhone]
    );
    cust1Id = c1.insertId;

    const c2 = await query(
      `INSERT INTO customers (full_name, email, phone, phone_country_code, password_hash, default_address, latitude, longitude)
       VALUES (?, ?, ?, '+91', 'hash', 'Unrelated Addr', 13.05, 80.22)`,
      ['Call Cust 2', `call_c2_${ts}@example.com`, `96300${tail}`]
    );
    cust2Id = c2.insertId;

    const w1 = await query(
      `INSERT INTO workers (full_name, email, phone, phone_country_code, password_hash, primary_service_slug, latitude, longitude, is_available, verification_status)
       VALUES (?, ?, ?, '+91', 'hash', 'ac', 13.07, 80.22, 1, 'APPROVED')`,
      ['Call Worker 1', `call_w1_${ts}@example.com`, wrkPhone]
    );
    workerId = w1.insertId;

    const bRes = await query(
      `INSERT INTO bookings (customer_id, worker_id, service_slug, status, problem_description, address_text, customer_lat, customer_lng, quoted_amount)
       VALUES (?, ?, 'ac', 'REQUESTED', 'Call check', 'Test Home', 13.085, 80.21, 500)`,
      [cust1Id, workerId]
    );
    bookingId = bRes.insertId;

    const cust1Token = signAppToken({ id: cust1Id, role: 'customer', email: `call_c1_${ts}@example.com` });
    const cust2Token = signAppToken({ id: cust2Id, role: 'customer', email: `call_c2_${ts}@example.com` });
    const workerToken = signAppToken({ id: workerId, role: 'worker', email: `call_w1_${ts}@example.com` });

    // 1. REQUESTED direct booking does not leak peer phone numbers
    const custReqRes = await fetch(`${baseUrl}/bookings/${bookingId}`, {
      headers: { Authorization: `Bearer ${cust1Token}` },
    });
    assert.equal(custReqRes.status, 200);
    const custReqData = await custReqRes.json();
    assert.equal(custReqData.booking.worker_phone, null);

    const wrkReqRes = await fetch(`${baseUrl}/bookings/${bookingId}`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    assert.equal(wrkReqRes.status, 200);
    const wrkReqData = await wrkReqRes.json();
    assert.equal(wrkReqData.booking.customer_phone, null);

    // 2. ACCEPTED booking shares peer phone strictly with booking owner & assigned worker
    await query('UPDATE bookings SET status = "ACCEPTED" WHERE id = ?', [bookingId]);

    const custAccRes = await fetch(`${baseUrl}/bookings/${bookingId}`, {
      headers: { Authorization: `Bearer ${cust1Token}` },
    });
    const custAccData = await custAccRes.json();
    assert.equal(custAccData.booking.worker_phone, wrkPhone);
    assert.equal(custAccData.booking.worker_phone_country_code, '+91');

    const wrkAccRes = await fetch(`${baseUrl}/bookings/${bookingId}`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    const wrkAccData = await wrkAccRes.json();
    assert.equal(wrkAccData.booking.customer_phone, custPhone);
    assert.equal(wrkAccData.booking.customer_phone_country_code, '+91');

    // 3. Unrelated customer gets 403 and never receives phone numbers
    const unauthRes = await fetch(`${baseUrl}/bookings/${bookingId}`, {
      headers: { Authorization: `Bearer ${cust2Token}` },
    });
    assert.equal(unauthRes.status, 403);
  } finally {
    if (bookingId) await query('DELETE FROM bookings WHERE id = ?', [bookingId]).catch(() => {});
    if (workerId) await query('DELETE FROM workers WHERE id = ?', [workerId]).catch(() => {});
    if (cust1Id) await query('DELETE FROM customers WHERE id = ?', [cust1Id]).catch(() => {});
    if (cust2Id) await query('DELETE FROM customers WHERE id = ?', [cust2Id]).catch(() => {});
    await new Promise((resolve) => server.close(resolve));
  }
});

test.after(async () => {
  await pool.end();
});
