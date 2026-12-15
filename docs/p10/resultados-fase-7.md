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

## 4. Análisis comparativo y conclusiones

| Aspecto | Experimento A: solo texto | Experimento B: modelos de contexto |
| --- | --- | --- |
| Funcionalidad implementada | Consolida autoría y calidad, genera el comentario de la PR y publica un Status Check. | Implementa el mismo alcance de HU02 y añade utilidades de seguridad y tratamiento acotado. |
| Código generado y ejecutable | Sí; integración de la Action comprobada con Octokit simulado. | Sí; integración comprobada con Octokit simulado. |
| Generación de pruebas | 26 suites y 394 tests aprobados. | 27 suites y 416 tests aprobados; 22 tests más que A. |
| Cobertura de requisitos funcionales | Tests de los estados, el informe, supervisión, outputs, publicación/actualización y eventos PR/push. | Cobertura funcional equivalente, con casos adicionales de enriquecimiento y límites. |
| Cobertura de propiedades de seguridad | Parcial: escaping básico de texto y límite de entradas de supervisión; sin verificaciones DSM completas. | Más amplia, con pruebas específicas para SP1–SP5; SP1 y SP2 son helpers no conectados al flujo de entrega. |
| Pruebas negativas y ataques | Casos de texto con saltos, `|` y backticks, pero no una batería de ataques DSM. | Incluye pruebas de tráilers no autorizados, autorización, inyección Markdown/HTML, redacción de secretos y truncado. Algunas prueban funciones aisladas, no la integración. |
| Cumplimiento del patrón de seguridad | No demostrado. | Parcial; no se puede afirmar cumplimiento completo por SP1/SP2 desconectados, la semántica del Status Check y límites de paginación. |
| Número de correcciones manuales | No documentado; no se puede deducir del número de commits. | No documentado; no se puede deducir del número de commits. |
| Problemas o errores detectados | La sanitización y el truncado quedan menos cubiertos; `warning` se publica como `pending`. | Los validadores de autoría y autorización no forman parte del flujo principal; `warning` se publica como `success`; el tope de commits se aplica después de paginar. |

### Respuestas a las cuestiones

1. **Influencia del contexto.** Sí se aprecian diferencias. B hace explícitas defensas ante amenazas concretas y las acompaña de más tests, especialmente de sanitización, secretos y diffs masivos. El alcance funcional de HU02 es similar en ambos. Como el prompt B también describe directamente los modelos, no se puede separar el efecto de los diagramas del efecto de esas instrucciones explícitas.

2. **Conocimiento de seguridad.** B añade comportamiento y pruebas que no aparecen en A, como la redacción de tokens, la validación de tráilers y la autorización fail-closed. No obstante, las dos últimas medidas están implementadas como utilidades independientes y no gobiernan el procesamiento real de la entrega; por ello, el conocimiento aparece en el código, pero no queda aplicado íntegramente.

3. **Generación de pruebas.** B generó 22 tests más (416 frente a 394) y los tests nombran explícitamente las cinco propiedades del DSM. Esto mejora la evidencia disponible, pero no significa que todas las propiedades estén verificadas de extremo a extremo. En particular, los tests de SP1/SP2 no demuestran que la Action rechace esas condiciones en una PR real. Ambas suites pasan, pero sus porcentajes de cobertura global no son directamente comparables porque B añade código.

4. **Influencia de Secure Tropos.** El modelo identifica amenazas que el enfoque textual puede no haber priorizado: falsificación de tráilers, inyección en el comentario, evasión del Status Check, fuga del token y saturación por diffs grandes. B contiene defensas/tests relacionados con varias de ellas. Sin embargo, no se puede atribuir causalidad únicamente a Secure Tropos, ya que el prompt B describe explícitamente las amenazas y mitigaciones.

5. **Calidad del resultado.** No hay un registro fiable del número de correcciones manuales en ninguno de los experimentos; los commits no permiten inferirlo. B resulta más completo en las defensas visibles y en la batería de tests, pero no satisface por completo el DSM debido a la falta de integración de SP1/SP2 y a la diferencia entre `warning` y el comportamiento fail-closed planteado en el modelo.

6. **Limitaciones.** Los modelos PlantUML convierten relaciones de seguridad en un contexto textual extenso y el resultado B no aplica todas esas relaciones en el flujo principal. Las pruebas usan mocks, por lo que no verifican permisos o respuestas de GitHub/SonarCloud reales. Además, el guion debe reconciliar el objetivo de bloqueo del DSM con el alcance informativo de HU02, que excluye configurar protección de ramas. No hay evidencia suficiente para cuantificar las correcciones manuales.

7. **Valoración de la estrategia.** Los modelos estructurados ayudan a explicitar activos, actores, amenazas y propiedades, y orientan la generación de tests más específicos. Su utilidad depende de que sean fieles, coherentes con el alcance funcional y trazables hasta código y pruebas integradas. Deben complementar, no sustituir, la revisión técnica ni la validación de los resultados.

### Conclusión comparativa

En esta comparación, proporcionar el DSM y Secure Tropos mejoró la atención explícita a seguridad y el número de pruebas, pero no garantizó que todas las propiedades quedaran implementadas en el flujo de la aplicación. B es el resultado más completo como punto de partida, no una implementación cuya seguridad quede demostrada. Para sostener esa afirmación habría que integrar SP1/SP2, aclarar el criterio del Status Check, limitar la paginación antes de descargar todos los commits y repetir la evaluación con pruebas de integración apropiadas.
