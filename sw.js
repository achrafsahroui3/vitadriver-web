// sw.js — يجعل الموقع تطبيقاً قابلاً للتثبيت + يعمل بدون إنترنت للصفحات المفتوحة سابقاً
const CACHE='vd-v1';
self.addEventListener('install',e=>{
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll(['./','index.html','manifest.json','icon-192.png'])).catch(()=>{}));
  self.skipWaiting();
});
self.addEventListener('activate',e=>{
  e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
// الشبكة أولاً (دائماً أحدث نسخة)، والكاش عند انقطاع الإنترنت
self.addEventListener('fetch',e=>{
  const r=e.request;
  if(r.method!=='GET'||new URL(r.url).origin!==location.origin) return;
  e.respondWith(fetch(r).then(res=>{
    if(res&&res.status===200){const copy=res.clone();caches.open(CACHE).then(c=>c.put(r,copy)).catch(()=>{});}
    return res;
  }).catch(()=>caches.match(r).then(m=>m||caches.match('index.html'))));
});
// جاهز لإشعارات Push مستقبلاً (FCM / Web Push)
self.addEventListener('push',e=>{
  let d={};try{d=e.data?e.data.json():{};}catch(_){}
  d=d.data||d;
  e.waitUntil(self.registration.showNotification(d.title||'ViteDriver',{body:d.body||'',icon:'icon-192.png',badge:'icon-192.png',dir:'rtl',lang:'ar',vibrate:[200,100,200],tag:d.orderId||'vd',data:{url:d.url||'driver.html'}}));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  const url=e.notification.data?.url||'driver.html';
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>{for(const c of l){if('focus' in c) return c.focus();} return clients.openWindow(url);}));
});