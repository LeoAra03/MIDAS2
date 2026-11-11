# FILEKIT — compresor PDF

## Despliegue

- [Plan de ejecución](PLAN-EJECUCION.md)
- [Despliegue Oracle/Docker](deploy/oracle/README.md)
- [Cliente opcional GPU Lab](gpu-lab/README.md)

Una herramienta propia para un único flujo: PDF → trabajo en cola → PDF comprimido → descarga → borrado. El frontend se exporta como sitio estático; Fastify atiende la API, BullMQ/Redis encola, un worker valida y ejecuta Ghostscript sin privilegios, PostgreSQL guarda los trabajos y S3Mock ofrece almacenamiento S3-compatible privado para desarrollo y pruebas.

## Requisitos para Windows

- Docker Desktop actualizado, en modo Linux containers, con Compose v2.
- Node.js 22 LTS y npm.

Abre PowerShell en la carpeta `app`:

```powershell
npm install
npm run build
docker compose up --build -d postgres redis s3mock api worker
```

`npm run build` genera `out/`, que es el directorio que sirve el contenedor
`web`. Repítelo después de cualquier cambio del frontend antes de reiniciar
ese perfil.

En otra ventana, inicia el sitio estático generado:

```powershell
docker compose --profile web up -d web
```

Abre http://localhost:8080. API: http://localhost:4000/health. S3Mock solo está disponible dentro de la red privada de Docker. Para apagar: `docker compose --profile web down`. Los datos de trabajos y objetos persisten en volúmenes de Docker; para reiniciar el entorno manteniendo datos, usa `docker compose down`.

El primer arranque compila la imagen de servidor y aplica la migración de base de datos. No se requiere cuenta de usuario. S3Mock es un emulador de integración local; para producción, configura un servicio S3 compatible real y credenciales propias. Para probar únicamente la compilación web no hace falta Docker: `npm install` y `npm run build`.

## Pruebas funcionales reales

Con los contenedores `postgres`, `redis`, `s3mock`, `api` y `worker` ejecutándose, ejecuta la suite dentro de la red privada de Docker:

```powershell
docker compose --profile test run --rm test
```

La suite genera PDFs válidos con `pdf-lib`, los sube por HTTP al API, espera el worker Ghostscript, descarga resultados por enlace temporal y verifica la salida. Incluye la puerta de 100 trabajos, tiempo de cada compresión, token de acceso incorrecto, tipo de contenido, límite de 50 MB, fallo de PDF corrupto, expiración y borrado. El enlace firmado de descarga dura 60 segundos; los archivos expiran a las dos horas (el barrido se ejecuta cada pocos segundos).

## Seguridad y alcance

El API valida el encabezado PDF por bytes, limita multipart a 50 MB, genera IDs y claves internas independientes del nombre original, almacena credenciales de acceso solo como hash, oculta la existencia de trabajos ante tokens incorrectos y devuelve códigos de error estables. S3Mock solo está disponible dentro de la red privada de Docker. El worker corre como usuario `node`, sin capacidades de Linux, con memoria/CPU/pids limitados, filesystem de solo lectura y `/tmp` acotado; valida que el archivo sea un PDF legible, Ghostscript recibe `-dSAFER` y no se ejecuta un shell con nombres de archivos. Una tarea dispone de 120 segundos como máximo y tres intentos totales. No se incluyen pagos, cuentas, operaciones PDF adicionales ni integraciones externas.

Las credenciales de `compose.yaml` son exclusivamente locales y no deben reutilizarse en despliegues. El API exige `DOWNLOAD_SIGNING_SECRET` de al menos 32 caracteres y credenciales S3 explícitas en producción. Consulta `docs/referencias.md` y `docs/keywords.md` para los límites de la validación de fase 0.
