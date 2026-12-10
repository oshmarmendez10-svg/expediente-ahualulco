// Copia de seguridad en caliente de la base de datos: npm run respaldo
// Guarda data/respaldos/expediente-AAAA-MM-DD-HHMM.db. Programa este comando a diario y copia la carpeta fuera del servidor.
const path = require('path');
const fs = require('fs');
const { db, DATA_DIR } = require('./db');
const dir = path.join(DATA_DIR, 'respaldos');
fs.mkdirSync(dir, { recursive: true });
const d = new Date(), p = (n) => String(n).padStart(2, '0');
const f = path.join(dir, `expediente-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.db`);
db.backup(f).then(() => { console.log('Respaldo creado: ' + f); process.exit(0); }).catch((e) => { console.error('Falló el respaldo:', e.message); process.exit(1); });
