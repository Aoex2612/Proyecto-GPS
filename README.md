# AI Authorship & Quality Gate Action 🛡️🤖

> **GitHub Action** para la auditoría y clasificación automática del código en Pull Requests, distinguiendo entre aportaciones humanas, asistidas por IA o desconocidas, y orquestando el control de calidad (SonarCloud) con resumen explicativo opcional mediante IA en el ciclo de integración continua.

---

## 📌 Estado Actual del Proyecto

- **Madurez:** beta funcional integrada de extremo a extremo (cierre de Sprint 1 + Prácticas P9, P10 y P11).
- **Flujo completo en `src/index.js` y `action.yml`:** análisis de autoría de commits y líneas, persistencia versionada en `metrics.json`, consulta opcional de métricas y Quality Gate en SonarCloud, resumen opcional en lenguaje natural mediante IA (SDK `openai`, compatible con Gemini y otros proveedores) y publicación/actualización idempotente del informe en la Pull Request.
- **Verificación automatizada:** **24 suites / 396 pruebas** en Jest pasando al 100 % (~95 % de cobertura de sentencias y líneas), ESLint, SonarCloud, motor de ciclo de vida (`lifecycle`) y pruebas E2E bajo demanda con `uses: ./` (`run-e2e`).
- **Disponibilidad y apertura:** la Action incluye ya el artefacto empaquetado (`dist/index.js`) y la licencia oficial ([`LICENSE`](LICENSE), MIT), lista para probarse mediante la _beta / pre-release_ (`v1.0.0-beta.1`). Los requisitos previos restantes para abrirla a contribuciones externas (`CONTRIBUTING.md`, `CODEOWNERS`, plantillas de issues y limpieza del historial de `daily-scrum` y correos) se recogen en el [plan de apertura Open Source](docs/p9-open-source/open-source-launch-plan.md).

---

## 👥 Equipo y Organización (UMA — Los Bulbaseros)

El equipo definió formalmente el rol de **Scrum Master** para coordinar el seguimiento y las ceremonias; el resto de etiquetas corresponden a las áreas de trabajo principales asumidas durante el Sprint 1:

| Miembro                          | Rol Formal / Área Principal (Sprint 1)                | Iniciales |
| -------------------------------- | ----------------------------------------------------- | --------- |
| **Candela Marco Jiménez**        | **Scrum Master** · Metadatos Git y Reintentos         | `CJ`      |
| **Alejandro Jesús Ortiz Zamora** | Criterios de Autoría, Desconocidos y Persistencia     | `AZ`      |
| **Ángel López Sánchez**          | Procesos de Subida y Detección de Procedencia         | `AS`      |
| **Félix Jiménez Almanza**        | Autenticación, Cliente API GitHub e Integración E2E   | `FA`      |
| **Germán Peláez Gallardo**       | Calidad Estática (SonarCloud) y Límites Publicación   | `GG`      |
| **Jesús Cañete García**          | Fases del Ciclo de Entrega y Motor de CI              | `JG`      |
| **Jorge Torres Sánchez**         | Clasificación de Autoría, Notificador PR y Resumen IA | `JS`      |
| **Pablo García Gómez**           | Reportes de Autoría y Verificación del Proceso        | `PG`      |

---

## ⚙️ Uso en GitHub Actions

### 1. Modo autónomo (solo auditoría de autoría, sin SonarCloud)

Por defecto `sonar-enabled` es `'false'` y `github-token` usa automáticamente el `GITHUB_TOKEN` que genera GitHub Actions (`${{ github.token }}`), por lo que la Action puede auditar autoría de IA **sin configurar secretos ni tokens externos** (si prefieres usar un token propio, puedes pasarlo explícitamente en `github-token`):

```yaml
name: AI Authorship Audit

on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]

permissions:
  contents: read
  pull-requests: write
  checks: write

jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Auditar autoría de la PR
        uses: Aoex2612/Proyecto-GPS@v1.0.0-beta.1 # Versión beta (o uses: ./ en pruebas E2E)
        with:
          # Usa por defecto el GITHUB_TOKEN automático (${{ github.token }}); no hace falta configurarlo.
          # Opcional: github-token: ${{ secrets.MI_TOKEN_PROPIO }}
          threshold-ai: '50'
          fail-on-threshold: 'true'
```

### 2. Modo completo (Autoría + SonarCloud + Resumen IA opcional)

