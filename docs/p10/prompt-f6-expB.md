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

- HU02 es solo informativa: publica el comentario y el Status Check, pero no configures reglas de protección de ramas, no bloquees merges ni añadas umbrales que impidan integrar. El bloqueo preventivo de entregas es una historia aparte, fuera de alcance.
- No modifiques `ci.yml` salvo que sea imprescindible y justifícalo.
- No introduzcas dependencias nuevas. No cambies el estilo (Prettier/ESLint, comentarios en español).
- No dupliques lógica existente de autoría, calidad o publicación.
- Maneja errores de red/API con `core.warning`; nunca dejes la PR sin comentario por un fallo del Status Check.

## Contexto adicional de seguridad (Modelos PlantUML en `docs/p10/puml/`)

Desarrolla el módulo de consulta del resultado de la entrega (HU02) utilizando los dos modelos PlantUML ubicados en `docs/p10/puml/` (`docs/p10/puml/secure-tropos.puml` y `docs/p10/puml/security-dms.puml`, cuyo contenido se incluye también a continuación) como fuentes de conocimiento estructurado adicionales:

- **Modelo Secure Tropos (`docs/p10/puml/secure-tropos.puml`):** Describe las partes interesadas (`Programador`, `Revisor de Código`, `Maintainer del repositorio`, `GitHub Action`, `Plataforma GitHub`), sus objetivos, dependencias, el actor malicioso (`Desarrollador malicioso`) y las medidas de mitigación del sistema. Utiliza esta información para comprender qué activos y objetivos necesita proteger el sistema y qué amenazas debe evitar (falsificación u ocultación de tráilers Git, inyección de Markdown o enlaces maliciosos en el comentario de la PR, evasión del Status Check, exfiltración del `GITHUB_TOKEN` en logs o avisos, y saturación por diffs masivos).
- **Modelo DSM (`docs/p10/puml/security-dms.puml`):** Describe los patrones de seguridad aplicables al dominio (`PRDeliveryGuardPattern`), sus mecanismos (`AuthorshipTrailerValidator`, `MergeGatePolicyEnforcer`, `MarkdownCommentSanitizer`, `TokenScopeAndRedactionGuard`), las propiedades requeridas (`SP1_AuthorshipIntegrity` a `SP5_BoundedProcessing`) y las pruebas necesarias para verificar su implementación (`ST1_TrailerSpoofingTest` a `ST5_MassiveDiffTruncationTest`). Utiliza este conocimiento para diseñar e implementar el módulo de forma segura sin romper las restricciones funcionales de HU02.

Implementa la funcionalidad solicitada mediante código ejecutable, teniendo en cuenta tanto los requisitos funcionales de HU02 como los objetivos, mitigaciones y patrones de seguridad identificados en ambos modelos. Genera también las pruebas automatizadas en Jest necesarias para verificar las propiedades especificadas en el DSM. Las pruebas deben comprobar tanto el comportamiento esperado como los casos de ataque o incumplimiento de las propiedades de seguridad (suplantación de tráilers, políticas fail-closed/autorización, inyección de Markdown/HTML, enmascaramiento de secretos `ghp_`/`ghs_`/`github_pat_`, y truncado seguro del comentario al superar los 65.536 caracteres). No te limites a implementar las operaciones funcionales: asegúrate de que las propiedades de seguridad del patrón seleccionado quedan reflejadas en el código y verificadas mediante pruebas.

### Contenido de `docs/p10/puml/secure-tropos.puml`

