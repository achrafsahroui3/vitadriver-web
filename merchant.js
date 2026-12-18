// ViteStore — merchant.js (التاجر + التفاوض على سعر التوصيل)
firebase.initializeApp({
  apiKey:"AIzaSyA733nqWPcf7mMIrBoRrhdWZyYoVQt30JQ",authDomain:"mytestapp-4a7fa.firebaseapp.com",
  projectId:"mytestapp-4a7fa",storageBucket:"mytestapp-4a7fa.firebasestorage.app",
  messagingSenderId:"224528621061",appId:"1:224528621061:web:771a04bf846c205062066c"
});
const auth=firebase.auth(), db=firebase.firestore();
const NEG_MS=2*60*1000;
let picker=null;
const ADHKAR=["✨ صلِّ على محمد ﷺ","🤲 سبحان الله والحمد لله","🌙 أستغفر الله العظيم وأتوب إليه","💫 لا حول ولا قوة إلا بالله","🕌 اللهم صلِّ وسلم على نبينا محمد","🌟 الحمد لله الذي بنعمته تتم الصالحات"];
const $=id=>document.getElementById(id);
const fmt=n=>(n||0).toLocaleString('ar-DZ');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ST={pending:'⏳ انتظار',accepted:'🛒 يشتري',picked:'📍 قريب',delivered:'✅ مكتمل',cancelled:'❌ ملغي'};

let currentUser=null,userData=null,userLocation=null,watchId=null,lastLocSave=0;
let tab='active',unsubOrders=null,unsubOrder=null,openId=null,openOrder=null,rating=0,negTick=null;

function toast(m,t=''){const e=$('toast');e.innerText=m;e.className='toast '+t+' show';clearTimeout(toast._t);toast._t=setTimeout(()=>e.classList.remove('show'),3200);}

// GPS (نحفظ الموقع في Firestore مرة كل دقيقة فقط لتوفير الحصة المجانية)
function badge(type,text){const b=$('locationBadge');b.className='location-badge '+type;$('locationText').innerText=text;}
function startGPS(){
  VGeo.watch(p=>{
    userLocation={lat:p.coords.latitude,lng:p.coords.longitude};
    picker?.center(userLocation.lat,userLocation.lng);
    if(currentUser&&Date.now()-lastLocSave>60000){
      lastLocSave=Date.now();
      db.collection('users').doc(currentUser.uid).update({location:new firebase.firestore.GeoPoint(userLocation.lat,userLocation.lng),locationAccuracy:p.coords.accuracy,lastLocationUpdate:firebase.firestore.FieldValue.serverTimestamp()}).catch(()=>{});
    }
    badge('ok',`تم تحديد موقعك (±${Math.round(p.coords.accuracy)}م)`);
  },(t,m)=>badge(t==='warn'?'':t,m));
}

// Auth
auth.onAuthStateChanged(async u=>{
  if(!u){location.href='index.html';return;}
  currentUser=u;
  try{const d=await db.collection('users').doc(u.uid).get();if(d.exists){userData=d.data();$('merchantName').value=userData.name||'متجري';$('merchantPhone').value=userData.phone||'';$('merchantAddress').value=userData.address||'';}}catch(e){console.error(e);}
  $('dailyAdhkar').innerText=ADHKAR[new Date().getDate()%ADHKAR.length];
  startGPS();
  setTimeout(()=>VPerm.open(()=>startGPS()),900);
});

function updateTotal(){
  const pp=parseInt($('productPrice').value)||0, df=parseInt($('deliveryFee').value)||300;
  $('feeValue').innerText=fmt(df)+' دج'; $('previewTotal').innerText=fmt(pp+df)+' دج';
}

