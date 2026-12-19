import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useAuth } from './useAuth';
import { useToast } from './useToast';
import { fetchUnreadChatSummary, subscribeSseStream } from '../services/chat';
import type { ChatMessage, UnreadChatSummary } from '../types';

interface ChatUnreadContextValue {
  totalUnread: number;
  byBooking: Record<number, number>;
  refreshUnread: () => Promise<void>;
  setActiveBookingId: (bookingId: number | null) => void;
}

const DEFAULT_VALUE: ChatUnreadContextValue = {
  totalUnread: 0,
  byBooking: {},
  refreshUnread: async () => undefined,
  setActiveBookingId: () => undefined,
};

const ChatUnreadContext = createContext<ChatUnreadContextValue>(DEFAULT_VALUE);

export const ChatUnreadProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { session } = useAuth();
  const { toast } = useToast();
  const [summary, setSummary] = useState<UnreadChatSummary>({ total_unread: 0, by_booking: {} });
  const activeBookingIdRef = useRef<number | null>(null);
  const seenMsgIdsRef = useRef<Set<number>>(new Set());

  const role = session?.role;
  const userId = session?.user?.id;
  const isChatParticipant = role === 'customer' || role === 'worker';

  const refreshUnread = useCallback(async () => {
    if (!isChatParticipant || !userId) return;
    try {
      const next = await fetchUnreadChatSummary();
      setSummary(next);
    } catch {
      // ignore transient errors
    }
  }, [isChatParticipant, userId]);

  const setActiveBookingId = useCallback((bookingId: number | null) => {
    activeBookingIdRef.current = bookingId;
  }, []);

  useEffect(() => {
    if (!isChatParticipant || !userId) {
      return;
    }

    const controller = new AbortController();
    fetchUnreadChatSummary()
      .then((next) => {
        if (!controller.signal.aborted) setSummary(next);
      })
      .catch(() => undefined);

    subscribeSseStream(
      {
        buildEndpoint: () => '/bookings/chat/stream',
        onEvent: (eventName, payload) => {
          if (controller.signal.aborted) return;
          if (eventName === 'unread_update' && payload && typeof payload === 'object') {
            const p = payload as UnreadChatSummary;
            setSummary({
              total_unread: Number(p.total_unread || 0),
              by_booking: p.by_booking || {},
            });
          } else if (eventName === 'message_notification' && payload && typeof payload === 'object') {
            const p = payload as {
              booking_id?: number;
              title?: string;
              preview?: string;
              message?: ChatMessage;
              unread_summary?: UnreadChatSummary;
            };
            if (p.unread_summary) {
              setSummary({
                total_unread: Number(p.unread_summary.total_unread || 0),
                by_booking: p.unread_summary.by_booking || {},
              });
            }
            const msgId = p.message?.id;
            const isActiveOpen =
              p.booking_id != null &&
              activeBookingIdRef.current === Number(p.booking_id) &&
              typeof document !== 'undefined' &&
              document.visibilityState === 'visible';
            if (msgId && !seenMsgIdsRef.current.has(msgId)) {
              seenMsgIdsRef.current.add(msgId);
              if (!isActiveOpen && p.title) {
                toast(`${p.title}: ${p.preview || ''}`, 'info');
              }
            }
          }
        },
        onReconnect: () => {
          void refreshUnread();
        },
      },
      controller.signal
    );

    return () => {
      controller.abort();
    };
  }, [isChatParticipant, userId, refreshUnread, toast]);

  return React.createElement(
    ChatUnreadContext.Provider,
    {
      value: {
        totalUnread: isChatParticipant ? summary.total_unread : 0,
        byBooking: isChatParticipant ? summary.by_booking : {},
        refreshUnread,
        setActiveBookingId,
      },
    },
    children
  );
};

export function useChatUnread(): ChatUnreadContextValue {
  return useContext(ChatUnreadContext);
}
