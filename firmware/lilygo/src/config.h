#pragma once

// ===================== Red móvil =====================
// Vacío = usa el APN que asigna la red (funciona con la mayoría de SIM en 4G).
// Si no conecta, pon el de tu operador ("orangeworld", "airtelwap.es", "telefonica.es"...).
#define CFG_APN        ""
#define CFG_APN_USER   ""
#define CFG_APN_PASS   ""
#define CFG_SIM_PIN    ""           // vacío si la SIM no tiene PIN

// ============ Servidor Traccar (protocolo OsmAnd) ============
// Mismo destino que Location for Race: HTTPS en tracking.track4race.com -> Traccar 5055
#define CFG_SERVER_HOST "tracking.track4race.com"
#define CFG_SERVER_PORT 443
#define CFG_USE_TLS     1           // 1 = HTTPS (443). 0 = HTTP plano (p. ej. puerto 5055)

// Identificador en Traccar. Vacío = IMEI del módem (recomendado):
// en Track4Race > Dispositivos GPS da de alta la placa con ese IMEI y se registra en Traccar.
#define CFG_DEVICE_ID   ""

// Servidor de Track4Race para el control remoto de sensores (HTTPS 443)
#define CFG_CTL_HOST    "track4race.com"

// ===================== Ritmo de envío =====================
#define CFG_SEND_INTERVAL_MS 1000   // 1 punto por segundo
#define CFG_BUFFER_SIZE      600    // puntos guardados sin cobertura (600 = 10 min a 1 Hz)

// ===================== WiFi de configuración =====================
// Nombre por defecto: T4R-XXXX (único por placa). Se cambia desde el menú web.
#define CFG_WIFI_PASS  "track4race"   // mínimo 8 caracteres

// ===================== Sensores Bluetooth =====================
// Se emparejan desde el menú web (escanear > usar como...). Valores iniciales:
#define CFG_HR_MAC     ""   // pulsómetro         ej. "c4:7f:51:12:34:56"
#define CFG_POWER_MAC  ""   // medidor de potencia
#define CFG_CSC_MAC    ""   // sensor de cadencia (solo si el potenciómetro no da cadencia)

// Si un sensor deja de mandar datos este tiempo, no se envía su valor
#define CFG_SENSOR_TIMEOUT_MS 5000
