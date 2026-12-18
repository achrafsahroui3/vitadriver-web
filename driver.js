// ============================================================
// ViteDriver — driver.js (متوافق مع driver.html / driver.css الجديدين)
// ============================================================
const firebaseConfig={
  apiKey:"AIzaSyA733nqWPcf7mMIrBoRrhdWZyYoVQt30JQ",
  authDomain:"mytestapp-4a7fa.firebaseapp.com",
  projectId:"mytestapp-4a7fa",
  storageBucket:"mytestapp-4a7fa.firebasestorage.app",
  messagingSenderId:"224528621061",
  appId:"1:224528621061:web:771a04bf846c205062066c"
};
if(!firebase.apps.length) firebase.initializeApp(firebaseConfig);
const auth=firebase.auth(), db=firebase.firestore();

const MAX_DEBT=200000, DEBT_PER=5, REWARD=150, EXPIRY_MIN=5, HIST_DAYS=2, NEG_TIMEOUT=2*60*1000;
const VAPID_KEY='BAPJDK05QdV1m0Ph12azpe2qSFj3jq7j0ZbyorD8UB1S-qHuTAIyLEWhgIYDCFO4RKQa0Idivanw8E1z7LdVPIs';
const ADHKAR=["✨ صلِّ على محمد ﷺ","🤲 سبحان الله والحمد لله","🌙 أستغفر الله العظيم","💫 لا حول ولا قوة إلا بالله","🕌 اللهم صلِّ على نبينا محمد","🌟 الحمد لله الذي بنعمته تتم الصالحات","🤲 اللهم اجعل يومنا خيراً"];

// ── Helpers ──
const $=id=>document.getElementById(id);
const setText=(id,v)=>{const e=$(id); if(e) e.innerText=v;};
const setHtml=(id,h)=>{const e=$(id); if(e) e.innerHTML=h;};
const show=id=>$(id)?.classList.add('show');
const hide=id=>$(id)?.classList.remove('show');
const fmt=n=>(n||0).toLocaleString('ar-DZ');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const feeOf=o=>o.proposedFee||o.deliveryFee||0;

// ── State ──
let currentUser=null,userData=null,currentActiveOrder=null,currentOrderData=null;
let watchId=null,online=true,notificationsEnabled=true,firstSnapshot=true;
let unsubOrders=null,unsubUser=null,unsubActive=null,unsubMine=null,unsubEarnings=null,unsubHistory=null;
let negOrderId=null,driverNegTimer=null,fcmReady=false,lastLocSave=0;

// ── GPS (نحفظ موقع الموصل في Firestore مرة كل دقيقة ليعرف النظام الأقرب) ──
function startLocationTracking(){
  VGeo.watch(pos=>{
    setText('gpsT',`نشط (±${Math.round(pos.coords.accuracy)}م)`);
    if(currentUser&&Date.now()-lastLocSave>60000){
      lastLocSave=Date.now();
      db.collection('users').doc(currentUser.uid).update({
        location:new firebase.firestore.GeoPoint(pos.coords.latitude,pos.coords.longitude),
        lastLocationUpdate:firebase.firestore.FieldValue.serverTimestamp()
      }).catch(()=>{});
    }
  },(t,m)=>{ setText('gpsT',m); if(t==='err') toast(m,'e'); });
}
function stopLocationTracking(){ VGeo.stop(); }

// ── Online/Offline ──
function toggleOnline(){
  online=!online;
  setText('st',online?'متصل 🟢':'أوفلاين 🔴');
  $('gpsI')?.classList.toggle('gps-on',online);
  toast(online?'متاح لاستقبال الطلبات':'تم الإيقاف',online?'s':'e');
  if(!currentUser) return;
  db.collection('users').doc(currentUser.uid).update({isOnline:online,lastSeen:firebase.firestore.FieldValue.serverTimestamp()}).catch(()=>{});
  if(online){ startLocationTracking(); if(!currentActiveOrder) startRealtimeOrders(); }
  else{ stopLocationTracking(); if(unsubOrders){unsubOrders();unsubOrders=null;} setHtml('orders','<p class="empty">أنت أوفلاين</p>'); }
}

// ── الديون (5 دج/طلبية، الحد 200,000) ──
function getDebt(){ return parseInt(userData?.debt ?? localStorage.getItem('driverDebt') ?? 0)||0; }
async function addDebt(n){
  if(!currentUser) return;
  await db.collection('users').doc(currentUser.uid).update({debt:firebase.firestore.FieldValue.increment(n)}).catch(()=>{});
}
function updateDebtUI(d){
  setText('debtAmount',fmt(d));
  $('debtCard')?.classList.toggle('debt-blocked',d>=MAX_DEBT);
  if(d>=MAX_DEBT) $('blockedOverlay')?.classList.add('show');
}

