# HU02 — Consulta del resultado de la entrega

Esta historia publica en cada Pull Request un resumen legible del análisis de la
entrega y replica el mismo dictamen en un Status Check de GitHub. Es una
funcionalidad **informativa**: no configura reglas de protección de ramas, no
bloquea merges por sí misma y no sustituye al gate de integración.

## Permisos necesarios

El workflow que invoque la Action debe conceder permisos mínimos para publicar
el comentario y el Status Check:

```yaml
permissions:
  contents: read
  pull-requests: write
  statuses: write
```

## Formato del comentario

El comentario se publica o actualiza de forma idempotente gracias al marcador
invisible `<!-- ai-authorship-report -->`. Su estructura es:

```markdown
## 🧾 Resultado del análisis de la entrega

> **Estado global:** 🟡 Advertencia

**Repositorio:** `owner/repo` | **PR #42** | **Ramas:** `feature` ➔ `develop`

### 📊 Desglose de autoría

| Origen          | Commits | % Commits | Líneas | % Líneas |
| :-------------- | ------: | --------: | -----: | -------: |
| Humano          |       2 |     50.0% |    100 |    57.1% |
| Asistido por IA |       1 |     25.0% |     50 |    28.6% |
| Desconocido     |       1 |     25.0% |     25 |    14.3% |
| **Total**       |       4 |    100.0% |    175 |   100.0% |

### 🎯 Umbral de IA

- **Umbral configurado:** 50.0%
- **IA detectada:** 25.0%
- **Veredicto:** Dentro del umbral

### 🛡️ Quality Gate

- **Estado:** ✅ passed
- **Quality Gate:** `OK`

### 🔎 Requiere supervisión

- `2222222` · **Copilot** · IA · `ai-trailer` — Trailer explícito de IA
  - `src/asistido.js:L2-L3`

### 📋 Motivos del dictamen

La entrega requiere revisión, pero no está bloqueada. Motivos:

- Se han detectado 1 aportación(es) con procedencia desconocida (UNKNOWN).
```

Si no hay datos suficientes se muestra un mensaje explícito y **no se generan
tablas vacías**.

## Significado de cada estado

| Estado    | Comentario     | Status Check                             | Cuándo se produce                                                                                                                                   |
| --------- | -------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `passed`  | 🟢 Aprobado    | `success`                                | La autoría está dentro del umbral, no hay aportaciones desconocidas y el Quality Gate no falla. `skipped` de calidad también se considera `passed`. |
| `warning` | 🟡 Advertencia | `success` con descripción de advertencia | Hay aportaciones `UNKNOWN` o el Quality Gate está en `warning`. No bloquea la integración.                                                          |
| `failed`  | 🔴 Bloqueado   | `failure`                                | El Quality Gate ha fallado o se supera el umbral de IA con `fail-on-threshold` activo.                                                              |

`resolveStatusCheck` aplica **fail-closed**: un resultado ausente o con un estado
desconocido se publica como `failure`, nunca como aprobado por defecto.

## Cómo interpretar porcentajes y rangos

- **% Commits** se calcula sobre el número de aportaciones (commits) de cada
  origen. **% Líneas** se calcula sobre las líneas añadidas.
- **Humano**: identidades válidas y sin evidencias de IA.
- **Asistido por IA**: tráilers, coautoría, identidad de herramienta o firmas
  textuales detectadas por el clasificador.
- **Desconocido**: procedencia no determinable con seguridad. Requiere revisión
  manual y provoca `warning`.
- Los rangos `archivo:Lx-Ly` se extraen de las líneas añadidas (`+`) del parche
  del commit. Si GitHub no devuelve el parche, se muestra solo el nombre del
  archivo y `ranges: []`; no se inventan líneas.
- La sección de supervisión se limita a 20 aportaciones. Si hay más, el
  comentario lo indica con un aviso de truncado.

## Qué hacer para desbloquear una PR

1. Revisar las aportaciones de la sección **Requiere supervisión** y comprobar
   los rangos señalados.
2. Corregir o justificar las aportaciones `UNKNOWN` (identidad ambigua, autoría
   no verificable o anomalía de velocidad).
3. Resolver los motivos del **Quality Gate** (cobertura, duplicación,
   complejidad o issues abiertos).
4. Si se supera el umbral de IA, reducir la proporción de código asistido o
   revisar y aprobar explícitamente las secciones pendientes.
5. Volver a ejecutar la Action. El comentario se actualiza en el mismo sitio y
   el Status Check refleja el nuevo dictamen.

## Seguridad aplicada

El módulo sigue las propiedades del patrón `PRDeliveryGuardPattern`
(`docs/p10/puml/security-dms.puml`):

- **SP1 — Integridad de autoría:** los tráilers de IA se contrastan con la lista
  configurada de agentes y con la identidad real del commit
  (`validateCommitTrailers`).
- **SP2 — Fail-closed y autorización:** un estado desconocido bloquea; solo un
  revisor autorizado distinto del autor puede aprobar y nunca con líneas de IA
  pendientes (`canApproveMerge`).
- **SP3 — Sanitización de salida:** rutas, autores, motivos y mensajes se
  escapan para neutralizar HTML, tablas, backticks y enlaces Markdown.
- **SP4 — Confidencialidad del token:** los patrones `ghp_`, `ghs_` y
  `github_pat_` se enmascaran en logs, comentarios y descripciones del Status
  Check.
- **SP5 — Procesamiento acotado:** la lista de commits se limita a 1.000
  entradas, los parches se piden como máximo para 20 aportaciones y el
  comentario se trunca de forma segura a 65.536 caracteres conservando el
  marcador de idempotencia.

## Limitaciones

- HU02 no bloquea merges ni modifica la configuración de protección de ramas.
- El comentario solo se publica en eventos `pull_request`; en `push` sin PR solo
  se publica el Status Check.
- Un fallo al publicar el Status Check no falla el job: se registra un warning y
  el comentario se intenta publicar igualmente.
- Las aportaciones sin parche disponible muestran el archivo sin rangos.
