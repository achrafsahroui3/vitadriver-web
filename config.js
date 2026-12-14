// config.js — إشعارات مجانية عبر ntfy.sh (بدون سيرفر ولا بطاقة)
// ⚠️ غيّر الكلمتين العشوائيتين بأي نص طويل من عندك، وما تعطيهمش لأحد: اسم القناة هو "كلمة السر".
// ═══ إشعارات الـ Push الحقيقية (FCM عبر Supabase Edge Function) ═══
const PUSH_URL='https://mszvcnxdidhhwqdhrycc.supabase.co/functions/v1/notify';
// يُستدعى من صفحات الزبون والتاجر بعد: طلب جديد / سعر جديد / قبول عرض
async function pushNotify(type,orderId){
  try{
    const u=firebase.auth().currentUser; if(!u||!orderId) return;
    const idToken=await u.getIdToken();
    fetch(PUSH_URL,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({type,orderId,idToken})}).catch(()=>{});
  }catch(e){}
}

// ═══ ntfy (بديل احتياطي) — أبقه false إذا اشتغل الـ Push ═══
const NTFY_ENABLED=false;
const NTFY_SERVER='https://ntfy.sh';
const NTFY_ALL='vd-orders-d5da8ba0c4';          // قناة كل الموصلين (طلب جديد / سعر جديد)
const NTFY_PREFIX='vd-driver-b13f8cfc7e-';      // + معرّف الموصل = قناته الخاصة (قبول عرضه)

// نرسل بصيغة JSON حتى تعمل العربية في العناوين بدون مشاكل
function ntfyPublish(topic,title,message,priority=4){
  if(!NTFY_ENABLED) return;
  try{
    fetch(NTFY_SERVER,{method:'POST',body:JSON.stringify({
      topic,title,message,priority,tags:['motorcycle'],
      click:new URL('driver.html',location.href).href
    })}).catch(()=>{});
  }catch(e){}
}