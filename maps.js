// maps.js — خرائط ثابتة (Leaflet + OpenStreetMap، مجانية بدون مفتاح)
const VMap={
  _maps:{},
  tile(m){L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(m);},
  icon(e){return L.divIcon({className:'vm-pin',html:'<span>'+e+'</span>',iconSize:[36,36],iconAnchor:[18,34]});},
  // عرض نقاط ثابتة: pts=[{lat,lng,emoji,label}]
  show(id,pts){
    const el=document.getElementById(id); if(!el||typeof L==='undefined') return;
    let o=this._maps[id];
    if(!o){const m=L.map(el,{zoomControl:false}).setView([36.19,5.41],13);this.tile(m);o=this._maps[id]={m,layer:L.layerGroup().addTo(m)};}
    o.layer.clearLayers();
    pts=pts.filter(p=>p&&isFinite(p.lat)&&isFinite(p.lng));
    pts.forEach(p=>L.marker([p.lat,p.lng],{icon:this.icon(p.emoji)}).bindTooltip(p.label||'').addTo(o.layer));
    setTimeout(()=>{o.m.invalidateSize();
      if(pts.length>1) o.m.fitBounds(pts.map(p=>[p.lat,p.lng]),{padding:[45,45]});
      else if(pts.length===1) o.m.setView([pts[0].lat,pts[0].lng],16);},250);
  },
  // اختيار موقع: اضغط على الخريطة أو اسحب الدبوس
  pick(id){
    const el=document.getElementById(id); if(!el||typeof L==='undefined') return null;
    const m=L.map(el).setView([36.19,5.41],13); this.tile(m);
    let mk=null,centered=false;
    const put=(lat,lng,z)=>{
      if(!mk){mk=L.marker([lat,lng],{draggable:true,icon:VMap.icon('📍')}).addTo(m);mk.on('dragend',()=>{api.moved=true;});}
      else mk.setLatLng([lat,lng]);
      if(z) m.setView([lat,lng],z);
    };
    const api={moved:false,
      get(){return mk?{lat:mk.getLatLng().lat,lng:mk.getLatLng().lng}:null;},
      setPos(lat,lng){put(lat,lng,centered?0:17);centered=true;},
      center(lat,lng){if(!centered&&!mk){m.setView([lat,lng],16);centered=true;}},
      clear(){if(mk){m.removeLayer(mk);mk=null;}api.moved=false;},
      refresh(){setTimeout(()=>m.invalidateSize(),150);}};
    m.on('click',e=>{api.moved=true;put(e.latlng.lat,e.latlng.lng,0);});
    return api;
  }
};


// ===== تحديد الموقع المحسّن: محاولة سريعة بدقة منخفضة ثم دقة عالية، ومهلة أطول =====
const VGeo={
  _id:null,_has:false,
  watch(onPos,onState){
    if(!navigator.geolocation){onState('err','GPS غير مدعوم في هذا المتصفح');return;}
    if(!window.isSecureContext){onState('err','افتح الموقع عبر رابط HTTPS ليعمل الموقع');return;}
    onState('warn','جاري تحديد موقعك...');
    const ok=p=>{VGeo._has=true;onPos(p);};
    const fail=e=>{
      if(e.code===1) onState('err','الموقع مرفوض — فعّله من إعدادات المتصفح');
      else if(VGeo._has) return;
      else if(e.code===2) onState('err','الموقع غير متاح — شغّل GPS في هاتفك ثم اضغط هنا');
      else onState('warn','جاري البحث عن إشارة GPS...');
    };
    navigator.geolocation.getCurrentPosition(ok,fail,{enableHighAccuracy:false,timeout:20000,maximumAge:120000});
    this.stop();
    this._id=navigator.geolocation.watchPosition(ok,fail,{enableHighAccuracy:true,timeout:30000,maximumAge:15000});
  },
  stop(){if(this._id!==null){navigator.geolocation.clearWatch(this._id);this._id=null;}}
};