// إرسال طلب (السعر المقترح = بداية التفاوض)
async function placeOrder(){
  const btn=$('orderBtn');
  const address=$('orderAddress').value.trim(),phone=$('orderPhone').value.trim(),product=$('orderProduct').value.trim(),notes=$('orderNotes').value.trim();
  const itemsPrice=parseInt($('productPrice').value)||0, fee=parseInt($('deliveryFee').value)||300;
  const pa=$('merchantAddress').value.trim();
  if(!pa) return toast('اكتب عنوان المتجر ليعرف الموصل من أين يستلم','e');
  if(!address||!phone||!product) return toast('املأ جميع الحقول المطلوبة','e');
  if(!/^(05|06|07)[0-9]{8}$/.test(phone)) return toast('هاتف الزبون يبدأ بـ 05 أو 06 أو 07 ويتكون من 10 أرقام','e');
  const otp=Math.floor(1000+Math.random()*9000).toString();
  btn.disabled=true;btn.innerText='جاري الإرسال...';
  try{
    const ref=await db.collection('orders').add({
      merchantId:currentUser.uid,merchantName:userData?.name||'متجر',merchantPhone:userData?.phone||'',
      product,address,phone,customerPhone:phone,pickupAddress:pa,notes,otp,
      itemsPrice,deliveryFee:fee,proposedFee:fee,total:itemsPrice+fee,
      negotiation:{status:'open',lastProposedBy:'merchant',lastProposedAt:Date.now(),history:[{by:'merchant',price:fee,at:Date.now()}]},
      status:'pending',driverId:null,
      pickupLocation:userLocation?new firebase.firestore.GeoPoint(userLocation.lat,userLocation.lng):null,
      dropoffLocation:(l=>l?new firebase.firestore.GeoPoint(l.lat,l.lng):null)(picker?.get()),
      createdAt:firebase.firestore.FieldValue.serverTimestamp(),createdAtMs:Date.now()
    });
    pushNotify('new_order',ref.id);   // إشعار Push للموصلين
    if((userData?.address||'')!==pa){ db.collection('users').doc(currentUser.uid).update({address:pa}).catch(()=>{}); if(userData) userData.address=pa; }
    toast(`تم الإرسال! 🛵 رمز التسليم: ${otp}`,'s');
    ['orderAddress','orderPhone','orderProduct','orderNotes','productPrice'].forEach(i=>$(i).value='');
    picker?.clear(); updateTotal(); showTab('orders',$('nav-orders'));
  }catch(e){toast(e.message,'e');}
  finally{btn.disabled=false;btn.innerText='إرسال للتوصيل 🚚';}
}

// قائمة الطلبات
function loadOrders(){
  if(!currentUser) return;
  if(unsubOrders) unsubOrders();
  $('ordersList').innerHTML='<p class="empty">جاري التحميل...</p>';
  unsubOrders=db.collection('orders').where('merchantId','==',currentUser.uid).onSnapshot(snap=>{
    const now=Date.now(),list=[];
    snap.forEach(d=>{const o=d.data();
      if(tab==='active'&&(o.status==='delivered'||o.status==='cancelled')) return;
      if(tab==='history'&&(o.status!=='delivered'||now-(o.createdAtMs||now)>172800000)) return;
      list.push({id:d.id,...o});});
    list.sort((a,b)=>(b.createdAtMs||0)-(a.createdAtMs||0));
    $('ordersList').innerHTML=list.length?list.map(o=>{
      const offer=o.status==='pending'&&o.negotiation?.lastProposedBy==='driver'&&o.driverPendingId;
      return `<div class="order-card" onclick="showOrderDetails('${o.id}')">
        <div class="oc-top"><span class="oc-id">#${o.id.slice(0,6).toUpperCase()}</span><span class="pill st-${o.status}">${ST[o.status]||o.status}</span></div>
        <div class="oc-product">📦 ${esc(o.product)}</div>
        <div class="order-info"><i class="fas fa-location-dot"></i> ${esc(o.address)}</div>
        <div class="order-info"><i class="fas fa-phone"></i> ${esc(o.phone||o.customerPhone||'')}</div>
        <div class="order-info"><i class="fas fa-tag"></i> ${fmt(o.total)} دج</div>
        ${offer?`<div class="offer-flag">💬 عرض جديد من الموصل: ${fmt(o.proposedFee)} دج — اضغط للرد</div>`:''}
      </div>`;}).join(''):'<p class="empty">لا توجد طلبات هنا</p>';
  },e=>{$('ordersList').innerHTML=`<p class="empty">${esc(e.message)}</p>`;});
}
function showOrdersTab(t,btn){tab=t;document.querySelectorAll('.tab').forEach(b=>b.classList.remove('on'));btn.classList.add('on');loadOrders();}
function showTab(t,el){
  document.querySelectorAll('.nav-i').forEach(n=>n.classList.remove('a'));el?.classList.add('a');
  $('homeTab').style.display=t==='home'?'block':'none';$('ordersTab').style.display=t==='orders'?'block':'none';
  if(t==='orders') loadOrders();
  if(t==='home') picker?.refresh();
}

