# P11 — Actividad 2: estudio de la API de Gemini

## Servicio y modelo seleccionados

Se selecciona la **Gemini Developer API**, con el modelo **`gemini-3.5-flash-lite`**, para generar un resumen en español de hasta 80 palabras a partir de métricas agregadas y filtradas de SonarCloud. Google publica el coste de entrada y salida de este modelo como **0 USD en el nivel Free**, por lo que las llamadas de esta práctica no tienen coste mientras el proyecto permanezca en ese nivel y dentro de sus cuotas. No es una prueba temporal basada en créditos.

Para mantener el uso sin coste, se usará un proyecto de AI Studio que figure en nivel Free, sin vincularle facturación ni activar herramientas de pago. Si se agota una cuota, la API rechazará temporalmente las llamadas; no se debe cambiar a un nivel de pago para continuar la prueba. Algunos proyectos pueden requerir verificación. Google establece que las solicitudes del nivel gratuito pueden usarse para mejorar sus productos, condición que se detalla en privacidad.

## 1. Endpoint o mecanismo de acceso

Se utilizará el endpoint REST `https://generativelanguage.googleapis.com/v1beta/interactions`, con el identificador de modelo `gemini-3.5-flash-lite` en el cuerpo JSON.

## 2. Método de comunicación y formato

| Elemento             | Descripción                                                                           |
| -------------------- | ------------------------------------------------------------------------------------- |
| Método               | HTTP `POST` sobre HTTPS                                                               |
| Petición y respuesta | JSON (`Content-Type: application/json`)                                               |
| Modo                 | No streaming (`stream: false`); una respuesta completa por petición.                  |
| Revisión de API      | La documentación REST muestra `Api-Revision: 2026-05-20`; se enviará con la petición. |

## 3. Mecanismo de autenticación

Se enviará la cabecera `x-goog-api-key` con una clave creada en Google AI Studio, leída desde la variable `GEMINI_API_KEY`. La llamada se realizará desde el proceso Node.js de la Action mediante `fetch`, no desde el navegador. La clave se configurará como secreto de GitHub Actions y nunca se guardará en el repositorio ni se imprimirá en logs.

## 4. Parámetros de la petición

Para una llamada síncrona de una sola respuesta, los campos relevantes son:

| Campo                                 | Obligatorio | Uso                                                                                                                                           |
| ------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `model`                               | Sí          | Identificador del modelo; `gemini-3.5-flash-lite`.                                                                                            |
| `input`                               | Sí          | Texto con las métricas agregadas, el estado del Quality Gate y los motivos filtrados.                                                         |
| `system_instruction`                  | No          | Instrucción estable: resumir en español, no superar 80 palabras, usar solo los datos recibidos y no cambiar ni reinterpretar el Quality Gate. |
| `generation_config.max_output_tokens` | No          | Limita la salida generada. Se propone un valor bajo y la aplicación comprobará también el máximo de palabras.                                 |
| `stream`                              | No          | `false` devuelve una respuesta completa; `true` transmite eventos SSE. Se propone `false`.                                                    |
| `store`                               | No          | Determina si se almacena la interacción para recuperarla después. Se propone `false`, ya que el flujo solo necesita la respuesta inmediata.   |

Ejemplo ilustrativo, sin clave real:

```http
POST /v1beta/interactions HTTP/1.1
Host: generativelanguage.googleapis.com
x-goog-api-key: ${GEMINI_API_KEY}
Api-Revision: 2026-05-20
Content-Type: application/json

{
  "model": "gemini-3.5-flash-lite",
  "system_instruction": "Resume en español el informe en un máximo de 80 palabras. Usa solo los datos recibidos. No inventes valores, no afirmes que el código es seguro y no cambies el Quality Gate.",
  "input": "Quality Gate: ERROR. Cobertura: 71%. Duplicación: 4%. Motivo: cobertura por debajo del umbral configurado.",
  "store": false,
  "stream": false,
  "generation_config": {
    "max_output_tokens": 256
  }
}
```

Se enviarán solo el estado del análisis, el Quality Gate, métricas agregadas disponibles, umbrales y motivos del dictamen. No se enviarán código fuente, fragmentos de diff, mensajes de issues, rutas, nombres de colaboradores, tokens ni logs. Si falta una métrica, se indicará como ausente para que el modelo no la infiera.

## 5. Estructura de la respuesta

La llamada no streaming devuelve un objeto JSON de interacción, normalmente con estado `completed`. El texto generado aparece en `steps`, dentro del paso `type: "model_output"` y una parte `type: "text"` con el campo `text`.