// ===== نافذة الأذونات: الموقع + الإشعارات =====
const VPerm={
  _cb:null,_n:false,
  async _states(){
    let geo='prompt',notif='unsupported';
    try{geo=(await navigator.permissions.query({name:'geolocation'})).state;}catch(e){}
    if('Notification' in window) notif=Notification.permission==='default'?'prompt':Notification.permission;
    return {geo,notif};
  },
  async open(onChange,opts={}){
    this._cb=onChange;this._n=!!opts.notif;
    const s=await this._states();
    const need=s.geo!=='granted'||(this._n&&s.notif!=='granted'&&s.notif!=='unsupported');
    if(!opts.force&&(!need||localStorage.getItem('vperm_x')===new Date().toDateString())) return;
    this._css();
    if(!document.getElementById('vperm')){const d=document.createElement('div');d.id='vperm';d.className='vperm';document.body.appendChild(d);}
    this._render();
  },
  async ask(w){
    if(w==='geo'){
      navigator.geolocation.getCurrentPosition(()=>{VPerm._render();VPerm._cb&&VPerm._cb();},()=>{VPerm._render();},{enableHighAccuracy:false,timeout:20000});
    }else if('Notification' in window){
      try{await Notification.requestPermission();}catch(e){}
      this._render();
      this._cb&&this._cb();   // بعد السماح: نسجل توكن الإشعارات مباشرة
    }
  },
  later(){localStorage.setItem('vperm_x',new Date().toDateString());this._close();},
  _close(){document.getElementById('vperm')?.remove();},
  async _render(){
    const el=document.getElementById('vperm'); if(!el) return;
    const s=await this._states();
    const row=(ic,t,sub,st,key)=>{
      let b;
      if(st==='granted') b='<button disabled>✅ مفعّل</button>';
      else if(st==='denied') b='<button disabled>محظور</button>';
      else if(st==='unsupported') b='<button disabled>غير مدعوم</button>';
      else b=`<button onclick="VPerm.ask('${key}')">السماح</button>`;
      const hint=st==='denied'?'فعّله من إعدادات المتصفح (🔒 بجانب الرابط)':sub;
      return `<div class="vperm-row"><span class="ic">${ic}</span><div class="tx">${t}<small>${hint}</small></div>${b}</div>`;
    };
    el.innerHTML='<div class="vperm-c"><h3>الأذونات المطلوبة</h3><p>حتى يعمل التطبيق بشكل صحيح</p>'
      +row('📍','الموقع','لتحديد مكانك على الخريطة',s.geo,'geo')
      +(this._n?row('🔔','الإشعارات','لتنبيهك بالطلبات الجديدة'+(s.notif==='unsupported'?' (على iPhone أضف التطبيق للشاشة الرئيسية أولاً)':''),s.notif,'notif'):'')
      +'<button class="vperm-x" onclick="VPerm.later()">لاحقاً</button></div>';
    if(s.geo==='granted'&&(!this._n||s.notif==='granted'||s.notif==='unsupported')) setTimeout(()=>this._close(),700);
  },
  _css(){
    if(document.getElementById('vperm-css')) return;
    const s=document.createElement('style');s.id='vperm-css';
    s.textContent=`.vperm{position:fixed;inset:0;z-index:6000;display:flex;align-items:flex-end;justify-content:center;background:rgba(12,31,25,.55)}
.vperm-c{width:100%;max-width:480px;background:var(--bg,#eefaf5);border-radius:34px 34px 0 0;padding:26px 20px 30px;text-align:center;font-family:Cairo,sans-serif;color:var(--ink,#0c1f19)}
.vperm-c h3{font-family:var(--display,Cairo);font-size:24px;font-weight:400;margin-bottom:4px}
.vperm-c>p{font-size:13px;color:var(--gray,#6b8279);margin-bottom:12px}
.vperm-row{display:flex;align-items:center;gap:12px;background:#fff;border-radius:20px;padding:12px 14px;margin:8px 0;text-align:right}
.vperm-row .ic{font-size:26px}.vperm-row .tx{flex:1;font-weight:800;font-size:14px}
.vperm-row small{display:block;font-weight:600;font-size:11px;color:var(--gray,#6b8279)}
.vperm-row button{border:none;border-radius:14px;padding:10px 14px;font-weight:900;font-family:inherit;cursor:pointer;background:var(--p,#00b36e);color:#fff}
.vperm-row button[disabled]{background:#cfdcd6}
.vperm-x{width:100%;margin-top:10px;padding:13px;border:none;border-radius:16px;font-weight:900;font-family:inherit;cursor:pointer;background:#fff;color:var(--ink,#0c1f19)}`;
    document.head.appendChild(s);
  }
};