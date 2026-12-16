const SHARE_CACHE_NAME = 'mindleaf-share-target-v1';
const SHARE_PAYLOAD_KEY = '/__mindleaf_shared_payload__';

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const title = String(formData.get('title') || '');
          const text = String(formData.get('text') || '');
          const sharedUrl = String(formData.get('url') || '');
          const fileEntry = formData.get('sharedFile');

          let content = '';
          let filename = '';

          if (fileEntry && typeof fileEntry === 'object' && 'text' in fileEntry) {
            content = await fileEntry.text();
            filename = typeof fileEntry.name === 'string' ? fileEntry.name : '';
          }

          if (!content.trim() && text.trim()) {
            content = text;
          } else if (!content.trim() && sharedUrl.trim()) {
            content = sharedUrl;
          }

          if (!filename && title.trim()) {
            filename = title.trim();
          }

          const cache = await caches.open(SHARE_CACHE_NAME);
          await cache.put(
            SHARE_PAYLOAD_KEY,
            new Response(
              JSON.stringify({
                content,
                filename,
                title,
                receivedAt: Date.now(),
              }),
              {
                headers: { 'Content-Type': 'application/json; charset=utf-8' },
              }
            )
          );
        } catch (err) {
          console.error('MindLeaf share-target SW error:', err);
        }

        const redirectUrl = new URL('./?shared=1', event.request.url);
        return Response.redirect(redirectUrl.href, 303);
      })()
    );
  }
});
