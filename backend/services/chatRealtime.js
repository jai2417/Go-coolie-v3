/**
 * In-process pub/sub hub for Server-Sent Events (SSE) booking chat streams
 * and per-user unread message / notification pushes.
 */

const bookingStreams = new Map(); // bookingId -> Set<ServerResponse>
const userStreams = new Map(); // "ROLE:userId" -> Set<ServerResponse>

function writeSseEvent(res, eventName, data, id = null) {
  if (res.writableEnded || res.destroyed) return false;
  try {
    if (id !== null && id !== undefined) {
      res.write(`id: ${id}\n`);
    }
    res.write(`event: ${eventName}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

export function initSseResponse(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }
  res.write(': connected\n\n');
}

export function addBookingStreamClient(bookingId, req, res) {
  const key = Number(bookingId);
  let set = bookingStreams.get(key);
  if (!set) {
    set = new Set();
    bookingStreams.set(key, set);
  }
  set.add(res);

  const heartbeat = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      clearInterval(heartbeat);
      return;
    }
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
    }
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    set.delete(res);
    if (set.size === 0) bookingStreams.delete(key);
  });
}

export function broadcastBookingEvent(bookingId, eventName, data, eventId = null) {
  const key = Number(bookingId);
  const set = bookingStreams.get(key);
  if (!set || set.size === 0) return;

  for (const res of [...set]) {
    const ok = writeSseEvent(res, eventName, data, eventId);
    if (!ok) {
      set.delete(res);
    }
  }
  if (set.size === 0) bookingStreams.delete(key);
}

export function addUserStreamClient(role, userId, req, res) {
  const key = `${String(role).toUpperCase()}:${Number(userId)}`;
  let set = userStreams.get(key);
  if (!set) {
    set = new Set();
    userStreams.set(key, set);
  }
  set.add(res);

  const heartbeat = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      clearInterval(heartbeat);
      return;
    }
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
    }
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    set.delete(res);
    if (set.size === 0) userStreams.delete(key);
  });
}

export function broadcastUserEvent(role, userId, eventName, data, eventId = null) {
  const key = `${String(role).toUpperCase()}:${Number(userId)}`;
  const set = userStreams.get(key);
  if (!set || set.size === 0) return;

  for (const res of [...set]) {
    const ok = writeSseEvent(res, eventName, data, eventId);
    if (!ok) {
      set.delete(res);
    }
  }
  if (set.size === 0) userStreams.delete(key);
}

export function sendSseEvent(res, eventName, data, eventId = null) {
  return writeSseEvent(res, eventName, data, eventId);
}
