# Tarea: Implementar HU02 — Consulta del resultado de la entrega

## Objetivo

Como programador, al abrir/actualizar una PR quiero ver un resumen claro del análisis de la entrega, con el porcentaje de código humano vs. asistido por IA, las secciones que requieren atención y si la entrega cumple las reglas o por qué queda bloqueada.

Criterios de aceptación:
1. El resumen se publica de forma visible en la propia PR.
2. Desglosa porcentaje/cantidad de código humano, asistido por IA y desconocido (commits y líneas).
3. Señala con claridad archivos/rangos o secciones que requieren supervisión.
4. Indica si cumple las reglas de calidad/autoría o el motivo del bloqueo.
5. El Status Check de GitHub refleja el mismo dictamen.

## Contexto del repo (no lo rediseñes)

- GitHub Action en Node 20, CommonJS, sin nuevas dependencias.
- `src/index.js`: entrada actual; hoy solo llama a `analyzeQuality` y deja un esqueleto para autoría/reportes. Hay que conectarlo.
- `src/classifier/authorship-detector.js` → `detectAuthorship()` devuelve:
  `{ delivery, authorship:{human,aiAssisted,unknown,total,percentage,lines}, verdict:{status,exceedsThreshold,reasons}, thresholdAi, contributions[], unknownReview }`.
  Cada contribución incluye `sha, author, origin, rule, reason, files, stats`.
- `src/quality/quality-evaluator.js` → `evaluateQuality()` devuelve:
  `{ status:'passed'|'warning'|'failed'|'skipped', qualityGate, metrics, issues, thresholds, reasons }`.
- `src/reporter/authorship-report.js` ya tiene `formatMarkdownReport()`, `formatConsoleSummary()` y `buildEnrichedReport()`. Reutilízalos; no dupliques tablas.
- `src/reporter/pr-notifier.js` ya publica/actualiza el comentario de PR de forma idempotente usando `REPORT_MARKER` y `notifyPullRequest(client, {owner,repo,pullNumber,body})`.
- `src/auth/github-client.js` expone `createGitHubClient(token)`.
- `action.yml` ya declara `threshold-ai`, `fail-on-threshold`, `fail-on-quality-gate` y los outputs `review-status`, `metrics-summary`, `quality-status`, `quality-summary`.
- Tests con Jest en `tests/`; sigue el estilo de mocks existente.

## Qué implementar

### 1. Módulo consolidador: `src/reporter/delivery-result.js`

Función pura `buildDeliveryResult({ authorship, quality, thresholdAi, failOnThreshold })` que:

- Calcule un estado único: `passed | warning | failed`.
  - `failed` si `quality.status === 'failed'`, o si se supera el umbral de IA y `failOnThreshold` está activo.
  - `warning` si hay aportaciones `unknown` o `quality.status === 'warning'`.
  - `passed` en el resto, incluido `quality.status === 'skipped'` (omitir el análisis no es un problema de la entrega; como mucho, añade el motivo a `reasons[]`).
- Devuelva un objeto estable con:
  `{ status, reasons[], authorship:{totals,percentages,lines}, quality, attention[], delivery }`.
- `attention[]`: una entrada por contribución con `origin !== 'human'`:
  `{ sha, shortSha, author, origin, rule, reason, files:[{filename, ranges:[{start,end}]}] }`.
  Extrae rangos de líneas añadidas desde `patch` si existe; si no hay patch, deja
  `ranges: []` y el nombre de archivo. Limita a 20 entradas y añade `truncated: true` si hay más.
- No hagas llamadas de red aquí: todo debe ser testeable con objetos.

### 2. Render del comentario: `src/reporter/delivery-comment.js`

