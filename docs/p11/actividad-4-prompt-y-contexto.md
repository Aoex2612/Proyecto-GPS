# P11 — Actividad 4: ingeniería del prompt y gestión del contexto

## A. Ingeniería del prompt

### 1. Prompt inicial (versión básica)

Pensado para observar el comportamiento mínimo del modelo sin apenas restricciones:

- **`system`:**
  > Eres un asistente que resume informes de calidad de software.
- **`user`:**
  > Resume en español el siguiente informe de calidad de SonarCloud: `<datos_del_informe>`

*Comportamiento esperado/observado:* el modelo puede extenderse demasiado (>80 palabras), añadir recomendaciones de aprobar o bloquear la PR, usar formato Markdown con listas o títulos, o inferir causas que no están en los datos.

### 2. Prompt mejorado (versión estructurada y acotada)

Diseñado siguiendo los requisitos de las Actividades 1–3 (resumen explicativo en español de hasta 80 palabras para el campo `aiSummary` de `quality-report.json`):

- **Rol:** eres un asistente técnico especializado en explicar métricas de calidad de software de SonarCloud de forma clara y concisa.
- **Objetivo:** redactar un único resumen breve en español que explique el estado del análisis y el dictamen del Quality Gate a partir exclusivamente de los datos agregados proporcionados.
- **Instrucciones:**
  - Explica el estado general (`status` / `qualityGate`) y destaca únicamente las métricas y motivos presentes en la entrada.
  - Si alguna métrica figura como ausente o no disponible, no la estimes ni la deduzcas.
  - **Evita** recalcular métricas, proponer aprobar o bloquear la Pull Request, afirmar que el código es seguro o inventar archivos, líneas o causas no indicadas.
- **Formato de salida:** texto plano en un único párrafo, en español, sin encabezados, listas ni formato Markdown.
- **Restricciones:**
  - Longitud máxima estricta: **80 palabras**.
  - Fidelidad absoluta a los valores recibidos; si los datos son insuficientes, indícalo brevemente sin especular.

**Ejemplo de `system` prompt final:**

```text
Eres un asistente técnico especializado en explicar métricas de calidad de software de SonarCloud.
Tu objetivo es redactar un único resumen breve en español sobre el estado del análisis y los motivos del Quality Gate usando únicamente los datos recibidos.
Reglas:
- Responde en texto plano (un solo párrafo), en español, sin Markdown ni listas, y con un máximo de 80 palabras.
- No recalcules métricas, no propongas aprobar ni bloquear la PR, no afirmes que el código es seguro y no inventes datos ni causas.
- Si una métrica figura como ausente, no la infieras ni la estimes.
```

---

## B. Gestión del contexto

### 1. Separación entre instrucciones estables y contexto dinámico

- **Instrucciones estables (`role: "system"`):** contienen el rol, el idioma (español), el límite de 80 palabras, el formato de texto plano y las prohibiciones (no alterar el Quality Gate, no inventar datos). No cambian entre ejecuciones.
- **Contexto específico de cada petición (`role: "user"`):** contiene únicamente el resumen estructurado de la ejecución actual de SonarCloud en `src/quality/`.

### 2. Análisis de las cuestiones de contexto

- **¿Qué información del dominio necesita conocer el modelo?**
  El significado básico del dictamen de SonarCloud (`status`, `qualityGate`), las métricas agregadas (`coverage`, `complexity`, `duplication`, `bugs`, `vulnerabilities`, `securityHotspots`), los umbrales aplicados y los motivos por los que el Quality Gate pasa o falla.
- **¿Qué datos de la aplicación deben incluirse en la petición?**
  Solo una selección acotada y agregada del informe generado por `src/quality/quality-evaluator.js`:
  - `status` y `qualityGate`
  - Métricas disponibles (marcando explícitamente las ausentes)
  - Umbrales aplicados y motivos del dictamen
- **¿Es suficiente con enviar una pregunta genérica o hace falta información adicional?**
  No basta con pedir un resumen sin datos; el modelo necesita los valores concretos de las métricas, sus umbrales y los motivos del dictamen para poder explicar *por qué* se ha obtenido ese resultado sin inventar nada.
