// Track4Race tracker para LilyGO T-SIM7670G-S3 Standard
// - GPS del SIM7670G cada segundo
// - Pulso (0x180D), potencia (0x1818) y cadencia (0x1816) por Bluetooth LE
// - Envío a Traccar por protocolo OsmAnd (HTTPS o HTTP) con conexión persistente
// - Tiempo real primero (1.5): la posición más reciente sale siempre antes que
//   cualquier otra cosa; lo atrasado y el control de sensores van en los huecos
// - Sin cobertura: guarda los puntos y los manda al volver la red
// - Portal WiFi de configuración (192.168.4.1): sensores BLE, APN, servidor y WiFi
// - Actualización por WiFi (1.5): «Actualizar firmware» en el portal, desde el iPhone

#include <Arduino.h>
#include "config.h"
#include "utilities.h"

#include <TinyGsmClient.h>
#include <NimBLEDevice.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <Preferences.h>
#include <mutex>
#include <ArduinoJson.h>
#include <Update.h>
#include "web_page.h"

#ifndef SerialAT
#define SerialAT Serial1
#endif
#ifndef MODEM_POWERON_PULSE_WIDTH_MS
#define MODEM_POWERON_PULSE_WIDTH_MS 1000
#endif
#ifndef CFG_WIFI_PASS
#define CFG_WIFI_PASS "track4race"
#endif
#define BOOT_BUTTON_PIN 0
#define FW_VERSION "1.5.2"

TinyGsm modem(SerialAT);
TinyGsmClientSecure clientTls(modem, 0);
TinyGsmClientSecure clientCtl(modem, 1);   // control remoto de sensores (Track4Race)
TinyGsmClient       clientTcp(modem, 2);
WiFiClientSecure    wifiTls;
WiFiClientSecure    wifiCtl;
WiFiClient          wifiTcp;

// ============================================================
//  Configuración (guardada en la flash, editable desde el portal)
// ============================================================
struct Cfg {
  String apn, apnUser, apnPass, simPin;
  String host; uint16_t port; bool tls; String devId;
  String ssid, wpass; uint16_t wifiMin;
  String staSsid, staPass; bool staUse;
  uint16_t sendSec;                    // cada cuántos segundos se envía una posición
  String mac[3];                       // 0 pulso, 1 potencia, 2 cadencia
  String mname[3];                     // nombre de cada sensor emparejado
  String ctlHost;                      // servidor de Track4Race (control remoto de sensores)
  uint32_t planMB;                     // datos de la tarifa al mes (MB, 0 = sin límite)
  uint8_t billDay;                     // día de corte de la tarifa (1-28, 0 = solo a mano)
};
Cfg cfg;
std::mutex mx;                         // protege cfg y st
Preferences prefs;

volatile bool g_staRestart = false;
volatile bool g_reconnectNet = false, g_reconnectSrv = false, g_restartWifi = false, g_reboot = false;

static void loadCfg() {
  prefs.begin("t4r", true);
  cfg.apn     = prefs.getString("apn", CFG_APN);
  cfg.apnUser = prefs.getString("apnUser", CFG_APN_USER);
  cfg.apnPass = prefs.getString("apnPass", CFG_APN_PASS);
  cfg.simPin  = prefs.getString("simPin", CFG_SIM_PIN);
  cfg.host    = prefs.getString("host", CFG_SERVER_HOST);
  cfg.port    = prefs.getUShort("port", CFG_SERVER_PORT);
  cfg.tls     = prefs.getBool("tls", CFG_USE_TLS);
  cfg.devId   = prefs.getString("devId", CFG_DEVICE_ID);
  cfg.ssid    = prefs.getString("ssid", "");
  cfg.wpass   = prefs.getString("wpass", CFG_WIFI_PASS);
  cfg.wifiMin = prefs.getUShort("wifiMin", 0);
  cfg.staSsid = prefs.getString("staSsid", "");
  cfg.staPass = prefs.getString("staPass", "");
  cfg.staUse  = prefs.getBool("staUse", true);
  cfg.sendSec = prefs.getUShort("sendSec", CFG_SEND_INTERVAL_MS / 1000 ? CFG_SEND_INTERVAL_MS / 1000 : 1);
  cfg.mac[0]  = prefs.getString("macHr", CFG_HR_MAC);
  cfg.mac[1]  = prefs.getString("macPwr", CFG_POWER_MAC);
  cfg.mac[2]  = prefs.getString("macCsc", CFG_CSC_MAC);
  cfg.mname[0] = prefs.getString("nmHr", ""); cfg.mname[1] = prefs.getString("nmPwr", ""); cfg.mname[2] = prefs.getString("nmCsc", "");
  cfg.ctlHost = prefs.getString("ctlHost", CFG_CTL_HOST);
  cfg.planMB  = prefs.getULong("planMB", 0);
  cfg.billDay = prefs.getUChar("billDay", 0);
  prefs.end();
  if (cfg.ssid.length() == 0) {
    uint64_t id = ESP.getEfuseMac();
    char s[24]; snprintf(s, sizeof(s), "T4R-%04X", (unsigned)((id >> 32) & 0xFFFF));
    cfg.ssid = s;
  }
}

static void saveCfg() {           // llamar con mx bloqueado
  prefs.begin("t4r", false);
  prefs.putString("apn", cfg.apn);         prefs.putString("apnUser", cfg.apnUser);
  prefs.putString("apnPass", cfg.apnPass); prefs.putString("simPin", cfg.simPin);
  prefs.putString("host", cfg.host);       prefs.putUShort("port", cfg.port);
  prefs.putBool("tls", cfg.tls);           prefs.putString("devId", cfg.devId);
  prefs.putString("ssid", cfg.ssid);       prefs.putString("wpass", cfg.wpass);
  prefs.putUShort("wifiMin", cfg.wifiMin);
  prefs.putString("staSsid", cfg.staSsid); prefs.putString("staPass", cfg.staPass);
  prefs.putBool("staUse", cfg.staUse);
  prefs.putUShort("sendSec", cfg.sendSec);
  prefs.putString("macHr", cfg.mac[0]);    prefs.putString("macPwr", cfg.mac[1]);
  prefs.putString("macCsc", cfg.mac[2]);
  prefs.putString("nmHr", cfg.mname[0]); prefs.putString("nmPwr", cfg.mname[1]); prefs.putString("nmCsc", cfg.mname[2]);
  prefs.putString("ctlHost", cfg.ctlHost);
  prefs.putULong("planMB", cfg.planMB);
  prefs.putUChar("billDay", cfg.billDay);
  prefs.end();
}

// ============================================================
//  Estado (para la página de estado)
// ============================================================
struct Status {
  String imei, op; int csq = 99; bool gprs = false, modemOk = false;
  bool fix = false; int sats = 0; float lat = 0, lon = 0;
  uint32_t lastOkMs = 0; int lastHttp = 0; String lastErr; bool viaWifi = false;
};
Status st;
String g_deviceId;

// ============================================================
//  Contador de datos (consumo de la tarifa)
//  Cuenta lo que el tracker envía y recibe por la SIM (y aparte por WiFi), con una
//  estimación de lo que añade la red: cabeceras TCP/IP, registros TLS y el saludo TLS
//  de cada conexión nueva. Es una estimación: la operadora puede contar algo distinto.
// ============================================================
#define OVH_PKT       52      // cabeceras IP + TCP de cada paquete
#define OVH_TLS_REC   29      // cabecera y cifrado de cada registro TLS
#define OVH_TLS_HS  5500      // saludo TLS de una conexión nueva (certificados incluidos)
#define OVH_TCP_HS   300      // abrir y cerrar una conexión TCP + DNS
struct DataMeter {
  uint64_t sim = 0, wifi = 0;          // desde la última puesta a cero
  uint64_t simBoot = 0;                // SIM desde que se encendió
  String since;                        // fecha de la puesta a cero
  uint32_t cycle = 0;                  // ciclo de la tarifa (aaaamm) de la última puesta a cero automática
  uint64_t savedSim = 0, savedWifi = 0;
} dm;
volatile int g_year = 0, g_month = 0, g_day = 0;   // fecha del GPS

