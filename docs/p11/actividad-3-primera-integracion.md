# P11 — Actividad 3: primera integración (llamadas y respuestas)

## Objetivo y alcance

Implementar una primera integración sencilla, opcional y **agnóstica de proveedor** entre el módulo de calidad (`src/quality/`) y un servicio de IA mediante el **SDK oficial `openai` para Node.js** (`require('openai')`), usando por defecto el endpoint compatible con OpenAI de **Gemini (`gemini-3.5-flash-lite`)**.

El flujo sigue el esquema de una llamada, una respuesta y su visualización en `quality-report.json` (campo `aiSummary`) y en la salida del CLI. Si falta la clave o falla la comunicación, el análisis de SonarCloud se genera igual y conserva intactos `status` y `qualityGate`.

## Librería estándar y flexibilidad multi-proveedor

En lugar de programar llamadas `fetch` acopladas a un endpoint propietario de un único fabricante, se usa la librería estándar **`openai`** (compatible con CommonJS en Node 20):

- **Cambio de proveedor sin tocar código:** basta con configurar tres variables de entorno:
  - `AI_BASE_URL` (por defecto `https://generativelanguage.googleapis.com/v1beta/openai/`)
  - `AI_MODEL` (por defecto `gemini-3.5-flash-lite`)
  - `AI_API_KEY` (con respaldo en `GEMINI_API_KEY`)
- Permite pasar a OpenAI, Groq, OpenRouter, Mistral u Ollama local sin añadir nuevas dependencias ni modificar el cliente.
- Resuelve de serie la cabecera `Authorization: Bearer`, `timeout`, `maxRetries`, parseo JSON y errores tipados (`APIError`, `APIConnectionTimeoutError`), además de permitir inyectar `fetch` o un cliente mock en Jest.

## Diseño de la integración

La integración se apoya en `src/quality/index.js` y `src/quality/cli.js` añadiendo un módulo dedicado (`src/quality/ai-summary.js`):

1. **Validación de entrada:** comprobar que el reporte contiene `status`, `qualityGate` y `metrics`, y que no está en estado `skipped`. Si la entrada es inválida, no se realiza ninguna llamada.
2. **Construcción del mensaje (`messages`):**
   - `role: "system"`: instrucciones estables (español, máximo 80 palabras, usar solo los datos recibidos, no inventar ni alterar el Quality Gate).
   - `role: "user"`: resumen estructurado solo con métricas agregadas disponibles (`coverage`, `complexity`, `duplication`, `bugs`, `vulnerabilities`, `securityHotspots`), umbrales y motivos del dictamen, marcando las ausentes. No se envían `issues`, código, rutas ni tokens.
3. **Llamada con el SDK `openai`:** crear `new OpenAI({ apiKey, baseURL, timeout, maxRetries })` y ejecutar `client.chat.completions.create({ model, messages, max_tokens: 256, stream: false })`.
4. **Extracción y validación de la respuesta:** leer `response.choices?.[0]?.message?.content`, comprobar que es texto no vacío y devolver `finish_reason` junto con el recuento de palabras (`wordCount`, `withinWordLimit`) para comprobar el límite de 80.
5. **Visualización en la aplicación:** añadir `report.aiSummary` antes de escribir `quality-report.json` en `src/quality/cli.js` y mostrar el resumen por consola.

## Gestión segura de la clave API

- La clave se lee exclusivamente desde variables de entorno (`AI_API_KEY` o `GEMINI_API_KEY`), configuradas como secreto en GitHub Actions o en el entorno local.
- Nunca se incluye en el código fuente, en el repositorio ni en código ejecutado en el navegador.
- Los mensajes de error se sanean con `redactToken` para evitar fugas en logs.

## Pruebas mínimas

Se validaron mediante tests unitarios con Jest (`tests/quality/ai-summary.test.js`, inyectando un cliente `openai` simulado) más cuatro llamadas reales al endpoint configurado, registradas en `docs/p11/resultados-comparacion.json`:

| Prueba                | Qué se comprueba                                                                                            | Caso de prueba previsto                                                                             | Evidencia |
| --------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------- |
| Petición válida       | El servicio recibe la petición y devuelve un resumen válido.                                                | Mock de `chat.completions.create` con `choices[0].message.content` + 1 llamada real con API key.    | Mock + 4 llamadas reales |
| Respuesta inesperada  | La aplicación gestiona respuestas vacías o con estructura distinta sin fallar.                              | Respuesta `null`/`{}`, `choices: []`, `message.content` vacío o `finish_reason` anómalo.            | Tests de `{}` y contenido vacío |
| Error de comunicación | La aplicación gestiona errores HTTP, indisponibilidad o timeout sin romper el informe ni filtrar la clave.  | `APIError` (`401`, `429`, `500`/`503`), error de red y `APIConnectionTimeoutError`.                 | Test de error 401 con redacción de la clave |
| Entrada no válida     | El sistema responde de forma controlada ante datos incompletos o incorrectos sin lanzar peticiones vacías. | Reporte `null`, objeto vacío `{}` o estado `skipped`.                                               | Tests de `null`, sin métricas y `skipped` (sin llamada) |