// ── الأذكار ──
function updateDua(){
  setText('duaText',ADHKAR[new Date().getDate()%ADHKAR.length]);
  setText('duaDate',new Date().toLocaleDateString('ar-DZ',{weekday:'short',day:'numeric'}));
}
function hideDuaBar(){ $('duaBar')?.style.setProperty('display','none'); localStorage.setItem('duaBarHidden','true'); }

// ── Toast / Sound ──
function toast(msg,type=''){
  const el=$('toast'); if(!el) return;
  setText('toastMsg',msg);
  el.className='toast '+type+' show';
  clearTimeout(toast._t); toast._t=setTimeout(()=>el.classList.remove('show'),3000);
}
function playSound(){
  try{ const a=$('notifSound'); if(a){a.currentTime=0;a.play().catch(()=>{});} if(navigator.vibrate) navigator.vibrate([200,100,200]); }catch(e){}
}

// ── FCM (إشعارات Push حتى والتطبيق مغلق) ──
// ask=true  → يطلب الإذن من المستخدم (عند ضغط زر)
// ask=false → يسجل التوكن فقط إذا كان الإذن ممنوحاً من قبل
// تطبيق الأندرويد (Capacitor): نستعمل plugin الإشعارات الأصلي بدل إشعارات المتصفح
const IS_NATIVE=!!(window.Capacitor&&Capacitor.isNativePlatform&&Capacitor.isNativePlatform());
let nativeReady=false;
async function initNativePush(ask){
  const PN=window.Capacitor?.Plugins?.PushNotifications;
  if(!PN){ if(ask) toast('plugin الإشعارات غير مثبّت في التطبيق','e'); return; }
  try{
    let p=await PN.checkPermissions();
    if(p.receive!=='granted'){
      p=await PN.requestPermissions();                    // نافذة النظام (أندرويد 13+)
      if(p.receive!=='granted'){ if(ask) toast('الإشعارات مرفوضة — فعّلها من إعدادات الهاتف ← التطبيقات','e'); return; }
    }
    if(!nativeReady){
      nativeReady=true;
      PN.addListener('registration',t=>{
        if(currentUser) db.collection('users').doc(currentUser.uid).update({fcmTokenApp:t.value}).catch(()=>{});
      });
      PN.addListener('registrationError',e=>console.log('Push:',JSON.stringify(e)));
      // التطبيق مفتوح: الطلبات الجديدة يلتقطها Firestore، هنا فقط الأنواع الأخرى
      PN.addListener('pushNotificationReceived',n=>{ const d=n.data||{}; if(d.type==='new_order') return; playSound(); toast(n.title||d.title||'إشعار جديد','s'); });
    }
    try{ await PN.createChannel({id:'orders',name:'الطلبات',description:'طلبات التوصيل الجديدة',importance:5,visibility:1,vibration:true}); }catch(e){}
    await PN.register();
    if(ask) toast('تم تفعيل إشعارات الطلبات 🔔','s');
  }catch(e){ console.log('NativePush:',e.message); if(ask) toast('تعذر تفعيل الإشعارات: '+e.message,'e'); }
}

async function initFCM(ask){
  if(IS_NATIVE) return initNativePush(ask);
  try{
    if(!('Notification' in window)||!('serviceWorker' in navigator)||typeof firebase.messaging!=='function'){
      if(ask) toast('هذا المتصفح لا يدعم الإشعارات (على iPhone أضف التطبيق للشاشة الرئيسية أولاً)','e');
      return;
    }
    if(!firebase.messaging.isSupported||!firebase.messaging.isSupported()){
      if(ask) toast('هذا المتصفح لا يدعم الإشعارات','e');
      return;
    }
    if(Notification.permission==='denied'){ if(ask) toast('الإشعارات محظورة — فعّلها من إعدادات المتصفح','e'); return; }
    if(Notification.permission!=='granted'){
      if(!ask) return;                                   // نطلب الإذن فقط بعد ضغطة من المستخدم
      if((await Notification.requestPermission())!=='granted') return;
    }
    // نفس ملف الـ Service Worker الذي يسجله pwa.js (ملف واحد فقط)
    const reg=await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;
    const msg=firebase.messaging();
    const token=await msg.getToken({vapidKey:VAPID_KEY,serviceWorkerRegistration:reg});
    if(token&&currentUser) await db.collection('users').doc(currentUser.uid).update({fcmToken:token}).catch(()=>{});
    if(!fcmReady){
      fcmReady=true;
      // التطبيق مفتوح: الطلبات الجديدة يلتقطها Firestore، هنا فقط الأنواع الأخرى
      msg.onMessage(p=>{ const d=p.data||{}; if(d.type==='new_order') return; playSound(); toast(d.title||'إشعار جديد','s'); });
    }
    if(ask) toast('تم تفعيل إشعارات الطلبات 🔔','s');
  }catch(e){ console.log('FCM:',e.message); if(ask) toast('تعذر تفعيل الإشعارات: '+e.message,'e'); }
}

