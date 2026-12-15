## 📌 Referencia de Tarea / Historia de Usuario

- **Historia de Usuario**: <!-- Ej. HU01, HU07, HU08 -->
- **Tarea**: <!-- Ej. HU07-T01 -->
- **Responsable (Desarrollador)**: <!-- Nombre del autor -->
- **Revisor asignado (QA/Peer Review)**: <!-- Nombre del revisor asignado según matriz P4 -->

---

## 📝 Descripción del Cambio

<!-- Breve resumen de lo implementado y motivación técnica -->

---

## ✅ Definition of Done (DoD - Prácticas XP acordadas)

Antes de solicitar la aprobación final, verifica que se cumplen todos los puntos:

- [ ] **TDD aplicado**: Se escribió la prueba unitaria previa que fallaba (rojo) y luego se implementó la solución (verde).
- [ ] **Tests unitarios locales**: Todos los tests pasan correctamente (`npm test`).
- [ ] **Estándares y formato**: El linter y formateador pasan limpios sin advertencias (`npm run lint`).
- [ ] **Criterios de Aceptación**: Se verifican los criterios de aceptación especificados en ClickUp para esta tarea.
- [ ] **Sin conflictos**: La rama está actualizada con `develop`.
- [ ] **Pruebas E2E (si aplica)**: Si el cambio afecta a `action.yml`, `src/index.js` o integraciones externas, se ha validado con la etiqueta `run-e2e`.
- [ ] **Revisión por pares**: Revisado y aprobado por el compañero asignado (nadie se auto-aprueba la PR).
