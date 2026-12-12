# P11 — Actividad 3: primera integración (llamadas y respuestas)

## Objetivo y alcance

Implementar una primera integración sencilla y opcional entre el módulo de calidad del proyecto (`src/quality/`) y la **Gemini Developer API** (`gemini-3.5-flash-lite`): una petición, una respuesta y su incorporación al informe `quality-report.json` (campo `aiSummary`) y a la salida del CLI.

El componente de IA es estrictamente explicativo y no bloqueante: si falta la clave o ocurre cualquier error, el informe de SonarCloud se genera igual y conserva intacto su `status` y `qualityGate`.

## Diseño de la integración

La integración se apoya en la arquitectura existente (`src/quality/index.js`, `src/quality/cli.js` y el patrón de `src/quality/sonar-client.js` con `fetch` nativo de Node 20):

1. **Validación de entrada (`src/quality/ai-summary.js`):** comprobar que el reporte contiene estructura válida (`status`, `qualityGate` y `metrics`) y que no está en estado `skipped`.
2. **Construcción de la petición:** generar el texto `input` únicamente con métricas agregadas disponibles (`coverage`, `complexity`, `duplication`, `bugs`, `vulnerabilities`, `securityHotspots`), umbrales y motivos del dictamen, indicando las ausentes. No se envían `issues`, código, rutas ni tokens.
3. **Envío HTTP:** `POST https://generativelanguage.googleapis.com/v1beta/interactions` con `fetch` y timeout mediante `AbortController`.
   - Cabeceras: `x-goog-api-key`, `Content-Type: application/json` y `Api-Revision: 2026-05-20`.
   - Cuerpo JSON: `model: "gemini-3.5-flash-lite"`, `system_instruction`, `input`, `store: false`, `stream: false` y `generation_config: { max_output_tokens: 256 }`.
4. **Procesamiento de la respuesta:** verificar `response.ok`, JSON válido y `status === "completed"`. Extraer el texto buscando en `steps` el paso con `type === "model_output"` y su bloque `content` con `type === "text"` (ignorando posibles pasos `thought`). Comprobar que no esté vacío y controlar el límite de 80 palabras.
5. **Visualización en la aplicación:** añadir `report.aiSummary` antes de escribir `quality-report.json` en `src/quality/cli.js` y mostrar el resumen por consola.

## Gestión segura de la clave API

- La clave se lee únicamente desde la variable de entorno `GEMINI_API_KEY` (configurada como secreto en GitHub Actions o en entorno local).
- Nunca se incluye en el código fuente, en el repositorio ni en código de navegador.
- Los mensajes de error se sanean con `redactToken` para evitar fugas en logs.

## Pruebas mínimas

Se validarán mediante tests unitarios con Jest (`tests/quality/ai-summary.test.js`, inyectando `fetchImpl`) más una ejecución real en local contra la API:

| Prueba                | Qué se comprueba                                                                                            | Caso de prueba previsto                                                                            | Estado    |
| --------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------- |
| Petición válida       | El servicio recibe la petición y devuelve un resumen válido.                                                | Mock HTTP `200` con `status: "completed"` y `steps` (`model_output`) + 1 llamada real con API key. | Pendiente |
| Respuesta inesperada  | La aplicación gestiona respuestas vacías o con estructura distinta sin fallar.                              | JSON inválido, `{}`, `status: "incomplete"`, `steps` sin `model_output` o texto vacío.             | Pendiente |
| Error de comunicación | La aplicación gestiona errores HTTP, indisponibilidad o timeout sin romper el informe ni filtrar la clave.  | Errores HTTP (`401`, `429`, `500`/`503`), fallo de red y `AbortError` por timeout.                 | Pendiente |
| Entrada no válida     | El sistema responde de forma controlada ante datos incompletos o incorrectos sin lanzar peticiones vacías. | Reporte `null`, objeto vacío `{}` o estado `skipped`.                                              | Pendiente |
