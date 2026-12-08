# HU02 — Consulta del Resultado de la Entrega

## 1. Objetivo

Permitir que el programador consulte de forma inmediata, al abrir o actualizar una Pull Request, un resumen claro del análisis de la entrega: porcentaje de código humano frente a asistido por IA, secciones que requieren supervisión y si la entrega cumple las reglas configuradas o el motivo por el que queda bloqueada.

## 2. Formato del Comentario en la PR

El comentario publicado por `src/reporter/delivery-comment.js` incluye la marca invisible `<!-- ai-authorship-report -->` para actualizarse de forma idempotente en cada nuevo commit sin duplicar mensajes:

1. **Estado global**: `🟢 PASSED — Aprobado`, `🟡 WARNING — Requiere supervisión` o `🔴 FAILED — Entrega bloqueada`.
2. **Resumen Cuantitativo de Autoría**: tabla con el desglose de aportaciones (commits) y líneas añadidas clasificadas en *Humana*, *Asistida por IA* y *Desconocida*, junto con sus porcentajes.
3. **Control de Umbrales**: comparación entre el umbral máximo tolerado (`threshold-ai`) y el porcentaje de IA detectado.
4. **Quality Gate**: estado del análisis de calidad (`passed`, `warning`, `failed`, `skipped`) y sus motivos.
5. **Requiere supervisión**: listado de commits no humanos (`ai-assisted` o `unknown`) con los archivos afectados y los rangos de líneas añadidas (`archivo:Lx-Ly`). Si hay más de 20 entradas, se trunca indicando `truncated: true`.
6. **Motivos del dictamen**: explicación explícita de por qué la entrega pasa, requiere revisión o queda bloqueada.

## 3. Significado de los Estados y Status Check

| Estado consolidado | Status Check en GitHub | Significado |
| :--- | :---: | :--- |
| **`passed`** | `success` | La entrega cumple las reglas de autoría y calidad (o calidad fue omitida con `skipped`). |
| **`warning`** | `pending` | Existen aportaciones `unknown`, advertencias de calidad o se superó el umbral de IA con `fail-on-threshold: false`. |
| **`failed`** | `failure` | El Quality Gate ha fallado o se superó el umbral de IA con `fail-on-threshold: true`. |

El Status Check se publica bajo el contexto **`AI Authorship & Quality Gate`** sobre el `head.sha` del commit.

## 4. Cómo interpretar porcentajes, rangos y desbloquear una PR

- **Porcentajes y líneas**: reflejan tanto el número de commits como las líneas añadidas computables.
- **Rangos (`archivo:L10-L15`)**: señalan las líneas concretas añadidas en el patch del commit que requieren revisión humana. Si el archivo no dispone de patch en el diff, se muestra únicamente el nombre del archivo.
- **Cómo desbloquear una PR en `failed`**:
  1. Si falla por **umbral de IA**: revisar y validar manualmente las secciones listadas en *Requiere supervisión*, o ajustar el código/umbral según las normas del proyecto.
  2. Si falla por **Quality Gate**: corregir los problemas de cobertura, complejidad o duplicación reportados por SonarCloud y subir un nuevo commit.
