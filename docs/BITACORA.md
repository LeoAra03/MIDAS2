# Bitácora de work orders

## F0 — 2026-12-08

- **Qué cambió:** Limpieza operativa por el puente. Se ejecutó `apt-get autoremove --purge -y` tras simulación sin paquetes candidatos ni protegidos, se limpió caché/listas de APT, se compactó journal y se truncaron únicamente logs rotados existentes. La simulación de purga LLVM terminó con exit 100, por lo que esa purga se omitió. Las órdenes sintéticas `MD-%` sin pago eran 0 antes y después; no se borraron filas. `manual_test_001` con pago era 0 antes y después; la regla de limpieza lo excluyó.
- **Gate antes:** `gate_exit=3`, run `48007188378`; bloqueos C19, C22 y C38.
- **Gate después:** `gate_exit=4`, run `48007655195`; bloqueos C19, C22, C25 y C38. La limpieza reportó `/` al 77%; el gate posterior reportó C25 al 81%. Se conserva la discrepancia como evidencia, sin forzar ni borrar datos adicionales.
- **Decisión:** NO-GO; no integrar a `main`. No se avanzó W1. El repositorio no contiene `ops/go-live.sh`, así que no se inventó ni se creó el gate canónico; el gate vivo `/root/go-live.sh` pasó `bash -n`, pero los parches C19/C33 no se aplicaron/versionaron. El gate indicó `BREVO_API_KEY` vacía en `.env.prod`; no se mostró ni añadió ningún secreto. C22 (timeouts IMAP) y C38 (sin envíos exitosos en 30 h) quedan fuera de F0. La simulación de purga con exit 100 necesita diagnóstico antes de reintentarla.
- **Puente/evidencia:** Los runs de inspección y limpieza fueron `48007396186` y `48007545349`. El workflow de push terminó correctamente; el dispatch manual del helper respondió HTTP 422 por no proporcionar el input obligatorio `cmd`. No se imprimieron secretos.
- **Siguiente acción:** Recuperar/versionar el gate canónico para aplicar únicamente los parches F0, corregir la causa de la simulación de paquetes y resolver el bloqueo externo de Brevo; luego repetir F0 y el gate antes de decidir cualquier WO posterior. No iniciar W1 en este cierre.