// ── Auth ──
auth.onAuthStateChanged(async user=>{
  if(!user){ cleanupAll(); stopLocationTracking(); window.location.href='index.html'; return; }
  currentUser=user;
  if(unsubUser) unsubUser();
  unsubUser=db.collection('users').doc(user.uid).onSnapshot(doc=>{
    if(!doc.exists) return;
    userData=doc.data();
    localStorage.setItem('driverDebt',(userData.debt||0).toString());
    updateDebtUI(userData.debt||0);
    if(userData.rating){
      setText('driverRating',userData.rating.toFixed(1));
      setText('accRating',userData.rating.toFixed(1)+' ⭐');
      updateFame(userData.rating);
    }
    setText('accName',userData.name||'--');
    setText('accPhone',userData.phone||'--');
    setText('accVehicle',userData.vehicleType||'--');
  });
  const today=new Date().toLocaleDateString();
  if(localStorage.getItem('logDate')!==today){ localStorage.setItem('logDate',today); localStorage.setItem('dailyLogCount','0'); }
  const c=localStorage.getItem('dailyLogCount')||'0';
  setText('tDel',c); setText('headerLog',c);
  updateDua();
  if(localStorage.getItem('duaBarHidden')) $('duaBar')?.style.setProperty('display','none');
  db.collection('users').doc(user.uid).update({isOnline:true,lastSeen:firebase.firestore.FieldValue.serverTimestamp()}).catch(()=>{});
  startLocationTracking(); startMyOrderListener(); startRealtimeOrders(); startEarnings();
  initFCM(false);   // إذا الإذن ممنوح من قبل: نسجل/نجدد توكن الإشعارات
  setTimeout(()=>VPerm.open(()=>{startLocationTracking();initFCM(false);},{notif:true}),900);
});

function updateFame(r){
  const s=$('fameStars'); if(!s) return;
  if(r>=4.8){ setText('fameLevel','أسطوري 🏆'); s.innerHTML='⭐⭐⭐⭐⭐'; }
  else if(r>=4.5){ setText('fameLevel','عالي 🔥'); s.innerHTML='⭐⭐⭐⭐⭐'; }
  else if(r>=4.0){ setText('fameLevel','جيد ✨'); s.innerHTML='⭐⭐⭐⭐'; }
  else{ setText('fameLevel','عادي 👍'); s.innerHTML='⭐⭐⭐'; }
}

// ── الطلبات المتاحة ──
function startRealtimeOrders(){
  if(unsubOrders) unsubOrders();
  if(!online) return;
  firstSnapshot=true;
  unsubOrders=db.collection('orders').where('status','==','pending').where('driverId','==',null)
  .onSnapshot(snap=>{
    if(currentActiveOrder) return;
    const fiveAgo=Date.now()-EXPIRY_MIN*60000, orders=[];
    snap.forEach(doc=>{ const o=doc.data(); if((o.createdAtMs||0)>=fiveAgo) orders.push({id:doc.id,...o}); });
    orders.sort((a,b)=>(b.createdAtMs||0)-(a.createdAtMs||0));
    renderOrders(orders);
    if(!firstSnapshot){
      snap.docChanges().forEach(ch=>{
        if(ch.type==='added'&&notificationsEnabled){
          const o=ch.doc.data();
          if((o.createdAtMs||0)>=fiveAgo){ playSound(); showPush('📦 طلب جديد!',`${o.product} - ${o.address}`); }
        }
      });
    }
    firstSnapshot=false;
  },err=>{ console.error(err); setTimeout(startRealtimeOrders,3000); });
}