> **Orden obligatorio con SonarCloud (`sonar-enabled: 'true'`)**: la Action **consulta** las métricas de SonarCloud mediante su API, no ejecuta el escáner por sí misma. En cualquier workflow real deben ejecutarse antes `npm test` (cobertura) y `SonarSource/sonarqube-scan-action` (con `sonar.qualitygate.wait=true` en `sonar-project.properties`), y **después** esta Action.

```yaml
- name: Ejecutar pruebas con cobertura
  run: npm test

- name: Escanear en SonarCloud
  uses: SonarSource/sonarqube-scan-action@v8.4.1
  env:
    SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}
    SONAR_HOST_URL: https://sonarcloud.io
    GITHUB_TOKEN: ${{ github.token }} # Token automático de GitHub Actions (sin configuración)

- name: Auditar autoría, calidad y resumen IA
  uses: Aoex2612/Proyecto-GPS@v1.0.0-beta.1
  with:
    # Por defecto usa GITHUB_TOKEN (${{ github.token }}). Puedes indicar tu propio token en github-token si lo necesitas.
    threshold-ai: '50'
    fail-on-threshold: 'true'
    sonar-enabled: 'true'
    sonar-token: ${{ secrets.SONAR_TOKEN }}
    sonar-project-key: Aoex2612_Proyecto-GPS
    sonar-min-coverage: '80'
    sonar-max-duplication: '3'
    fail-on-quality-gate: 'true'
    ai-api-key: ${{ secrets.GEMINI_API_KEY }}
    metrics-path: metrics.json
```

### Parámetros (`inputs` en `action.yml`)

| Parámetro                     | Obligatorio | Por defecto               | Descripción                                                                                                                      |
| ----------------------------- | :---------: | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `github-token`                |    No\*     | `${{ github.token }}`     | Token de GitHub (Octokit). Usa el `GITHUB_TOKEN` automático por defecto sin configuración; opcionalmente acepta un token propio. |
| `threshold-ai`                |     No      | `'50'`                    | Porcentaje máximo de código asistido por IA permitido sin supervisión.                                                           |
| `fail-on-threshold`           |     No      | `'true'`                  | Indica si la Action falla el check cuando se supera `threshold-ai`.                                                              |
| `sonar-enabled`               |     No      | `'false'`                 | Activa la consulta de calidad y complejidad en SonarCloud (requiere scan).                                                       |
| `sonar-token`                 |     No      | —                         | Token de SonarCloud (configurar como secreto, nunca en el repositorio).                                                          |
| `sonar-host-url`              |     No      | `'https://sonarcloud.io'` | URL del servidor SonarCloud / SonarQube.                                                                                         |
| `sonar-project-key`           |     No      | `owner_repo`              | Project key de SonarCloud.                                                                                                       |
| `sonar-min-coverage`          |     No      | `'80'`                    | Cobertura mínima exigida (%).                                                                                                    |
| `sonar-max-complexity`        |     No      | `''` (sin límite)         | Complejidad ciclomática máxima permitida.                                                                                        |
| `sonar-max-duplication`       |     No      | `'3'`                     | Duplicación máxima permitida (%).                                                                                                |
| `sonar-quality-gate-required` |     No      | `'true'`                  | Indica si un Quality Gate en estado `ERROR` bloquea la entrega.                                                                  |
| `fail-on-quality-gate`        |     No      | `'true'`                  | Indica si la Action falla cuando el análisis de calidad resulta `failed`.                                                        |
| `ai-api-key`                  |     No      | —                         | Clave API opcional para el resumen explicativo de calidad con IA (P11).                                                          |
| `ai-model`                    |     No      | `gemini-3.5-flash-lite`   | Modelo de IA a usar (también vía `AI_MODEL`).                                                                                    |
| `ai-base-url`                 |     No      | Endpoint OpenAI de Gemini | URL base compatible con OpenAI (también vía `AI_BASE_URL`).                                                                      |
| `metrics-path`                |     No      | `'metrics.json'`          | Ruta donde persistir el informe versionado de clasificación de autoría.                                                          |

<sub>*En `action.yml` figura `required: true`, pero al incluir `default: ${{ github.token }}` GitHub Actions inyecta automáticamente el `GITHUB_TOKEN` y no hace falta configurarlo salvo que quieras usar un token propio.</sub>

### Salidas (`outputs` en `action.yml`)

| Salida            | Descripción                                                                    |
| ----------------- | ------------------------------------------------------------------------------ |
| `review-status`   | Estado global combinado (`passed`, `warning`, `failed`, `skipped`/`pending`).  |
| `metrics-summary` | Resumen JSON de la entrega, contadores/porcentajes de autoría y dictamen.      |
| `quality-status`  | Resultado del análisis de calidad (`passed`, `warning`, `failed`, `skipped`).  |
| `quality-summary` | Resumen JSON completo del análisis de calidad (incluye `aiSummary` si aplica). |

