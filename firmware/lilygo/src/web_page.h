#pragma once
// Página del portal de configuración (se sirve en http://192.168.4.1)
static const char INDEX_HTML[] PROGMEM = R"HTML(<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Track4Race · Tracker</title>
<style>
:root{--b:#14306b;--b2:#1f4fb3;--bg:#f3f5f9;--c:#fff;--t:#1b2230;--m:#6b7486;--ok:#1a9b55;--ko:#d23b3b;--w:#e39b17}
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--t)}
header{background:var(--b);color:#fff;padding:14px 16px;display:flex;align-items:center;gap:10px;position:sticky;top:0;z-index:2}
header b{font-size:18px}header span{opacity:.75;font-size:13px;margin-left:auto}
nav{display:flex;gap:6px;padding:10px 12px;overflow-x:auto;background:#fff;border-bottom:1px solid #e3e7ee;position:sticky;top:50px;z-index:1}
nav button{border:0;background:#eef2f9;color:var(--b);padding:8px 14px;border-radius:18px;font-weight:600;white-space:nowrap}
nav button.on{background:var(--b);color:#fff}
main{max-width:640px;margin:0 auto;padding:12px}
.card{background:var(--c);border-radius:14px;padding:14px 16px;margin-bottom:12px;box-shadow:0 1px 3px rgba(20,48,107,.08)}
h2{font-size:15px;margin:0 0 10px;color:var(--b)}
.row{display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid #f0f2f6;font-size:14px}.row:last-child{border:0}
.row span:first-child{color:var(--m)}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px;background:var(--ko)}.dot.ok{background:var(--ok)}.dot.w{background:var(--w)}
label{display:block;font-size:13px;color:var(--m);margin:10px 0 4px}
input,select{width:100%;padding:10px;border:1px solid #d5dbe6;border-radius:9px;font-size:15px;background:#fff}
.btn{display:inline-block;border:0;background:var(--b);color:#fff;padding:11px 16px;border-radius:10px;font-weight:600;font-size:15px;margin-top:12px;width:100%}
.btn.sec{background:#eef2f9;color:var(--b)}.btn.red{background:#fbeaea;color:var(--ko)}.btn.sm{width:auto;padding:7px 11px;font-size:13px;margin:4px 4px 0 0}
.big{display:flex;gap:8px}.big div{flex:1;text-align:center;background:#f6f8fc;border-radius:10px;padding:10px 4px}
.big b{display:block;font-size:24px;color:var(--b)}.big small{color:var(--m);font-size:12px}
.dev{border:1px solid #e6eaf2;border-radius:10px;padding:10px;margin-top:8px}
.dev .n{font-weight:600}.dev .a{font-family:monospace;font-size:12px;color:var(--m)}
.tag{display:inline-block;font-size:11px;padding:2px 7px;border-radius:9px;background:#e8eefb;color:var(--b);margin-right:4px}
.msg{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);background:var(--t);color:#fff;padding:10px 16px;border-radius:10px;font-size:14px;display:none;z-index:9}
.hint{font-size:12px;color:var(--m);margin-top:6px}
.sec-h{display:none}
</style></head><body>
<header><b>Track4Race</b>&nbsp;Tracker<span id="hid"></span></header>
<nav>
<button data-t="st" class="on">Estado</button><button data-t="bt">Sensores</button>
<button data-t="net">Red móvil</button><button data-t="srv">Servidor</button><button data-t="wifi">WiFi</button>
</nav>
<main>
<section id="st">
 <div class="card"><h2>En directo</h2>
  <div class="big"><div><b id="vhr">–</b><small>pulso</small></div><div><b id="vpw">–</b><small>vatios</small></div><div><b id="vcd">–</b><small>cadencia</small></div></div>
 </div>
 <div class="card"><h2>Seguimiento</h2>
  <div class="row"><span>ID en Track4Race (IMEI)</span><span id="sid">–</span></div>
  <div class="row"><span>Envío a Traccar</span><span id="ssend">–</span></div>
  <div class="row"><span>Frecuencia</span><span id="sfreq">–</span></div>
  <div class="row"><span>Envío por</span><span id="svia">–</span></div>
  <div class="row"><span>Puntos pendientes</span><span id="spend">–</span></div>
  <div class="row"><span>Servidor</span><span id="shost">–</span></div>
  <div class="row" id="serrr"><span>Aviso</span><span id="serr" style="color:var(--ko);text-align:right"></span></div>
 </div>
 <div class="card"><h2>GPS y red</h2>
  <div class="row"><span>GPS</span><span id="sgps">–</span></div>
  <div class="row"><span>Posición</span><span id="spos">–</span></div>
  <div class="row"><span>Operador</span><span id="sop">–</span></div>
  <div class="row"><span>Cobertura</span><span id="scsq">–</span></div>
  <div class="row"><span>Datos móviles</span><span id="sgprs">–</span></div>
  <div class="row"><span>WiFi externa</span><span id="ssta">–</span></div>
  <div class="row"><span>Batería</span><span id="sbat">–</span></div>
  <div class="row"><span>Encendido hace</span><span id="sup">–</span></div>
 </div>
 <div class="card"><h2>Consumo de datos</h2>
  <div class="row"><span>Gastado por la SIM</span><span id="dsim">–</span></div>
  <div id="dbarw" style="display:none;background:#eef2f9;border-radius:6px;height:10px;margin:6px 0 2px"><div id="dbar" style="height:10px;border-radius:6px;background:var(--b);width:0"></div></div>
  <div class="row"><span>Desde</span><span id="dsince">–</span></div>
  <div class="row"><span>Desde que se encendió</span><span id="dboot">–</span></div>
  <div class="row"><span>Por WiFi (no gasta tarifa)</span><span id="dwifi">–</span></div>
  <div class="hint">Estimación: incluye lo que envía y recibe el tracker y lo que añade la red (cabeceras y cifrado). La operadora puede contar un poco distinto.</div>
  <button class="btn sec" onclick="dreset()">Poner el contador a cero</button>
 </div>
 <div class="card"><h2>Actualizar firmware</h2>
  <div class="row"><span>Versión instalada</span><span id="sfw">–</span></div>
  <label>Archivo del firmware (.bin)</label><input type="file" id="fwf" accept=".bin,application/octet-stream">
  <button class="btn" id="bfw" onclick="ota()">Instalar firmware</button>
  <div id="fwp" class="hint">Descarga el .bin en el iPhone (Archivos), elígelo aquí y pulsa Instalar. Tarda menos de un minuto; no apagues el tracker.</div>
 </div>
 <button class="btn red" onclick="reboot()">Reiniciar tracker</button>
</section>

<section id="bt" class="sec-h">
 <div class="card"><h2>Sensores emparejados</h2><div id="paired"></div>
  <div class="hint">El tracker solo se conecta a los sensores emparejados aquí. Muchos sensores solo admiten una conexión Bluetooth: desconéctalos del móvil u otras apps (por ANT+ siguen funcionando con el Garmin).</div>
 </div>
 <div class="card"><h2>Buscar sensores Bluetooth</h2>
  <button class="btn" id="bscan" onclick="scan()">Escanear</button>
  <label style="display:flex;align-items:center;gap:8px;margin-top:10px"><input type="checkbox" id="all" style="width:auto" onchange="drawScan()"> Mostrar todos los dispositivos</label>
  <div id="found"></div>
 </div>
</section>

<section id="net" class="sec-h">
 <div class="card"><h2>APN de la SIM</h2>
  <label>Operador</label>
  <select id="preset" onchange="preset()">
   <option value="">— Elegir —</option>
   <option value="|">Automático (APN que asigna la red)</option>
   <option value="telefonica.es|telefonica|telefonica">Movistar / O2</option>
   <option value="movistar.es|movistar|movistar">Movistar (movistar.es)</option>
   <option value="orangeworld|orange|orange">Orange / Simyo / Jazztel</option>
   <option value="airtelwap.es|wap@wap|wap125">Vodafone</option>
   <option value="internet|">Yoigo</option>
   <option value="internetmas|">MásMóvil</option>
   <option value="gprs.pepephone.com|">Pepephone</option>
   <option value="lowi.private.omv.es|">Lowi</option>
   <option value="internet.digimobil.es|">Digi</option>
   <option value="fi.omv.es|">Finetwork</option>
   <option value="iot.1nce.net|">1NCE (IoT)</option>
   <option value="TM|">Things Mobile (IoT)</option>
   <option value="hologram|">Hologram (IoT)</option>
   <option value="em|">EMnify (IoT)</option>
  </select>
  <label>APN</label><input id="apn" placeholder="vacío = automático">
  <label>Usuario</label><input id="apnUser" autocomplete="off">
  <label>Contraseña</label><input id="apnPass" autocomplete="off">
  <label>PIN de la SIM</label><input id="simPin" inputmode="numeric" placeholder="vacío si no tiene">
  <div class="hint">El PIN se aplica al reiniciar. El APN se aplica al guardar (reconecta los datos).</div>
  <button class="btn" onclick="save('net')">Guardar red móvil</button>
 </div>
 <div class="card"><h2>Tarifa de datos</h2>
  <label>Datos de la tarifa al mes (MB)</label><input id="planMB" inputmode="numeric" placeholder="0 = sin límite (1 GB = 1024 MB)">
  <label>Día de corte (se pone a cero solo)</label>
  <select id="billDay"><option value="0">Ninguno: solo a mano</option></select>
  <div class="hint">El día de corte usa la fecha del GPS. Si la tarifa se renueva un 29, 30 o 31, elige el 28.</div>
  <button class="btn" onclick="save('data')">Guardar tarifa</button>
 </div>
</section>

<section id="srv" class="sec-h">
 <div class="card"><h2>Servidor de seguimiento (Traccar)</h2>
  <label>Servidor</label><input id="host" placeholder="tracking.track4race.com">
  <label>Puerto</label><input id="port" inputmode="numeric">
  <label>Conexión</label><select id="tls"><option value="1">HTTPS (cifrado)</option><option value="0">HTTP</option></select>
  <label>Enviar posición cada</label>
  <select id="sendSec"><option value="1">1 segundo (directo)</option><option value="2">2 segundos</option><option value="3">3 segundos</option><option value="5">5 segundos</option><option value="10">10 segundos</option><option value="15">15 segundos</option><option value="30">30 segundos</option><option value="60">1 minuto</option><option value="120">2 minutos</option><option value="300">5 minutos</option><option value="600">10 minutos</option></select>
  <div class="hint">Con intervalos de más de 1 s se envía la media de pulso, potencia y cadencia de ese intervalo. Menos envíos = menos datos y más batería.</div>
  <label>Servidor de Track4Race (control de sensores)</label><input id="ctlHost" placeholder="track4race.com">
  <div class="hint">Desde Track4Race › Corredores › icono Bluetooth puedes buscar y emparejar los sensores de este tracker a distancia.</div>
  <label>Identificador</label><input id="devId" placeholder="vacío = IMEI del módem">
  <div class="hint">Da de alta en Track4Race › Dispositivos GPS este mismo identificador y asígnalo a un corredor.</div>
  <button class="btn" onclick="save('srv')">Guardar servidor</button>
 </div>
</section>

<section id="wifi" class="sec-h">
 <div class="card"><h2>Conectar a otra WiFi</h2>
  <div class="hint" style="margin-top:0">Un móvil compartiendo datos o cualquier red WiFi. La red del tracker se mantiene.</div>
  <div class="row"><span>Estado</span><span id="wsta">–</span></div>
  <button class="btn sec" id="bws" onclick="wscan()">Buscar redes WiFi</button>
  <div id="nets"></div>
  <label>Red</label><input id="staSsid" maxlength="32" placeholder="nombre de la red">
  <label>Contraseña</label><input id="staPass" autocomplete="off">
  <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="staUse" style="width:auto" checked> Enviar posiciones por esta WiFi cuando esté conectada (4G de respaldo)</label>
  <button class="btn" onclick="saveSta()">Conectar</button>
  <button class="btn red" onclick="forgetSta()">Olvidar esta red</button>
 </div>
 <div class="card"><h2>Red WiFi propia del tracker</h2>
  <label>Nombre de la red (SSID)</label><input id="ssid" maxlength="32">
  <label>Contraseña</label><input id="wpass" placeholder="mínimo 8 caracteres · vacía = abierta">
  <label>Apagar la WiFi tras</label>
  <select id="wifiMin"><option value="0">Nunca (siempre encendida)</option><option value="5">5 minutos</option><option value="10">10 minutos</option><option value="15">15 minutos</option><option value="30">30 minutos</option><option value="60">1 hora</option></select>
  <div class="hint">Solo se apaga si no hay nadie conectado. Para volver a encenderla, pulsa el botón BOOT de la placa. Apagarla en carrera ahorra batería.</div>
  <button class="btn" onclick="save('wifi')">Guardar WiFi</button>
  <div class="hint">Al guardar, la red se reinicia: vuelve a conectarte con el nombre y la contraseña nuevos.</div>
 </div>
</section>
</main>
<div class="msg" id="msg"></div>
<script>
const $=id=>document.getElementById(id);let cfg={},found=[],roles=['Pulso','Potencia','Cadencia'],rcls=[1,2,4],live={conn:[]};
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>{document.querySelectorAll('nav button').forEach(x=>x.classList.remove('on'));b.classList.add('on');
 document.querySelectorAll('main section').forEach(s=>s.classList.add('sec-h'));$(b.dataset.t).classList.remove('sec-h');});
function toast(t){$('msg').textContent=t;$('msg').style.display='block';clearTimeout(window._t);window._t=setTimeout(()=>$('msg').style.display='none',2600)}
async function post(u,d){const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(d||{})});let j={};try{j=await r.json()}catch(e){}if(!r.ok)throw new Error(j.err||'Error');return j}
function v(x){return x<0?'–':x}
function dot(ok,w){return '<span class="dot '+(ok?'ok':(w?'w':''))+'"></span>'}
function csqTxt(c){if(c==99||c<0)return dot(0)+'sin señal';let d=-113+2*c;return dot(c>=10,c>=5)+d+' dBm'}
async function status(){try{const s=await (await fetch('/api/status')).json();live=s;
 $('vhr').textContent=v(s.hr);$('vpw').textContent=v(s.pwr);$('vcd').textContent=v(s.cad);
 $('sid').textContent=s.id||'leyendo…';$('hid').textContent=s.id?('ID '+s.id):'';
 $('ssend').innerHTML=s.lastOk<0?dot(0)+'aún no':(s.lastOk<Math.max(10,s.sendSec*2)?dot(1)+'OK hace '+s.lastOk+' s':dot(0,1)+'hace '+s.lastOk+' s');
 $('spend').textContent=s.pending;$('sfreq').textContent=s.sendSec<60?'cada '+s.sendSec+' s':'cada '+(s.sendSec/60)+' min';$('shost').textContent=s.host;$('serr').textContent=s.err;$('serrr').style.display=s.err?'flex':'none';
 $('sgps').innerHTML=s.fix?dot(1)+s.sats+' satélites':dot(0,1)+'buscando satélites';
 $('spos').textContent=s.fix?(s.lat.toFixed(5)+', '+s.lon.toFixed(5)):'–';
 $('sop').textContent=s.modem?(s.op||'–'):'arrancando módem…';$('scsq').innerHTML=csqTxt(s.csq);$('sgprs').innerHTML=dot(s.gprs)+(s.gprs?'conectado':'desconectado');
 $('sbat').textContent=s.batt<0?'USB / –':s.batt+' %';let u=s.up;$('sup').textContent=(u>3600?Math.floor(u/3600)+' h ':'')+Math.floor(u%3600/60)+' min';
 let w=!s.staSsid?'sin configurar':(s.staConn?dot(1)+s.staSsid+' · '+s.staRssi+' dBm · '+s.staIp:dot(0,1)+'conectando a '+s.staSsid+'…');
 $('ssta').innerHTML=w;$('wsta').innerHTML=w;$('svia').textContent=s.via=='wifi'?'WiFi':'4G (SIM)';if(s.fw)$('sfw').textContent=s.fw;
 if(s.dSim!==undefined){let t=mb(s.dSim);if(s.planMB>0){const p=Math.min(100,s.dSim/s.planMB*100);t+=' de '+mb(s.planMB)+' ('+p.toFixed(0)+' %)';$('dbarw').style.display='block';$('dbar').style.width=p+'%';$('dbar').style.background=p>90?'var(--ko)':p>75?'var(--w)':'var(--b)'}else $('dbarw').style.display='none';
  $('dsim').textContent=t;$('dsince').textContent=(s.dSince||'sin fecha')+(s.billDay?' · se pone a cero el día '+s.billDay:'');$('dboot').textContent=mb(s.dBoot);$('dwifi').textContent=mb(s.dWifi)}
 drawPaired();}catch(e){}}
async function loadCfg(){cfg=await (await fetch('/api/config')).json();
 ['apn','apnUser','apnPass','simPin','host','port','devId','ssid','wpass','ctlHost'].forEach(k=>$(k).value=cfg[k]);$('tls').value=cfg.tls?'1':'0';$('sendSec').value=String(cfg.sendSec);if(!$('sendSec').value){let o=document.createElement('option');o.value=cfg.sendSec;o.text=cfg.sendSec+' s';$('sendSec').add(o);$('sendSec').value=String(cfg.sendSec)}$('wifiMin').value=String(cfg.wifiMin);$('staSsid').value=cfg.staSsid;$('staPass').value=cfg.staPass;$('staUse').checked=cfg.staUse;$('planMB').value=cfg.planMB||'';$('billDay').value=String(cfg.billDay||0);drawPaired()}
async function wscan(){try{await post('/api/wifiscan');$('bws').textContent='Buscando…';$('bws').disabled=true;$('nets').innerHTML='';
 const t=setInterval(async()=>{const r=await (await fetch('/api/wifiscan')).json();if(r.scanning)return;clearInterval(t);
  $('bws').textContent='Buscar de nuevo';$('bws').disabled=false;const n=r.nets.sort((a,b)=>b.rssi-a.rssi);let h='';
  n.forEach(x=>{h+='<div class="dev" style="cursor:pointer" onclick="pickNet(this.dataset.s)" data-s="'+x.ssid.replace(/"/g,'&quot;')+'"><div class="n">'+(x.lock?'🔒 ':'')+x.ssid.replace(/</g,'&lt;')+'</div><div class="a">'+x.rssi+' dBm</div></div>'});
  $('nets').innerHTML=h||'<div class="hint">No se ven redes. Si es el móvil, activa "Compartir internet / Punto de acceso".</div>'},1500)}catch(e){toast(e.message)}}
function pickNet(s){$('staSsid').value=s;$('staPass').value='';$('staPass').focus();$('nets').innerHTML=''}
async function saveSta(){try{await post('/api/config',{section:'sta',staSsid:$('staSsid').value,staPass:$('staPass').value,staUse:$('staUse').checked?'1':'0'});toast('Conectando…');loadCfg()}catch(e){toast(e.message)}}
async function forgetSta(){try{await post('/api/config',{section:'sta',staSsid:'',staPass:'',staUse:'1'});toast('Red olvidada');loadCfg()}catch(e){toast(e.message)}}
function preset(){const p=$('preset').value;if(!p)return;const a=p.split('|');$('apn').value=a[0]||'';$('apnUser').value=a[1]||'';$('apnPass').value=a[2]||''}
function mb(x){return x>=1024?(x/1024).toFixed(2)+' GB':(x>=100?x.toFixed(0):x>=10?x.toFixed(1):x.toFixed(2))+' MB'}
async function dreset(){if(!confirm('¿Poner a cero el contador de datos?'))return;try{await post('/api/datareset');toast('Contador a cero');status()}catch(e){toast(e.message)}}
(function(){const b=$('billDay');for(let i=1;i<=28;i++){const o=document.createElement('option');o.value=i;o.text='Día '+i+' de cada mes';b.add(o)}})();
async function save(sec){const d={section:sec};
 if(sec=='data'){d.planMB=$('planMB').value||'0';d.billDay=$('billDay').value}
 if(sec=='net')['apn','apnUser','apnPass','simPin'].forEach(k=>d[k]=$(k).value);
 if(sec=='srv'){['host','port','devId','sendSec','ctlHost'].forEach(k=>d[k]=$(k).value);d.tls=$('tls').value}
 if(sec=='wifi')['ssid','wpass','wifiMin'].forEach(k=>d[k]=$(k).value);
 try{await post('/api/config',d);toast(sec=='wifi'?'Guardado. La WiFi se reinicia…':'Guardado');loadCfg()}catch(e){toast(e.message)}}
function nameOf(mac){const f=found.find(x=>x.addr.toLowerCase()==mac.toLowerCase());return f&&f.name?f.name:''}
function drawPaired(){if(!cfg.mac)return;let h='';for(let i=0;i<3;i++){const m=cfg.mac[i];
 h+='<div class="dev"><div class="n">'+roles[i]+'</div>';
 if(m){h+='<div class="a">'+dot(live.conn&&live.conn[i],1)+(live.conn&&live.conn[i]?'conectado':'buscando')+' · '+m+' '+nameOf(m)+'</div><button class="btn sm red" onclick="pair('+i+',\'\')">Desemparejar</button>'}
 else h+='<div class="a">sin emparejar</div>';h+='</div>'}$('paired').innerHTML=h}
async function scan(){try{await post('/api/scan');$('bscan').textContent='Buscando…';$('bscan').disabled=true;found=[];drawScan();
 const t=setInterval(async()=>{const r=await (await fetch('/api/scan')).json();found=r.devices;drawScan();
  if(!r.scanning){clearInterval(t);$('bscan').textContent='Escanear de nuevo';$('bscan').disabled=false;if(!found.length)$('found').innerHTML='<div class="hint">No se ha encontrado nada. Despierta los sensores (pedalea / ponte la cinta) y vuelve a escanear.</div>'}},1200)}catch(e){toast(e.message)}}
function drawScan(){const all=$('all').checked;let list=found.filter(d=>all||d.svc).sort((a,b)=>(b.svc?1:0)-(a.svc?1:0)||b.rssi-a.rssi);let h='';
 list.forEach(d=>{h+='<div class="dev"><div class="n">'+(d.name||'(sin nombre)')+'</div><div class="a">'+d.addr+' · '+d.rssi+' dBm</div><div>';
  if(d.svc&1)h+='<span class="tag">pulso</span>';if(d.svc&2)h+='<span class="tag">potencia</span>';if(d.svc&4)h+='<span class="tag">cadencia</span>';
  h+='</div>';for(let i=0;i<3;i++)if(all||(d.svc&rcls[i]))h+='<button class="btn sm" onclick="pair('+i+',\''+d.addr+'\')">Usar como '+roles[i].toLowerCase()+'</button>';h+='</div>'});
 if(found.length&&!list.length)h='<div class="hint">Hay '+found.length+' dispositivos, pero ninguno anuncia pulso, potencia o cadencia. Marca "Mostrar todos".</div>';
 $('found').innerHTML=h}
async function pair(r,m){try{const f=found.find(x=>x.addr.toLowerCase()==String(m).toLowerCase());await post('/api/pair',{role:r,mac:m,name:f&&f.name?f.name:''});toast(m?roles[r]+' emparejado':roles[r]+' desemparejado');loadCfg()}catch(e){toast(e.message)}}
function ota(){const f=$('fwf').files[0];if(!f){toast('Elige primero el archivo .bin');return}
 if(!/\.bin$/i.test(f.name)){toast('Tiene que ser un archivo .bin');return}
 if(!confirm('¿Instalar '+f.name+'? El tracker se reiniciará al terminar.'))return;
 const fd=new FormData();fd.append('firmware',f,f.name);const x=new XMLHttpRequest();$('bfw').disabled=true;
 x.upload.onprogress=e=>{if(e.lengthComputable)$('fwp').textContent='Subiendo… '+Math.round(e.loaded*100/e.total)+' %'};
 x.onload=()=>{let j={};try{j=JSON.parse(x.responseText)}catch(e){}
  if(x.status==200&&j.ok){$('fwp').textContent='Instalado. Reiniciando… vuelve a entrar en unos segundos.';toast('Firmware instalado')}
  else{$('fwp').textContent='Error: '+(j.err||x.status);$('bfw').disabled=false}};
 x.onerror=()=>{$('fwp').textContent='Se cortó la conexión con el tracker. Vuelve a intentarlo.';$('bfw').disabled=false};
 x.open('POST','/api/update');x.send(fd)}
async function reboot(){if(!confirm('¿Reiniciar el tracker?'))return;await post('/api/reboot');toast('Reiniciando…')}
loadCfg();status();setInterval(status,2000);
</script></body></html>)HTML";
