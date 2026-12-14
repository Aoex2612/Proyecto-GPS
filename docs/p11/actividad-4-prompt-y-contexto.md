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