function renderOrders(orders){
  const blocked=getDebt()>=MAX_DEBT, now=Date.now();
  let h='';
  orders.forEach(o=>{
    const phone=(o.customerPhone||o.phone||'').toString().trim()||'غير متاح';
    const ageMin=Math.floor((now-(o.createdAtMs||now))/60000);
    const ageText=ageMin<1?'جديد 🆕':`منذ ${ageMin}د`;
    const hasNote=o.notes?.trim();
    const negCount=o.negotiation?.history?.length||0;
    h+=`<div class="order ${blocked?'disabled':''}" onclick="showOrderDetails('${o.id}')">
      <div class="order-h">
        <div><b style="font-size:15px">📦 ${esc(o.product||'--')}</b>
          <div class="order-dist"><i class="fas fa-clock"></i> ${ageText} ${negCount?`<span class="neg-badge">💬 ${negCount} عرض</span>`:''}</div></div>
        ${hasNote?'<i class="fas fa-sticky-note" style="color:var(--w)"></i>':''}
      </div>
      ${(o.merchantId||o.merchantName)?`<div class="order-info"><i class="fas fa-store"></i> استلام من: <b>${esc(o.merchantName||"متجر")}</b></div>`:`<div class="order-info"><i class="fas fa-bag-shopping"></i> اشترِ الطلب من أي متجر</div>`}
      <div class="order-info"><i class="fas fa-phone"></i> ${esc(phone)}</div>
      <div class="order-info"><i class="fas fa-location-dot"></i> ${esc(o.address||'--')}</div>
      ${hasNote?`<div class="order-note"><i class="fas fa-info-circle"></i> ${esc(o.notes)}</div>`:''}
      <div class="fee-box">
        <div class="fee-row"><span>رسوم التوصيل</span><span class="fee-val">${fmt(feeOf(o))} دج</span></div>
        <div class="fee-btns">
          <button class="btn-accept" onclick="event.stopPropagation();takeOrder('${o.id}')">قبول السعر</button>
          <button class="btn-neg" onclick="event.stopPropagation();openNegModal('${o.id}')">تفاوض</button>
        </div>
      </div>
      <div class="slide"><div class="slide-t ${blocked?'blocked':''}" id="t-${o.id}">
        <div class="slide-p" id="p-${o.id}"></div><div class="slide-h ${blocked?'blocked':''}" id="h-${o.id}">»</div></div></div>
    </div>`;
  });
  setHtml('orders',h||'<p class="empty">لا توجد طلبات جديدة</p>');
  if(!blocked) orders.forEach(o=>initSlide(`t-${o.id}`,`h-${o.id}`,`p-${o.id}`,o.id));
}

// ── قبول الطلب (Transaction) ──
async function takeOrder(orderId){
  if(getDebt()>=MAX_DEBT||currentActiveOrder) return;
  try{
    const ref=db.collection('orders').doc(orderId);
    await db.runTransaction(async tx=>{
      const s=await tx.get(ref);
      if(!s.exists) throw new Error('taken');
      const o=s.data();
      if(o.status!=='pending'||o.driverId) throw new Error('taken');
      const fee=feeOf(o);
      tx.update(ref,{
        status:'accepted',driverId:currentUser.uid,
        driverName:userData?.name||'موصل',driverPhone:userData?.phone||'',
        deliveryFee:fee,total:(o.itemsPrice||0)+fee,
        'negotiation.status':'accepted',
        acceptedAt:firebase.firestore.FieldValue.serverTimestamp()
      });
    });
    closeOrderModal(); toast('تم قبول الطلب!','s');
  }catch(e){ toast(e.message==='taken'?'تم أخذ الطلب من موصل آخر':e.message,'e'); }
}

// ── مستمع الطلب النشط ──
function startMyOrderListener(){
  if(unsubMine) unsubMine();
  unsubMine=db.collection('orders').where('driverId','==',currentUser.uid).where('status','in',['accepted','picked'])
  .onSnapshot(snap=>{
    if(snap.empty||currentActiveOrder) return;
    const d=snap.docs[0];
    currentActiveOrder=d.id; currentOrderData={id:d.id,...d.data()};
    if(unsubOrders){ unsubOrders(); unsubOrders=null; }
    setHtml('orders',''); startActiveListener(d.id); openCodeModal(); playSound();
  },err=>console.error('mine:',err));
}
function startActiveListener(id){
  if(unsubActive) unsubActive();
  unsubActive=db.collection('orders').doc(id).onSnapshot(doc=>{
    if(!doc.exists||currentActiveOrder!==id) return;
    const o=doc.data(); currentOrderData={id,...o};
    if(o.status==='cancelled'){ toast('الزبون ألغى الطلب','e'); resetActive(); return; }
    if(o.status==='delivered'){ resetActive(); return; }
    fillCodeModal();
  });
}
function resetActive(){
  hide('codeModal'); currentActiveOrder=null; currentOrderData=null;
  if(unsubActive){ unsubActive(); unsubActive=null; }
  if(currentUser&&online) startRealtimeOrders();
}