- `renderDeliveryComment(result)` en Markdown, con `REPORT_MARKER` incluido:
  - Título y estado global.
  - Tabla commits/líneas: Humano / IA / Desconocido / Total, con porcentajes.
  - Umbral de IA: valor, detectado y veredicto.
  - Quality Gate: estado y motivos.
  - "Requiere supervisión": lista por commit/archivo con rangos `archivo:Lx-Ly`, o "Sin secciones pendientes".
  - "Motivos del dictamen": lista de `reasons`; si está bloqueada, explicar por qué.
- Escapa/neutraliza contenido no fiable de mensajes de commit (saltos, `|`, backticks) para no romper tablas Markdown.
- Sin datos: mensaje explícito, sin tablas vacías.

### 3. Status Check: `src/reporter/status-check.js`

- `resolveStatusCheck(result)` → `{ state: 'success'|'failure'|'pending', description }` (máx. 140 caracteres, sin saltos).
- `publishStatusCheck(client, {owner, repo, sha, result, context})` usando `client.rest.repos.createCommitStatus`. Contexto por defecto:
  `AI Authorship & Quality Gate`. No falles el job si el status check falla:
  registra warning y continúa.

### 4. Conectar en `src/index.js`

- En evento `pull_request`: obtén `owner/repo/pullNumber/head.sha` de `github.context`; lista commits con paginación (`paginate`, no solo 100) y ejecuta `detectAuthorship`. Para los patches usa la API de archivos del PR o `repos.getCommit` solo cuando haga falta.
- Mantén el análisis de calidad actual.
- Construye el resultado, publica/actualiza el comentario (solo en PR) y publica el Status Check sobre `head.sha`.
- En `push` sin PR: publica solo el Status Check.
- Rellena `review-status` y `metrics-summary` (JSON con el resultado consolidado).
- Aplica `fail-on-threshold` y `fail-on-quality-gate` con `core.setFailed` solo al final, después de publicar comentario y check.

### 5. Tests (TDD, sin tocar los existentes)

- `tests/reporter/delivery-result.test.js`: passed/warning/failed, unknown, umbral, quality skipped → passed, attention con y sin patch, truncado.
- `tests/reporter/delivery-comment.test.js`: contiene desglose, rangos, motivos, marcador; no rompe con datos vacíos ni con `|`/backticks.
- `tests/reporter/status-check.test.js`: mapeo de estados, descripción ≤140, `createCommitStatus` llamado con `sha` y `context`.
- `tests/index.test.js` si es viable con mocks de `@actions/core`, `@actions/github` y el cliente: PR con comentario+check, push solo check, e idempotencia del comentario.
- Cubre casos de distintos estados de revisión y volúmenes de diff.

### 6. Documentación

- Crea `docs/HU02-resumen-entrega.md` con: formato del comentario, significado de cada estado, cómo interpretar porcentajes/rangos y qué hacer para desbloquear una PR.
- Actualiza `README.md` solo con una sección breve de uso/salida de HU02.
- Si añades inputs/outputs nuevos, actualiza `action.yml`; si puedes, no los añadas.

## Restricciones

## Restricciones

- HU02 es solo informativa: publica el comentario y el Status Check, pero no configures reglas de protección de ramas, no bloquees merges ni añadas umbrales que impidan integrar. El bloqueo preventivo de entregas es una historia aparte, fuera de alcance.
- No modifiques `ci.yml` salvo que sea imprescindible y justifícalo.
- No introduzcas dependencias nuevas. No cambies el estilo (Prettier/ESLint, comentarios en español).
- No dupliques lógica existente de autoría, calidad o publicación.
- Maneja errores de red/API con `core.warning`; nunca dejes la PR sin comentario por un fallo del Status Check.

## Definition of Done

- `npm test` y `npm run lint` en verde.
- Comentario real (o simulado con Octokit mock) con los 4 criterios de aceptación.
- Status Check publicado con el mismo veredicto.
- Documentación y, si aplica, `action.yml`/README actualizados.
- Resume en la entrega: archivos tocados, decisiones, tests añadidos y limitaciones.