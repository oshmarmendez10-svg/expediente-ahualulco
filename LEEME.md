# Expediente clínico electrónico · Hospital de Especialidades Médicas Ahualulco

Sistema web para el expediente clínico de un hospital con varias especialidades. Tiene servidor, base de datos, usuarios con contraseña, perfiles con permisos distintos, notas firmadas que no se pueden alterar y una bitácora de todo lo que pasa.

> **Antes de capturar pacientes reales** lee la sección "Lo que falta para usarlo con pacientes reales".

## Qué hace

**Perfiles y permisos** (el servidor los hace cumplir, no solo la pantalla):

| Perfil | Puede |
|---|---|
| Médico | Todo lo clínico: historia clínica, notas, diagnósticos, recetas, alergias, signos, estudios y bitácora del paciente |
| Enfermería | Leer el expediente; registrar signos vitales, alergias y estudios. No escribe notas ni recetas |
| Recepción | Crear pacientes y editar sus datos generales. No ve nada clínico |
| Administrador | Crear y desactivar usuarios, restablecer contraseñas, ver la bitácora general. **No ve expedientes** |

**Expediente por paciente:** resumen, historia clínica, notas médicas (urgencias, ingreso, evolución, interconsulta, pre y postoperatoria, egreso, y otras), signos vitales, laboratorio e imagen con archivos PDF o imagen, recetas imprimibles, datos generales y bitácora.

**Seguridad:**
- Contraseñas cifradas con bcrypt. Mínimo 2 caracteres por defecto (variable `PASSWORD_MINIMO` para exigir más). Las cuentas nuevas deben cambiar su contraseña temporal al entrar.
- Bloqueo de la cuenta 15 minutos después de 5 intentos fallidos, y límite de intentos por dirección IP.
- Verificación en dos pasos opcional (Google Authenticator, Microsoft Authenticator o similar), desde "Mi cuenta".
- La sesión se cierra tras 30 minutos sin actividad. Cookies `HttpOnly` y `SameSite=Strict`, y protección contra solicitudes falsificadas (CSRF).
- Encabezados de seguridad y política de contenido estricta.
- **Notas firmadas inalterables.** Firmar pide la contraseña del médico. Después, la propia base de datos impide modificar o borrar la nota: solo admite adendas, que también se firman. Cada nota lleva un sello SHA-256 que se puede verificar desde la pantalla.
- Recetas, signos vitales y adendas tampoco se modifican ni se borran. Los expedientes nunca se borran.
- **Bitácora encadenada.** Cada acceso y cada cambio queda registrado con usuario, fecha, hora e IP. Cada registro guarda el hash del anterior, así que una alteración rompe la cadena y el panel de administración la marca.
- Los archivos de estudios se guardan fuera de la carpeta pública y solo se abren con sesión clínica.
- El aviso de privacidad es obligatorio para crear un expediente.

## Instalación

Necesitas **Node.js 20 o más reciente**.

```bash
npm install
cp .env.example .env        # ajusta el nombre del hospital y demás valores
npm run seed                # crea la cuenta admin y muestra su contraseña temporal (también ocurre solo al primer arranque)
npm start                   # abre http://localhost:3000
```

Para una demostración con médicos, personal y pacientes **ficticios**:

```bash
npm run seed -- --demo
```

Contraseña de todos los usuarios de demostración: `Demo-Ahualulco-2026`

| Usuario | Perfil |
|---|---|
| lperez, asolis, eortiz, hmedina, ireyes, mluna, ovega | Médicos de varias especialidades |
| cruiz | Enfermería |
| mdiaz | Recepción |
| admin | Administrador (contraseña temporal que muestra el comando) |

Para empezar desde cero, detén el servidor, borra la carpeta `data/` y vuelve a ejecutar `npm run seed`.

## Respaldos

```bash
npm run respaldo
```

Crea una copia en `data/respaldos/` sin detener el sistema. Prográmalo a diario (con cron o el Programador de tareas) y **copia los respaldos fuera del servidor**. Un respaldo que vive en la misma máquina no sirve si esa máquina falla.

Respalda también `data/archivos/`, donde están los PDF e imágenes de los estudios.

## Publicarlo en un servidor

1. Usa un servidor con disco persistente: un VPS, o un servicio como Railway o Render con volumen. En una plataforma sin disco persistente se pierden los datos en cada reinicio.
2. **HTTPS es obligatorio.** Ponlo detrás de un proxy con certificado (Nginx o Caddy) y define `NODE_ENV=production`.
3. Define `SESSION_SECRET` con un valor largo y aleatorio, y `DATA_DIR` en un disco persistente.
4. Con Docker:

```bash
docker build -t expediente .
docker run -d -p 3000:3000 -v /ruta/segura/datos:/data --env-file .env expediente
```

## Estructura

```
server.js     API, sesiones, permisos, firmas
db.js         Esquema, reglas de inmutabilidad, bitácora encadenada
seed.js       Cuenta admin y datos de demostración
respaldo.js   Copia de seguridad en caliente
public/       Interfaz (index.html, app.js, styles.css, img/)
data/         Base de datos, archivos y respaldos (se crea sola; no la subas a internet ni a git)
```

## Lo que falta para usarlo con pacientes reales

Este sistema tiene una base técnica seria, pero el software no basta para cumplir la ley. Antes de capturar pacientes reales:

1. **Aviso de privacidad y tratamiento de datos sensibles.** Los datos de salud son sensibles según la Ley Federal de Protección de Datos Personales en Posesión de los Particulares. El hospital necesita un aviso de privacidad, consentimiento expreso y un responsable de datos. Revísalo con un abogado.
2. **NOM-004-SSA3-2012.** Valida con el área médica que los formatos de cada tipo de nota tengan todos los campos que exige la norma para cada caso, y la conservación mínima de 5 años.
3. **NOM-024-SSA3-2012.** Para presentarlo como expediente clínico electrónico ante autoridades, el sistema debe certificarse ante la DGIS. Eso incluye interoperabilidad con los catálogos oficiales (CIE-10 completo, CLUES, medicamentos), que aquí todavía no están.
4. **Firma electrónica avanzada.** Hoy la firma es la contraseña del médico más un sello digital. Para recetas de medicamentos controlados y validez legal plena, se recomienda integrar la e.firma (FIEL) del SAT o un proveedor certificado.
5. **Infraestructura.** HTTPS, servidor con acceso restringido, respaldos diarios fuera del sitio, disco cifrado y un plan de recuperación probado.
6. **Pruebas con el personal** antes de usarlo en serio: médicos, enfermería y recepción usándolo una o dos semanas con datos ficticios.
7. **Escala.** SQLite funciona bien para un hospital mediano con decenas de usuarios a la vez. Si crece mucho, conviene migrar a PostgreSQL.

## Publicarlo en Railway

1. En Railway: **New project → GitHub** y elige este repositorio. Railway usa el `Dockerfile` automáticamente.
2. En el servicio: **Settings → Volumes → Add volume**, ruta de montaje `/data`.
3. En **Variables** agrega:
   - `HOSPITAL_NOMBRE` = `Hospital de Especialidades Médicas Ahualulco`
   - `SESSION_SECRET` = un texto largo y aleatorio
   - `SEED_DEMO` = `1` solo si quieres los datos ficticios de demostración (quítala después)
4. En **Settings → Networking → Generate Domain** para obtener la dirección pública.
5. Al primer arranque, la contraseña temporal del usuario `admin` aparece en **Deploy Logs**.
