// config.js — إشعارات Push (FCM عبر Supabase Edge Function)
const PUSH_URL='https://mszvcnxdidhhwqdhrycc.supabase.co/functions/v1/notify';

// يُستدعى من صفحات الزبون والتاجر بعد:
//   type = 'new_order'      → طلب جديد
//   type = 'price_update'   → سعر جديد على طلب
//   type = 'offer_accepted' → قبول عرض الموصل
async function pushNotify(type,orderId){
  try{
    const u=firebase.auth().currentUser; if(!u||!orderId) return;
    const idToken=await u.getIdToken();
    fetch(PUSH_URL,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({type,orderId,idToken})}).catch(()=>{});
  }catch(e){}
}