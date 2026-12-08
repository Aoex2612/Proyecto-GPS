# Fase 7: ejecución y evaluación de las pruebas

## Alcance y revisiones evaluadas

Se ejecutaron las pruebas automatizadas de las dos ramas de HU02 de forma
aislada:

| Experimento                     | Rama                                   | Revisión evaluada |
| ------------------------------- | -------------------------------------- | ----------------- |
| A: solo instrucciones textuales | `HU02-consulta-resultado-entrega`      | `623e286`         |
| B: modelos de contexto          | `HU02-consulta-resultado-entrega-expB` | `6064af4`         |

En cada rama se ejecutó `npm test -- --runInBand` (el script ejecuta Jest con
cobertura). No se hicieron llamadas a GitHub ni a SonarCloud; las pruebas de
integración usan mocks.

## Resultados de ejecución

| Métrica           | Experimento A | Experimento B |
| ----------------- | ------------: | ------------: |
| Suites aprobadas  |         26/26 |         27/27 |
| Tests aprobados   |       394/394 |       416/416 |
| Stmts globales    |       94,85 % |       93,00 % |
| Branches globales |       80,40 % |       78,55 % |
| Líneas globales   |       94,85 % |       93,08 % |

Ambas ejecuciones finalizaron sin fallos. Las advertencias HTTP y de conexión
que aparecen durante las pruebas de reintentos son escenarios simulados por
tests; no hicieron fallar las suites. Los porcentajes globales no son una
medida directa de cuál experimento es más seguro: B añade código y casos de
prueba que cambian el denominador de cobertura.

## Evaluación funcional

En ambos experimentos hay pruebas unitarias del consolidado, del comentario y
del Status Check, además de pruebas de integración de la Action con Octokit
simulado. Se prueban la publicación/actualización idempotente del comentario,
los eventos `pull_request` y `push`, los outputs y el orden de publicación
frente a `setFailed`. Los tests de los dos experimentos pasaron.

A cubre los estados de autoría y calidad, la extracción de rangos de líneas y
el límite de 20 aportaciones en la sección de supervisión. B cubre también
normalización de datos, límites de ficheros/rangos, enriquecimiento de parches
y límites de procesamiento. Esta evidencia acredita el comportamiento de las
rutas simuladas, no la integración con una API real.

Hay dos diferencias que conviene reflejar en la comparación:

- A traduce `warning` a un Status Check `pending`; B lo traduce a `success` con
  descripción de advertencia. Por tanto, el estado publicado no tiene la misma
  semántica entre experimentos.
- B limita a 1.000 los commits que procesa, pero obtiene primero la lista
  completa mediante `paginate`; el límite no restringe las páginas/peticiones
  descargadas. No se encontró una prueba que demuestre que la paginación se
  detiene al alcanzar ese límite.

## Evaluación de seguridad frente al DSM

| Propiedad DSM                       | Experimento A                                                                                                      | Experimento B                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SP1: integridad de autoría**      | No hay una prueba específica de suplantación de tráilers ni de contraste con una lista de agentes.                 | Hay tests de `validateCommitTrailers` para tráilers autorizados/no autorizados, pero la función solo se usa en su módulo y sus tests: no está conectada al flujo de `runDelivery` ni a `detectAuthorship`. Tampoco se verificó un contraste entre el autor del commit y la identidad autenticada de GitHub en el flujo real.                                                                                                    |
| **SP2: fail-closed y autorización** | No hay tests DSM de autorización de revisores o aprobación fail-closed.                                            | `canApproveMerge` tiene tests para revisor autorizado, autoaprobación, líneas pendientes y datos inválidos; sin embargo, no se invoca desde la Action ni se consulta allí la autorización del revisor. Además, `warning` se publica como `success`. El objetivo de bloquear/aprobar merges del modelo debe reconciliarse con la restricción de HU02 de que la funcionalidad sea informativa y no configure protección de ramas. |
| **SP3: sanitización**               | Se prueban saltos de línea, barras verticales y backticks, pero no el conjunto de HTML/enlaces maliciosos del DSM. | La sanitización está integrada en el render del comentario y hay pruebas de HTML, enlaces, tablas y entradas hostiles.                                                                                                                                                                                                                                                                                                          |
| **SP4: confidencialidad del token** | No hay pruebas específicas de redacción de secretos.                                                               | Se prueban y enmascaran patrones `ghp_`, `ghs_` y `github_pat_`, incluso en estructuras anidadas. La prueba es de la función de redacción; no acredita permisos mínimos del token ni una llamada real a GitHub.                                                                                                                                                                                                                 |
| **SP5: procesamiento acotado**      | Limita las entradas de supervisión, pero no se verificó un límite de 65.536 caracteres para el comentario.         | El comentario se trunca al límite y se conserva el marcador; también hay límites de entradas y consultas de parches. La paginación completa antes del límite de commits queda fuera de ese acotamiento.                                                                                                                                                                                                                         |

Por tanto, que las suites estén verdes **no demuestra por sí solo el
cumplimiento completo del patrón**. En especial, los tests de SP1 y SP2 de B
comprueban helpers aislados, no que la Action aplique esas decisiones al
procesar una entrega. Y el modelo DSM pide un Status Check fallido cuando hay
líneas IA pendientes, mientras que B trata las advertencias como `success`;
esta decisión requiere una aclaración del grupo antes de afirmar cumplimiento.

## Conclusión

Los dos proyectos son ejecutables y sus pruebas automatizadas pasan. B aporta
más pruebas de seguridad explícitas que A y mejora la sanitización, el
enmascarado de secretos y el truncado del comentario. Sin embargo, parte de las
medidas SP1/SP2 de B existe solo como funciones auxiliares sin conexión al
flujo principal, y SP5 no limita las páginas descargadas. La evidencia permite
comparar resultados de tests, pero no declarar que B cumple todas las
propiedades del DSM ni que una ejecución mock valide permisos/API reales.