static void dmLoad() {
  prefs.begin("t4rdata", true);
  dm.sim = prefs.getULong64("sim", 0); dm.wifi = prefs.getULong64("wifi", 0);
  dm.since = prefs.getString("since", ""); dm.cycle = prefs.getULong("cycle", 0);
  prefs.end();
  dm.savedSim = dm.sim; dm.savedWifi = dm.wifi;
}
static void dmSave() {                 // llamar con mx bloqueado
  prefs.begin("t4rdata", false);
  prefs.putULong64("sim", dm.sim); prefs.putULong64("wifi", dm.wifi);
  prefs.putString("since", dm.since); prefs.putULong("cycle", dm.cycle);
  prefs.end();
  dm.savedSim = dm.sim; dm.savedWifi = dm.wifi;
}
static String gpsDate() {
  if (g_year < 2020) return "";
  char b[12]; snprintf(b, sizeof(b), "%02d/%02d/%04d", g_day, g_month, g_year); return b;
}
static void dmReset(const char* why) {  // llamar con mx bloqueado
  dm.sim = 0; dm.wifi = 0;
  dm.since = gpsDate();
  dmSave();
  Serial.printf("[DATOS] Contador a cero (%s)\n", why);
}
volatile size_t bCount = 0;

// ============================================================
//  Datos de sensores
// ============================================================
volatile int      g_hr = -1,     g_power = -1,     g_cadPwr = -1,     g_cadCsc = -1;
volatile uint32_t g_hrMs = 0,    g_powerMs = 0,    g_cadPwrMs = 0,    g_cadCscMs = 0;

struct CrankState { bool init = false; uint16_t revs = 0, t = 0; uint32_t lastChangeMs = 0; };
CrankState crankPwr, crankCsc;

static void updateCrank(CrankState& s, uint16_t revs, uint16_t t,
                        volatile int& cadOut, volatile uint32_t& cadMs) {
  uint32_t now = millis();
  if (s.init) {
    uint16_t dRev = revs - s.revs;
    uint16_t dT   = t - s.t;
    if (dRev > 0 && dT > 0) {
      int rpm = (int)((uint32_t)dRev * 60u * 1024u / dT);
      if (rpm < 250) cadOut = rpm;
      s.lastChangeMs = now;
    } else if (now - s.lastChangeMs > 3000) {
      cadOut = 0;
    }
  } else {
    s.lastChangeMs = now;
  }
  s.revs = revs; s.t = t; s.init = true;
  cadMs = now;
}

static void onHr(NimBLERemoteCharacteristic*, uint8_t* d, size_t len, bool) {
  if (len < 2) return;
  int bpm;
  if (d[0] & 0x01) { if (len < 3) return; bpm = d[1] | (d[2] << 8); }
  else bpm = d[1];
  g_hr = bpm; g_hrMs = millis();
}

static void onPower(NimBLERemoteCharacteristic*, uint8_t* d, size_t len, bool) {
  if (len < 4) return;
  uint16_t flags = d[0] | (d[1] << 8);
  int16_t watts  = (int16_t)(d[2] | (d[3] << 8));
  g_power = watts < 0 ? 0 : watts; g_powerMs = millis();
  size_t i = 4;
  if (flags & 0x0001) i += 1;
  if (flags & 0x0004) i += 2;
  if (flags & 0x0010) i += 6;
  if ((flags & 0x0020) && len >= i + 4) {
    uint16_t revs = d[i] | (d[i + 1] << 8);
    uint16_t t    = d[i + 2] | (d[i + 3] << 8);
    updateCrank(crankPwr, revs, t, g_cadPwr, g_cadPwrMs);
  }
}

static void onCsc(NimBLERemoteCharacteristic*, uint8_t* d, size_t len, bool) {
  if (len < 1) return;
  uint8_t flags = d[0];
  size_t i = 1;
  if (flags & 0x01) i += 6;
  if ((flags & 0x02) && len >= i + 4) {
    uint16_t revs = d[i] | (d[i + 1] << 8);
    uint16_t t    = d[i + 2] | (d[i + 3] << 8);
    updateCrank(crankCsc, revs, t, g_cadCsc, g_cadCscMs);
  }
}

static int freshValue(volatile int& v, volatile uint32_t& ms) {
  return (v >= 0 && millis() - ms < CFG_SENSOR_TIMEOUT_MS) ? v : -1;
}

// ============================================================
//  Sensores BLE
// ============================================================
struct SensorLink {
  const char* name;
  uint16_t svc, chr;
  NimBLERemoteCharacteristic::notify_callback cb;
  NimBLEClient* client;
  NimBLEAddress pending;
  volatile bool hasPending;
  volatile bool dropReq;
  String mac;                 // copia de cfg.mac[i] que usa la tarea BLE
};

SensorLink links[3] = {
  {"pulso",    0x180D, 0x2A37, onHr,    nullptr, NimBLEAddress(), false, false, ""},
  {"potencia", 0x1818, 0x2A63, onPower, nullptr, NimBLEAddress(), false, false, ""},
  {"cadencia", 0x1816, 0x2A5B, onCsc,   nullptr, NimBLEAddress(), false, false, ""},
};

// Dispositivos vistos en el escaneo (para el portal)
struct Seen { char addr[18]; char name[32]; int rssi; uint8_t svc; uint32_t ms; };
#define MAX_SEEN 40
Seen seen[MAX_SEEN];
int seenCount = 0;
std::mutex seenMx;
volatile uint32_t g_uiScanUntil = 0;

static bool linkBusy(const SensorLink& l) {
  return l.hasPending || (l.client && l.client->isConnected());
}

static bool isClaimed(const NimBLEAddress& a) {
  for (auto& l : links) {
    if (l.hasPending && l.pending == a) return true;
    if (l.client && l.client->isConnected() && l.client->getPeerAddress() == a) return true;
  }
  return false;
}

static void rememberSeen(const NimBLEAdvertisedDevice* dev) {
  uint8_t svc = 0;
  if (dev->isAdvertisingService(NimBLEUUID((uint16_t)0x180D))) svc |= 1;
  if (dev->isAdvertisingService(NimBLEUUID((uint16_t)0x1818))) svc |= 2;
  if (dev->isAdvertisingService(NimBLEUUID((uint16_t)0x1816))) svc |= 4;
  std::string addr = dev->getAddress().toString();
  std::string name = dev->getName();
  std::lock_guard<std::mutex> lk(seenMx);
  int idx = -1;
  for (int i = 0; i < seenCount; i++) if (strcasecmp(seen[i].addr, addr.c_str()) == 0) { idx = i; break; }
  if (idx < 0) {
    if (seenCount >= MAX_SEEN) return;
    idx = seenCount++;
    strlcpy(seen[idx].addr, addr.c_str(), sizeof(seen[idx].addr));
    seen[idx].name[0] = 0; seen[idx].svc = 0;
  }
  if (name.length()) strlcpy(seen[idx].name, name.c_str(), sizeof(seen[idx].name));
  seen[idx].svc |= svc;
  seen[idx].rssi = dev->getRSSI();
  seen[idx].ms = millis();
}

class ScanCb : public NimBLEScanCallbacks {
  void onResult(const NimBLEAdvertisedDevice* dev) override {
    rememberSeen(dev);
    for (auto& l : links) {
      if (l.mac.length() == 0 || linkBusy(l)) continue;      // solo sensores emparejados
      if (strcasecmp(dev->getAddress().toString().c_str(), l.mac.c_str()) != 0) continue;
      if (isClaimed(dev->getAddress())) continue;
      l.pending = dev->getAddress();
      l.hasPending = true;
      Serial.printf("[BLE] Encontrado sensor de %s: %s\n", l.name, l.mac.c_str());
      break;
    }
  }
} scanCb;

static void connectLink(SensorLink& l) {
  NimBLEAddress addr = l.pending;
  if (!l.client) l.client = NimBLEDevice::createClient();
  bool ok = l.client->connect(addr);
  NimBLERemoteCharacteristic* c = nullptr;
  if (ok) {
    NimBLERemoteService* s = l.client->getService(NimBLEUUID(l.svc));
    if (s) c = s->getCharacteristic(NimBLEUUID(l.chr));
    ok = c && c->canNotify() && c->subscribe(true, l.cb);
  }
  if (ok) Serial.printf("[BLE] Conectado %s: %s\n", l.name, addr.toString().c_str());
  else {
    Serial.printf("[BLE] Fallo al conectar %s (%s)\n", l.name, addr.toString().c_str());
    if (l.client->isConnected()) l.client->disconnect();
  }
  l.hasPending = false;
}

static void bleTask(void*) {
  NimBLEDevice::init("");
  NimBLEScan* scan = NimBLEDevice::getScan();
  scan->setScanCallbacks(&scanCb, false);
  scan->setActiveScan(true);
  scan->setInterval(100);
  scan->setWindow(99);

  for (;;) {
    { // recoge cambios de emparejado hechos desde el portal
      std::lock_guard<std::mutex> lk(mx);
      for (int i = 0; i < 3; i++) {
        if (!links[i].mac.equalsIgnoreCase(cfg.mac[i])) {
          links[i].mac = cfg.mac[i];
          links[i].dropReq = true;
          links[i].hasPending = false;
        }
      }
    }
    bool needScan = false;
    for (auto& l : links) {
      if (l.dropReq) {
        l.dropReq = false;
        if (l.client && l.client->isConnected()) l.client->disconnect();
      }
      if (l.mac.length() == 0) continue;
      if (l.client && l.client->isConnected()) continue;
      needScan = true;
      if (l.hasPending) {
        if (scan->isScanning()) scan->stop();
        connectLink(l);
      }
    }
    bool uiScan = (int32_t)(g_uiScanUntil - millis()) > 0;
    if ((needScan || uiScan) && !scan->isScanning()) scan->start(3000, false);
    vTaskDelay(pdMS_TO_TICKS(300));
  }
}

