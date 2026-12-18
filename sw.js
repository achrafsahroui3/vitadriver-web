// Supabase Edge Function "notify" — يرسل إشعارات FCM مجاناً (بدون Firebase Functions / بدون Blaze)
// السرّان المطلوبان: FIREBASE_SERVICE_ACCOUNT (محتوى ملف JSON كاملاً) و FIREBASE_API_KEY (apiKey العام للويب)
const FS = 'https://firestore.googleapis.com/v1';
const MAX_DEBT = 200000;
// عدد الموصلين الأقرب الذين يصلهم إشعار الطلب الجديد / السعر الجديد (غيّر الرقم كما تحب)
const MAX_TARGETS = 10;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };

function b64url(input: any): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
// توكن OAuth من حساب الخدمة (JWT موقّع RS256)
async function accessToken(sa: any, f: any): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
    scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging'
  }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c: string) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head + '.' + claim));
  const r = await f('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + head + '.' + claim + '.' + b64url(sig)
  });
  const j = await r.json();
  if (!j.access_token) throw new Error('oauth failed');
  return j.access_token;
}
// تحويل قيم Firestore REST إلى كائنات عادية
function fromFs(v: any): any {
  if (v == null) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('geoPointValue' in v) return { latitude: v.geoPointValue.latitude, longitude: v.geoPointValue.longitude };
  if ('mapValue' in v) return fromFsMap(v.mapValue.fields || {});
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFs);
  return null;
}
function fromFsMap(fields: any): any { const o: any = {}; for (const k in fields) o[k] = fromFs(fields[k]); return o; }

