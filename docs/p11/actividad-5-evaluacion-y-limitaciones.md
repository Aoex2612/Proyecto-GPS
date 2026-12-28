# P11 — Actividad 5: evaluación de la integración y análisis de limitaciones

## 1. Evaluación de la funcionalidad integrada

La funcionalidad integrada (`src/quality/ai-summary.js`, invocada desde `src/quality/cli.js` y desde el entrypoint de la Action `src/index.js`) genera un resumen en español del informe de SonarCloud, lo añade como `aiSummary` en `quality-report.json` y, cuando se ejecuta la Action con `ai-api-key` (o `AI_API_KEY`/`GEMINI_API_KEY`), lo incluye de forma informativa en la sección de calidad del comentario de la Pull Request. La evaluación se realiza sobre la integración real implementada en las actividades 3 y 4 y su posterior conexión en el flujo completo de la Action.

### ¿La funcionalidad resuelve realmente la necesidad identificada?

Sí, de forma acotada. La necesidad (Actividad 1) era facilitar la interpretación del informe de calidad sin obligar al equipo a conocer el significado de cada métrica. El módulo recibe solo métricas agregadas, umbrales y motivos del dictamen, y devuelve un texto breve en español que explica el estado y los motivos principales. La comparación de la Actividad 4 muestra que el prompt mejorado produce resúmenes fieles y en el formato esperado (texto plano, ≤ 80 palabras) en los dos casos probados.

La funcionalidad no sustituye al informe ni al Quality Gate: el campo `aiSummary` es informativo y se añade después de calcular el dictamen con `evaluateQuality()`.

### ¿Qué ocurre si el modelo proporciona una respuesta incorrecta?

El riesgo existe: el modelo puede omitir un motivo relevante, exagerar una conclusión o introducir una valoración no sustentada (como ocurrió con el prompt inicial en la Actividad 4, que calificó la seguridad como “Excelente”).

Mitigaciones actuales y previstas:

- El Quality Gate y el `status` se calculan en código (`quality-evaluator.js`) y **no dependen** de la IA; una respuesta incorrecta no cambia la decisión de la pipeline.
- El prompt mejorado restringe la salida (solo datos recibidos, sin inventar, sin cambiar el Quality Gate, sin afirmar que el código es seguro).
- La aplicación valida la respuesta antes de usarla: rechaza respuestas vacías o con estructura inesperada (`choices[0].message.content`), registra `finish_reason` y calcula `wordCount`/`withinWordLimit`.
- La salida se trata como texto informativo. Como mejora, el equipo podría mostrarla etiquetada como “resumen generado por IA” y conservar siempre visibles las métricas y motivos originales.

### ¿Qué sucede cuando falta información contextual?

Si faltan métricas, el contexto las marca explícitamente como `no disponible` (por ejemplo, `complexity ...: no disponible`) y el prompt indica que no deben inferirse. La prueba de la Actividad 4 (caso 2) confirma que el prompt mejorado respeta esta regla.

Si el informe es inválido para resumir (objeto nulo, sin `status`/`qualityGate`, sin métricas o con `status: "skipped"`), `assertValidReport()` rechaza la entrada y no se realiza ninguna llamada a la API. Esto evita gastar cuota y evita que el modelo “rellene” datos ausentes.

### ¿Se puede validar la respuesta antes de utilizarla?

Sí, pero solo de forma parcial:

- **Validación técnica (implementada):** la respuesta HTTP debe ser correcta, debe existir `choices[0].message.content` como texto no vacío y se calcula el número de palabras para comprobar el límite de 80. Si el límite se supera, se devuelve una advertencia (`warning`).
- **Validación semántica (limitada):** no hay un mecanismo automático fiable para comprobar que el texto refleja exactamente las métricas. La mitigación actual es limitar la entrada a datos agregados y usar un prompt restrictivo; la validación completa del contenido sigue requiriendo revisión humana.

### ¿Es necesario que un usuario confirme determinadas decisiones?

Para esta funcionalidad, no. El resumen es explicativo y no ejecuta acciones sobre el repositorio, no aprueba/bloquea PRs ni modifica el Quality Gate. Por eso se integra como información adicional.

Sí sería necesaria confirmación humana si la funcionalidad evolucionara hacia acciones automáticas (por ejemplo, comentar en la PR con recomendaciones, cerrar incidencias o cambiar el estado de una revisión). En ese caso, la salida de la IA debería considerarse una propuesta, no una decisión.

### ¿Qué ocurre si el servicio externo no está disponible?

La integración es opcional y tolerante a fallos:

