import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import bookingRoutes from '../routes/booking.routes.js';
import { signAppToken } from '../middleware/auth.js';
import { ensureSeedData } from '../services/seed.js';
import { pool, query } from '../config/db.js';

async function readSseUntil(response, predicate, timeoutMs = 4000) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  const events = [];

  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      const remaining = Math.max(50, deadline - Date.now());
      const chunkPromise = reader.read();
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('SSE read timeout')), remaining)
      );
      const { done, value } = await Promise.race([chunkPromise, timeoutPromise]);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let match = /\r?\n\r?\n/.exec(buffer);
      while (match) {
        const block = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        const lines = block.split(/\r?\n/);
        let event = 'message';
        const dataLines = [];
        for (const line of lines) {
          if (!line || line.startsWith(':')) continue;
          const idx = line.indexOf(':');
          const field = idx >= 0 ? line.slice(0, idx) : line;
          let val = idx >= 0 ? line.slice(idx + 1) : '';
          if (val.startsWith(' ')) val = val.slice(1);
          if (field === 'event') event = val;
          if (field === 'data') dataLines.push(val);
        }
        if (dataLines.length > 0) {
          const parsed = { event, data: JSON.parse(dataLines.join('\n')) };
          events.push(parsed);
          if (predicate(parsed, events)) {
            return events;
          }
        }
        match = /\r?\n\r?\n/.exec(buffer);
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return events;
}