---

## 🧪 Guía Completa: Cómo Probar el Proyecto

### 1. Requisitos e instalación

- [Node.js](https://nodejs.org/) v20 o superior
- `npm` v10 o superior

```bash
npm ci
```

### 2. Pruebas unitarias y de integración (Jest + cobertura)

La batería cubre todos los módulos (`auth`, `git`, `classifier`, `persistence`, `pipeline`, `quality`, `reporter`, `utils` y el entrypoint `src/index.js`) usando mocks sin necesidad de red ni secretos:

```bash
# Ejecutar las 24 suites (396 tests) con informe de cobertura
npm test

# Modo observación para ciclo TDD (Rojo-Verde-Refactor)
npm run test:watch

# Ejecutar una suite concreta (ejemplo: entrypoint de la Action)
npx jest tests/index.test.js
```

### 3. Estilo, linting y formateo

```bash
# Comprobar reglas con ESLint
npm run lint

# Corregir automáticamente problemas de estilo
npm run lint:fix

# Verificar formateo con Prettier (sin modificar ficheros)
npm run format:check

# Formatear todos los ficheros soportados con Prettier
npm run format
```

### 4. Compilación del artefacto de distribución (`dist/index.js`)

GitHub Actions ejecuta `dist/index.js` (definido en `action.yml`). Para comprobar que el empaquetado con `@vercel/ncc` se genera limpiamente:

```bash
npm run build
```

### 5. Calidad (SonarCloud) y Resumen Automático con IA (P11) en local

El análisis de calidad del job `quality` puede reproducirse en local y opcionalmente generar un resumen en español (máximo 80 palabras, texto plano) añadiendo `AI_API_KEY` (o `GEMINI_API_KEY`):

```bash
# 1) Generar cobertura para SonarCloud
npm test

# 2) Consultar SonarCloud y generar quality-report.json (Bash)
SONAR_TOKEN=<tu_sonar_token> \
SONAR_PROJECT_KEY=Aoex2612_Proyecto-GPS \
AI_API_KEY=<tu_api_key_opcional> \
node src/quality/cli.js
```

En PowerShell:

```powershell
$env:SONAR_TOKEN = '<tu_sonar_token>'
$env:SONAR_PROJECT_KEY = 'Aoex2612_Proyecto-GPS'
$env:AI_API_KEY = '<tu_api_key_opcional>'
node src/quality/cli.js
Get-Content quality-report.json
```

> - La integración con IA usa el SDK estándar `openai` contra el endpoint compatible de Gemini por defecto (`AI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/`, `AI_MODEL=gemini-3.5-flash-lite`), por lo que basta cambiar `AI_BASE_URL`, `AI_MODEL` y `AI_API_KEY` para usar otro proveedor (OpenAI, Groq, OpenRouter, Ollama, etc.).
> - El resumen es **opcional y puramente explicativo**: solo recibe métricas agregadas (nunca código fuente, diffs ni tokens) y si falta la clave o falla el servicio, el Quality Gate y `quality-report.json` se generan igualmente sin bloquear el pipeline.
> - Si no existe `SONAR_TOKEN`, el análisis de calidad queda en estado `skipped` y tampoco bloquea el flujo.

### 6. Reproducir la comparación de prompts de IA (P11 — Actividad 4C)

Para comparar el prompt básico frente al estructurado sobre los dos escenarios de referencia y regenerar [`docs/p11/resultados-comparacion.json`](docs/p11/resultados-comparacion.json):

```bash
# Requiere AI_API_KEY (o GEMINI_API_KEY) en el entorno o en .env
npm run compare:prompts
```

### 7. Motor de integración continua (`lifecycle`, HU01-T5) en local

El job `lifecycle` valida el evento disparador, recorre las fases automáticas (`pull_request`, `analysis`, `reporting`), enriquece commits y genera `ci-report.json` (publicado como artefacto `ci-lifecycle-report` y en el job summary):

```powershell
# PowerShell (sin GitHub Actions; añade GITHUB_TOKEN y CI_ANALYZE_AUTHORSHIP='true' para consultar commits reales)
$env:GITHUB_REPOSITORY = 'Aoex2612/Proyecto-GPS'
$env:GITHUB_EVENT_NAME = 'pull_request'
node src/pipeline/cli.js
Get-Content ci-report.json
```

```bash
# Bash
GITHUB_REPOSITORY=Aoex2612/Proyecto-GPS \
GITHUB_EVENT_NAME=pull_request \
node src/pipeline/cli.js
cat ci-report.json
```

### 8. Pruebas End-to-End (E2E) reales en GitHub Actions

Para evitar ruido y consumo innecesario de minutos en las PRs diarias, el job `e2e` en [`.github/workflows/ci.yml`](.github/workflows/ci.yml) **solo se ejecuta bajo demanda**:

1. Crea o abre una Pull Request del propio repositorio (no fork) y añade la etiqueta **`run-e2e`**.
2. Tras `validate` y `quality` (que ejecuta el escaneo previo de SonarCloud si existe `SONAR_TOKEN`), el job `e2e` compila `dist/index.js` con `npm run build` y lanza **dos pasadas consecutivas** de la Action real mediante `uses: ./`.
3. En la **1.ª pasada** verifica los outputs (`review-status`, `quality-status`, `metrics-summary`), valida que `metrics.json` cumple `schemaVersion: 1` y comprueba mediante la API de GitHub que se publicó exactamente 1 comentario con el marcador `<!-- ai-authorship-report -->`.
4. En la **2.ª pasada** verifica la **idempotencia**: el comentario de la PR se actualiza en lugar de duplicarse.

---

## 🌳 Flujo de Trabajo en Git (GitFlow Simplificado)

1. **Ramas Principales Protegidas**:
   - `main`: Código estable y validado al cierre de iteración / entrega.
   - `develop`: Rama de integración continua activa durante el desarrollo.
2. **Ramas de Tareas**:
   - Se crean siempre a partir de `develop`:
     ```bash
     git checkout develop
     git pull origin develop
     git checkout -b <tipo-o-HU>/<descripcion-corta>
     # Ejemplos: HU07-T01-criterios-distincion-autoria | docs/cierre-documentacion-final
     ```
3. **Pull Requests (PR)**:
   - Se dirigen contra `develop` (y desde `develop` hacia `main` en cierre/release).
   - Se completa la plantilla [`.github/pull_request_template.md`](.github/pull_request_template.md).
   - Requiere revisión por pares (nadie aprueba su propia PR) y `CI Pipeline` en **verde**.

---

## 📋 Definition of Done (DoD)

Una tarea solo se considera **terminada** si cumple:

1. **TDD obligatorio**: Se escribió primero la prueba unitaria que fallaba (rojo) antes del código de producción (verde).
2. **Batería de pruebas**: Pasa el 100 % de los tests unitarios y de integración con `npm test`.
3. **Estilo**: Pasa `npm run lint` sin errores ni advertencias y respeta Prettier.
4. **Criterios de Aceptación**: Cumple los criterios especificados en ClickUp.
5. **Pruebas E2E (si aplica)**: Si el cambio afecta a `action.yml`, `src/index.js` o integraciones externas, validado con la etiqueta `run-e2e`.
6. **Revisión por Pares**: PR aprobada por un compañero (sin auto-aprobación).
7. **CI en Verde**: El pipeline automático en GitHub Actions finaliza con éxito.

---

## 📁 Estructura del Proyecto

```text
├── .github/
│   ├── workflows/ci.yml           # Pipeline: validate, quality, lifecycle y e2e (run-e2e)
│   └── pull_request_template.md   # Plantilla de PR con checklist del DoD
├── src/
│   ├── index.js                   # Entrypoint integrado de la GitHub Action
│   ├── auth/                      # HU08: Cliente de GitHub y llamadas seguras (Octokit)
│   ├── classifier/                # HU07: Clasificador de autoría (Humano / IA / Desconocido)
│   ├── git/                       # HU01 / HU07: Extracción de metadatos de Git y commits
│   ├── persistence/               # HU07-T5: Guardado y lectura de la clasificación (metrics.json)
│   ├── pipeline/                  # HU01: Fases, procesos, motor de CI y verificación
│   ├── quality/                   # HU01-T4 y P11: Cliente SonarCloud, umbrales, CLI y resumen IA
│   ├── reporter/                  # HU01-T6 / HU08: Reportes Markdown, notificador PR y límites
│   └── utils/                     # Logging y política de reintentos exponenciales (HU08-T4)
├── scripts/
│   └── compare-prompts.js         # P11 (Act. 4C): Comparación reproducible de prompts de IA
├── docs/
│   ├── p1/                        # Análisis inicial del proyecto (modelo Tropos)
│   ├── p9-open-source/            # P9: Estrategia, preparación técnica, comunidad, gobernanza y plan
│   ├── p10/                       # P10: Secure Tropos, DSM, prompts y evaluación del experimento HU02
│   ├── p11/                       # P11: Integración del resumen de calidad con IA (Actividades 1–5)
│   └── *.md                       # Diseño y verificación técnica por HU / tarea (Sprint 1)
├── tests/                         # 24 suites / 396 pruebas unitarias y de integración (Jest)
├── action.yml                     # Manifiesto de inputs, outputs, branding y runtime (node20)
├── dist/                          # Artefacto compilado con @vercel/ncc para releases/tags
├── LICENSE                        # Licencia MIT del proyecto
├── sonar-project.properties       # Configuración de SonarCloud (incluye qualitygate.wait=true)
├── package.json                   # Dependencias (@actions/core, @actions/github, openai) y scripts
├── .eslintrc.json                 # Reglas de linter
└── .prettierrc                    # Configuración de formateo
```

---

## 📚 Índice de Documentación (`docs/`)

### Análisis Inicial (P1)

- [`docs/p1/LosBulbaserosTroposAnalysis.vpp`](docs/p1/LosBulbaserosTroposAnalysis.vpp) — Modelo Tropos inicial de actores, objetivos y dependencias.

### Sprint 1 — Diseño e Implementación por Tarea

- **HU01 — Automatización del análisis del código**
  - [`docs/HU01-T01-diseno-fases.md`](docs/HU01-T01-diseno-fases.md) — Contrato de fases del ciclo de entrega.
  - [`docs/HU01-T02-procesos-subida.md`](docs/HU01-T02-procesos-subida.md) — Catálogo de procesos al subir cambios.
  - [`docs/HU01-T03-deteccion-procedencia-metadatos.md`](docs/HU01-T03-deteccion-procedencia-metadatos.md) — Detección de procedencia basada en metadatos.
  - [`docs/HU01-T04-sonarqube-calidad.md`](docs/HU01-T04-sonarqube-calidad.md) — Calidad, complejidad con SonarCloud y resumen IA.
  - [`docs/HU01-T05-motor-ci.md`](docs/HU01-T05-motor-ci.md) — Motor de integración continua (`lifecycle`) y job summary.
  - [`docs/HU01-T06-seleccion-reportes-autoria.md`](docs/HU01-T06-seleccion-reportes-autoria.md) — Selección, agregación y reportes Markdown de autoría.
  - [`docs/HU01-T07-verificacion-proceso.md`](docs/HU01-T07-verificacion-proceso.md) — Verificación de cumplimiento de criterios de HU01.
- **HU07 — Determinación fiable del origen del trabajo**
  - [`docs/criterios-clasificacion-autoria.md`](docs/criterios-clasificacion-autoria.md) — Criterios y reglas de clasificación (`HU07-T01` / `HU07-T03`).
  - [`docs/HU07-T04-aportaciones-desconocidas.md`](docs/HU07-T04-aportaciones-desconocidas.md) — Tratamiento y cola de revisión para aportaciones desconocidas.
  - [`docs/HU07-T05-guardar-clasificacion.md`](docs/HU07-T05-guardar-clasificacion.md) — Persistencia versionada en `metrics.json`.
- **HU08 — Comunicación eficiente de resultados**
  - [`docs/autenticacion.md`](docs/autenticacion.md) — Estrategia de autenticación segura con `@actions/github` (`HU08-T01`).
  - [`docs/HU08-T05-limites-publicacion.md`](docs/HU08-T05-limites-publicacion.md) — Publicación continua y gestión de límites de la API de GitHub.

### Práctica 9 — Plan de Apertura Open Source

- [`docs/p9-open-source/open-source-strategy.md`](docs/p9-open-source/open-source-strategy.md) — Estrategia, alcance y madurez.
- [`docs/p9-open-source/technical-readiness.md`](docs/p9-open-source/technical-readiness.md) — Preparación técnica, dependencias y seguridad.
- [`docs/p9-open-source/community-readiness.md`](docs/p9-open-source/community-readiness.md) — Licencia MIT, documentación y colaboración.
- [`docs/p9-open-source/governance-and-sustainability.md`](docs/p9-open-source/governance-and-sustainability.md) — Gobernanza, continuidad y sostenibilidad.
- [`docs/p9-open-source/open-source-launch-plan.md`](docs/p9-open-source/open-source-launch-plan.md) — Plan integrado de lanzamiento, roadmap e indicadores de salud.

### Práctica 10 — Desarrollo Seguro y Experimento con IA (HU02)

- [`docs/p10/puml/secure-tropos.puml`](docs/p10/puml/secure-tropos.puml) y [`docs/p10/Secure_Tropos.vpp`](docs/p10/Secure_Tropos.vpp) — Modelo de seguridad Secure Tropos.
- [`docs/p10/puml/security-dms.puml`](docs/p10/puml/security-dms.puml), [`docs/p10/DMS_HU02_PRDeliveryGuard.puml`](docs/p10/DMS_HU02_PRDeliveryGuard.puml) y [`docs/p10/DMS_HU02_PRDeliveryGuard.vpp`](docs/p10/DMS_HU02_PRDeliveryGuard.vpp) — Modelo de Seguridad del Dominio (DSM).
- [`docs/p10/prompt-f6.md`](docs/p10/prompt-f6.md) y [`docs/p10/prompt-f6-expB.md`](docs/p10/prompt-f6-expB.md) — Prompts de los Experimentos A (texto) y B (modelos de contexto) sobre las ramas aisladas `HU02-consulta-resultado-entrega` y `HU02-consulta-resultado-entrega-expB`.
- [`docs/p10/resultados-fase-7.md`](docs/p10/resultados-fase-7.md) — Ejecución de pruebas y análisis comparativo de seguridad frente al DSM.

### Práctica 11 — Integración del Resumen de Calidad con IA

- [`docs/p11/actividad-1-identificacion-funcionalidad.md`](docs/p11/actividad-1-identificacion-funcionalidad.md) — Necesidad, alcance y selección del servicio.
- [`docs/p11/actividad-2-estudio-api.md`](docs/p11/actividad-2-estudio-api.md) — Estudio del endpoint compatible con OpenAI sobre Gemini (`gemini-3.5-flash-lite`).
- [`docs/p11/actividad-3-primera-integracion.md`](docs/p11/actividad-3-primera-integracion.md) — Diseño e implementación multi-proveedor (`src/quality/ai-summary.js`).
- [`docs/p11/actividad-4-prompt-y-contexto.md`](docs/p11/actividad-4-prompt-y-contexto.md) — Ingeniería del prompt, gestión de contexto y comparativa experimental.
- [`docs/p11/actividad-5-evaluacion-y-limitaciones.md`](docs/p11/actividad-5-evaluacion-y-limitaciones.md) — Evaluación, riesgos y mitigaciones.
- [`docs/p11/resultados-comparacion.json`](docs/p11/resultados-comparacion.json) — Evidencia JSON de las ejecuciones reales de comparación.

---

## 🧩 Referencia Rápida de Módulos Transversales

### Reintentos de operaciones (HU08-T4)

`withRetry(operation, options)` en [`src/utils/retry.js`](src/utils/retry.js) ofrece una política común para operaciones asíncronas: hasta 3 intentos por defecto, con espera exponencial (1 s, 2 s) y respeto de las cabeceras `Retry-After` y `X-RateLimit-Reset` de GitHub. Solo reintenta fallos transitorios de red, HTTP 408/429/5xx y respuestas 403 identificadas como límite de peticiones; los demás errores se propagan sin reintento. Los parámetros `maxAttempts`, `baseDelayMs`, `maxDelayMs`, `sleep`, `shouldRetry` y `logger` son configurables.

### Metadatos e identidades (HU07-T02)

`parseCommitMetadata({ commits })` en [`src/git/metadata-parser.js`](src/git/metadata-parser.js) normaliza los commits recibidos de GitHub (enriquecidos con `files` en [`src/pipeline/authorship-handler.js`](src/pipeline/authorship-handler.js) para contabilizar líneas añadidas) y devuelve:

- Por commit: SHA, autor y committer (nombre, correo, login, tipo de cuenta e indicador de bot), mensaje, trailers, coautores indicados mediante `Co-authored-by`, ficheros y diff disponible.
- Una lista consolidada de identidades deduplicadas por correo, login o nombre.

### Persistencia de la clasificación (HU07-T05)

`saveClassification(report, { filePath, cwd })` en [`src/persistence/classification-store.js`](src/persistence/classification-store.js) guarda el informe de autoría en `metrics.json` con esquema versionado (`schemaVersion: 1`), y `loadClassification({ filePath, cwd })` lo recupera validando su estructura. `src/index.js` invoca automáticamente este guardado usando la ruta indicada en `metrics-path`.