// ── التفاوض ──
function openNegModal(orderId){
  if(getDebt()>=MAX_DEBT||currentActiveOrder) return;
  negOrderId=orderId;
  const inp=$('driverCounterInput'); if(inp) inp.value='';
  setHtml('negHistoryDiv',''); setText('negOrderFee','...'); show('negModal');
  db.collection('orders').doc(orderId).get().then(doc=>{
    if(!doc.exists) return;
    const o=doc.data();
    setText('negOrderFee',fmt(feeOf(o))+' دج');
    renderNegHistory(o.negotiation?.history||[]);
  });
}
function closeNegModal(){ hide('negModal'); negOrderId=null; }
function renderNegHistory(history){
  const WHO={customer:'الزبون 🧑',driver:'موصل 🛵',merchant:'التاجر 🏪'};
  setHtml('negHistoryDiv',history.map(i=>{
    const t=i.at?new Date(i.at).toLocaleTimeString('ar-DZ',{hour:'2-digit',minute:'2-digit'}):'';
    return `<div class="neg-item"><span style="color:var(--gray)">${WHO[i.by]||esc(i.by)}</span>
      <span style="font-weight:700">${fmt(i.price)} دج <small style="color:var(--gray)">${t}</small></span></div>`;
  }).join(''));
}
async function sendDriverCounter(){
  const price=parseInt($('driverCounterInput')?.value);
  if(!price||price<50) return toast('أدخل سعراً صحيحاً','e');
  if(!negOrderId) return;
  const id=negOrderId;
  try{
    const ref=db.collection('orders').doc(id), doc=await ref.get();
    if(!doc.exists) return;
    const o=doc.data();
    if(o.status!=='pending'||o.driverId) return toast('الطلب غير متاح','e');
    const history=[...(o.negotiation?.history||[]),{by:'driver',price,at:Date.now(),driverId:currentUser.uid}];
    await ref.update({
      proposedFee:price,'negotiation.history':history,
      'negotiation.lastProposedBy':'driver','negotiation.lastProposedAt':Date.now(),'negotiation.status':'open',
      driverPendingId:currentUser.uid,driverPendingName:userData?.name||'موصل'
    });
    toast('تم إرسال عرضك — بانتظار رد الزبون','s');
    closeNegModal(); startDriverNegTimer(id);
  }catch(e){ toast(e.message,'e'); }
}
function startDriverNegTimer(orderId){
  clearTimeout(driverNegTimer);
  driverNegTimer=setTimeout(async()=>{
    try{
      const ref=db.collection('orders').doc(orderId), doc=await ref.get();
      if(!doc.exists) return;
      const o=doc.data();
      if(o.status==='pending'&&o.driverPendingId===currentUser.uid&&o.negotiation?.lastProposedBy==='driver'){
        toast('انتهى الوقت — لم يرد الزبون','e');
        await ref.update({proposedFee:o.deliveryFee,driverPendingId:null,driverPendingName:null,'negotiation.lastProposedBy':'timeout'});
      }
    }catch(e){ console.error(e); }
  },NEG_TIMEOUT);
}

// ── تفاصيل قبل القبول ──
function showOrderDetails(orderId){
  if(getDebt()>=MAX_DEBT||currentActiveOrder) return;
  db.collection('orders').doc(orderId).get().then(doc=>{
    if(!doc.exists) return;
    const o=doc.data();
    setText('modalProduct',(o.product||'').trim()||'--');
    setText('modalAddress',(o.address||'').trim()||'--');
    setText('modalPhone',(o.customerPhone||o.phone||'').toString().trim()||'غير متاح');
    setText('modalFrom',(o.merchantId||o.merchantName)?((o.merchantName||'متجر')+(o.pickupAddress?' — '+o.pickupAddress:'')):'اشترِ الطلب من أي متجر (طلب زبون)');
    setText('modalFee',fmt(feeOf(o))+' دج');
    const n=$('modalNote');
    if(n){ if(o.notes?.trim()){ setText('modalNoteText',o.notes); n.style.display='flex'; } else n.style.display='none'; }
    resetSlide('modalSlideTrack','modalSlideHandle','modalSlideProgress');
    initSlide('modalSlideTrack','modalSlideHandle','modalSlideProgress',orderId);
    show('orderModal'); drawMap('detailMap',o);
  });
}
function closeOrderModal(){ hide('orderModal'); }