// تفاصيل + تفاوض (لحظي)
function showOrderDetails(id){
  if(unsubOrder) unsubOrder();
  openId=id;
  unsubOrder=db.collection('orders').doc(id).onSnapshot(doc=>{
    if(!doc.exists) return;
    const o=doc.data(); openOrder={id,...o};
    $('mProduct').innerText=o.product||'--';$('mPrice').innerText=fmt(o.itemsPrice)+' دج';
    $('mFee').innerText=fmt(o.status==='pending'?(o.proposedFee||o.deliveryFee):o.deliveryFee)+' دج';
    $('mTotal').innerText=fmt(o.status==='pending'?(o.itemsPrice||0)+(o.proposedFee||o.deliveryFee||0):o.total)+' دج';
    $('mAddress').innerText=o.address||'--';$('mPhone').innerText=o.phone||o.customerPhone||'--';
    const s=$('mStatus');s.innerText=ST[o.status]||o.status;s.className='pill st-'+o.status;

    // الرمز
    const ob=$('otpBox');
    if(o.status==='delivered'||o.status==='cancelled'){ob.style.display='none';}
    else{ob.style.display='block';$('mOtp').innerText=o.otp||'----';}

    // التفاوض
    clearInterval(negTick);
    const offer=o.status==='pending'&&o.negotiation?.lastProposedBy==='driver'&&o.driverPendingId;
    $('negBox').style.display=offer?'block':'none';
    if(offer){
      $('negWho').innerText=`🛵 ${o.driverPendingName||'موصل'} يقترح عليك`;
      $('negOffer').innerText=fmt(o.proposedFee)+' دج';
      const end=(o.negotiation.lastProposedAt||Date.now())+NEG_MS;
      const tick=()=>{const left=Math.max(0,Math.round((end-Date.now())/1000));
        $('negTimer').innerText=left>0?`⏱️ ${Math.floor(left/60)}:${String(left%60).padStart(2,'0')}`:'انتهى الوقت';};
      tick();negTick=setInterval(tick,1000);
    }
    const h=o.negotiation?.history||[], WHO={customer:'الزبون 🧑',driver:'موصل 🛵',merchant:'أنت 🏪'};
    $('negHistory').innerHTML=o.status==='pending'&&h.length>1?'<div class="account-section"><h4>سجل التفاوض</h4>'+h.map(i=>`<div class="neg-item"><span>${WHO[i.by]||esc(i.by)}</span><b>${fmt(i.price)} دج</b></div>`).join('')+'</div>':'';

    // الموصل
    const dc=$('driverCard');
    if(o.driverId&&o.status!=='pending'&&o.status!=='cancelled'){
      dc.style.display='block';
      const L={accepted:['🏪','الموصل في الطريق إلى متجرك لاستلام الطلب'],picked:['🛵','الموصل استلم الطلب وهو في الطريق للزبون'],delivered:['✅','تم تسليم طلبك بنجاح!']}[o.status]||['🛒',''];
      $('liveIcon').innerText=L[0];$('liveText').innerText=L[1];
      db.collection('users').doc(o.driverId).get().then(d=>{if(!d.exists)return;const x=d.data();
        $('dName').innerText=x.name||'موصل';$('dVehicle').innerText=x.vehicleType||'دراجة';$('dRating').innerText=(x.rating||5).toFixed(1);
        $('callDriver').href='tel:'+(x.phone||'');$('chatDriver').href='https://wa.me/213'+(x.phone||'').replace(/^0/,'');});
    }else dc.style.display='none';

    $('cancelSection').style.display=o.status==='pending'?'block':'none';

    const rs=$('ratingSection');
    if(o.status==='delivered'&&!o.ratedByMerchant){rs.style.display='block';if(!rs._init){rs._init=true;setRating(0);}}
    else{rs.style.display='none';rs._init=false;}
    $('orderModal').classList.add('show');
  },e=>{console.error(e);toast('خطأ في تحميل الطلب','e');});
}
function closeOrderModal(){
  $('orderModal').classList.remove('show');clearInterval(negTick);
  if(unsubOrder){unsubOrder();unsubOrder=null;} openId=null;openOrder=null;
}