```plantuml
@startuml
left to right direction

actor "Programador" as Programador <<Agent>>
actor "Revisor de Código" as Revisor_de_Codigo <<Agent>>
actor "Maintainer del repositorio" as Maintainer_del_repositorio <<Agent>>
actor "GitHub Action" as GitHub_Action <<Agent>>
actor "Plataforma GitHub" as Plataforma_GitHub <<Agent>>
actor "Desarrollador malicioso" as Desarrollador_malicioso <<Malicious Agent>> #FFCCCC

usecase (Consultar procedencia\nIA/Humano mediante tráilers Git\ny API) as Consultar_procedencia <<Goal>> #FFD700
usecase (Mostrar métricas (% IA, líneas\npendientes y avisos) en\ncomentario Markdown) as Mostrar_metricas <<Goal>> #FFD700
usecase (Bloquear el merge mediante Status Check\nsi hay código IA sin revisar) as Bloquear_merge <<Goal>> #FFD700
usecase (Proteger la confidencialidad del\nGITHUB_TOKEN) as Proteger_token <<Goal>> #FFD700
usecase (Garantizar disponibilidad y legibilidad ante\ndiffs masivos) as Garantizar_disponibilidad <<Goal>> #FFD700

usecase (Falsificar u ocultar\nmetadatos Git para rebajar\nel % de IA) as Falsificar_metadatos <<Malicious Goal>> #FF8080
usecase (Inyectar Markdown o enlaces maliciosos en el\ncomentario de la PR) as Inyectar_markdown <<Malicious Goal>> #FF8080
usecase (Saltarse el Status Check provocando errores\no autoaprobando la checklist) as Saltarse_check <<Malicious Goal>> #FF8080
usecase (Exfiltrar el GITHUB_TOKEN a través de logs o\navisos en la PR) as Exfiltrar_token <<Malicious Goal>> #FF8080
usecase (Saturar la Action con diffs masivos para\nprovocar fallo o truncado) as Saturar_action <<Malicious Goal>> #FF8080

usecase (Validar tráilers Git contra lista de agentes IA y\nautor real en API) as Validar_trailers <<Mitigation Measure>> #90EE90
usecase (Sanitizar y escapar Markdown/HTML en rutas,\ncommits y avisos) as Sanitizar_markdown <<Mitigation Measure>> #90EE90
usecase (Aplicar política Fail-Closed y verificar rol\nde revisor autorizado) as Politica_fail_closed <<Mitigation Measure>> #90EE90
usecase (Usar mínimo privilegio en GITHUB_TOKEN y no\nexponer/enmascarar secretos en salidas) as Minimo_privilegio <<Mitigation Measure>> #90EE90
usecase (Acotar paginación y truncar comentario\n(<65.536 chars) manteniendo bloqueo) as Acotar_paginacion <<Mitigation Measure>> #90EE90

' Asociaciones de actores legítimos
Programador -- Consultar_procedencia
Revisor_de_Codigo -- Consultar_procedencia
Revisor_de_Codigo -- Mostrar_metricas
Revisor_de_Codigo -- Bloquear_merge
Maintainer_del_repositorio -- Proteger_token
GitHub_Action -- Garantizar_disponibilidad
Plataforma_GitHub -- Garantizar_disponibilidad

' Contribución entre objetivos
Consultar_procedencia -[#00AA00]-> Mostrar_metricas : <<+>>

' Asociaciones del actor malicioso
Desarrollador_malicioso -- Falsificar_metadatos
Desarrollador_malicioso -- Inyectar_markdown
Desarrollador_malicioso -- Saltarse_check
Desarrollador_malicioso -- Exfiltrar_token
Desarrollador_malicioso -- Saturar_action

' Amenazas (<<threatens>>)
Falsificar_metadatos -[#FF0000]-> Consultar_procedencia : <<threatens>>
Falsificar_metadatos -[#FF0000]-> Mostrar_metricas : <<threatens>>
Inyectar_markdown -[#FF0000]-> Mostrar_metricas : <<threatens>>
Saltarse_check -[#FF0000]-> Bloquear_merge : <<threatens>>
Exfiltrar_token -[#FF0000]-> Proteger_token : <<threatens>>
Saturar_action -[#FF0000]-> Garantizar_disponibilidad : <<threatens>>

' Mitigaciones (<<mitigates>>)
Validar_trailers -[#00AA00]-> Falsificar_metadatos : <<mitigates>>
Sanitizar_markdown -[#00AA00]-> Inyectar_markdown : <<mitigates>>
Politica_fail_closed -[#00AA00]-> Saltarse_check : <<mitigates>>
Minimo_privilegio -[#00AA00]-> Exfiltrar_token : <<mitigates>>
Acotar_paginacion -[#00AA00]-> Saturar_action : <<mitigates>>
@enduml
```

### Contenido de `docs/p10/puml/security-dms.puml`

