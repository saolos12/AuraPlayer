# Cómo crear tu API Key gratuita de YouTube Data API v3

AuraPlayer usa el **reproductor oficial embebido de YouTube** y la API oficial **YouTube Data API v3**.  
No incluye claves compartidas ni servidores intermedios: cada usuario crea su propia clave gratuita y se guarda **únicamente en su dispositivo**.

## ¿Tiene costo?
- **No.** Google Cloud ofrece **10 000 unidades diarias gratis** en `YouTube Data API v3`.
- Para uso personal en AuraPlayer alcanza para cientos de búsquedas al día.
- No necesitas activar facturación ni ingresar tarjeta de crédito.

---

## Paso 1: Crear un proyecto en Google Cloud
1. Abre [Google Cloud Console](https://console.cloud.google.com/) e inicia sesión con tu cuenta de Google.
2. En la barra superior, haz clic en el selector de proyectos y pulsa **Proyecto nuevo**.
3. Escribe un nombre cualquiera (por ejemplo: `AuraPlayer`) y haz clic en **Crear**.
4. Asegúrate de que el proyecto `AuraPlayer` quede seleccionado en la barra superior.

---

## Paso 2: Habilitar YouTube Data API v3
1. En el menú lateral ve a **APIs y servicios → Biblioteca** (o busca `YouTube Data API v3` en el buscador superior).
2. Selecciona **YouTube Data API v3**.
3. Haz clic en **Habilitar**.

---

## Paso 3: Crear tu API Key
1. Ve a **APIs y servicios → Credenciales**.
2. Arriba, haz clic en **+ Crear credenciales → Clave de API**.
3. Copia la clave generada (empieza por `AIza...`).

---

## Paso 4: Restringir la clave (obligatorio por seguridad)
1. En la misma pantalla de **Credenciales**, haz clic en el nombre de tu clave recién creada (o en **Editar clave de API**).
2. En **Restricciones de API**, elige **Restringir clave**.
3. En la lista desplegable marca **únicamente `YouTube Data API v3`**.
4. Pulsa **Guardar**.

> De este modo, incluso si alguien llegara a ver tu clave, no podrá usarla en ningún otro servicio de Google Cloud ni generar gastos.

---

## Paso 5: Pegarla en AuraPlayer
1. Abre AuraPlayer en Windows o Android.
2. Ve a **Biblioteca → Ajustes**.
3. Busca el campo **API Key de YouTube Data API v3 (gratuita)**.
4. Pega tu clave (aparece oculta con `•` por seguridad; puedes pulsar **Mostrar** para revisarla).
5. Pulsa **Guardar**.
6. Regresa a **Explorar** y elige el filtro **YouTube**.

---

## Buenas prácticas de seguridad
- **Nunca** publiques tu clave `AIza...` en capturas de pantalla, issues, Discord o repositorios públicos.
- La clave se guarda **solo localmente** en el archivo de configuración de tu equipo (`config.json`, excluido del repositorio).
- Si sospechas que se filtró: vuelve a **Credenciales** en Google Cloud, borra la clave vieja y genera una nueva en segundos.

---

## Solución de problemas frecuentes
- **`YouTube API HTTP 403`**: confirma que **YouTube Data API v3** esté habilitada en el mismo proyecto de la clave y que la restricción de API incluya `YouTube Data API v3`.
- **La canción muestra aviso de embed bloqueado (`#150` / `#101`)**: algunas discográficas desactivan la reproducción embebida en ciertos videos. AuraPlayer intenta automáticamente otras versiones embebibles (`lyrics audio`) de la misma canción.
- **Cuota diaria agotada**: la cuota gratuita de 10 000 unidades se reinicia automáticamente todos los días a medianoche (hora del Pacífico).
- **Nota:** No necesitas API Key para usar biblioteca local Hi-Res, **Audius**, **Internet Archive FLAC**, **Radio Browser** ni **OpenSubsonic/Navidrome**.