// ── شريط السحب ──
function resetSlide(t,h,p){
  const hh=$(h),pp=$(p);
  if(hh){ hh.style.left='4px'; hh.style.background=''; }
  if(pp) pp.style.width='0';
}
function initSlide(trackId,handleId,progressId,orderId){
  const track=$(trackId),handle=$(handleId),progress=$(progressId);
  if(!track||!handle||!progress) return;
  const max=()=>track.offsetWidth-handle.offsetWidth-8;
  let startX=0,curX=4;
  const pt=e=>e.touches?e.touches[0]:e;
  const move=e=>{
    e.preventDefault();
    const nx=Math.max(4,Math.min(pt(e).clientX-startX,max()));
    handle.style.left=nx+'px'; progress.style.width=(nx-4)+'px'; curX=nx;
  };
  const end=()=>{
    ['mousemove','touchmove'].forEach(ev=>document.removeEventListener(ev,move));
    ['mouseup','touchend','touchcancel'].forEach(ev=>document.removeEventListener(ev,end));
    handle.style.transition='left .3s'; progress.style.transition='width .3s';
    if(curX>=max()-10){
      handle.style.left=max()+'px'; progress.style.width=max()+'px'; handle.style.background='var(--w)';
      setTimeout(()=>takeOrder(orderId),300);
    }else{ handle.style.left='4px'; progress.style.width='0'; }
    curX=4;
    setTimeout(()=>{ handle.style.transition=''; progress.style.transition=''; },300);
  };
  const start=e=>{
    if(getDebt()>=MAX_DEBT||currentActiveOrder) return;
    e.preventDefault(); e.stopPropagation();
    startX=pt(e).clientX-handle.offsetLeft;
    handle.style.transition='none'; progress.style.transition='none';
    document.addEventListener('mousemove',move,{passive:false});
    document.addEventListener('mouseup',end);
    document.addEventListener('touchmove',move,{passive:false});
    document.addEventListener('touchend',end);
    document.addEventListener('touchcancel',end);
  };
  handle.onmousedown=start; handle.ontouchstart=start;
}

// ── نافذة الرمز ──
function openCodeModal(){
  show('codeModal'); fillCodeModal();
  const i=$('deliveryCode'); if(i) i.value='';
  const er=$('codeError'); if(er) er.style.display='none';
}
// ── خريطة ثابتة: المتجر 🏪 والزبون 🏠 ──
function orderPoints(o){
  const isM=!!(o.merchantId||o.merchantName);
  const pt=(g,emoji,label)=>g&&g.latitude!=null?{lat:g.latitude,lng:g.longitude,emoji,label}:null;
  const drop=o.dropoffLocation||(!isM?o.pickupLocation:null);
  return [isM?pt(o.pickupLocation,'🏪',o.merchantName||'المتجر'):null,pt(drop,'🏠','الزبون')].filter(Boolean);
}
function drawMap(boxId,o){
  const el=$(boxId); if(!el) return;
  const pts=orderPoints(o);
  el.style.display=pts.length&&typeof VMap!=='undefined'?'block':'none';
  if(!pts.length||typeof VMap==='undefined') return;
  const key=pts.map(p=>p.lat+','+p.lng).join('|');
  if(el._k===key) return;
  el._k=key; VMap.show(boxId,pts);
}

