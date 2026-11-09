# Referencias de producto — fase 0

Consulta: 8 de noviembre de 2026. Las cifras de visitas son estimaciones de Semrush, no datos de analitica de primera parte ni conteos auditados. Se refieren a septiembre de 2026 y se incluyen para verificar que los tres competidores tienen trafico relevante.

| Referencia | URL de producto | Visitas estimadas (sep. 2026) | Fuente de trafico |
|---|---|---:|---|
| Smallpdf | https://smallpdf.com/compress-pdf | 56,71 M | [Semrush](https://www.semrush.com/website/smallpdf.com/overview/) |
| iLovePDF | https://www.ilovepdf.com/compress_pdf | 325,13 M | [Semrush](https://www.semrush.com/website/ilovepdf.com/overview/) |
| CloudConvert | https://cloudconvert.com/compress-pdf | 52,78 M | [Semrush](https://www.semrush.com/website/cloudconvert.com/overview/) |

Semrush indica la fecha de actualizacion de sus paginas (11–14 de octubre de 2026), el mes de reporte y el total de visitas. Son estimaciones de terceros: no revelan conversiones ni permiten inferir ingresos.

## Evidencia y limites

- Smallpdf se uso como referencia visual del flujo PDF. La exploracion se mantuvo en la interfaz publica; no se leyo codigo fuente ni se reutilizaron logotipos, textos o recursos. El producto FILEKIT usa una identidad propia.
- iLovePDF y CloudConvert se seleccionaron por su herramienta publica de compresion PDF y porque sus estimaciones de trafico aparecen en las fuentes anteriores. No se afirma paridad funcional con sus productos.
- La fuente Semrush de cada fila es la evidencia para el trafico; las URLs de producto identifican la operacion candidata.

## Decision de fase 1

Implementar solo el primitivo **comprimir PDF**: subida privada, validacion del contenido, trabajo en cola, transformacion real con Ghostscript, descarga con enlace firmado de 60 segundos y borrado inmediato o al vencer el TTL de dos horas. No se implementan cuentas, creditos, cadena, analitica, catalogo de conversiones ni otras operaciones.

La puerta de competencia por trafico queda sustentada por estas tres estimaciones. La puerta independiente de volumen para la keyword principal sigue pendiente; consultar [keywords.md](./keywords.md).