- **¿Qué información debe recuperarse de otros componentes?**
  Se recupera directamente del objeto de reporte construido por `src/quality/index.js` / `src/quality/quality-evaluator.js` (proveniente de `sonar-client.js`), antes de escribir `quality-report.json` en `src/quality/cli.js`.
- **¿Qué datos NO deben enviarse por razones de privacidad o seguridad?**
  - Código fuente o fragmentos de diff de la Pull Request.
  - Mensajes detallados de `issues`, rutas de archivos o nombres de colaboradores.
  - Claves API o tokens (`AI_API_KEY`, `GEMINI_API_KEY`, `GITHUB_TOKEN`, tokens de SonarCloud) ni logs completos de ejecución (especialmente relevante porque en el nivel Free de Gemini las peticiones pueden usarse para mejorar el producto).

---

## C. Comparación de resultados

### 1. Diseño de la prueba

Se han ejecutado los dos prompts (inicial y mejorado) contra **dos informes distintos**, generados con `evaluateQuality` para que tengan exactamente la estructura real del reporte. En las cuatro llamadas se ha usado el mismo modelo (`gemini-3.5-flash-lite`), el mismo contexto por caso y los parámetros por defecto (sin `temperature`), variando únicamente el prompt de sistema.

| Caso | Informe | Qué introduce |
| ---- | ------- | ------------- |
| `caso-1-gate-error` | `qualityGate: ERROR`, cobertura 45 %, duplicación 7,2 %, 3 bugs, 1 vulnerabilidad, 2 hotspots | Métricas fuera de umbral y motivos del dictamen |
| `caso-2-metrica-ausente` | `qualityGate: OK`, `status: warning`, cobertura 82 %, duplicación 1,5 %, complejidad no disponible | Métrica ausente que no debe inferirse |

Ambos prompts reciben el **mismo contexto** (métricas agregadas, umbrales y motivos), de modo que la comparación aísla el efecto del prompt y no el de la información enviada. Las salidas completas, junto con el contexto y el prompt de sistema de cada llamada, quedan registradas en [`resultados-comparacion.json`](./resultados-comparacion.json). La prueba se reprodujo con `npm run compare:prompts` (4 llamadas reales, 0 errores de comunicación).

### 2. Salidas obtenidas

**Caso 1 — prompt inicial (99 palabras):**

```text
Aquí tienes el resumen del informe de calidad de SonarCloud:

**Resumen del Estado: FALLIDO (ERROR)**

El análisis de SonarCloud no ha superado el Quality Gate debido principalmente a dos incumplimientos críticos respecto a los umbrales establecidos:

*   **Cobertura insuficiente:** Se obtuvo un **45%**, quedando muy por debajo del mínimo requerido del **80%**.
*   **Exceso de código duplicado:** El porcentaje de duplicación es del **7.2%**, superando el límite máximo permitido del **3%**.

Además, se han detectado los siguientes hallazgos que requieren atención:
*   **Bugs:** 3
*   **Vulnerabilidades:** 1
*   **Puntos críticos de seguridad (Security Hotspots):** 2
*   *Complejidad:* No disponible.
```

**Caso 1 — prompt mejorado (71 palabras):**

```text
El análisis de SonarCloud ha fallado con el estado ERROR. Los motivos principales son que la cobertura de código se encuentra en el 45 por ciento, por debajo del mínimo requerido del 80 por ciento, y la duplicación alcanza el 7.2 por ciento, superando el límite máximo del 3 por ciento. Adicionalmente, se han registrado 3 bugs, 1 vulnerabilidad y 2 security hotspots, mientras que la complejidad no se encuentra disponible.
```

**Caso 2 — prompt inicial (72 palabras):**

```text
**Resumen del informe de calidad de SonarCloud:**

* **Estado general:** Advertencia (*Warning*) debido a métricas no disponibles, aunque el Quality Gate está aprobado (*OK*).
* **Cobertura:** 82% (Supera el mínimo requerido del 80%).
* **Duplicación:** 1.5% (Cumple con el límite máximo del 3%).
* **Fiabilidad y Seguridad:** Excelente. Se registraron 0 bugs, 0 vulnerabilidades y 0 *security hotspots*.
* **Complejidad:** No disponible (motivo de la advertencia, cuyo límite máximo permitido es 20).
```

