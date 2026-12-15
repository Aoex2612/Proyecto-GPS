# P11 — Actividad 2: estudio de la API (estándar compatible con OpenAI sobre Gemini)

## Servicio, modelo y librería seleccionados

Se mantiene la **Gemini Developer API** con el modelo **`gemini-3.5-flash-lite`** para generar un resumen en español de hasta 80 palabras a partir de métricas agregadas y filtradas de SonarCloud. Google publica el coste de entrada y salida de este modelo como **0 USD en el nivel Free**, por lo que las llamadas de esta práctica no tienen coste mientras el proyecto permanezca en ese nivel y dentro de sus cuotas. No es una prueba temporal basada en créditos.

Para evitar acoplar el código únicamente a Google y facilitar cambiar de modelo o proveedor en el futuro, la integración utilizará el **SDK oficial `openai` para Node.js** (`require('openai')`) contra el **endpoint compatible con OpenAI (Chat Completions)** que ofrece Gemini. Este formato (`POST /chat/completions` + `Authorization: Bearer`) es el estándar de facto soportado por la mayoría de proveedores (Gemini, OpenAI, Groq, OpenRouter, Mistral, Ollama, etc.): cambiar de proveedor solo exige modificar tres variables de configuración (`AI_BASE_URL`, `AI_MODEL` y `AI_API_KEY`), sin reescribir la integración ni instalar adaptadores adicionales.

Para mantener el uso sin coste, se usará un proyecto de AI Studio en nivel Free, sin vincularle facturación ni activar herramientas de pago. Si se agota una cuota, la API rechazará temporalmente las llamadas; no se debe cambiar a un nivel de pago para continuar la prueba. Google establece que las solicitudes del nivel gratuito pueden usarse para mejorar sus productos, condición que se detalla en privacidad.

## 1. Endpoint o mecanismo de acceso

Se utilizará el endpoint REST compatible con OpenAI:

- **Base URL por defecto (Gemini):** `https://generativelanguage.googleapis.com/v1beta/openai/`
- **Operación completa:** `POST https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`
- **Modelo por defecto:** `gemini-3.5-flash-lite`

Tanto la URL base (`AI_BASE_URL`) como el modelo (`AI_MODEL`) serán configurables por variables de entorno para poder cambiar a cualquier otro proveedor compatible (por ejemplo `https://api.openai.com/v1`, `https://api.groq.com/openai/v1`, `https://openrouter.ai/api/v1` o `http://localhost:11434/v1` en Ollama).

## 2. Método de comunicación y formato

| Elemento             | Descripción                                                                   |
| -------------------- | ----------------------------------------------------------------------------- |
| Método               | HTTP `POST` sobre HTTPS                                                       |
| Petición y respuesta | JSON (`Content-Type: application/json`)                                       |
| Modo                 | No streaming (`stream: false`); una respuesta completa por petición.          |
| Cliente en Node.js   | Librería estándar `openai` (`client.chat.completions.create(...)`), CommonJS. |

## 3. Mecanismo de autenticación

Se enviará la cabecera estándar `Authorization: Bearer <API_KEY>`, gestionada automáticamente por el cliente `new OpenAI({ apiKey, baseURL })`. La clave se leerá desde `AI_API_KEY` (con respaldo en `GEMINI_API_KEY` para la configuración de Gemini) en el proceso Node.js de la Action, nunca desde el navegador. Se configurará como secreto de GitHub Actions y nunca se guardará en el repositorio ni se imprimirá en logs.

## 4. Parámetros de la petición

Para una llamada síncrona de Chat Completions, los campos relevantes son:

| Campo        | Obligatorio | Uso                                                                                                                                                                    |
| ------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model`      | Sí          | Identificador del modelo; por defecto `gemini-3.5-flash-lite`.                                                                                                         |
| `messages`   | Sí          | Lista de mensajes con rol: `system` (instrucción estable: español, máximo 80 palabras, sin inventar ni cambiar el Quality Gate) y `user` (métricas agregadas).         |
| `max_tokens` | No          | Limita el tamaño máximo de la salida generada (se propone `256`; además la aplicación calculará el número de palabras para comprobar el límite de 80).                  |
| `stream`     | No          | `false` devuelve una respuesta JSON completa; `true` transmite eventos SSE. Se fija a `false`.                                                                         |

Ejemplo ilustrativo de la petición HTTP generada por el SDK (sin clave real):

```http
POST /v1beta/openai/chat/completions HTTP/1.1
Host: generativelanguage.googleapis.com
Authorization: Bearer ${AI_API_KEY}
Content-Type: application/json