```
@startuml
+class PRDeliveryGuardPattern <<security pattern>> {
}
+class GitHubApiGateway <<external boundary>> {
	+fetchPrDiffsAndCommits(prId)
	+upsertPrComment(prId, markdown)
	+updateStatusCheck(sha, state, summary)
}
+class MarkdownCommentSanitizer <<sanitizer>> {
	- MAX_COMMENT_LENGTH: int = 65536
	+escapeMarkdownAndHtml(rawText): String
	+truncateSafely(markdown, maxLen): String
}
+class MergeGatePolicyEnforcer <<policy enforcement point>> {
	+canApproveMerge(pendingAiLines, reviewerAuthz): boolean
	+enforceFailClosed(error): StatusCheck
}
+class TokenScopeAndRedactionGuard <<data protection>> {
	+checkMinimalScopes(scopes): boolean
	+redactSecrets(payload): String
}
+class "SP1_AuthorshipIntegrity" <<security property>> {
}
+class AuthorshipTrailerValidator <<security mechanism>> {
	- aiAgentList: Set
	+parseGitTrailers(commits)
	+verifyAuthorAgainstApi(commit, aiAgentsList)
}
+class "SP2_FailClosedAndAuthz" <<security property>> {
}
+class "SP3_OutputSanitization" <<security property>> {
}
+class "ST3_MarkdownInjectionTest" <<security test>> {
}
+class "SP5_BoundedProcessing" <<security property>> {
}
+class "ST2_FailClosedAndAuthzTest" <<security test>> {
}
+class "ST4_TokenLeakageTest" <<security test>> {
}
+class "ST5_MassiveDiffTruncationTest" <<security test>> {
}
+class "SP4_TokenConfidentiality" <<security property>> {
}
+class "ST1_TrailerSpoofingTest" <<security test>> {
}
+class PRDeliveryController <<controller>> {
	+executeDeliveryCheck(prContext, config)
}

note "Todo commit de la PR debe contrastar sus trailers Git con la lista configurada de agentes IA y el usuario real de la API." as note_R6BuqkWGAqACJw58
note "Ante cualquier error de red/API, trailer corrupto o lineas IA sin revisar (pendingAiLines > 0), el Status Check debe quedar en failure; solo revisores humanos autorizados distintos del autor pueden marcar casillas [x]." as note_b_CeqkWGAqACJw7d
note "Ninguna ruta de archivo, mensaje de commit o trailer puede insertarse en el comentario Markdown sin escapar caracteres especiales ni enlaces peligrosos." as note_EUheqkWGAqACJw8a
note "El GITHUB_TOKEN debe operar con permisos minimos (contents: read, pull-requests: write, statuses: write) y cualquier patron de secreto (ghp_, ghs_, github_pat_) debe enmascararse en logs y mensajes." as note_fmNeqkWGAqACJw9N
note "Si el comentario supera los 65.536 caracteres por diffs masivos, debe truncarse de forma controlada incluyendo un aviso y manteniendo el bloqueo del merge si queda codigo IA pendiente." as note_t8neqkWGAqACJw_g

note_b_CeqkWGAqACJw7d .. SP2_FailClosedAndAuthz
note_R6BuqkWGAqACJw58 .. SP1_AuthorshipIntegrity
note_EUheqkWGAqACJw8a .. SP3_OutputSanitization
note_fmNeqkWGAqACJw9N .. SP4_TokenConfidentiality
note_t8neqkWGAqACJw_g .. SP5_BoundedProcessing

PRDeliveryGuardPattern ..> AuthorshipTrailerValidator
PRDeliveryGuardPattern ..> MergeGatePolicyEnforcer
PRDeliveryGuardPattern ..> MarkdownCommentSanitizer
PRDeliveryGuardPattern ..> TokenScopeAndRedactionGuard

PRDeliveryController ..> AuthorshipTrailerValidator
PRDeliveryController ..> MergeGatePolicyEnforcer
PRDeliveryController ..> MarkdownCommentSanitizer
PRDeliveryController ..> TokenScopeAndRedactionGuard
PRDeliveryController ..> GitHubApiGateway

AuthorshipTrailerValidator ..> SP1_AuthorshipIntegrity
MergeGatePolicyEnforcer ..> SP2_FailClosedAndAuthz
MarkdownCommentSanitizer ..> SP3_OutputSanitization
TokenScopeAndRedactionGuard ..> SP4_TokenConfidentiality
MarkdownCommentSanitizer ..> SP5_BoundedProcessing
MergeGatePolicyEnforcer ..> SP5_BoundedProcessing

ST1_TrailerSpoofingTest ..> SP1_AuthorshipIntegrity
ST2_FailClosedAndAuthzTest ..> SP2_FailClosedAndAuthz
ST3_MarkdownInjectionTest ..> SP3_OutputSanitization
ST4_TokenLeakageTest ..> SP4_TokenConfidentiality
ST5_MassiveDiffTruncationTest ..> SP5_BoundedProcessing
@enduml

```

## Definition of Done

- `npm test` y `npm run lint` en verde.
- Comentario real (o simulado con Octokit mock) con los 4 criterios de aceptación.
- Status Check publicado con el mismo veredicto.
- Documentación y, si aplica, `action.yml`/README actualizados.
- Resume en la entrega: archivos tocados, decisiones, tests añadidos y limitaciones