// ============================================================
//  Puntos y búfer sin cobertura
// ============================================================
struct Point {
  float lat, lon, speedKn, alt, course, hdop;
  char ts[21];
  int16_t hr, pwr, cad;
  int8_t batt;
};

Point backlog[CFG_BUFFER_SIZE];
size_t bHead = 0;

static void backlogPush(const Point& p) {
  if (bCount == CFG_BUFFER_SIZE) { bHead = (bHead + 1) % CFG_BUFFER_SIZE; bCount--; }
  backlog[(bHead + bCount) % CFG_BUFFER_SIZE] = p;
  bCount++;
}

static int8_t batteryPercent() {
#ifdef BOARD_BAT_ADC_PIN
  uint32_t mv = analogReadMilliVolts(BOARD_BAT_ADC_PIN) * 2;
  if (mv < 3000) return -1;
  int pct = (int)(mv - 3300) * 100 / (4200 - 3300);
  return (int8_t)constrain(pct, 0, 100);
#else
  return -1;
#endif
}

// ============================================================
//  Portal WiFi
// ============================================================
WebServer server(80);
DNSServer dns;
volatile bool g_wifiOn = false;
uint32_t wifiOnSince = 0;

static String jsonEsc(const String& s) {
  String o; o.reserve(s.length() + 4);
  for (size_t i = 0; i < s.length(); i++) {
    char c = s[i];
    if (c == '"' || c == '\\') { o += '\\'; o += c; }
    else if ((uint8_t)c < 0x20) o += ' ';
    else o += c;
  }
  return o;
}

uint32_t staTryMs = 0;            // inicio del último intento de conexión a la WiFi externa
bool staTrying = false;

static void staBegin() {
  String s, p;
  { std::lock_guard<std::mutex> lk(mx); s = cfg.staSsid; p = cfg.staPass; }
  if (!s.length()) { staTrying = false; return; }
  Serial.printf("[WIFI] Conectando a la red \"%s\"...\n", s.c_str());
  if (p.length()) WiFi.begin(s.c_str(), p.c_str()); else WiFi.begin(s.c_str());
  staTryMs = millis(); staTrying = true;
}

static bool staConfigured() { std::lock_guard<std::mutex> lk(mx); return cfg.staSsid.length() > 0; }

static void startWifi() {
  String ssid, pass;
  { std::lock_guard<std::mutex> lk(mx); ssid = cfg.ssid; pass = cfg.wpass; }
  WiFi.persistent(false);
  WiFi.setAutoReconnect(false);
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAPConfig(IPAddress(192, 168, 4, 1), IPAddress(192, 168, 4, 1), IPAddress(255, 255, 255, 0));
  bool ok = pass.length() >= 8 ? WiFi.softAP(ssid.c_str(), pass.c_str()) : WiFi.softAP(ssid.c_str());
  dns.start(53, "*", WiFi.softAPIP());
  g_wifiOn = ok;
  wifiOnSince = millis();
  Serial.printf("[WIFI] Red \"%s\" %s - entra en http://192.168.4.1\n", ssid.c_str(), ok ? "activa" : "ERROR");
  if (WiFi.status() != WL_CONNECTED) staBegin();
}

static void stopWifi() {
  dns.stop();
  WiFi.softAPdisconnect(true);
  WiFi.mode(staConfigured() ? WIFI_STA : WIFI_OFF);    // la WiFi externa sigue si está configurada
  g_wifiOn = false;
  Serial.println("[WIFI] Apagada (pulsa BOOT para encenderla)");
}

static void sendJson(const String& s) {
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", s);
}

static void handleStatus() {
  String j = "{";
  {
    std::lock_guard<std::mutex> lk(mx);
    j += "\"id\":\"" + jsonEsc(g_deviceId) + "\",";
    j += "\"imei\":\"" + jsonEsc(st.imei) + "\",";
    j += "\"modem\":" + String(st.modemOk ? "true" : "false") + ",";
    j += "\"op\":\"" + jsonEsc(st.op) + "\",";
    j += "\"csq\":" + String(st.csq) + ",";
    j += "\"gprs\":" + String(st.gprs ? "true" : "false") + ",";
    j += "\"fix\":" + String(st.fix ? "true" : "false") + ",";
    j += "\"sats\":" + String(st.sats) + ",";
    j += "\"lat\":" + String(st.lat, 6) + ",\"lon\":" + String(st.lon, 6) + ",";
    j += "\"lastOk\":" + String(st.lastOkMs ? (long)((millis() - st.lastOkMs) / 1000) : -1L) + ",";
    j += "\"lastHttp\":" + String(st.lastHttp) + ",";
    j += "\"err\":\"" + jsonEsc(st.lastErr) + "\",";
    j += "\"host\":\"" + jsonEsc(cfg.host) + "\",";
    j += "\"sendSec\":" + String(cfg.sendSec) + ",";
    j += "\"dSim\":" + String((double)dm.sim / 1048576.0, 3) + ",\"dWifi\":" + String((double)dm.wifi / 1048576.0, 3) + ",";
    j += "\"dBoot\":" + String((double)dm.simBoot / 1048576.0, 3) + ",\"dSince\":\"" + jsonEsc(dm.since) + "\",";
    j += "\"planMB\":" + String(cfg.planMB) + ",\"billDay\":" + String(cfg.billDay) + ",";
  }
  j += "\"pending\":" + String((unsigned)bCount) + ",";
  {
    bool sc = WiFi.status() == WL_CONNECTED;
    String ss; bool via; { std::lock_guard<std::mutex> lk(mx); ss = cfg.staSsid; via = st.viaWifi; }
    j += "\"staSsid\":\"" + jsonEsc(ss) + "\",\"staConn\":" + String(sc ? "true" : "false") + ",";
    j += "\"staIp\":\"" + (sc ? WiFi.localIP().toString() : String("")) + "\",";
    j += "\"staRssi\":" + String(sc ? WiFi.RSSI() : 0) + ",\"via\":\"" + String(via ? "wifi" : "4g") + "\",";
  }
  j += "\"hr\":" + String(freshValue(g_hr, g_hrMs)) + ",";
  j += "\"pwr\":" + String(freshValue(g_power, g_powerMs)) + ",";
  int cad = freshValue(g_cadPwr, g_cadPwrMs); if (cad < 0) cad = freshValue(g_cadCsc, g_cadCscMs);
  j += "\"cad\":" + String(cad) + ",";
  j += "\"batt\":" + String(batteryPercent()) + ",";
  j += "\"conn\":[";
  for (int i = 0; i < 3; i++) {
    if (i) j += ",";
    j += (links[i].client && links[i].client->isConnected()) ? "true" : "false";
  }
  j += "],\"up\":" + String(millis() / 1000) + ",\"fw\":\"" FW_VERSION "\"}";
  sendJson(j);
}

static void handleGetConfig() {
  String j = "{";
  std::lock_guard<std::mutex> lk(mx);
  j += "\"apn\":\"" + jsonEsc(cfg.apn) + "\",\"apnUser\":\"" + jsonEsc(cfg.apnUser) + "\",";
  j += "\"apnPass\":\"" + jsonEsc(cfg.apnPass) + "\",\"simPin\":\"" + jsonEsc(cfg.simPin) + "\",";
  j += "\"host\":\"" + jsonEsc(cfg.host) + "\",\"port\":" + String(cfg.port) + ",";
  j += "\"tls\":" + String(cfg.tls ? "true" : "false") + ",\"devId\":\"" + jsonEsc(cfg.devId) + "\",";
  j += "\"ssid\":\"" + jsonEsc(cfg.ssid) + "\",\"wpass\":\"" + jsonEsc(cfg.wpass) + "\",";
  j += "\"wifiMin\":" + String(cfg.wifiMin) + ",";
  j += "\"staSsid\":\"" + jsonEsc(cfg.staSsid) + "\",\"staPass\":\"" + jsonEsc(cfg.staPass) + "\",";
  j += "\"staUse\":" + String(cfg.staUse ? "true" : "false") + ",";
  j += "\"sendSec\":" + String(cfg.sendSec) + ",";
  j += "\"ctlHost\":\"" + jsonEsc(cfg.ctlHost) + "\",";
  j += "\"planMB\":" + String(cfg.planMB) + ",\"billDay\":" + String(cfg.billDay) + ",";
  j += "\"mac\":[\"" + jsonEsc(cfg.mac[0]) + "\",\"" + jsonEsc(cfg.mac[1]) + "\",\"" + jsonEsc(cfg.mac[2]) + "\"]}";
  sendJson(j);
}

