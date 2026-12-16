import { useCallback, useEffect, useState } from 'react';

export interface IncomingSharePayload {
  content: string;
  filename?: string;
  title?: string;
}

const SHARE_CACHE_NAME = 'mindleaf-share-target-v1';
const SHARE_PAYLOAD_KEY = '/__mindleaf_shared_payload__';
const PENDING_SESSION_KEY = 'mindleaf_pending_share_payload';

interface LaunchQueueFileHandle {
  getFile: () => Promise<File>;
}

interface LaunchParamsLike {
  files?: LaunchQueueFileHandle[];
}

interface WindowWithLaunchQueue extends Window {
  launchQueue?: {
    setConsumer: (consumer: (params: LaunchParamsLike) => void | Promise<void>) => void;
  };
}

function savePendingToSession(payload: IncomingSharePayload) {
  try {
    sessionStorage.setItem(PENDING_SESSION_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

function readPendingFromSession(): IncomingSharePayload | null {
  try {
    const raw = sessionStorage.getItem(PENDING_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as IncomingSharePayload;
    if (parsed && typeof parsed.content === 'string' && parsed.content.trim().length > 0) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function clearPendingFromSession() {
  try {
    sessionStorage.removeItem(PENDING_SESSION_KEY);
  } catch {
    // ignore
  }
}

export function useIncomingShare() {
  const [incomingShare, setIncomingShare] = useState<IncomingSharePayload | null>(() =>
    readPendingFromSession()
  );

  const acceptPayload = useCallback((payload: IncomingSharePayload) => {
    if (!payload.content.trim()) return;
    savePendingToSession(payload);
    setIncomingShare(payload);
  }, []);

  const clearIncomingShare = useCallback(() => {
    clearPendingFromSession();
    setIncomingShare(null);
  }, []);

  useEffect(() => {
    let active = true;

    const consumeFromCacheAndUrl = async () => {
      // 1. Check Service Worker Cache API populated by POST /share-target
      if (typeof caches !== 'undefined') {
        try {
          const cache = await caches.open(SHARE_CACHE_NAME);
          const match = await cache.match(SHARE_PAYLOAD_KEY);
          if (match) {
            const data = (await match.json()) as IncomingSharePayload;
            await cache.delete(SHARE_PAYLOAD_KEY);
            if (active && data?.content?.trim()) {
              acceptPayload({
                content: data.content,
                filename: data.filename || undefined,
                title: data.title || undefined,
              });
            }
          }
        } catch {
          // ignore cache read issues
        }
      }

      // 2. Check URL search params (?shared=1 cleanup or direct GET share ?text=...)
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        const sharedFlag = url.searchParams.get('shared');
        const textParam = url.searchParams.get('text');
        const titleParam = url.searchParams.get('title');

        if (textParam && textParam.trim().length > 0 && active) {
          acceptPayload({
            content: textParam,
            title: titleParam || undefined,
            filename: titleParam || undefined,
          });
        }

        if (sharedFlag || textParam || titleParam) {
          url.searchParams.delete('shared');
          url.searchParams.delete('text');
          url.searchParams.delete('title');
          url.searchParams.delete('url');
          window.history.replaceState({}, '', url.pathname + url.search + url.hash);
        }
      }
    };

    void consumeFromCacheAndUrl();

    // 3. Support PWA File Handling API (opening .opml / .md files directly on Android/Desktop)
    const win = window as WindowWithLaunchQueue;
    if (win.launchQueue && typeof win.launchQueue.setConsumer === 'function') {
      win.launchQueue.setConsumer(async (launchParams) => {
        const files = launchParams?.files;
        if (!files || files.length === 0) return;
        try {
          const file = await files[0].getFile();
          const content = await file.text();
          if (active && content.trim().length > 0) {
            acceptPayload({
              content,
              filename: file.name,
              title: file.name,
            });
          }
        } catch {
          // ignore file read error
        }
      });
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void consumeFromCacheAndUrl();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [acceptPayload]);

  return { incomingShare, clearIncomingShare };
}