test('Real-time chat enforces lifecycle, authorization, persistence, SSE push, and unread tracking', async () => {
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
  let cust1Id;
  let cust2Id;
  let workerId;
  let bookingId;

  const streamControllers = [];

  try {
    const c1 = await query(
      `INSERT INTO customers (full_name, email, phone, password_hash, default_address, latitude, longitude)
       VALUES (?, ?, ?, 'hash', 'Chat Cust Addr', 13.08, 80.21)`,
      ['Chat Cust 1', `chat_c1_${ts}@example.com`, `94000${String(ts).slice(-5)}`]
    );
    cust1Id = c1.insertId;

    const c2 = await query(
      `INSERT INTO customers (full_name, email, phone, password_hash, default_address, latitude, longitude)
       VALUES (?, ?, ?, 'hash', 'Other Addr', 13.05, 80.22)`,
      ['Chat Cust 2', `chat_c2_${ts}@example.com`, `95000${String(ts).slice(-5)}`]
    );
    cust2Id = c2.insertId;

    const w1 = await query(
      `INSERT INTO workers (full_name, email, phone, password_hash, primary_service_slug, latitude, longitude, is_available, verification_status)
       VALUES (?, ?, ?, 'hash', 'ac', 13.07, 80.22, 1, 'APPROVED')`,
      ['Chat Worker 1', `chat_w1_${ts}@example.com`, `96000${String(ts).slice(-5)}`]
    );
    workerId = w1.insertId;

    const bRes = await query(
      `INSERT INTO bookings (customer_id, worker_id, service_slug, status, problem_description, address_text, customer_lat, customer_lng, quoted_amount)
       VALUES (?, ?, 'ac', 'REQUESTED', 'Chat test job', 'Test Home', 13.085, 80.21, 500)`,
      [cust1Id, workerId]
    );
    bookingId = bRes.insertId;

    const cust1Token = signAppToken({ id: cust1Id, role: 'customer', email: `chat_c1_${ts}@example.com` });
    const cust2Token = signAppToken({ id: cust2Id, role: 'customer', email: `chat_c2_${ts}@example.com` });
    const workerToken = signAppToken({ id: workerId, role: 'worker', email: `chat_w1_${ts}@example.com` });

    // 1. REQUESTED booking rejects chat access
    const reqGet = await fetch(`${baseUrl}/bookings/${bookingId}/messages`, {
      headers: { Authorization: `Bearer ${cust1Token}` },
    });
    assert.equal(reqGet.status, 403);
    const reqGetErr = await reqGet.json();
    assert.equal(reqGetErr.code, 'CHAT_NOT_ENABLED_YET');

    const reqPost = await fetch(`${baseUrl}/bookings/${bookingId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1Token}` },
      body: JSON.stringify({ message_text: 'Too early' }),
    });
    assert.equal(reqPost.status, 403);

    // 2. Accept booking & test unrelated user denial
    await query('UPDATE bookings SET status = "ACCEPTED" WHERE id = ?', [bookingId]);

    const unauthGet = await fetch(`${baseUrl}/bookings/${bookingId}/messages`, {
      headers: { Authorization: `Bearer ${cust2Token}` },
    });
    assert.equal(unauthGet.status, 403);

    // 3. Connect Worker booking SSE stream & Worker user unread SSE stream
    const workerBookingCtrl = new AbortController();
    const workerUserCtrl = new AbortController();
    const custBookingCtrl = new AbortController();
    streamControllers.push(workerBookingCtrl, workerUserCtrl, custBookingCtrl);

    const workerBookingRes = await fetch(`${baseUrl}/bookings/${bookingId}/messages/stream`, {
      headers: { Authorization: `Bearer ${workerToken}`, Accept: 'text/event-stream' },
      signal: workerBookingCtrl.signal,
    });
    assert.equal(workerBookingRes.status, 200);

    const workerUserRes = await fetch(`${baseUrl}/bookings/chat/stream`, {
      headers: { Authorization: `Bearer ${workerToken}`, Accept: 'text/event-stream' },
      signal: workerUserCtrl.signal,
    });
    assert.equal(workerUserRes.status, 200);

    const custBookingRes = await fetch(`${baseUrl}/bookings/${bookingId}/messages/stream`, {
      headers: { Authorization: `Bearer ${cust1Token}`, Accept: 'text/event-stream' },
      signal: custBookingCtrl.signal,
    });
    assert.equal(custBookingRes.status, 200);

    const workerMsgPromise = readSseUntil(
      workerBookingRes,
      (ev) => ev.event === 'message' && ev.data?.message?.message_text === 'Hello from customer'
    );
    const workerNotifPromise = readSseUntil(
      workerUserRes,
      (ev) => ev.event === 'message_notification' && Number(ev.data?.booking_id) === bookingId
    );

    // 4. Customer sends message -> Worker receives via SSE immediately + unread count increments
    const send1 = await fetch(`${baseUrl}/bookings/${bookingId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1Token}` },
      body: JSON.stringify({ message_text: 'Hello from customer' }),
    });
    assert.equal(send1.status, 201);
    const send1Data = await send1.json();
    assert.equal(send1Data.message.sender_role, 'CUSTOMER');
    assert.equal(send1Data.message.receiver_role, 'WORKER');
    assert.equal(send1Data.message.receiver_id, workerId);
    assert.equal(Number(send1Data.message.is_read), 0);

    const [workerStreamEvents, workerNotifEvents] = await Promise.all([
      workerMsgPromise,
      workerNotifPromise,
    ]);
    assert.ok(workerStreamEvents.some((e) => e.event === 'message'));
    const notifEv = workerNotifEvents.find((e) => e.event === 'message_notification');
    assert.equal(notifEv.data.unread_summary.total_unread, 1);
    assert.equal(notifEv.data.unread_summary.by_booking[bookingId], 1);

    // 5. Worker marks messages read -> Customer receives messages_read SSE & unread drops to 0
    const custReadPromise = readSseUntil(
      custBookingRes,
      (ev) => ev.event === 'messages_read' && ev.data?.reader_role === 'WORKER'
    );
    const readRes = await fetch(`${baseUrl}/bookings/${bookingId}/messages/read`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    assert.equal(readRes.status, 200);
    const readJson = await readRes.json();
    assert.equal(readJson.updated, 1);

    const custReadEvents = await custReadPromise;
    assert.ok(custReadEvents.some((e) => e.event === 'messages_read'));

    const unreadAfterRead = await fetch(`${baseUrl}/bookings/chat/unread`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    const unreadJson = await unreadAfterRead.json();
    assert.equal(unreadJson.total_unread, 0);

    // 6. Worker sends reply on ACTIVE booking + afterId catch-up works cleanly
    await query('UPDATE bookings SET status = "ACTIVE" WHERE id = ?', [bookingId]);
    const send2 = await fetch(`${baseUrl}/bookings/${bookingId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${workerToken}` },
      body: JSON.stringify({ message_text: 'On my way now!' }),
    });
    assert.equal(send2.status, 201);
    const send2Data = await send2.json();

    const catchup = await fetch(
      `${baseUrl}/bookings/${bookingId}/messages?afterId=${send1Data.message.id}`,
      { headers: { Authorization: `Bearer ${cust1Token}` } }
    );
    assert.equal(catchup.status, 200);
    const catchupData = await catchup.json();
    assert.equal(catchupData.messages.length, 1);
    assert.equal(catchupData.messages[0].id, send2Data.message.id);

    // 7. COMPLETED & CANCELLED_BY_WORKER preserve read-only history & reject writes
    await query('UPDATE bookings SET status = "COMPLETED" WHERE id = ?', [bookingId]);
    const histRes = await fetch(`${baseUrl}/bookings/${bookingId}/messages`, {
      headers: { Authorization: `Bearer ${cust1Token}` },
    });
    assert.equal(histRes.status, 200);
    const histData = await histRes.json();
    assert.equal(histData.read_only, true);
    assert.equal(histData.can_send, false);
    assert.equal(histData.messages.length, 2);

    const lockedPost = await fetch(`${baseUrl}/bookings/${bookingId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1Token}` },
      body: JSON.stringify({ message_text: 'After completion' }),
    });
    assert.equal(lockedPost.status, 400);
    const lockedJson = await lockedPost.json();
    assert.equal(lockedJson.code, 'CHAT_READ_ONLY');

    await query('UPDATE bookings SET status = "CANCELLED_BY_WORKER" WHERE id = ?', [bookingId]);
    const cancelledHist = await fetch(`${baseUrl}/bookings/${bookingId}/messages`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    assert.equal(cancelledHist.status, 200);
    const cancelledData = await cancelledHist.json();
    assert.equal(cancelledData.read_only, true);
    assert.equal(cancelledData.messages.length, 2);
  } finally {
    for (const c of streamControllers) c.abort();
    if (bookingId) {
      await query('DELETE FROM notifications WHERE booking_id = ?', [bookingId]).catch(() => {});
      await query('DELETE FROM messages WHERE booking_id = ?', [bookingId]).catch(() => {});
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
