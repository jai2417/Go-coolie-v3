import { API_BASE, apiRequest, getStoredToken } from './api';
import type { BookingStatus, ChatMessage, UnreadChatSummary } from '../types';

export type StreamConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface MessagesResponse {
  messages: ChatMessage[];
  booking_status: BookingStatus;
  can_send: boolean;
  read_only: boolean;
}

export async function fetchBookingMessages(
  bookingId: number,
  afterId?: number
): Promise<MessagesResponse> {
  const qs = afterId && afterId > 0 ? `?afterId=${afterId}` : '';
  return apiRequest<MessagesResponse>(`/bookings/${bookingId}/messages${qs}`);
}

export async function sendBookingMessage(
  bookingId: number,
  messageText: string
): Promise<{
  message: ChatMessage;
  messages: ChatMessage[];
  booking_status: BookingStatus;
  can_send: boolean;
  read_only: boolean;
}> {
  return apiRequest(`/bookings/${bookingId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ message_text: messageText }),
  });
}

export async function markBookingMessagesRead(
  bookingId: number
): Promise<{ ok: boolean; updated: number; read_at: string }> {
  return apiRequest(`/bookings/${bookingId}/messages/read`, {
    method: 'POST',
  });
}

export async function fetchUnreadChatSummary(): Promise<UnreadChatSummary> {
  return apiRequest<UnreadChatSummary>('/bookings/chat/unread');
}

function parseSseBlock(block: string): { event: string; data: unknown } | null {
  const lines = block.split(/\r?\n/);
  let eventName = 'message';
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith(':')) continue;
    const sep = line.indexOf(':');
    const field = sep >= 0 ? line.slice(0, sep) : line;
    let value = sep >= 0 ? line.slice(sep + 1) : '';
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') {
      eventName = value;
    } else if (field === 'data') {
      dataLines.push(value);
    }
  }

  if (dataLines.length === 0) return null;
  const raw = dataLines.join('\n');
  try {
    return { event: eventName, data: JSON.parse(raw) };
  } catch {
    return { event: eventName, data: raw };
  }
}

export interface SubscribeSseOptions {
  buildEndpoint: () => string;
  onEvent: (eventName: string, data: unknown) => void;
  onStatusChange?: (status: StreamConnectionState) => void;
  onReconnect?: () => void;
}

/**
 * Connects to a Bearer-authenticated SSE endpoint over fetch(), handles frame chunking,
 * auto-reconnects with exponential backoff, and stops cleanly on AbortSignal.
 */
export function subscribeSseStream(
  options: SubscribeSseOptions,
  signal: AbortSignal
): void {
  let attempt = 0;
  let hadConnectedOnce = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let activeFetchController: AbortController | null = null;

  const setStatus = (st: StreamConnectionState) => {
    if (!signal.aborted) {
      options.onStatusChange?.(st);
    }
  };

  const clearTimer = () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const scheduleReconnect = () => {
    if (signal.aborted) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setStatus('offline');
      return;
    }
    setStatus(hadConnectedOnce ? 'reconnecting' : 'connecting');
    const delayMs = Math.min(8000, 1000 * Math.pow(2, Math.min(attempt, 3)));
    attempt += 1;
    clearTimer();
    reconnectTimer = setTimeout(() => {
      void connect();
    }, delayMs);
  };

  const connect = async () => {
    if (signal.aborted) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setStatus('offline');
      return;
    }

    const token = getStoredToken();
    if (!token) {
      scheduleReconnect();
      return;
    }

    activeFetchController?.abort();
    const controller = new AbortController();
    activeFetchController = controller;

    const onParentAbort = () => controller.abort();
    signal.addEventListener('abort', onParentAbort, { once: true });

    try {
      setStatus(hadConnectedOnce ? 'reconnecting' : 'connecting');
      const res = await fetch(`${API_BASE}${options.buildEndpoint()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'text/event-stream',
          'Cache-Control': 'no-cache',
        },
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        if (res.status === 401 || res.status === 403) {
          setStatus('offline');
          return;
        }
        throw new Error(`Stream HTTP ${res.status}`);
      }

      const isReconnect = hadConnectedOnce;
      hadConnectedOnce = true;
      attempt = 0;
      setStatus('connected');
      if (isReconnect) {
        options.onReconnect?.();
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (!signal.aborted && !controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundaryMatch = /\r?\n\r?\n/.exec(buffer);
        while (boundaryMatch) {
          const splitIdx = boundaryMatch.index;
          const sepLen = boundaryMatch[0].length;
          const rawBlock = buffer.slice(0, splitIdx);
          buffer = buffer.slice(splitIdx + sepLen);
          const parsed = parseSseBlock(rawBlock);
          if (parsed) {
            options.onEvent(parsed.event, parsed.data);
          }
          boundaryMatch = /\r?\n\r?\n/.exec(buffer);
        }
      }
    } catch {
      // Connection aborted or dropped; handled below
    } finally {
      signal.removeEventListener('abort', onParentAbort);
      if (!signal.aborted) {
        scheduleReconnect();
      }
    }
  };

  const handleOnline = () => {
    if (signal.aborted) return;
    clearTimer();
    attempt = 0;
    void connect();
  };
  const handleOffline = () => {
    clearTimer();
    activeFetchController?.abort();
    setStatus('offline');
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  signal.addEventListener(
    'abort',
    () => {
      clearTimer();
      activeFetchController?.abort();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    },
    { once: true }
  );

  void connect();
}