function fillCodeModal(){
  const o=currentOrderData; if(!o) return;
  const isM=!!(o.merchantId||o.merchantName);
  const phone=(o.customerPhone||o.phone||'').toString().trim()||'غير متاح';
  const disp=(id,on,t='flex')=>{const e=$(id); if(e) e.style.display=on?t:'none';};
  setText('activeProduct',(o.product||'').trim()||'--');
  setText('activeAddress',(o.address||'').trim()||'--');
  setText('activePhone',phone);
  setText('activeFee','💰 التوصيل: '+fmt(o.deliveryFee||o.proposedFee||0)+' دج • الإجمالي: '+fmt(o.total||0)+' دج');
  const an=$('activeNote');
  if(an){ if(o.notes?.trim()){ an.innerHTML='<i class="fas fa-sticky-note"></i> '+esc(o.notes); an.style.display='flex'; } else an.style.display='none'; }
  const cb=$('callCustomerBtn');
  if(cb){ if(phone!=='غير متاح'){ cb.href='tel:'+phone.replace(/\s/g,''); cb.style.display='inline-block'; } else cb.style.display='none'; }
  // الاستلام من التاجر
  disp('pickupSec',isM,'block');
  if(isM){
    setText('pickName',o.merchantName||'المتجر');
    disp('pickAddrRow',!!o.pickupAddress,'block'); setText('pickAddress',o.pickupAddress||'');
    const mp=(o.merchantPhone||'').toString().trim();
    const pc=$('pickCall'); if(pc) pc.href='tel:'+mp; disp('pickCall',!!mp);
    const g=o.pickupLocation, pm=$('pickMap');
    if(pm&&g) pm.href='https://www.google.com/maps?q='+g.latitude+','+g.longitude; disp('pickMap',!!g);
  }
  // طلب زبون: موقع الزبون على الخريطة
  const g2=o.dropoffLocation||(!isM?o.pickupLocation:null), dm=$('delMap');
  if(dm&&g2) dm.href='https://www.google.com/maps?q='+g2.latitude+','+g2.longitude;
  disp('delMap',!!g2,'inline-block');
  // زر "استلمت السلعة" للتاجر فقط وقبل الاستلام
  disp('pickBtn',isM&&o.status==='accepted','block');
  setText('stepTitle',isM&&o.status==='accepted'?'1) توجّه للمتجر واستلم السلعة':'توجّه للزبون وسلّم الطلب');
  drawMap('orderMap',o);
}

async function markPicked(){
  const id=currentActiveOrder; if(!id) return;
  try{
    await db.collection('orders').doc(id).update({status:'picked',pickedAt:firebase.firestore.FieldValue.serverTimestamp()});
    toast('تم تسجيل الاستلام — توجّه للزبون','s');
  }catch(e){ toast(e.message,'e'); }
}

// ── تأكيد الرمز ──
async function confirmCode(){
  const entered=$('deliveryCode')?.value?.trim();
  const correct=currentOrderData?.otp?.toString()?.trim();
  if(!entered||entered.length!==4||!correct||entered!==correct){
    const er=$('codeError'); if(er) er.style.display='block';
    toast('رمز غير صحيح!','e'); if(navigator.vibrate) navigator.vibrate([200,100,200]);
    return;
  }
  const id=currentActiveOrder;
  try{
    await db.collection('orders').doc(id).update({status:'delivered',deliveredAt:firebase.firestore.FieldValue.serverTimestamp(),deliveredBy:currentUser.uid});
  }catch(e){ return toast(e.message,'e'); }
  const c=parseInt(localStorage.getItem('dailyLogCount')||'0')+1;
  localStorage.setItem('dailyLogCount',c.toString());
  setText('tDel',c); setText('headerLog',c);
  addDebt(DEBT_PER); updateRating(currentUser.uid); resetActive();
  $('successScreen')?.classList.add('show'); show('successModal');
  setTimeout(()=>{ if($('successModal')?.classList.contains('show')) closeSuccessModal(); },3000);
  toast('تم التوصيل!','s');
}
function closeSuccessModal(){ hide('successModal'); $('successScreen')?.classList.remove('show'); }

// ── التقييم ──
async function updateRating(uid){
  try{
    const snap=await db.collection('orders').where('driverId','==',uid).where('status','==','delivered').get();
    let t=0,c=0;
    snap.forEach(d=>{ const o=d.data(); if(o.customerRating>0){t+=o.customerRating;c++;} if(o.merchantRating>0){t+=o.merchantRating;c++;} });
    await db.collection('users').doc(uid).update({rating:parseFloat((c>0?t/c:5).toFixed(1)),ratingCount:c});
  }catch(e){ console.error(e); }
}

// ── الأرباح والسجل ──
function startEarnings(){
  if(unsubEarnings) unsubEarnings();
  unsubEarnings=db.collection('orders').where('driverId','==',currentUser.uid).where('status','==','delivered')
  .onSnapshot(snap=>{
    let total=0; snap.forEach(d=>total+=(d.data().deliveryFee||REWARD));
    const debt=getDebt();
    setText('bigEarnings',fmt(total)+' دج'); setText('accDebt',fmt(debt)+' دج'); setText('accNet',fmt(total-debt)+' دج');
  });
}
function loadHistory(){
  if(unsubHistory) unsubHistory();
  const ago=Date.now()-HIST_DAYS*86400000;
  unsubHistory=db.collection('orders').where('driverId','==',currentUser.uid).where('status','==','delivered')
  .onSnapshot(snap=>{
    let orders=[]; snap.forEach(d=>{ const o=d.data(); if((o.createdAtMs||0)>=ago) orders.push(o); });
    orders.sort((a,b)=>(b.createdAtMs||0)-(a.createdAtMs||0)); orders=orders.slice(0,10);
    setHtml('accHistory',orders.length?orders.map(o=>`<div class="hist-item"><b>${esc(o.product||'--')}</b>
      <span style="float:left;color:var(--s);font-weight:700">+${fmt(o.deliveryFee||REWARD)} دج</span><br>
      <small style="color:var(--gray)">${new Date(o.createdAtMs).toLocaleDateString('ar-DZ')}</small></div>`).join(''):'<p style="color:var(--gray)">لا يوجد سجل</p>');
  });
}