static void handleSaveConfig() {
  String section = server.arg("section");
  String err;
  {
    std::lock_guard<std::mutex> lk(mx);
    if (section == "net") {
      cfg.apn = server.arg("apn"); cfg.apn.trim();
      cfg.apnUser = server.arg("apnUser"); cfg.apnPass = server.arg("apnPass");
      cfg.simPin = server.arg("simPin"); cfg.simPin.trim();
      g_reconnectNet = true;
    } else if (section == "srv") {
      String h = server.arg("host"); h.trim();
      long p = server.arg("port").toInt();
      if (h.length() == 0 || p <= 0 || p > 65535) err = "Servidor o puerto no válido";
      else {
        cfg.host = h; cfg.port = (uint16_t)p; cfg.tls = server.arg("tls") == "1";
        cfg.devId = server.arg("devId"); cfg.devId.trim();
        cfg.sendSec = (uint16_t)constrain(server.arg("sendSec").toInt(), 1L, 3600L);
        if (server.hasArg("ctlHost")) { cfg.ctlHost = server.arg("ctlHost"); cfg.ctlHost.trim(); }
        g_reconnectSrv = true;
      }
    } else if (section == "wifi") {
      String s = server.arg("ssid"); s.trim();
      String p = server.arg("wpass");
      if (s.length() == 0 || s.length() > 32) err = "El nombre de la WiFi debe tener entre 1 y 32 caracteres";
      else if (p.length() > 0 && p.length() < 8) err = "La contraseña debe tener al menos 8 caracteres (o vacía = red abierta)";
      else {
        cfg.ssid = s; cfg.wpass = p;
        cfg.wifiMin = (uint16_t)constrain(server.arg("wifiMin").toInt(), 0L, 600L);
        g_restartWifi = true;
      }
    } else if (section == "sta") {
      String s = server.arg("staSsid"); s.trim();
      if (s.length() > 32) err = "Nombre de red demasiado largo";
      else {
        cfg.staSsid = s; cfg.staPass = server.arg("staPass");
        cfg.staUse = server.arg("staUse") != "0";
        g_staRestart = true;
      }
    } else if (section == "data") {
      cfg.planMB = (uint32_t)constrain(server.arg("planMB").toInt(), 0L, 10000000L);
      uint8_t bd = (uint8_t)constrain(server.arg("billDay").toInt(), 0L, 28L);
      if (bd != cfg.billDay) dm.cycle = 0;           // día nuevo: empieza a contar el ciclo desde ahora
      cfg.billDay = bd;
    } else err = "Sección desconocida";
    if (!err.length()) saveCfg();
  }
  if (err.length()) server.send(400, "application/json", "{\"ok\":false,\"err\":\"" + jsonEsc(err) + "\"}");
  else sendJson("{\"ok\":true}");
}

static void handleScanStart() {
  { std::lock_guard<std::mutex> lk(seenMx); seenCount = 0; }
  g_uiScanUntil = millis() + 12000;
  sendJson("{\"ok\":true}");
}

static void handleScanList() {
  String j = "{\"scanning\":";
  j += ((int32_t)(g_uiScanUntil - millis()) > 0) ? "true" : "false";
  j += ",\"devices\":[";
  std::lock_guard<std::mutex> lk(seenMx);
  for (int i = 0; i < seenCount; i++) {
    if (i) j += ",";
    j += "{\"addr\":\"" + String(seen[i].addr) + "\",\"name\":\"" + jsonEsc(String(seen[i].name)) +
         "\",\"rssi\":" + String(seen[i].rssi) + ",\"svc\":" + String(seen[i].svc) + "}";
  }
  j += "]}";
  sendJson(j);
}

static void handleWifiScanStart() {
  if (WiFi.getMode() == WIFI_AP) WiFi.mode(WIFI_AP_STA);
  WiFi.scanDelete();
  int r = WiFi.scanNetworks(true, false);
  sendJson(String("{\"ok\":") + (r == WIFI_SCAN_FAILED ? "false" : "true") + "}");
}

static void handleWifiScanList() {
  int n = WiFi.scanComplete();
  if (n == WIFI_SCAN_RUNNING) { sendJson("{\"scanning\":true,\"nets\":[]}"); return; }
  String j = "{\"scanning\":false,\"nets\":[";
  bool first = true;
  for (int i = 0; i < n; i++) {
    String ss = WiFi.SSID(i);
    if (!ss.length()) continue;
    bool dup = false;                          // misma red en varios puntos: solo la más fuerte
    for (int k = 0; k < i; k++) if (WiFi.SSID(k) == ss && WiFi.RSSI(k) >= WiFi.RSSI(i)) { dup = true; break; }
    if (dup) continue;
    if (!first) j += ",";
    first = false;
    j += "{\"ssid\":\"" + jsonEsc(ss) + "\",\"rssi\":" + String(WiFi.RSSI(i)) +
         ",\"lock\":" + String(WiFi.encryptionType(i) == WIFI_AUTH_OPEN ? "false" : "true") + "}";
  }
  j += "]}";
  sendJson(j);
}

static void handlePair() {
  int role = server.arg("role").toInt();
  String mac = server.arg("mac"); mac.trim(); mac.toLowerCase();
  if (role < 0 || role > 2) { server.send(400, "application/json", "{\"ok\":false}"); return; }
  {
    std::lock_guard<std::mutex> lk(mx);
    for (int i = 0; i < 3; i++) if (i != role && mac.length() && cfg.mac[i].equalsIgnoreCase(mac)) { cfg.mac[i] = ""; cfg.mname[i] = ""; }
    cfg.mac[role] = mac;
    cfg.mname[role] = server.arg("name");
    saveCfg();
  }
  sendJson("{\"ok\":true}");
}

// ---- Actualización del firmware por WiFi (archivo .bin subido desde el portal) ----
static String g_otaErr;
static void handleOtaDone() {
  bool ok = !Update.hasError() && !g_otaErr.length();
  server.sendHeader("Connection", "close");
  if (ok) { { std::lock_guard<std::mutex> lk(mx); dmSave(); } sendJson("{\"ok\":true}"); g_reboot = true; Serial.println("[OTA] Firmware nuevo instalado, reiniciando"); }
  else server.send(500, "application/json", "{\"ok\":false,\"err\":\"" + jsonEsc(g_otaErr.length() ? g_otaErr : String(Update.errorString())) + "\"}");
}
static void handleOtaUpload() {
  HTTPUpload& up = server.upload();
  if (up.status == UPLOAD_FILE_START) {
    g_otaErr = "";
    Serial.printf("[OTA] Recibiendo %s\n", up.filename.c_str());
    if (!Update.begin(UPDATE_SIZE_UNKNOWN)) g_otaErr = "No hay espacio para el firmware nuevo";
  } else if (up.status == UPLOAD_FILE_WRITE) {
    if (!g_otaErr.length() && up.totalSize == 0 && up.currentSize && up.buf[0] != 0xE9) {   // no es un firmware de ESP32
      g_otaErr = "Ese archivo no es un firmware (.bin) del tracker"; Update.abort();
    }
    if (!g_otaErr.length() && Update.write(up.buf, up.currentSize) != up.currentSize) g_otaErr = Update.errorString();
  } else if (up.status == UPLOAD_FILE_END) {
    if (!g_otaErr.length() && !Update.end(true)) g_otaErr = Update.errorString();
    else if (!g_otaErr.length()) Serial.printf("[OTA] %u bytes OK\n", (unsigned)up.totalSize);
  } else if (up.status == UPLOAD_FILE_ABORTED) {
    Update.abort(); g_otaErr = "Subida interrumpida";
  }
}

