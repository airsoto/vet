const CACHE='guess-who-v2';
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('message',e=>{if(e.data?.type==='CACHE_GAME')e.waitUntil((async()=>{const c=await caches.open(CACHE);await Promise.allSettled(e.data.urls.map(async url=>{const r=await fetch(url,{mode:new URL(url).origin===location.origin?'same-origin':'no-cors'});if(r.ok||r.type==='opaque')await c.put(url,r)}))})())});
self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;e.respondWith((async()=>{const c=await caches.open(CACHE);try{const r=await fetch(e.request);if(r.ok||r.type==='opaque')await c.put(e.request,r.clone());return r}catch(err){const r=await c.match(e.request);if(r)return r;throw err}})())});