// المسافة بالكيلومتر بين نقطتين
function dist(a: any, b: any): number {
  const R = 6371, rad = (x: number) => x * Math.PI / 180;
  const dLa = rad(b.latitude - a.latitude), dLo = rad(b.longitude - a.longitude);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// نختار الأقرب للطلب (الموصلون بدون موقع معروف يأتون بعدهم ليكملوا العدد)
function nearest(list: any[], o: any): any[] {
  const p = o.pickupLocation || o.dropoffLocation;
  if (!p || MAX_TARGETS <= 0) return list;
  const known = list.filter((d: any) => d.loc).sort((a: any, b: any) => dist(a.loc, p) - dist(b.loc, p));
  const unknown = list.filter((d: any) => !d.loc);
  return [...known, ...unknown].slice(0, MAX_TARGETS);
}

// الموصلون المتصلون والمفعّلون وغير المحظورين ولهم توكن
async function onlineDrivers(base: string, H: any, f: any): Promise<any[]> {
  const r = await f(base + ':runQuery', { method: 'POST', headers: H, body: JSON.stringify({ structuredQuery: {
    from: [{ collectionId: 'users' }],
    where: { compositeFilter: { op: 'AND', filters: [
      { fieldFilter: { field: { fieldPath: 'role' }, op: 'EQUAL', value: { stringValue: 'driver' } } },
      { fieldFilter: { field: { fieldPath: 'isOnline' }, op: 'EQUAL', value: { booleanValue: true } } } ] } } } }) });
  const out: any[] = [];
  for (const row of await r.json()) {
    if (!row.document) continue;
    const u = fromFsMap(row.document.fields || {});
    if (u.isVerified === true && (u.debt || 0) < MAX_DEBT && u.fcmToken) out.push({ uid: row.document.name.split('/').pop(), token: u.fcmToken, loc: u.location || null });
  }
  return out;
}
async function sendAll(targets: any[], data: any, pid: string, base: string, H: any, f: any): Promise<number> {
  let sent = 0;
  await Promise.all(targets.map(async (t: any) => {
    const r = await f(`https://fcm.googleapis.com/v1/projects/${pid}/messages:send`, { method: 'POST', headers: H, body: JSON.stringify({ message: {
      token: t.token, data, webpush: { headers: { Urgency: 'high', TTL: '300' } }, android: { priority: 'HIGH' } } }) });
    if (r.ok) { sent++; return; }
    const txt = await r.text();
    if (r.status === 404 || /UNREGISTERED/.test(txt))          // توكن ميت → نمسحه
      await f(`${base}/users/${t.uid}?updateMask.fieldPaths=fcmToken`, { method: 'PATCH', headers: H, body: JSON.stringify({ fields: { fcmToken: { stringValue: '' } } }) });
  }));
  return sent;
}

export async function handle(req: Request, env: any, f: any = fetch): Promise<Response> {
  const json = (o: any, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const { type, orderId, idToken } = JSON.parse(await req.text());
    if (!['new_order', 'price_update', 'offer_accepted'].includes(type) || !orderId || !idToken) return json({ error: 'bad request' }, 400);
    const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT), pid = sa.project_id;

    // 1) من المتصل؟ (نتحقق من توكن Firebase)
    const lk = await (await f(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${env.FIREBASE_API_KEY}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) })).json();
    const uid = lk.users && lk.users[0] && lk.users[0].localId;
    if (!uid) return json({ error: 'unauthorized' }, 401);

    const H = { Authorization: 'Bearer ' + await accessToken(sa, f), 'Content-Type': 'application/json' };
    const base = `${FS}/projects/${pid}/databases/(default)/documents`;

    // 2) الطلب: نقرأه نحن ولا نثق بنص من المتصل → لا يمكن إرسال رسائل مزيفة
    const or = await f(`${base}/orders/${encodeURIComponent(orderId)}`, { headers: H });
    if (!or.ok) return json({ error: 'order not found' }, 404);
    const o = fromFsMap((await or.json()).fields || {});
    if (o.customerId !== uid && o.merchantId !== uid) return json({ error: 'forbidden' }, 403);

    const fee = (o.proposedFee || o.deliveryFee || 0).toLocaleString('en-US');
    const where = o.address ? ` — ${o.address}` : '';
    let targets: any[] = [], title = '', body = '';
    if (type === 'new_order') {
      if (o.status !== 'pending' || Date.now() - (o.createdAtMs || 0) > 5 * 60000) return json({ error: 'not allowed' }, 409);
      targets = nearest(await onlineDrivers(base, H, f), o); title = '📦 طلب توصيل جديد'; body = `${o.product || ''}${where} • ${fee} دج`;
    } else if (type === 'price_update') {
      const by = o.negotiation && o.negotiation.lastProposedBy;
      if (o.status !== 'pending' || o.driverId || !['customer', 'merchant'].includes(by)) return json({ error: 'not allowed' }, 409);
      targets = nearest(await onlineDrivers(base, H, f), o); title = '💬 سعر جديد على طلب'; body = `${o.product || ''} • ${fee} دج`;
    } else {
      const h = (o.negotiation && o.negotiation.history) || [], last = h[h.length - 1] || {};
      if (o.status !== 'accepted' || !o.driverId || !last.accepted || last.by === 'driver') return json({ error: 'not allowed' }, 409);
      const du = await f(`${base}/users/${o.driverId}`, { headers: H });
      const d = du.ok ? fromFsMap((await du.json()).fields || {}) : {};
      if (d.fcmToken) targets = [{ uid: o.driverId, token: d.fcmToken }];
      title = '🎉 تم قبول عرضك!'; body = `${o.product || ''} • ${(o.deliveryFee || 0).toLocaleString('en-US')} دج`;
    }
    const sent = await sendAll(targets, { type, title, body, orderId, url: 'driver.html' }, pid, base, H, f);
    return json({ ok: true, targets: targets.length, sent });
  } catch (e: any) {
    return json({ error: String(e && e.message || e) }, 500);
  }
}

// @ts-ignore — يعمل داخل Supabase (Deno)
if (typeof Deno !== 'undefined') Deno.serve((req: Request) => handle(req, Deno.env.toObject()));