static void webTask(void*) {
  pinMode(BOOT_BUTTON_PIN, INPUT_PULLUP);
  startWifi();
  server.on("/", HTTP_GET, []() { server.send_P(200, "text/html; charset=utf-8", INDEX_HTML); });
  server.on("/api/status", HTTP_GET, handleStatus);
  server.on("/api/config", HTTP_GET, handleGetConfig);
  server.on("/api/config", HTTP_POST, handleSaveConfig);
  server.on("/api/scan", HTTP_POST, handleScanStart);
  server.on("/api/scan", HTTP_GET, handleScanList);
  server.on("/api/pair", HTTP_POST, handlePair);
  server.on("/api/wifiscan", HTTP_POST, handleWifiScanStart);
  server.on("/api/wifiscan", HTTP_GET, handleWifiScanList);
  server.on("/api/reboot", HTTP_POST, []() { { std::lock_guard<std::mutex> lk(mx); dmSave(); } sendJson("{\"ok\":true}"); g_reboot = true; });
  server.on("/api/datareset", HTTP_POST, []() { { std::lock_guard<std::mutex> lk(mx); dmReset("a mano"); } sendJson("{\"ok\":true}"); });
  server.on("/api/update", HTTP_POST, handleOtaDone, handleOtaUpload);
  server.onNotFound([]() {           // portal cautivo: cualquier dirección lleva al menú
    server.sendHeader("Location", "http://192.168.4.1/", true);
    server.send(302, "text/plain", "");
  });
  server.begin();

  uint32_t btnDown = 0;
  for (;;) {
    bool staUp = WiFi.status() == WL_CONNECTED;
    if (g_wifiOn) dns.processNextRequest();
    if (g_wifiOn || staUp) server.handleClient();

    // WiFi externa: reintenta sin bloquear el punto de acceso
    if (g_staRestart) {
      g_staRestart = false;
      vTaskDelay(pdMS_TO_TICKS(500));
      WiFi.disconnect(false);
      if (!staConfigured()) { staTrying = false; if (!g_wifiOn) WiFi.mode(WIFI_OFF); }
      else { if (WiFi.getMode() == WIFI_OFF) WiFi.mode(WIFI_STA); staBegin(); }
    }
    if (staUp) {
      if (staTrying) { staTrying = false; Serial.printf("[WIFI] Conectado a la WiFi externa, IP %s\n", WiFi.localIP().toString().c_str()); }
    } else if (staConfigured() && WiFi.getMode() != WIFI_OFF) {
      if (staTrying && millis() - staTryMs > 20000) {          // no conecta: pausa para no molestar al AP
        WiFi.disconnect(false); staTrying = false; staTryMs = millis();
      } else if (!staTrying && millis() - staTryMs > 45000 && WiFi.scanComplete() != WIFI_SCAN_RUNNING) {
        staBegin();
      }
    }

    if (g_restartWifi) {
      g_restartWifi = false;
      vTaskDelay(pdMS_TO_TICKS(800));     // deja que la respuesta llegue al móvil
      if (g_wifiOn) stopWifi();
      startWifi();
    }
    uint16_t mins; { std::lock_guard<std::mutex> lk(mx); mins = cfg.wifiMin; }
    if (g_wifiOn && mins > 0 && WiFi.softAPgetStationNum() == 0 &&
        millis() - wifiOnSince > (uint32_t)mins * 60000UL) stopWifi();

    if (digitalRead(BOOT_BUTTON_PIN) == LOW) {          // BOOT vuelve a encender la WiFi
      if (!btnDown) btnDown = millis();
      else if (millis() - btnDown > 300 && !g_wifiOn) startWifi();
    } else btnDown = 0;

    if (g_reboot) { vTaskDelay(pdMS_TO_TICKS(500)); ESP.restart(); }
    vTaskDelay(pdMS_TO_TICKS(3));
  }
}

// ============================================================
//  Módem: encendido, GPS y red
// ============================================================
static void modemPowerOn() {
#ifdef BOARD_POWERON_PIN
  pinMode(BOARD_POWERON_PIN, OUTPUT);
  digitalWrite(BOARD_POWERON_PIN, HIGH);
#endif
#ifdef MODEM_RESET_PIN
  pinMode(MODEM_RESET_PIN, OUTPUT);
  digitalWrite(MODEM_RESET_PIN, !MODEM_RESET_LEVEL); delay(100);
  digitalWrite(MODEM_RESET_PIN, MODEM_RESET_LEVEL);  delay(2600);
  digitalWrite(MODEM_RESET_PIN, !MODEM_RESET_LEVEL);
#endif
#ifdef MODEM_DTR_PIN
  pinMode(MODEM_DTR_PIN, OUTPUT);
  digitalWrite(MODEM_DTR_PIN, LOW);
#endif
  pinMode(BOARD_PWRKEY_PIN, OUTPUT);
  digitalWrite(BOARD_PWRKEY_PIN, LOW);  delay(100);
  digitalWrite(BOARD_PWRKEY_PIN, HIGH); delay(MODEM_POWERON_PULSE_WIDTH_MS);
  digitalWrite(BOARD_PWRKEY_PIN, LOW);
}

static void modemStart() {
  modemPowerOn();
  SerialAT.begin(115200, SERIAL_8N1, MODEM_RX_PIN, MODEM_TX_PIN);
  delay(3000);

#ifdef BOARD_POWER_SAVE_MODE_PIN
  pinMode(BOARD_POWER_SAVE_MODE_PIN, OUTPUT);
  digitalWrite(BOARD_POWER_SAVE_MODE_PIN, HIGH);
#endif
  int retry = 0;
  while (!modem.testAT(1000)) {
    Serial.print(".");
    if (++retry > 30) { modemPowerOn(); retry = 0; }
  }
  Serial.printf("\n[MODEM] %s listo\n", modem.getModemName().c_str());
  // Sin ahorro de energía del módem: con PSM/eDRX cada envío espera a que «despierte»
  modem.sendAT(GF("+CPSMS=0"));  modem.waitResponse(2000);
  modem.sendAT(GF("+CEDRXS=0")); modem.waitResponse(2000);
  modem.sendAT(GF("+CSCLK=0"));  modem.waitResponse(2000);

  String pin; { std::lock_guard<std::mutex> lk(mx); pin = cfg.simPin; }
  if (pin.length() && modem.getSimStatus() != 3) modem.simUnlock(pin.c_str());

  while (!modem.enableGPS(MODEM_GPS_ENABLE_GPIO, MODEM_GPS_ENABLE_LEVEL)) {
    Serial.println("[GPS] Activando...");
    delay(500);
  }
  modem.setGPSBaud(115200);
  // Todas las constelaciones que admite el SIM7670G: GPS + GLONASS + Galileo + BeiDou
  // (por defecto el módulo no usa Galileo). Igual que el ejemplo Traccar oficial de LilyGO.
  if (modem.setGPSMode(GNSS_MODE_GPS_GLONASS_GALILEO_BDS))
    Serial.println("[GPS] Constelaciones: GPS + GLONASS + Galileo + BeiDou");
  else
    Serial.println("[GPS] No se pudo cambiar el modo de constelaciones (se queda el de fábrica)");
  Serial.println("[GPS] Activado");

  String imei;
  for (int i = 0; i < 10 && imei.length() < 14; i++) { imei = modem.getIMEI(); delay(300); }
  {
    std::lock_guard<std::mutex> lk(mx);
    st.imei = imei; st.modemOk = true;
    g_deviceId = cfg.devId.length() ? cfg.devId : imei;
  }
  Serial.println("==============================================");
  Serial.printf ("  ID para Track4Race / Traccar (IMEI): %s\n", g_deviceId.c_str());
  Serial.println("==============================================");
}

static void setErr(const String& e) { std::lock_guard<std::mutex> lk(mx); st.lastErr = e; }

static bool ensureNetwork() {
  String apn, user, pass;
  { std::lock_guard<std::mutex> lk(mx); apn = cfg.apn; user = cfg.apnUser; pass = cfg.apnPass; }
  if (!modem.isNetworkConnected()) {
    Serial.println("[RED] Buscando red...");
    if (!modem.waitForNetwork(5000)) { setErr("Sin red móvil (¿SIM, PIN o cobertura?)"); return false; }
  }
  if (!modem.isGprsConnected()) {
    Serial.printf("[RED] Conectando datos (APN \"%s\")...\n", apn.c_str());
    if (!modem.gprsConnect(apn.c_str(), user.c_str(), pass.c_str())) {
      setErr("No conecta los datos: revisa el APN");
      return false;
    }
  }
  Serial.println("[RED] Conectado");
  return true;
}

static float bearingDeg(float lat1, float lon1, float lat2, float lon2) {
  float p1 = radians(lat1), p2 = radians(lat2), dl = radians(lon2 - lon1);
  float y = sin(dl) * cos(p2);
  float x = cos(p1) * sin(p2) - sin(p1) * cos(p2) * cos(dl);
  float b = degrees(atan2(y, x));
  return b < 0 ? b + 360 : b;
}

static float distM(float lat1, float lon1, float lat2, float lon2) {
  float dx = radians(lon2 - lon1) * cos(radians((lat1 + lat2) / 2)) * 6371000.0f;
  float dy = radians(lat2 - lat1) * 6371000.0f;
  return sqrtf(dx * dx + dy * dy);
}