{
  "model": "gemini-3.5-flash-lite",
  "messages": [
    {
      "role": "system",
      "content": "Resume en español el informe en un máximo de 80 palabras. Usa solo los datos recibidos. No inventes valores, no afirmes que el código es seguro y no cambies el Quality Gate."
    },
    {
      "role": "user",
      "content": "Quality Gate: ERROR. Cobertura: 71%. Duplicación: 4%. Motivo: cobertura por debajo del umbral configurado."
    }
  ],
  "max_tokens": 256,
  "stream": false
}
```

Se enviarán solo el estado del análisis, el Quality Gate, métricas agregadas disponibles, umbrales y motivos del dictamen. No se enviarán código fuente, fragmentos de diff, mensajes de issues, rutas, nombres de colaboradores, tokens ni logs. Si falta una métrica, se indicará como ausente para que el modelo no la infiera.

## 5. Estructura de la respuesta

La llamada no streaming devuelve un objeto JSON estándar `chat.completion`. El texto generado se encuentra en `choices[0].message.content`, junto con `choices[0].finish_reason` y el desglose de tokens en `usage`.

```json
{
  "id": "chatcmpl-...",
  "object": "chat.completion",
  "model": "gemini-3.5-flash-lite",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "El Quality Gate no se supera porque la cobertura está por debajo del umbral configurado."
      },
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "prompt_tokens": 45,
    "completion_tokens": 18,
    "total_tokens": 63
  }
}
```

La aplicación comprueba que la respuesta HTTP sea correcta y que `choices[0].message.content` sea texto no vacío; el módulo devuelve `finish_reason` junto al resumen para poder revisar si la generación se truncó. Un HTTP `200` confirma el éxito de la comunicación, pero no la veracidad ni la adecuación del resumen. Si el proveedor falla, el informe de calidad debe seguir generándose y conservar intacto su Quality Gate.

## 6. Códigos de error y limitaciones

| HTTP / situación       | Significado                                                                | Tratamiento previsto                                                                       |
| ---------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `400`                  | Petición mal formada, parámetro inválido o requisito previo no satisfecho. | Corregir la petición o configuración; no reintentar sin cambios.                           |
| `401`                  | Clave ausente, inválida o expirada.                                        | Revisar el secreto configurado; no imprimir la clave.                                      |
| `402`                  | Saldo prepago agotado (en proveedores o niveles de pago).                  | No reintentar hasta resolver el saldo.                                                     |
| `403`                  | Permisos, verificación o acceso al proyecto insuficientes.                 | Revisar permisos y estado del proyecto en el proveedor.                                    |
| `404`                  | Modelo o endpoint no encontrado.                                           | Verificar `AI_BASE_URL` y `AI_MODEL`.                                                      |
| `429`                  | Límite por minuto, tokens o cuota diaria excedido.                         | Reintento limitado con backoff (soportado por el SDK `openai`); consultar cuota.           |
| `500` / `503` / `504`  | Error interno, saturación o timeout del servicio.                          | Reintento limitado con `maxRetries`; si persiste, generar el informe sin resumen.          |
| Timeout o error de red | La llamada no llega a completarse.                                         | Configurar `timeout` en el cliente `openai` y tratar la generación como opcional.          |

Para `gemini-3.5-flash-lite`, Google publica un máximo de entrada de **1.048.576 tokens** y de salida de **65.536 tokens**. La función enviará mucho menos y limitará la longitud de la respuesta. Las cuotas del nivel Free se miden por solicitudes por minuto (RPM), tokens por minuto (TPM) y solicitudes por día (RPD); si se superan, la API devuelve `429` sin aplicar coste por exceso. Como el tiempo de respuesta no está garantizado, el cliente configurará su propio `timeout` y gestionará cualquier indisponibilidad sin bloquear el pipeline.

**Privacidad del nivel gratuito:** Google indica que las solicitudes del nivel gratuito pueden utilizarse para mejorar sus productos. Por tanto, solo es apropiado si el equipo acepta esa condición y mantiene la entrada limitada a datos agregados no confidenciales. No deben enviarse código, datos personales, secretos ni hallazgos textuales.

## Esquema de comunicación solicitado

```text
Aplicación (GitHub Action + SDK openai)
   → Petición API (HTTPS POST /chat/completions + JSON + Authorization: Bearer)
   → Servicio IA configurable (por defecto Gemini Developer API, gemini-3.5-flash-lite)
   → Respuesta API (HTTP 200 + JSON con choices[0].message.content y usage)
   → Aplicación valida el texto y lo añade como aiSummary;
     si hay error, continúa sin resumen y no cambia el Quality Gate
```

## Fuentes

- [Gemini API — Compatibilidad con OpenAI](https://ai.google.dev/gemini-api/docs/openai)
- [OpenAI Node.js SDK (`openai` en npm / GitHub)](https://github.com/openai/openai-node)
- [Gemini 3.5 Flash-Lite — especificaciones y precios](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite)
- [Gemini API — Rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)
- [Gemini API — API errors](https://ai.google.dev/gemini-api/docs/api-errors)
- [Gemini API — Billing y niveles de uso](https://ai.google.dev/gemini-api/docs/billing)
