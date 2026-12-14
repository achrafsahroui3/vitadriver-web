// pwa.js — تسجيل الـ Service Worker + نافذة "ثبّت التطبيق" (iPhone و Android)
(function(){
  const ua=navigator.userAgent.toLowerCase();
  const isIos=/iphone|ipad|ipod/.test(ua)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  const standalone=window.matchMedia('(display-mode: standalone)').matches||window.navigator.standalone===true;
  const inApp=/fban|fbav|instagram|tiktok|snapchat|line\//.test(ua);   // متصفح داخل تطبيق آخر
  const native=window.Capacitor&&Capacitor.isNativePlatform&&Capacitor.isNativePlatform();

  if('serviceWorker' in navigator&&location.protocol!=='file:'&&!native)
    window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(e=>console.log('SW:',e.message)));
  if(standalone||native) return;                                         // مثبّت أصلاً

  const KEY='vpwa_hide', hidden=()=>Date.now()-(+localStorage.getItem(KEY)||0)<7*864e5;
  function show(inner){
    if(document.getElementById('vpwa')||hidden()) return;
    const st=document.createElement('style');
    st.textContent='#vpwa{position:fixed;left:14px;right:14px;bottom:96px;max-width:452px;margin:0 auto;z-index:900;background:#0c1f19;color:#fff;border-radius:24px;padding:16px 18px;font-family:Cairo,sans-serif;box-shadow:0 14px 34px rgba(0,0,0,.35);text-align:center;direction:rtl}#vpwa b{color:#c9f31d}#vpwa p{font-size:13px;font-weight:600;line-height:1.8;margin:6px 0}#vpwa .x{position:absolute;top:6px;left:12px;background:none;border:none;color:#9fb8ae;font-size:20px;cursor:pointer}#vpwa .go{margin-top:8px;border:none;border-radius:16px;padding:11px 22px;font-weight:900;font-family:inherit;font-size:14px;cursor:pointer;background:linear-gradient(135deg,#00a862,#00d98a);color:#fff}';
    document.head.appendChild(st);
    const d=document.createElement('div'); d.id='vpwa';
    d.innerHTML='<button class="x" aria-label="إغلاق">&times;</button>'+inner;
    d.querySelector('.x').onclick=()=>{localStorage.setItem(KEY,Date.now());d.remove();};
    const go=d.querySelector('.go'); if(go) go.onclick=async()=>{const e=window.__vpwa; if(e){e.prompt(); await e.userChoice; d.remove();}};
    document.body.appendChild(d);
  }
  if(isIos){
    window.addEventListener('load',()=>setTimeout(()=>show(inApp
      ?'<p>📲 <b>افتح الرابط في Safari</b> لتثبيت التطبيق</p><p>اضغط ⋯ ثم «فتح في المتصفح»</p>'
      :'<p>📲 <b>ثبّت التطبيق على جهازك</b></p><p>اضغط زر المشاركة <b>⎙</b> بالأسفل<br>ثم اختر <b>«إضافة إلى الشاشة الرئيسية ➕»</b></p>'),2500));
  }else{
    window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();window.__vpwa=e;setTimeout(()=>show('<p>📲 <b>ثبّت التطبيق</b> للوصول السريع</p><button class="go">تثبيت</button>'),2000);});
  }
})();