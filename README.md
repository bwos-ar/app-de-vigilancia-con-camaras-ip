# Garita

Tus cámaras en el navegador, dentro de tu red de casa o del local. Se ven de a 1, 2, 3 o 4, con zoom, movimiento y avisos cuando algo se mueve.

Garita corre en una PC. Los demás equipos (celular, tablet, otra PC) entran desde el navegador, sin instalar nada.

## Qué necesitás

- Una PC con Windows, Mac o Linux que quede prendida mientras quieras ver las cámaras.
- [Node.js](https://nodejs.org) 20 o más nuevo (bajá la versión "LTS").
- Internet solo la primera vez, para instalar. Después funciona sin internet (los avisos sí lo necesitan).

## Cómo arrancar

Bajá la carpeta del proyecto (en GitHub: botón **Code**, **Download ZIP**) y descomprimila.

- **Windows:** doble clic en `iniciar.bat`. Desde PowerShell, parado en la carpeta: `.\iniciar.bat`.
- **Mac o Linux:** abrí una terminal en la carpeta y ejecutá `./iniciar.sh` (o `sh iniciar.sh`).

La primera vez instala lo necesario y abre el navegador. Para cerrar Garita, cerrá la ventana o apretá Ctrl + C.

Si Windows pregunta por el firewall, permití el acceso en **redes privadas**. Sin eso los otros equipos no pueden entrar.

**Para actualizar:** cerrá Garita, reemplazá los archivos por los de la versión nueva **sin borrar la carpeta `datos`** (ahí están tu clave y tus cámaras) y volvé a abrirla.

## Primeros pasos

1. En la PC donde corre Garita, creá tu clave (mínimo 8 caracteres). Solo se puede crear desde esa PC.
2. Elegí **Usar la cámara de este equipo** o **Conectar cámara por IP**.
3. Para entrar desde el celular, tocá **Conectar otro equipo** y escaneá el código QR (el celular tiene que estar en el mismo wifi).

La primera vez en otro equipo el navegador avisa que **la conexión no es privada**. Es porque Garita usa un certificado propio, hecho en tu PC. Tocá **Configuración avanzada** y después **Continuar**.

## Agregar cámaras

Siempre podés usar **Probar conexión** para ver una imagen antes de guardar. Se pueden guardar hasta 16.

### La cámara de este equipo

La webcam de la PC o la cámara del celular con el que estás entrando. Se ve mientras esa página siga abierta.

### Celular con app de cámara

Instalá **IP Webcam** (Android) o **DroidCam** en el celular, iniciá el video y copiá en Garita la IP que muestra la app. Los puertos habituales son 8080 (IP Webcam) y 4747 (DroidCam).

### Cámara de seguridad

Poné la IP, el usuario y la clave de la cámara y tocá **Detectar automáticamente (ONVIF)**. Si no la detecta, elegí la marca: Hikvision, Dahua, Imou, Amcrest, Tapo o Reolink.

- **Fluida** usa menos recursos. **Alta** se ve mejor y le cuesta más a la PC.
- **Tapo:** la clave no es la de tu cuenta Tapo. En la app Tapo, en los ajustes de la cámara, creá una "cuenta de cámara" y usá ese usuario y clave.
- **Reolink e Imou:** puede que haga falta activar RTSP u ONVIF desde su app.

### Dirección completa

Si ya sabés la dirección del video: `http://…` (MJPEG o foto JPG) o `rtsp://…`.

### Cómo encontrar la IP de una cámara

Probá **Buscar cámaras en mi red**. Si no aparece, miralo en la app de la cámara (información del dispositivo) o en la lista de equipos conectados de tu router. Conviene fijarle la IP en el router para que no cambie.

## Zoom y movimiento

El zoom **digital** funciona con todas las cámaras: agranda la imagen que llega. Las cámaras con **motor** (PTZ) además muestran el selector **Digital / Motor** para girarlas de verdad.

| Querés | Con mouse | En pantalla táctil | Con teclado |
| --- | --- | --- | --- |
| Acercar o alejar | rueda | pellizco | `+` y `-` |
| Moverte por la imagen | arrastrar | arrastrar | flechas |
| Acercar de golpe | doble clic | doble toque | |
| Ver todo otra vez | "Ver completa" | "Ver completa" | `0` |
| Elegir una cámara | clic | tocar | `1` a `4` |
| Pantalla completa | botón | botón | `F` |

Los botones de flechas y de `+` y `-` se mantienen apretados. El recuadro chico muestra qué parte estás viendo y se puede arrastrar.

## Si una ventana se ve blanca de día

La cámara ajusta la luz para el cuarto oscuro y la ventana queda quemada. Hay que corregirlo en la cámara; el zoom no puede recuperar lo que se quemó.

1. Acercá el zoom a la ventana.
2. En **Luz** (en el celular, el botón **Luz**) elegí **Según lo que miro**. Garita mide solo lo que estás viendo. Con **Más oscura / Más clara** lo afinás.
3. **Ver completa** vuelve a medir toda la imagen. **Automática** deja todo como antes.

Sirve con webcams y cámaras de celular que permiten manejar la exposición desde el navegador. Si no ves **Luz**, esa cámara no lo permite:

- Hacé que la ventana ocupe más parte de la imagen, o poné la cámara cerca del vidrio.
- En Windows 11: **Configuración > Bluetooth y dispositivos > Cámaras** tiene brillo y contraste.
- En cámaras IP, activá **WDR/HDR** o la compensación de contraluz (**BLC/HLC**) en la app de la cámara.
- En la app **IP Webcam**, ajustá o trabá la exposición desde la misma app.

## Usar un celular viejo como cámara

1. En Garita tocá **Conectar otro equipo**, pestaña **Como cámara**, y escaneá el QR con ese celular.
2. Entrá con tu clave, ponele un nombre y tocá **Empezar a transmitir**.
3. Dejalo enchufado, con la página abierta y la pantalla prendida.

Si se cierra la página o el celular bloquea la pantalla, la cámara queda sin señal hasta que la abras de nuevo.

## Avisos por movimiento

Garita puede mandarte una foto por correo o por Telegram cuando algo se mueve. Abrí **Ajustes de avisos**, marcá **Avisarme si hay movimiento** en cada cámara y configurá al menos un canal. El botón **Enviar prueba** te dice si quedó bien.

**Los avisos solo funcionan mientras la PC con Garita está prendida y sin suspender.** Con celulares o webcams como cámara, además tiene que estar abierta la página en ese equipo.

### Con Gmail

1. En tu cuenta de Google activá la **verificación en 2 pasos**.
2. Entrá a <https://myaccount.google.com/apppasswords> y creá una **contraseña de aplicación**.
3. En Garita elegí **Gmail**, poné tu correo y pegá esa contraseña (no la tuya de siempre).

Outlook y Hotmail ya no permiten entrar solo con usuario y contraseña, así que no sirven para esto. Podés usar otro correo con sus datos SMTP (puerto 465 o 587).

### Con Telegram

1. En Telegram buscá **@BotFather**, mandale `/newbot`, seguí los pasos y copiá el token.
2. Escribile "hola" a tu bot nuevo.
3. En Garita pegá el token, tocá **Buscar chat**, elegí tu nombre y marcá **Avisarme por Telegram**.

### Para que no te moleste de más

- Empezá con sensibilidad **media**. Si avisa por sombras, lluvia o bichos, pasala a **baja**. Si no ve a una persona lejos, a **alta**.
- **Tiempo mínimo entre avisos:** por defecto 5 minutos por cámara. Los movimientos del medio se guardan igual.
- **Solo en este horario:** por ejemplo de 22:00 a 07:00, según el reloj de la PC.
- El botón de la campana pausa los avisos sin borrar nada. Si dice **Avisos sin configurar**, todavía no le avisa a nadie: tocalo para elegir las cámaras y el canal.

En **Movimientos** ves las fotos guardadas. Se borran solas a los 7 días o al pasar las 300.

## Problemas y soluciones

| Qué pasa | Qué probar |
| --- | --- |
| El celular no puede entrar | Mismo wifi (no la red de invitados). En el firewall de Windows, permitir Node.js en redes privadas. Usar la dirección que empieza con `https://`. |
| "La conexión no es privada" | Es normal la primera vez: **Configuración avanzada** y **Continuar**. |
| Una cámara dice "Sin señal" | Que esté prendida y con la misma IP. Probá **Editar cámara** y **Probar conexión**: te dice qué falla. |
| Usuario o clave incorrectos | Son los de la cámara, no los de Garita. En Tapo, la "cuenta de cámara". |
| Las cámaras RTSP no se ven o no hay avisos de movimiento | Falta el conversor de video (ffmpeg). Cerrá Garita y volvé a abrirla con `iniciar.bat` o `iniciar.sh` con internet: lo baja solo. |
| "No se puede usar el puerto" | Garita ya está abierta, o usá otro puerto: `set PUERTO=9000` y `npm start` (Mac/Linux: `PUERTO=9000 npm start`). El de `https` se cambia con `PUERTO_HTTPS`. |
| Olvidé la clave de Garita | Cerrá Garita, borrá el archivo `datos/clave.json` y el archivo `datos/sesiones.json`, y arrancá de nuevo. |
| La imagen va lenta | Usá calidad **Fluida** y mirá menos cámaras a la vez. |

## Seguridad

- Garita es para **tu red local**. No abras puertos en el router para verla desde afuera: no está pensada para estar expuesta a internet. Si algún día lo necesitás, usá una VPN.
- La carpeta `datos` guarda tus cámaras, **sus claves**, las de los avisos y las fotos. No la compartas ni la subas a ningún lado. Para hacer una copia de seguridad, copiala a un lugar privado.
- Usá una PC de confianza: quien pueda entrar con tu usuario a esa PC puede leer esas claves.

## Para desarrollo

`npm start` arranca y `npm test` corre las pruebas (usan carpetas temporales y servidores de mentira).
