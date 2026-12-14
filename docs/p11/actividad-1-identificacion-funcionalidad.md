# P11 — Actividad 1: identificación de la funcionalidad y selección del servicio

## Necesidad

El proyecto ya obtiene de SonarCloud métricas y un dictamen de calidad, pero
para interpretar el informe hace falta conocer el significado de sus valores y
de los motivos registrados. Se propone añadir una explicación breve en lenguaje
natural para que el equipo pueda entender rápidamente el resultado del análisis.

## Funcionalidad propuesta

Después de completar el análisis de calidad existente, solicitar a un servicio
de IA un resumen breve en español del resultado. El resumen se incluirá como un
campo adicional del `quality-report.json` que ya genera el CLI de calidad.

El componente de IA tendrá un propósito explicativo: no recalculará métricas,
no cambiará el estado del Quality Gate, no propondrá aprobar o bloquear la PR
y no tomará decisiones automáticas. Si el servicio de IA falla, el reporte de
calidad actual seguirá generándose sin el resumen.

## Entrada y salida

**Entrada enviada al modelo:** una selección acotada de datos agregados del
reporte existente:

- Estado del análisis y Quality Gate.
- Métricas disponibles: cobertura, complejidad, duplicación, bugs,
  vulnerabilidades y security hotspots.
- Umbrales aplicados y motivos del dictamen.

No se enviarán código fuente, fragmentos de diff, mensajes de issues, rutas de
archivos, nombres de colaboradores, tokens ni logs. Si algún dato no está
disponible, se indicará como ausente y no se inferirá.

**Salida esperada:** un único resumen en español de hasta 80 palabras que
explique el estado y destaque únicamente los resultados sustentados por los
datos recibidos. No deberá inventar valores, afirmar que el código es seguro ni
sustituir el dictamen calculado por el evaluador.

## Servicio seleccionado

Se propone la **Gemini Developer API**, inicialmente con el modelo
**`gemini-3.5-flash-lite`** y una llamada REST HTTPS al endpoint de la API de
generación de respuestas a través del SDK `openai`, que habla el formato
compatible con OpenAI (detallado en la Actividad 2). El modelo ligero se ajusta a una tarea acotada de
generación de texto, donde se priorizan latencia y coste frente a capacidades de
razonamiento complejo. La disponibilidad del modelo, las cuotas vigentes y las
condiciones/precios se confirmarán al estudiar la API en la Actividad 2.

La clave se proporcionará mediante la variable de entorno `AI_API_KEY` (con
respaldo en `GEMINI_API_KEY`), configurada como secreto de GitHub Actions. Nunca
se almacenará en el repositorio ni se incluirá en logs o en el prompt.

## Criterios de selección

| Criterio            | Valoración para esta funcionalidad                                                                                                                                                                                |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Capacidad necesaria | Generación de un resumen breve a partir de métricas estructuradas.                                                                                                                                                |
| Calidad esperada    | Texto claro y fiel a los resultados; no se necesita generar código ni tomar decisiones.                                                                                                                           |
| API e integración   | API REST HTTPS, JSON y autenticación mediante clave; integrable desde Node.js mediante el SDK `openai`.                                                                                                           |
| Coste y límites     | El resumen usa poco contexto y una salida corta. El coste y las cuotas exactas se comprobarán en la Actividad 2; se mantendrán límites de entrada y salida.                                                       |
| Privacidad          | Solo se transmitirán métricas agregadas y motivos filtrados. No se enviará código ni información identificativa. Se revisará la condición gratuita de uso de datos del proveedor antes de activar la integración. |
| Control de salida   | Se solicitará texto plano, en español y con un máximo de 80 palabras. La aplicación comprobará que la respuesta no esté vacía y calculará su longitud para verificar el límite; el límite se persigue mediante las instrucciones del prompt. |

## Esquema de funcionamiento

```text
SonarCloud → informe de calidad existente → selección de métricas agregadas
           → Gemini Developer API → resumen en español → campo aiSummary del informe
```

La comunicación con el proveedor es opcional: un error, timeout o respuesta
vacía de IA no cambiará el resultado del análisis de calidad ni impedirá
generar el informe.

## Alcance y validación de esta actividad

Esta actividad define la necesidad, la funcionalidad, sus datos de entrada y
salida y una selección inicial del servicio. No implementa todavía la llamada a
la API. En las siguientes actividades se verificará la documentación vigente
del endpoint y del modelo, los parámetros, la autenticación, las cuotas, los
errores y el tratamiento de datos del proveedor; también se concretarán y
compararán los prompts.