static bool readGps(Point& p) {
  GPSInfo info;
  bool ok = modem.getGPS_Ex(info) && info.isFix;
  {
    std::lock_guard<std::mutex> lk(mx);
    st.fix = ok;
    if (ok) {
      st.sats = info.gps_satellite_num + info.beidou_satellite_num + info.glonass_satellite_num + info.galileo_satellite_num;
      st.lat = info.latitude; st.lon = info.longitude;
    }
  }
  if (!ok) return false;
  int year = (int)info.year; if (year < 100) year += 2000;
  if (year >= 2020) { g_year = year; g_month = info.month; g_day = info.day; }
  p.lat     = (float)info.latitude;
  p.lon     = (float)info.longitude;
  p.speedKn = (float)info.speed;
  p.alt     = (float)info.altitude;
  static float lastLat = NAN, lastLon = NAN, lastCourse = 0;
  if (isnan(lastLat)) { lastLat = p.lat; lastLon = p.lon; }
  else if (distM(lastLat, lastLon, p.lat, p.lon) > 4) {
    lastCourse = bearingDeg(lastLat, lastLon, p.lat, p.lon);
    lastLat = p.lat; lastLon = p.lon;
  }
  p.course  = lastCourse;
  p.hdop    = (float)info.HDOP;
  snprintf(p.ts, sizeof(p.ts), "%04d-%02d-%02dT%02d:%02d:%02dZ", year, (int)info.month,
           (int)info.day, (int)info.hour, (int)info.minute, (int)info.second);

  p.hr  = freshValue(g_hr, g_hrMs);
  p.pwr = freshValue(g_power, g_powerMs);
  int cad = freshValue(g_cadPwr, g_cadPwrMs);
  if (cad < 0) cad = freshValue(g_cadCsc, g_cadCscMs);
  p.cad = cad;
  p.batt = batteryPercent();
  return true;
}

// ============================================================
//  Envío a Traccar (OsmAnd)
// ============================================================
String curHost; uint16_t curPort = 0; bool curTls = true;
Client* cl = &clientTls;

bool curVia = false;

// TinyGSM por defecto espera hasta 75 s al conectar y 15 s al cerrar: con mala
// cobertura eso deja el tracker «atascado». Aquí: 12 s para conectar, 0,3 s para cerrar.
#define NET_CONNECT_TIMEOUT_S 12

static bool isSim(const Client* c) { return c == &clientTls || c == &clientTcp || c == &clientCtl; }
static bool isTls(const Client* c) { return c == &clientTls || c == &clientCtl || c == &wifiTls || c == &wifiCtl; }
static void meterAdd(const Client* c, uint32_t bytes) {
  std::lock_guard<std::mutex> lk(mx);
  if (isSim(c)) { dm.sim += bytes; dm.simBoot += bytes; } else dm.wifi += bytes;
}
// una petición y su respuesta: datos + cabeceras de ~4 paquetes (+1 por cada 1400 bytes) + TLS
static void meterExchange(const Client* c, uint32_t up, uint32_t down) {
  uint32_t ovh = (4 + (up + down) / 1400) * OVH_PKT + (isTls(c) ? 2 * OVH_TLS_REC : 0);
  meterAdd(c, up + down + ovh);
}
static uint32_t g_rx = 0;              // bytes leídos en la respuesta en curso
static inline int rd(Client& c) { int v = c.read(); if (v >= 0) g_rx++; return v; }

static bool netConnect(Client* c, const char* host, uint16_t port) {
  bool ok;
  if (c == &clientTls) ok = clientTls.connect(host, port, NET_CONNECT_TIMEOUT_S);
  else if (c == &clientTcp) ok = clientTcp.connect(host, port, NET_CONNECT_TIMEOUT_S);
  else if (c == &clientCtl) ok = clientCtl.connect(host, port, NET_CONNECT_TIMEOUT_S);
  else ok = c->connect(host, port);                    // WiFi
  meterAdd(c, isTls(c) ? OVH_TLS_HS : OVH_TCP_HS);     // también cuenta si falla: el intento gasta
  return ok;
}
static void netStop(Client* c) {
  if (c == &clientTls) clientTls.stop(300);
  else if (c == &clientTcp) clientTcp.stop(300);
  else if (c == &clientCtl) clientCtl.stop(300);
  else c->stop();
}

static void stopAllClients() { netStop(&clientTls); netStop(&clientTcp); netStop(&clientCtl); wifiTls.stop(); wifiTcp.stop(); wifiCtl.stop(); }

static void selectClient(bool viaWifi) {
  Client* want = viaWifi ? (curTls ? (Client*)&wifiTls : (Client*)&wifiTcp)
                         : (curTls ? (Client*)&clientTls : (Client*)&clientTcp);
  if (want != cl) { netStop(cl); cl = want; }
  if (viaWifi != curVia) {
    curVia = viaWifi;
    Serial.printf("[ENVIO] Ahora por %s\n", viaWifi ? "WiFi" : "4G");
  }
}

static void applyServerCfg() {
  stopAllClients();
  std::lock_guard<std::mutex> lk(mx);
  curHost = cfg.host; curPort = cfg.port; curTls = cfg.tls;
  cl = curTls ? (Client*)&clientTls : (Client*)&clientTcp;
  curVia = false;
  g_deviceId = cfg.devId.length() ? cfg.devId : st.imei;
}

static int readHttpStatus() {
  uint32_t start = millis();
  String line;
  int status = -1, contentLen = 0;
  bool headersDone = false;
  while (millis() - start < 3000) {                    // la respuesta de Traccar tarda décimas
    if (!cl->available()) { delay(2); continue; }
    char c = rd(*cl);
    if (c == '\r') continue;
    if (c != '\n') { line += c; continue; }
    if (status < 0) {
      if (line.startsWith("HTTP/")) status = line.substring(9, 12).toInt();
    } else if (line.length() == 0) {
      headersDone = true; break;
    } else if (line.substring(0, 15).equalsIgnoreCase("content-length:")) {
      contentLen = line.substring(15).toInt();
    }
    line = "";
  }
  while (headersDone && contentLen > 0 && millis() - start < 3000) {
    if (cl->available()) { rd(*cl); contentLen--; } else delay(2);
  }
  return headersDone ? status : -1;
}

static bool sendPoint(const Point& p) {
  if (!cl->connected()) {
    netStop(cl);
    if (!netConnect(cl, curHost.c_str(), curPort)) {
      Serial.println("[TRACCAR] No conecta con el servidor");
      setErr("No conecta con " + curHost);
      return false;
    }
  }
  char q[400];
  int n = snprintf(q, sizeof(q),
                   "GET /?id=%s&lat=%.6f&lon=%.6f&timestamp=%s&speed=%.1f&bearing=%.0f&altitude=%.0f&hdop=%.1f",
                   g_deviceId.c_str(), p.lat, p.lon, p.ts, p.speedKn, p.course, p.alt, p.hdop);
  if (p.hr   >= 0) n += snprintf(q + n, sizeof(q) - n, "&heartRate=%d", p.hr);
  if (p.pwr  >= 0) n += snprintf(q + n, sizeof(q) - n, "&power=%d", p.pwr);
  if (p.cad  >= 0) n += snprintf(q + n, sizeof(q) - n, "&cadence=%d", p.cad);
  if (p.batt >= 0) n += snprintf(q + n, sizeof(q) - n, "&batt=%d", p.batt);

  static const char TAIL[] = "\r\nUser-Agent: Track4Race-LilyGO\r\nConnection: keep-alive\r\n\r\n";
  cl->print(q);
  cl->print(" HTTP/1.1\r\nHost: ");
  cl->print(curHost);
  cl->print(TAIL);

  g_rx = 0;
  int status = readHttpStatus();
  meterExchange(cl, n + 17 + curHost.length() + sizeof(TAIL) - 1, g_rx);
  {
    std::lock_guard<std::mutex> lk(mx);
    st.lastHttp = status;
    if (status == 200) { st.lastOkMs = millis(); st.lastErr = ""; }
    else if (status == 400) st.lastErr = "El ID " + g_deviceId + " no está dado de alta en Track4Race/Traccar";
    else st.lastErr = "Respuesta del servidor: " + String(status);
  }
  if (status != 200) {
    Serial.printf("[TRACCAR] Respuesta %d, reconectando\n", status);
    netStop(cl);
    return false;
  }
  return true;
}

// ============================================================
void setup() {
  Serial.begin(115200);
  delay(1500);
  Serial.println("\n=== Track4Race tracker - LilyGO T-SIM7670G-S3 ===");

  loadCfg();
  dmLoad();
  wifiTls.setInsecure();               // igual que el módem: cifrado sin validar certificado
  wifiCtl.setInsecure();
  wifiTls.setHandshakeTimeout(10);      // por defecto son 120 s: con WiFi mala se quedaría parado
  wifiCtl.setHandshakeTimeout(10);
  xTaskCreatePinnedToCore(bleTask, "ble", 8192, nullptr, 1, nullptr, 0);
  xTaskCreatePinnedToCore(webTask, "web", 10240, nullptr, 1, nullptr, 0);

  modemStart();
  applyServerCfg();
  ensureNetwork();
}

