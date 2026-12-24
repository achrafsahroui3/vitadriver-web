importScripts('https://www.gstatic.com/firebasejs/10.7.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.7.1/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: "AIzaSyA733nqWPcf7mMIrBoRrhdWZyYoVQt30JQ",
  authDomain: "mytestapp-4a7fa.firebaseapp.com",
  projectId: "mytestapp-4a7fa",
  storageBucket: "mytestapp-4a7fa.firebasestorage.app",
  messagingSenderId: "224528621061",
  appId: "1:224528621061:web:771a04bf846c205062066c"
});

const messaging = firebase.messaging();

// ✅ يستقبل الإشعار حتى لو التطبيق مغلق أو الهاتف مقفل
messaging.onBackgroundMessage(payload => {
  console.log('📦 إشعار في الخلفية:', payload);

  self.registration.showNotification(payload.notification?.title || '📦 طلب جديد!', {
    body: payload.notification?.body || 'يوجد طلب جديد بانتظارك',
    icon: '/icon.png',
    badge: '/icon.png',
    vibrate: [200, 100, 200, 100, 200],
    tag: 'new-order',
    requireInteraction: true, // ✅ الإشعار يبقى حتى يضغط عليه
    data: payload.data || {}
  });
});

// ✅ كي يضغط الموصل على الإشعار يفتح التطبيق
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(
    clients.openWindow('/driver.html')
  );
});