// ── Cleanup / Account / Logout ──
function cleanupAll(){
  [unsubOrders,unsubUser,unsubActive,unsubMine,unsubEarnings,unsubHistory].forEach(u=>{ try{ if(u) u(); }catch(e){} });
  unsubOrders=unsubUser=unsubActive=unsubMine=unsubEarnings=unsubHistory=null;
}
function openAccountModal(){ if(currentUser) loadHistory(); show('accountModal'); }
function closeAccountModal(){ hide('accountModal'); }
function showTab(tab,el){
  document.querySelectorAll('.nav-i').forEach(n=>n.classList.remove('a'));
  el?.classList.add('a');
  if(tab==='earnings') openAccountModal();
}
async function logout(){
  if(!confirm('تسجيل الخروج؟')) return;
  try{
    stopLocationTracking();
    if(currentUser) await db.collection('users').doc(currentUser.uid).update({isOnline:false,fcmToken:null,fcmTokenApp:null,lastSeen:firebase.firestore.FieldValue.serverTimestamp()}).catch(()=>{});
    cleanupAll(); localStorage.removeItem('vd_role'); localStorage.removeItem('vd_verified');
    await auth.signOut(); window.location.href='index.html';
  }catch(e){ toast('فشل الخروج','e'); }
}
async function checkAccountStatus(){
  const doc=await db.collection('users').doc(currentUser.uid).get();
  if(doc.exists&&(doc.data().debt||0)<MAX_DEBT&&!doc.data().isBlocked){ $('blockedOverlay')?.classList.remove('show'); toast('تمت إعادة التفعيل','s'); }
  else toast('الحساب لا يزال محظوراً','e');
}
async function showPush(title,body){
  if(!notificationsEnabled||!('Notification' in window)||Notification.permission!=='granted') return;
  try{
    const reg=await navigator.serviceWorker?.getRegistration();   // الجوال يتطلب showNotification من الـ SW
    if(reg){ reg.showNotification(title,{body,tag:'order',renotify:true,vibrate:[200,100,200],icon:'icon-192.png',dir:'rtl'}); return; }
  }catch(e){}
  try{ new Notification(title,{body,tag:'order'}); }catch(e){}
}
function loadNotificationPreference(){
  const s=localStorage.getItem('driverNotifications');
  if(s!==null) notificationsEnabled=s==='true';
  const t=$('notifToggle'); if(t) t.checked=notificationsEnabled;
  const i=$('notifIcon'); if(i) i.className=notificationsEnabled?'fas fa-bell':'fas fa-bell-slash';
}
function saveNotificationPreference(){
  const t=$('notifToggle'); notificationsEnabled=t?.checked??true;
  localStorage.setItem('driverNotifications',notificationsEnabled);
  const i=$('notifIcon'); if(i) i.className=notificationsEnabled?'fas fa-bell':'fas fa-bell-slash';
  toast(notificationsEnabled?'الإشعارات مفعلة':'الإشعارات معطلة','s');
}
function toggleNotifications(){
  notificationsEnabled=!notificationsEnabled;
  const t=$('notifToggle'); if(t) t.checked=notificationsEnabled;
  saveNotificationPreference();
}
function refreshOrders(){ if(currentActiveOrder) return; toast('تحديث...'); startRealtimeOrders(); }

document.addEventListener('DOMContentLoaded',()=>{
  updateDua(); loadNotificationPreference();
  setTimeout(()=>toast('مرحباً! التفاوض على السعر مفعّل','s'),1500);
  // لا نوقف المستمع عند الخلفية، حتى يبقى التنبيه يعمل
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible'&&currentUser&&!currentActiveOrder&&online&&!unsubOrders) startRealtimeOrders();
  });
});
window.addEventListener('beforeunload',()=>{ cleanupAll(); stopLocationTracking(); });