- Si no hay clave (`AI_API_KEY`/`GEMINI_API_KEY`) o el informe está `skipped`, no se llama al servicio.
- Si la llamada falla (401, 403, 404, 429, 5xx, timeout o error de red), `attachAiSummary()` captura el error, registra un aviso por consola (`[sonar] Sin resumen de IA: ...`) y devuelve el reporte original sin `aiSummary`.
- El CLI escribe igualmente `quality-report.json` y mantiene el `exitCode` basado únicamente en `status` y `failOnQualityGate`.

Es decir, una caída del proveedor degrada la funcionalidad de resumen, pero no bloquea el análisis de calidad.

### ¿Qué información se está enviando al proveedor de IA?

Se envía solo el contexto construido por `buildUserContext()`: `status`, `qualityGate`, métricas agregadas (`coverage`, `complexity`, `duplication`, `bugs`, `vulnerabilities`, `securityHotspots`), umbrales configurados y motivos del dictamen. Las métricas ausentes se envían como “no disponible”.

No se envían: código fuente, diffs, mensajes de issues, rutas de archivos, nombres de colaboradores, tokens (`AI_API_KEY`, `GEMINI_API_KEY`, `SONAR_TOKEN`, `GITHUB_TOKEN`) ni logs. Además, `redactToken()` sanea mensajes de error para evitar filtrar la clave en consola.

Condición relevante: en el nivel Free de la Gemini Developer API, Google puede usar las solicitudes para mejorar sus productos. Por eso la integración debe limitarse a datos agregados no confidenciales y no debe activarse con información sensible.

## 2. Riesgos y limitaciones identificadas

| Riesgo / limitación                                      | Impacto                                                                                                                                               | Medida de mitigación                                                                                                                                                                                                       |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Respuestas incorrectas o inventadas (alucinaciones)**  | El resumen puede confundir al equipo (p. ej. añadir valoraciones no pedidas o interpretar mal una métrica).                                           | Mantener la IA como componente explicativo, no decisorio; usar prompt restrictivo; validar estructura/longitud; conservar métricas y motivos originales junto al resumen; revisar manualmente ante decisiones importantes. |
| **Privacidad y uso de datos en el nivel Free**           | Los datos enviados podrían usarse para mejorar el producto del proveedor; enviar datos sensibles sería inaceptable.                                   | Enviar solo métricas agregadas; prohibir código/diffs/issues/rutas/tokens; revisar la política del proveedor antes de activarlo; no usar el nivel Free con datos confidenciales.                                           |
| **Dependencia de un proveedor externo**                  | Cambios de API, modelo, cuotas o disponibilidad pueden romper o degradar la función.                                                                  | Usar el SDK `openai` con `AI_BASE_URL`/`AI_MODEL` configurables; tratar la IA como opcional; timeout/reintentos limitados; registrar errores sin bloquear la pipeline.                                                     |
| **Cuotas, latencia y coste variable**                    | Un `429`, un timeout o un cambio de plan puede dejar sin resumen o introducir retrasos/costes.                                                        | Limitar entrada y `max_tokens`; timeout configurable (15 s por defecto) y `maxRetries` bajo; no reintentar en bucle; no pasar a planes de pago automáticamente; aceptar degradación sin resumen.                           |
| **Respuestas con formato inesperado o truncadas**        | El resumen puede llegar vacío, mal formado o cortado.                                                                                                 | Comprobar `content` no vacío; capturar estructura inesperada; devolver `finish_reason` y aviso si supera 80 palabras; no escribir `aiSummary` inválido.                                                                    |
| **Inyección de prompt (riesgo limitado en este diseño)** | Si en el futuro se incorporaran campos de texto no controlados (issues, comentarios, descripciones), un atacante podría intentar manipular la salida. | Mantener el contexto a campos agregados y controlados; separar instrucciones (`system`) y datos (`user`); no incluir texto libre de terceros; si se añadiera texto externo, sanearlo y aplicar validaciones específicas.   |

## 3. Limitaciones asumidas en esta práctica

- No se ha implementado una validación semántica automática del contenido del resumen (solo técnica: estructura, vacío y longitud).
- No se ha medido variabilidad entre ejecuciones (temperatura/`seed`) ni se han comparado varios modelos o proveedores.
- La evaluación de calidad del texto es cualitativa y basada en casos pequeños (4 llamadas reales en la Actividad 4).
- Al cierre de la práctica inicial el resumen se guardaba únicamente en `quality-report.json` y consola; posteriormente, en la integración final de `src/index.js`, se incorporó también como línea informativa (`Resumen IA`) dentro de la sección de calidad del comentario de PR, manteniendo su carácter puramente explicativo y no decisorio.

Estas limitaciones son aceptables para el alcance de la práctica: la integración demuestra el ciclo completo (selección, API, implementación, prompts/contexto, pruebas y evaluación) sin convertir la IA en un componente crítico de decisión.