// ============================================================
//  Control remoto de sensores desde Track4Race
//  (mismo protocolo que Location4Race: POST /api/l4r/sensors)
// ============================================================
static const char* KIND_NAMES[3] = {"heart", "power", "cadence"};
static String pendingAcks;                 // ids de órdenes hechas, separados por comas
static uint32_t lastCmdMs = 0;

static String upperMac(const String& m) { String u = m; u.toUpperCase(); return u; }

static void addKinds(JsonArray k, uint8_t svc) {
  if (svc & 1) k.add("heart");
  if (svc & 2) { k.add("power"); k.add("cadence"); }   // los potenciómetros dan cadencia
  else if (svc & 4) k.add("cadence");
}

static int roleForSvc(uint8_t svc) { return (svc & 2) ? 1 : (svc & 1) ? 0 : (svc & 4) ? 2 : -1; }

static bool seenLookup(const String& mac, Seen& out) {
  std::lock_guard<std::mutex> lk(seenMx);
  for (int i = 0; i < seenCount; i++) if (mac.equalsIgnoreCase(seen[i].addr)) { out = seen[i]; return true; }
  return false;
}

static void pairMac(const String& macIn, int role, const String& name) {
  String mac = macIn; mac.toLowerCase();
  std::lock_guard<std::mutex> lk(mx);
  for (int i = 0; i < 3; i++) if (i != role && cfg.mac[i].equalsIgnoreCase(mac)) { cfg.mac[i] = ""; cfg.mname[i] = ""; }
  cfg.mac[role] = mac; cfg.mname[role] = name;
  saveCfg();
  Serial.printf("[CTL] Emparejado %s como %s\n", mac.c_str(), KIND_NAMES[role]);
}

static void runCommand(const char* action, JsonArrayConst ids) {
  String a = action;
  if (a == "scan") { { std::lock_guard<std::mutex> lk(seenMx); seenCount = 0; } g_uiScanUntil = millis() + 20000; }
  else if (a == "stopScan") g_uiScanUntil = millis();
  else if (a == "pair") {
    for (JsonVariantConst v : ids) {
      String mac = v.as<const char*>() ? String(v.as<const char*>()) : String();
      Seen sn; uint8_t svc = 0; String nm;
      if (seenLookup(mac, sn)) { svc = sn.svc; nm = sn.name; }
      int role = roleForSvc(svc);
      if (role < 0) { Serial.printf("[CTL] %s: tipo desconocido, no se empareja\n", mac.c_str()); continue; }
      pairMac(mac, role, nm);
    }
  } else if (a == "pairBest") {
    Seen best[3]; int bestR[3] = {-999, -999, -999};
    {
      std::lock_guard<std::mutex> lk(seenMx);
      for (int i = 0; i < seenCount; i++) {
        int r = roleForSvc(seen[i].svc);
        if (r >= 0 && seen[i].rssi > bestR[r]) { bestR[r] = seen[i].rssi; best[r] = seen[i]; }
      }
    }
    // si hay potenciómetro, no hace falta sensor de cadencia aparte
    for (int r = 0; r < 3; r++) if (bestR[r] > -999 && !(r == 2 && bestR[1] > -999)) pairMac(best[r].addr, r, best[r].name);
  } else if (a == "forget") {
    std::lock_guard<std::mutex> lk(mx);
    for (JsonVariantConst v : ids) {
      const char* mac = v.as<const char*>(); if (!mac) continue;
      for (int i = 0; i < 3; i++) if (cfg.mac[i].equalsIgnoreCase(mac)) { cfg.mac[i] = ""; cfg.mname[i] = ""; }
    }
    saveCfg();
  } else if (a == "forgetAll") {
    std::lock_guard<std::mutex> lk(mx);
    for (int i = 0; i < 3; i++) { cfg.mac[i] = ""; cfg.mname[i] = ""; }
    saveCfg();
  }
}

static String buildReport() {
  JsonDocument d;
  d["device"] = g_deviceId;
  d["bluetooth"] = "poweredOn";
  d["scanning"] = (int32_t)(g_uiScanUntil - millis()) > 0;
  d["tracking"] = true;
  d["appVersion"] = FW_VERSION;
  d["platform"] = "lilygo";
  JsonArray disc = d["discovered"].to<JsonArray>();
  {
    std::lock_guard<std::mutex> lk(seenMx);
    for (int i = 0; i < seenCount && disc.size() < 40; i++) {
      if (!seen[i].svc) continue;
      JsonObject o = disc.add<JsonObject>();
      o["id"] = upperMac(seen[i].addr);
      o["name"] = seen[i].name[0] ? seen[i].name : "Sensor Bluetooth";
      addKinds(o["kinds"].to<JsonArray>(), seen[i].svc);
      o["rssi"] = seen[i].rssi;
      o["connected"] = false;
    }
  }
  JsonArray pr = d["paired"].to<JsonArray>();
  {
    std::lock_guard<std::mutex> lk(mx);
    for (int i = 0; i < 3; i++) {
      if (!cfg.mac[i].length()) continue;
      JsonObject o = pr.add<JsonObject>();
      o["id"] = upperMac(cfg.mac[i]);
      o["name"] = cfg.mname[i].length() ? cfg.mname[i] : String(i == 0 ? "Pulsómetro" : i == 1 ? "Potenciómetro" : "Sensor de cadencia");
      JsonArray k = o["kinds"].to<JsonArray>(); k.add(KIND_NAMES[i]);
      o["connected"] = links[i].client && links[i].client->isConnected();
    }
  }
  JsonObject t = d["telemetry"].to<JsonObject>();
  int hr = freshValue(g_hr, g_hrMs), pw = freshValue(g_power, g_powerMs);
  int cd = freshValue(g_cadPwr, g_cadPwrMs); if (cd < 0) cd = freshValue(g_cadCsc, g_cadCscMs);
  if (hr >= 0) t["heartRate"] = hr; else t["heartRate"] = nullptr;
  if (pw >= 0) t["power"] = pw;     else t["power"] = nullptr;
  if (cd >= 0) t["cadence"] = cd;   else t["cadence"] = nullptr;
  JsonArray ack = d["ack"].to<JsonArray>();
  int from = 0;
  while (from < (int)pendingAcks.length()) {
    int c = pendingAcks.indexOf(',', from); if (c < 0) c = pendingAcks.length();
    if (c > from) ack.add(pendingAcks.substring(from, c));
    from = c + 1;
  }
  String out; serializeJson(d, out);
  return out;
}

// Lee la respuesta HTTP (Content-Length o chunked). Devuelve el código y el cuerpo.
static int readHttpResponse(Client& c, String& bodyOut, uint32_t timeoutMs = 4000) {
  uint32_t start = millis();
  auto readLine = [&](String& line) -> bool {
    line = "";
    while (millis() - start < timeoutMs) {
      if (!c.available()) { if (!c.connected()) return false; delay(2); continue; }
      char ch = rd(c);
      if (ch == '\r') continue;
      if (ch == '\n') return true;
      line += ch;
    }
    return false;
  };
  String line; int status = -1; long len = -1; bool chunked = false;
  if (!readLine(line) || !line.startsWith("HTTP/")) return -1;
  status = line.substring(9, 12).toInt();
  while (readLine(line) && line.length()) {
    String l = line; l.toLowerCase();
    if (l.startsWith("content-length:")) len = l.substring(15).toInt();
    else if (l.startsWith("transfer-encoding:") && l.indexOf("chunked") > 0) chunked = true;
  }
  bodyOut = "";
  auto readN = [&](long n) {
    while (n > 0 && millis() - start < timeoutMs) {
      if (c.available()) { char ch = rd(c); if (bodyOut.length() < 6000) bodyOut += ch; n--; } else delay(2);
    }
  };
  if (chunked) {
    while (readLine(line)) {
      long n = strtol(line.c_str(), nullptr, 16);
      if (n <= 0) { readLine(line); break; }
      readN(n); readLine(line);
    }
  } else if (len >= 0) readN(len);
  return status;
}

static uint32_t lastSync = 0;
static bool controlDue() {
  bool active = (int32_t)(g_uiScanUntil - millis()) > -30000 || millis() - lastCmdMs < 90000;
  uint32_t every = active ? 3000 : 15000;
  return !lastSync || millis() - lastSync >= every;
}