// قبول عرض الموصل → يُسند الطلب له مباشرة (driver.js يلتقطه تلقائياً)
async function acceptOffer(){
  if(!openId) return;
  const oid=openId;
  try{
    const ref=db.collection('orders').doc(oid);
    await db.runTransaction(async tx=>{
      const s=await tx.get(ref),o=s.data();
      if(!s.exists||o.status!=='pending'||!o.driverPendingId||o.negotiation?.lastProposedBy!=='driver') throw new Error('العرض لم يعد متاحاً');
      if(Date.now()>(o.negotiation.lastProposedAt||0)+NEG_MS) throw new Error('انتهى وقت العرض');
      const fee=o.proposedFee;
      tx.update(ref,{status:'accepted',driverId:o.driverPendingId,driverName:o.driverPendingName||'موصل',
        deliveryFee:fee,total:(o.itemsPrice||0)+fee,'negotiation.status':'accepted',
        'negotiation.history':[...(o.negotiation.history||[]),{by:'merchant',price:fee,at:Date.now(),accepted:true}],
        acceptedAt:firebase.firestore.FieldValue.serverTimestamp()});
    });
    pushNotify('offer_accepted',oid);   // إشعار Push للموصل الذي قُبل عرضه
    toast('تم قبول العرض ✅','s');
  }catch(e){toast(e.message,'e');}
}
// رد بسعر مضاد → يرجع الطلب مفتوحاً لكل الموصلين بالسعر الجديد
async function counterOffer(){
  const price=parseInt($('counterInput').value);
  if(!price||price<50) return toast('أدخل سعراً صحيحاً','e');
  const oid=openId;
  try{
    const ref=db.collection('orders').doc(oid),o=(await ref.get()).data();
    if(o.status!=='pending') return toast('الطلب لم يعد متاحاً','e');
    await ref.update({proposedFee:price,driverPendingId:null,driverPendingName:null,
      'negotiation.lastProposedBy':'merchant','negotiation.lastProposedAt':Date.now(),'negotiation.status':'open',
      'negotiation.history':[...(o.negotiation?.history||[]),{by:'merchant',price,at:Date.now()}]});
    pushNotify('price_update',oid);   // إشعار Push للموصلين بالسعر الجديد
    $('counterInput').value='';toast('تم إرسال سعرك للموصلين','s');
  }catch(e){toast(e.message,'e');}
}
async function rejectOffer(){
  try{
    const ref=db.collection('orders').doc(openId),o=(await ref.get()).data();
    await ref.update({proposedFee:o.deliveryFee,driverPendingId:null,driverPendingName:null,'negotiation.lastProposedBy':'merchant-rejected'});
    toast('تم رفض العرض');
  }catch(e){toast(e.message,'e');}
}

async function cancelCurrentOrder(){
  if(!openId||!confirm('هل أنت متأكد من إلغاء الطلب؟')) return;
  try{
    const ref=db.collection('orders').doc(openId);
    if((await ref.get()).data()?.status!=='pending') return toast('لا يمكن الإلغاء، الموصل قبل الطلب','e');
    await ref.update({status:'cancelled',cancelledAt:firebase.firestore.FieldValue.serverTimestamp(),cancelledBy:'customer'});
    toast('تم إلغاء الطلب','s');closeOrderModal();
  }catch(e){toast(e.message,'e');}
}

// التقييم
function setRating(n){rating=n;$('stars').innerHTML=[1,2,3,4,5].map(i=>`<span class="star ${i<=n?'on':''}" onclick="setRating(${i})">${i<=n?'★':'☆'}</span>`).join('');}
async function submitRating(){
  if(!rating) return toast('اختر النجوم أولاً','e');
  try{
    await db.collection('orders').doc(openId).update({ratedByMerchant:true,merchantRating:rating,merchantComment:$('ratingComment').value});
    const dId=(await db.collection('orders').doc(openId).get()).data()?.driverId;
    if(dId){
      const snap=await db.collection('orders').where('driverId','==',dId).where('status','==','delivered').get();
      let t=0,c=0;snap.forEach(d=>{const o=d.data();if(o.customerRating>0){t+=o.customerRating;c++;}if(o.merchantRating>0){t+=o.merchantRating;c++;}});
      await db.collection('users').doc(dId).update({rating:parseFloat((c?t/c:5).toFixed(1))});
    }
    toast('شكراً لتقييمك ⭐','s');closeOrderModal();
  }catch(e){toast(e.message,'e');}
}

// حسابي
function openAccountModal(){
  if(userData){$('accName').innerText=userData.name||'--';$('accPhone').innerText=userData.phone||'--';}
  if(currentUser) db.collection('orders').where('merchantId','==',currentUser.uid).get().then(s=>$('accOrders').innerText=s.size);
  $('accountModal').classList.add('show');
}
function closeAccountModal(){$('accountModal').classList.remove('show');}
async function logout(){
  if(!confirm('تسجيل الخروج؟')) return;
  if(watchId!==null) navigator.geolocation.clearWatch(watchId);
  if(unsubOrders) unsubOrders(); if(unsubOrder) unsubOrder();
  await auth.signOut();location.href='index.html';
}
window.addEventListener('beforeunload',()=>{if(watchId!==null) navigator.geolocation.clearWatch(watchId);});
document.addEventListener('DOMContentLoaded',()=>{updateTotal();picker=VMap.pick('pickMap');});