```json
{
  "id": "v1_...",
  "status": "completed",
  "object": "interaction",
  "model": "gemini-3.5-flash-lite",
  "usage": {
    "total_input_tokens": 45,
    "total_output_tokens": 18,
    "total_tokens": 63
  },
  "steps": [
    {
      "type": "model_output",
      "content": [
        {
          "type": "text",
          "text": "El Quality Gate no se supera porque la cobertura está por debajo del umbral."
        }
      ]
    }
  ]
}
```

La aplicación debe comprobar el estado HTTP, que `status` sea `completed`, que exista contenido de texto y que la salida no esté incompleta antes de añadir `aiSummary` al informe. Un HTTP `200` confirma el éxito de la comunicación, pero no la veracidad ni la adecuación del resumen. Si el proveedor falla, el informe de calidad debe seguir generándose y conservar intacto su Quality Gate.

## 6. Códigos de error y limitaciones

| HTTP / situación       | Significado                                                                | Tratamiento previsto                                                                     |
| ---------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `400`                  | Petición mal formada, parámetro inválido o requisito previo no satisfecho. | Corregir la petición o revisar la configuración del proyecto; no reintentar sin cambios. |
| `401`                  | Clave ausente, inválida o expirada.                                        | Revisar el secreto configurado; no imprimir la clave.                                    |
| `402`                  | Saldo prepago agotado (si se usa un nivel de pago).                        | No reintentar hasta resolver el saldo.                                                   |
| `403`                  | Permisos, verificación o acceso al proyecto insuficientes.                 | Revisar permisos y estado del proyecto en AI Studio.                                     |
| `404`                  | Modelo o recurso no encontrado.                                            | Verificar el identificador y la disponibilidad del modelo.                               |
| `429`                  | Límite por minuto, tokens o cuota diaria excedido.                         | Esperar el reinicio o aplicar backoff limitado; consultar la cuota del proyecto.         |
| `500` / `503` / `504`  | Error interno, saturación o timeout del servicio.                          | Reintento limitado con backoff; si persiste, generar el informe sin resumen.             |
| Timeout o error de red | La llamada no llega a completarse.                                         | Configurar timeout local y tratar la generación como opcional.                           |

Para `gemini-3.5-flash-lite`, Google publica un máximo de entrada de **1.048.576 tokens** y de salida de **65.536 tokens**. La función enviará mucho menos y limitará la longitud de la respuesta. Las cuotas del nivel Free se miden por solicitudes por minuto (RPM), tokens por minuto (TPM) y solicitudes por día (RPD); varían según el modelo y el proyecto, y la cifra efectiva se consulta en AI Studio. Si se supera una cuota, la API devuelve un error `429`; el nivel Free no aplica un coste por exceso, sino que limita la disponibilidad hasta el siguiente periodo de cuota. La documentación no garantiza un tiempo de respuesta fijo, por lo que la Action configurará su propio timeout y gestionará la indisponibilidad.

**Privacidad del nivel gratuito:** Google indica que las solicitudes de este nivel pueden utilizarse para mejorar sus productos. Por tanto, solo es apropiado si el equipo acepta esa condición y mantiene la entrada limitada a datos agregados no confidenciales. No deben enviarse código, datos personales, secretos ni hallazgos textuales. `store: false` evita solicitar el almacenamiento de la interacción para su recuperación, pero no cambia por sí mismo la condición de uso de datos del nivel gratuito.

## Esquema de comunicación solicitado

```text
Aplicación (GitHub Action)
   → Petición API (HTTPS POST + JSON + x-goog-api-key)
   → Servicio IA (Gemini Developer API, gemini-3.5-flash-lite)
   → Respuesta API (HTTP 200 + JSON con status, steps y usage)
   → Aplicación valida el texto y lo añade como aiSummary;
     si hay error, continúa sin resumen y no cambia el Quality Gate
```

## Fuentes

- [Gemini API — Text generation e Interactions API](https://ai.google.dev/gemini-api/docs/text-generation)
- [Gemini 3.5 Flash-Lite — especificaciones y precios](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite)
- [Gemini API — Rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)
- [Gemini API — API keys](https://ai.google.dev/gemini-api/docs/api-key)
- [Gemini API — API errors](https://ai.google.dev/gemini-api/docs/api-errors)
- [Gemini API — Billing y niveles de uso](https://ai.google.dev/gemini-api/docs/billing)