static void controlSync(bool viaWifi) {
  if (!controlDue()) return;
  lastSync = millis();
  if (g_deviceId.length() < 5) return;

  String host; { std::lock_guard<std::mutex> lk(mx); host = cfg.ctlHost; }
  if (!host.length()) return;
  Client& c = viaWifi ? (Client&)wifiCtl : (Client&)clientCtl;
  static bool lastVia = false;
  if (viaWifi != lastVia) { netStop(&clientCtl); wifiCtl.stop(); lastVia = viaWifi; }
  if (!c.connected()) {
    netStop(&c);
    if (!netConnect(&c, host.c_str(), 443)) { Serial.println("[CTL] No conecta con Track4Race"); return; }
  }
  String body = buildReport();
  static const char H1[] = "POST /api/l4r/sensors HTTP/1.1\r\nHost: ";
  static const char H2[] = "\r\nContent-Type: application/json\r\nUser-Agent: Track4Race-LilyGO/" FW_VERSION "\r\nConnection: keep-alive\r\nContent-Length: ";
  String clen = String(body.length());
  c.print(H1); c.print(host);
  c.print(H2);
  c.print(clen); c.print("\r\n\r\n"); c.print(body);

  String resp;
  g_rx = 0;
  int status = readHttpResponse(c, resp);
  meterExchange(&c, sizeof(H1) - 1 + host.length() + sizeof(H2) - 1 + clen.length() + 4 + body.length(), g_rx);
  if (status != 200) {
    if (status == 404) Serial.println("[CTL] Track4Race no reconoce este IMEI: dalo de alta en Dispositivos GPS");
    else Serial.printf("[CTL] Respuesta %d\n", status);
    netStop(&c);
    return;
  }
  pendingAcks = "";
  JsonDocument d;
  if (deserializeJson(d, resp)) return;
  for (JsonObjectConst cmd : d["commands"].as<JsonArrayConst>()) {
    const char* id = cmd["id"]; const char* action = cmd["action"];
    if (!id || !action) continue;
    Serial.printf("[CTL] Orden de Track4Race: %s\n", action);
    runCommand(action, cmd["sensorIds"].as<JsonArrayConst>());
    if (pendingAcks.length()) pendingAcks += ",";
    pendingAcks += id;
    lastCmdMs = millis();
  }
  if (pendingAcks.length()) lastSync = 0;           // confirma enseguida
}

// Media de los sensores durante el intervalo de envío
struct Avg { long sum = 0; int n = 0;
  void add(int v) { if (v >= 0) { sum += v; n++; } }
  int get() const { return n ? (int)((sum + n / 2) / n) : -1; }
  void reset() { sum = 0; n = 0; } };
Avg avgHr, avgPwr, avgCad;

// ============================================================
//  Bucle principal: TIEMPO REAL PRIMERO
//  1) cada segundo se lee el GPS;
//  2) la posición más reciente se envía antes que nada;
//  3) si mientras tanto llega otra más nueva, la vieja va al histórico
//     (se manda después) y en directo sale siempre la última;
//  4) lo atrasado, el control de sensores y los datos de cobertura solo
//     se hacen en los huecos, sin retrasar la siguiente posición.
// ============================================================
Point g_live; bool g_liveReady = false;

void loop() {
  static uint32_t nextGps = 0, lastQueued = 0, lastNetCheck = 0, lastNetTry = 0, lastInfo = 0, nextLiveTry = 0;
  static bool sentOnce = false, gprs = false;
  uint32_t now = millis();

  // ---- contador de datos: guardar cada 5 min y puesta a cero automática el día de corte ----
  static uint32_t lastDataTick = 0;
  if (now - lastDataTick > 60000) {
    lastDataTick = now;
    static uint8_t mins = 0;
    std::lock_guard<std::mutex> lk(mx);
    if (cfg.billDay && g_year >= 2020) {
      // ciclo de la tarifa: el mes en que empezó el periodo actual (aaaamm)
      int y = g_year, m = g_month;
      if (g_day < cfg.billDay) { if (--m == 0) { m = 12; y--; } }
      uint32_t cyc = (uint32_t)(y * 100 + m);
      if (dm.cycle == 0) { dm.cycle = cyc; dmSave(); }            // primer día configurado: no borra
      else if (cyc != dm.cycle) { dm.cycle = cyc; dmReset("día de corte de la tarifa"); }
    }
    if (++mins >= 5 && (dm.sim != dm.savedSim || dm.wifi != dm.savedWifi)) { mins = 0; dmSave(); }
  }

  if (g_reconnectSrv) { g_reconnectSrv = false; applyServerCfg(); }
  if (g_reconnectNet) {
    g_reconnectNet = false;
    netStop(&clientTls); netStop(&clientTcp); netStop(&clientCtl);
    modem.gprsDisconnect();
    gprs = false; lastNetTry = 0; lastNetCheck = 0;
  }

  bool staUse; uint16_t sendSec;
  { std::lock_guard<std::mutex> lk(mx); staUse = cfg.staUse; sendSec = cfg.sendSec; }
  uint32_t intervalMs = (uint32_t)sendSec * 1000UL;

  // ---- 1) GPS y sensores, cada segundo ----
  if ((int32_t)(now - nextGps) >= 0) {
    nextGps = now + 1000;
    Point p;
    bool have = readGps(p);
    avgHr.add(freshValue(g_hr, g_hrMs));
    avgPwr.add(freshValue(g_power, g_powerMs));
    { int c = freshValue(g_cadPwr, g_cadPwrMs); if (c < 0) c = freshValue(g_cadCsc, g_cadCscMs); avgCad.add(c); }
    if (!have) {
      static uint32_t lastNoFix = 0;
      if (now - lastNoFix > 10000) { lastNoFix = now; Serial.println("[GPS] Sin posición todavía"); }
    } else if (!sentOnce || now - lastQueued >= intervalMs - 200) {
      if (sendSec > 1) { p.hr = avgHr.get(); p.pwr = avgPwr.get(); p.cad = avgCad.get(); }
      avgHr.reset(); avgPwr.reset(); avgCad.reset();
      if (g_liveReady) backlogPush(g_live);        // no salió a tiempo: al histórico
      g_live = p; g_liveReady = true;
      lastQueued = now; sentOnce = true;
      nextLiveTry = 0;                              // posición nueva: se intenta ya
    }
  }

  // ---- red: comprobación cada 10 s (no en cada vuelta: cada consulta es una orden al módem) ----
  if (lastNetCheck == 0 || now - lastNetCheck > 10000) {
    lastNetCheck = now;
    gprs = modem.isGprsConnected();
    if (!gprs && (lastNetTry == 0 || now - lastNetTry > 10000)) { lastNetTry = now; gprs = ensureNetwork(); }
  }
  bool viaWifi = staUse && WiFi.status() == WL_CONNECTED;
  selectClient(viaWifi);
  bool online = viaWifi || gprs;
  { std::lock_guard<std::mutex> lk(mx); st.viaWifi = viaWifi; st.gprs = gprs; }

  // ---- 2) la posición en directo, lo primero ----
  if (online && g_liveReady && (int32_t)(millis() - nextLiveTry) >= 0) {
    uint32_t t0 = millis();
    if (sendPoint(g_live)) {
      g_liveReady = false;
      Serial.printf("[OK] %.5f,%.5f hr=%d pwr=%d cad=%d en %lums pendientes=%u\n",
                    g_live.lat, g_live.lon, g_live.hr, g_live.pwr, g_live.cad,
                    (unsigned long)(millis() - t0), (unsigned)bCount);
    } else {
      nextLiveTry = millis() + 1000;               // reintento en 1 s (o con la siguiente posición)
      lastNetCheck = millis() - 8000;              // y revisa la red en 2 s
    }
    return;                                        // vuelve a mirar el GPS antes de nada más
  }
  if (!online && g_liveReady && now - lastQueued > intervalMs + 1500) {
    backlogPush(g_live); g_liveReady = false;      // sin red: guardada para cuando vuelva
  }

  // ---- 3) huecos: solo si falta tiempo hasta la siguiente lectura del GPS ----
  int32_t spare = (int32_t)(nextGps - millis());
  if (online && spare > 350) {
    if (controlDue()) {
      controlSync(viaWifi);                        // sensores remotos (Track4Race)
    } else if (bCount) {
      if (sendPoint(backlog[bHead])) {             // un punto atrasado por hueco
        bHead = (bHead + 1) % CFG_BUFFER_SIZE;
        bCount--;
      }
    } else if (lastInfo == 0 || millis() - lastInfo > 30000) {
      lastInfo = millis();
      int csq = modem.getSignalQuality();
      String op = modem.getOperator();
      std::lock_guard<std::mutex> lk(mx);
      st.csq = csq; st.op = op;
    }
  }
  delay(5);
}
