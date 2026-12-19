import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, CheckCheck, Lock, RefreshCw, Send, Wifi, WifiOff } from 'lucide-react';
import {
  fetchBookingMessages,
  markBookingMessagesRead,
  sendBookingMessage,
  subscribeSseStream,
  type StreamConnectionState,
} from '../services/chat';
import type { BookingStatus, ChatMessage } from '../types';
import { useToast } from '../hooks/useToast';
import { useChatUnread } from '../hooks/useChatUnread';

interface ChatPanelProps {
  bookingId: number;
  currentRole: 'CUSTOMER' | 'WORKER';
  peerName: string;
  bookingStatus?: BookingStatus;
}

function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  if (incoming.length === 0) return existing;
  const byId = new Map<number, ChatMessage>();
  for (const m of existing) {
    byId.set(m.id, m);
  }
  for (const m of incoming) {
    const prev = byId.get(m.id);
    byId.set(m.id, prev ? { ...prev, ...m } : m);
  }
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

export const ChatPanel: React.FC<ChatPanelProps> = ({
  bookingId,
  currentRole,
  peerName,
  bookingStatus,
}) => {
  const { toast } = useToast();
  const { setActiveBookingId, refreshUnread } = useChatUnread();

  const [msgState, setMsgState] = useState<{ bookingId: number; items: ChatMessage[] }>({
    bookingId,
    items: [],
  });
  const [loadedBookingId, setLoadedBookingId] = useState<number | null>(null);
  const [errorState, setErrorState] = useState<{ bookingId: number; message: string } | null>(null);
  const [serverCapabilities, setServerCapabilities] = useState<{
    bookingId: number;
    canSend: boolean;
    readOnly: boolean;
  } | null>(null);
  const [connectionState, setConnectionState] = useState<StreamConnectionState>('connecting');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const lastIdRef = useRef<number>(0);
  const markingReadRef = useRef(false);

  const messages = useMemo(
    () => (msgState.bookingId === bookingId ? msgState.items : []),
    [msgState, bookingId]
  );
  const loading = loadedBookingId !== bookingId;
  const error = errorState && errorState.bookingId === bookingId ? errorState.message : null;

  const propReadOnly =
    bookingStatus === 'COMPLETED' ||
    bookingStatus === 'CANCELLED_BY_CUSTOMER' ||
    bookingStatus === 'CANCELLED_BY_WORKER';
  const propActive = bookingStatus === 'ACCEPTED' || bookingStatus === 'ACTIVE';
  const serverCap =
    serverCapabilities && serverCapabilities.bookingId === bookingId ? serverCapabilities : null;
  const readOnly = propReadOnly || (serverCap ? serverCap.readOnly : false);
  const canSend = !readOnly && (serverCap ? serverCap.canSend : propActive || !bookingStatus);

  useEffect(() => {
    lastIdRef.current = messages.length > 0 ? messages[messages.length - 1].id : 0;
  }, [messages]);

  const markAsReadIfNeeded = useCallback(
    (list: ChatMessage[]) => {
      if (markingReadRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const hasUnreadFromPeer = list.some(
        (m) => m.sender_role !== currentRole && !m.is_read
      );
      if (!hasUnreadFromPeer) return;
      markingReadRef.current = true;
      markBookingMessagesRead(bookingId)
        .then((res) => {
          setMsgState((prev) =>
            prev.bookingId !== bookingId
              ? prev
              : {
                  bookingId,
                  items: prev.items.map((m) =>
                    m.sender_role !== currentRole && !m.is_read
                      ? { ...m, is_read: 1, read_at: res.read_at }
                      : m
                  ),
                }
          );
          void refreshUnread();
        })
        .catch(() => undefined)
        .finally(() => {
          markingReadRef.current = false;
        });
    },
    [bookingId, currentRole, refreshUnread]
  );

  const fetchIncremental = useCallback(
    (afterId?: number, abortedSignal?: AbortSignal) => {
      fetchBookingMessages(bookingId, afterId)
        .then((res) => {
          if (abortedSignal?.aborted) return;
          setErrorState((prev) => (prev?.bookingId === bookingId ? null : prev));
          setServerCapabilities({
            bookingId,
            canSend: res.can_send,
            readOnly: res.read_only,
          });
          setMsgState((prev) => {
            const base = prev.bookingId === bookingId ? prev.items : [];
            const next = afterId ? mergeMessages(base, res.messages) : res.messages;
            markAsReadIfNeeded(next);
            return { bookingId, items: next };
          });
        })
        .catch((err) => {
          if (abortedSignal?.aborted) return;
          setErrorState({
            bookingId,
            message: err instanceof Error ? err.message : 'Unable to load conversation',
          });
        })
        .finally(() => {
          if (!abortedSignal?.aborted) {
            setLoadedBookingId(bookingId);
          }
        });
    },
    [bookingId, markAsReadIfNeeded]
  );

  useEffect(() => {
    setActiveBookingId(bookingId);
    lastIdRef.current = 0;

    const controller = new AbortController();
    fetchIncremental(undefined, controller.signal);

    subscribeSseStream(
      {
        buildEndpoint: () =>
          lastIdRef.current > 0
            ? `/bookings/${bookingId}/messages/stream?afterId=${lastIdRef.current}`
            : `/bookings/${bookingId}/messages/stream`,
        onStatusChange: (st) => {
          setConnectionState(st);
        },
        onReconnect: () => {
          fetchIncremental(lastIdRef.current > 0 ? lastIdRef.current : undefined, controller.signal);
        },
        onEvent: (eventName, payload) => {
          if (controller.signal.aborted || !payload || typeof payload !== 'object') return;
          if (eventName === 'ready') {
            const p = payload as { can_send?: boolean; read_only?: boolean };
            if (typeof p.can_send === 'boolean' && typeof p.read_only === 'boolean') {
              setServerCapabilities({
                bookingId,
                canSend: p.can_send,
                readOnly: p.read_only,
              });
            }
          } else if (eventName === 'message') {
            const p = payload as { message?: ChatMessage };
            if (p.message) {
              setMsgState((prev) => {
                const base = prev.bookingId === bookingId ? prev.items : [];
                const next = mergeMessages(base, [p.message!]);
                if (p.message!.sender_role !== currentRole) {
                  markAsReadIfNeeded(next);
                }
                return { bookingId, items: next };
              });
            }
          } else if (eventName === 'messages_read') {
            const p = payload as { reader_role?: string; read_at?: string };
            if (p.reader_role && p.reader_role !== currentRole) {
              setMsgState((prev) =>
                prev.bookingId !== bookingId
                  ? prev
                  : {
                      bookingId,
                      items: prev.items.map((m) =>
                        m.sender_role === currentRole && !m.is_read
                          ? { ...m, is_read: 1, read_at: p.read_at || new Date().toISOString() }
                          : m
                      ),
                    }
              );
            }
          } else if (eventName === 'booking_status') {
            const p = payload as { status?: BookingStatus };
            if (p.status) {
              const activeChat = p.status === 'ACCEPTED' || p.status === 'ACTIVE';
              setServerCapabilities({
                bookingId,
                canSend: activeChat,
                readOnly: !activeChat && p.status !== 'REQUESTED',
              });
            }
          }
        },
      },
      controller.signal
    );

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        setMsgState((prev) => {
          if (prev.bookingId === bookingId) {
            markAsReadIfNeeded(prev.items);
          }
          return prev;
        });
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);

    return () => {
      setActiveBookingId(null);
      controller.abort();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [bookingId, currentRole, fetchIncremental, markAsReadIfNeeded, setActiveBookingId]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, loading]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending || !canSend) return;
    setSending(true);
    setErrorState(null);
    try {
      const res = await sendBookingMessage(bookingId, trimmed);
      setServerCapabilities({
        bookingId,
        canSend: res.can_send,
        readOnly: res.read_only,
      });
      setMsgState((prev) => {
        const base = prev.bookingId === bookingId ? prev.items : [];
        return {
          bookingId,
          items: mergeMessages(base, res.message ? [res.message] : res.messages),
        };
      });
      setText('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send message';
      setErrorState({ bookingId, message: msg });
      toast(msg, 'error');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="gc-card p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
        <div className="text-xs font-bold uppercase tracking-wider text-mid truncate">
          Chat with {peerName}
        </div>
        {readOnly ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-mid bg-parchment px-2 py-0.5 rounded-full border border-border shrink-0">
            <Lock className="w-3 h-3" /> Read-only
          </span>
        ) : connectionState === 'connected' ? (
          <span className="inline-flex items-center gap-1.5 text-[11px] text-sage-d font-semibold shrink-0">
            <span className="w-2 h-2 rounded-full bg-sage animate-pulse" />
            <Wifi className="w-3 h-3" /> Live
          </span>
        ) : connectionState === 'offline' ? (
          <span className="inline-flex items-center gap-1 text-[11px] text-terra font-semibold shrink-0">
            <WifiOff className="w-3 h-3" /> Offline
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-[11px] text-gold-dark font-semibold shrink-0">
            <RefreshCw className="w-3 h-3 animate-spin" /> Reconnecting...
          </span>
        )}
      </div>

      {error && (
        <div className="flex items-center justify-between gap-2 text-xs text-terra bg-terra/10 border border-terra/30 rounded-lg px-3 py-2">
          <span className="inline-flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={() => fetchIncremental(lastIdRef.current > 0 ? lastIdRef.current : undefined)}
            className="text-[11px] font-bold underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      <div
        ref={listRef}
        className="max-h-72 min-h-[160px] overflow-y-auto space-y-2.5 pr-1 scroll-smooth"
      >
        {loading ? (
          <div className="text-center text-xs text-mid py-10">Loading conversation...</div>
        ) : messages.length === 0 ? (
          <div className="text-center text-xs text-muted py-10">
            No messages yet. Say hello to coordinate service details.
          </div>
        ) : (
          messages.map((m) => {
            const isMine = m.sender_role === currentRole;
            const isRead = Boolean(m.is_read);
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[82%] px-3.5 py-2 rounded-lg text-sm break-words whitespace-pre-wrap ${
                    isMine
                      ? 'bg-gold text-white rounded-br-none'
                      : 'bg-parchment text-charcoal border border-border rounded-bl-none'
                  }`}
                >
                  {m.message_text}
                </div>
                <div className="flex items-center gap-1 text-[10px] text-muted mt-0.5 px-1">
                  <span>
                    {new Date(m.created_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                  {isMine && (
                    <span
                      className={`inline-flex items-center gap-0.5 font-medium ${
                        isRead ? 'text-sage-d' : 'text-muted'
                      }`}
                      title={isRead ? 'Read' : 'Delivered'}
                    >
                      {isRead ? (
                        <>
                          <CheckCheck className="w-3 h-3" /> Read
                        </>
                      ) : (
                        <>
                          <Check className="w-3 h-3" /> Sent
                        </>
                      )}
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {readOnly ? (
        <div className="text-xs text-mid bg-parchment border border-border rounded-lg px-3 py-2.5 flex items-center gap-2">
          <Lock className="w-3.5 h-3.5 shrink-0 text-gold-dark" />
          <span>
            This booking is closed. Previous messages remain preserved here as read-only history.
          </span>
        </div>
      ) : (
        <form onSubmit={handleSend} className="flex gap-2">
          <input
            className="gc-input py-2.5 text-sm"
            placeholder={`Message ${peerName}...`}
            value={text}
            maxLength={2000}
            disabled={!canSend}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            type="submit"
            disabled={sending || !text.trim() || !canSend}
            aria-label="Send message"
            className="gc-btn-gold px-4 py-2.5 flex items-center gap-1.5 shrink-0 disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      )}
    </div>
  );
};