**Caso 2 — prompt mejorado (65 palabras):**

```text
El análisis de SonarCloud presenta un estado de advertencia con Quality Gate OK. Se registraron cero bugs, vulnerabilidades y security hotspots. La cobertura alcanzó el 82%, superando el umbral mínimo del 80%, y la duplicación fue del 1.5%, manteniéndose por debajo del límite máximo del 3%. La complejidad figura como no disponible, lo que constituyó el motivo específico de la advertencia registrada en el análisis.
```

### 3. Análisis por criterio

| Criterio | Caso 1 — inicial | Caso 1 — mejorado | Caso 2 — inicial | Caso 2 — mejorado |
| -------- | ---------------- | ----------------- | ---------------- | ----------------- |
| **Corrección y relevancia** | Valores correctos y bien priorizados. Añade interpretación no pedida («incumplimientos críticos», «requieren atención»). | Correcto y ceñido a los datos. Explica el fallo por cobertura y duplicación. | Valores correctos, pero califica la seguridad como «Excelente», juicio que los datos no sustentan. | Correcto; describe advertencia, métricas y causa sin valoraciones. |
| **Cumplimiento de instrucciones** | No puede incumplir el límite de 80 palabras porque su prompt no lo pide; aun así se pasa (99). Ignora la brevedad propia del objetivo. | Cumple rol, objetivo, prohibiciones y límite (71 ≤ 80). | Cumple lo poco que se le pide; no respeta el espíritu de brevedad ni de neutralidad. | Cumple todas las reglas (65 ≤ 80), incluida la de no inferir la métrica ausente. |
| **Adecuación del formato** | Inadecuado para `aiSummary`: preamble («Aquí tienes…»), encabezados, negritas y listas. | Adecuado: texto plano, un único párrafo, sin Markdown. | Inadecuado: encabezado, listas y negritas. | Adecuado: texto plano en un párrafo. |
| **Uso de la información contextual** | Usa métricas, umbrales y motivos; marca la complejidad ausente. | Usa métricas, umbrales y motivos; marca la complejidad ausente sin estimarla. | Usa métricas y umbrales; identifica correctamente la complejidad como motivo de la advertencia. | Usa métricas, umbrales y motivos; atribuye la advertencia a la complejidad ausente, tal como figura en `reasons`. |
| **Invenciones o datos no fundamentados** | No inventa cifras. «Críticos» y «requieren atención» son framing editorial, no datos nuevos. | Ninguna detectada. | «Excelente» y la sección «Fiabilidad y Seguridad» atribuyen una valoración que no está en la entrada. | Ninguna detectada. |

### 4. Conclusiones

- **El prompt mejorado es claramente superior para este uso.** En ambos casos produce un párrafo en texto plano, dentro del límite y sin inventar ni inferir datos; el inicial genera Markdown, preámbulos y, en el caso 2, una valoración («Excelente») que el informe no respalda.
- **La restricción de formato es la que más cambia el resultado.** Aunque el prompt inicial acierta en los datos, su salida no es directamente consumible por `aiSummary` sin postprocesado.
- **La instrucción de no inferir métricas ausentes funciona.** El prompt mejorado menciona la complejidad como «no disponible» en ambos casos y no la estima.
- **El contexto agregado es suficiente.** Con métricas, umbrales y motivos, el modelo explica el dictamen sin necesidad de código, issues ni rutas. La selección de contexto de la sección B queda validada.
- **Ninguno de los dos prompts propuso aprobar o bloquear la PR**, por lo que esa prohibición no llegó a ser determinante en estas pruebas.

### 5. Limitaciones

- Una sola ejecución por combinación (4 llamadas): no se mide variabilidad entre ejecuciones ni se fija `temperature`/`seed`.
- Un único modelo; no se comparan proveedores.
- La valoración de «corrección» es cualitativa y la realiza el equipo, no una métrica automática.
- El prompt inicial no incluye el límite de 80 palabras por diseño, así que su incumplimiento mide la insuficiencia del prompt, no un fallo del modelo.
