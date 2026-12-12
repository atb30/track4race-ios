# Location for Race – LilyGO T-SIM7670G-S3 Standard

Firmware que convierte la placa en un localizador de carrera:

- GPS del SIM7670G, 1 punto por segundo
- Pulso, potencia y cadencia por Bluetooth LE (perfiles estándar 0x180D, 0x1818, 0x1816)
- Envío a Traccar por protocolo OsmAnd, con una conexión HTTP que se mantiene abierta
- Sin cobertura guarda hasta 10 minutos de puntos y los manda al volver la red
  (primero el punto actual, que es el que se ve en directo; luego los atrasados)

## Novedades 1.5.2

- **Contador de datos** en el menú del tracker (Estado → Consumo de datos): lo gastado por la SIM
  desde la última puesta a cero (con barra sobre la tarifa), desde que se encendió y por WiFi.
  Botón para ponerlo a cero, y en Red móvil → Tarifa de datos: MB de la tarifa y día de corte
  (se pone a cero solo ese día, con la fecha del GPS). Se guarda en la placa cada 5 minutos.
- Es una estimación: cuenta lo enviado y recibido y añade cabeceras TCP/IP, registros TLS y el
  saludo TLS de cada conexión nueva.

## Novedades 1.5.1

- El GPS usa **todas las constelaciones** del SIM7670G: GPS + GLONASS + Galileo + BeiDou
  (antes, las de fábrica, sin Galileo). Más satélites: fija antes y la posición es más estable.
  Al arrancar, el monitor serie muestra `[GPS] Constelaciones: GPS + GLONASS + Galileo + BeiDou`.

## Novedades 1.5: tiempo real sin atascos

- **Tiempo real primero**: la posición más reciente se envía antes que cualquier otra cosa.
  Si llega una nueva mientras la anterior no ha salido, en directo sale la nueva y la vieja
  pasa al histórico. Así el punto en el mapa avanza continuo y no «de golpe».
- Los puntos atrasados, el control remoto de sensores y los datos de cobertura solo se hacen
  en los huecos entre posición y posición.
- Tiempos máximos cortos: 12 s para conectar (antes 75 s), 0,3 s para cerrar (antes 15 s),
  3 s para la respuesta de Traccar y 4 s para la de Track4Race.
- El módem ya no entra en ahorro de energía (PSM, eDRX, sueño), que retrasaba cada envío.
- La red se comprueba cada 10 s en vez de en cada vuelta.
- En el monitor serie cada envío muestra cuánto ha tardado: `[OK] ... en 420ms`.

## Actualizar desde el iPhone (sin ordenador)

Desde la 1.5 el firmware se actualiza por WiFi:

1. Cada cambio en `firmware/lilygo` lo compila GitHub (acción **Firmware LilyGO**) y lo publica en
   **Releases** como `Track4Race-LilyGO-<versión>.bin`.
2. En el iPhone, descarga ese `.bin` (se guarda en Archivos).
3. Conéctate a la WiFi del tracker (`T4R-XXXX`), abre http://192.168.4.1 → **Estado → Actualizar firmware**,
   elige el archivo y pulsa **Instalar firmware**. Tarda menos de un minuto y se reinicia solo.

La primera vez (pasar de la 1.4 a la 1.5) hay que hacerlo por USB con `FLASHEAR.bat`.

## Puesta en marcha

1. Instala **VS Code + PlatformIO**.
2. Copia el archivo `utilities.h` del repositorio oficial de LilyGO
   (https://github.com/Xinyuan-LilyGO/LilyGo-Modem-Series, carpeta de cualquier ejemplo,
   p. ej. `examples/ModemSleep/utilities.h`) dentro de `src/`.
   Ahí están los pines de la placa; la macro `LILYGO_SIM7670G_S3_STAN` ya está puesta en `platformio.ini`.
3. Edita `src/config.h`: APN de tu SIM, dominio del VPS, puerto (5055 por defecto) e identificador.
4. En Traccar, crea un dispositivo con ese mismo identificador.
5. Conecta la placa por USB-C y pulsa *Upload*. Abre el *Serial Monitor* a 115200.

## Sensores

- Los sensores deben ser **Bluetooth** (casi todos los actuales son ANT+ y Bluetooth a la vez).
  Comprueba que no estén ya conectados a otro dispositivo por Bluetooth: muchos solo aceptan una conexión.
- La primera vez deja las MAC vacías: el monitor serie mostrará la MAC de cada sensor que encuentre.
  Cópialas a `config.h`. **Imprescindible en carrera**, para no engancharte al sensor de otro corredor.
- La cadencia se toma del potenciómetro si la envía; si no, del sensor de cadencia.

## Qué llega a Traccar

Cada posición lleva los atributos `hr`, `power`, `cadence` y `batt` (solo si hay dato reciente).
Aparecen solos en la web de Traccar y en el WebSocket `/api/socket`, dentro de `position.attributes`,
que es lo que leerá Track4Race.

## Notas

- `speed` va en nudos, como pide el protocolo OsmAnd.
- Si el módem no responde al arrancar, cambia en `platformio.ini` la macro por `-DLILYGO_T_SIM7670G_S3`.
- Firmware sin compilar todavía en la placa: la primera compilación puede pedir pequeños ajustes
  según la versión de las librerías.
