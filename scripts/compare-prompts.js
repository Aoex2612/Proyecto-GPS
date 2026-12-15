/**
 * Comparación de prompts para la Actividad 4C (P11).
 *
 * Ejecuta el prompt inicial y el mejorado sobre dos informes distintos y
 * guarda las salidas reales en `docs/p11/resultados-comparacion.json`.
 *
 * Uso:
 *   node --env-file=.env scripts/compare-prompts.js
 *   (o simplemente `node scripts/compare-prompts.js` si existe `.env`)
 *
 * Variables: AI_API_KEY (o GEMINI_API_KEY), AI_BASE_URL, AI_MODEL.
 */

const fs = require('fs');
const path = require('path');
const { evaluateQuality } = require('../src/quality/quality-evaluator');
const {
  summarizeQualityReport,
  buildMessages,
  buildUserContext,
} = require('../src/quality/ai-summary');

try {
  process.loadEnvFile(path.resolve(__dirname, '..', '.env'));
} catch {
  // Sin .env: se usan las variables de entorno del proceso.
}

const CASES = [
  {
    id: 'caso-1-gate-error',
    description: 'Quality Gate en ERROR con cobertura y duplicación fuera de umbral.',
    report: evaluateQuality({
      qualityGate: 'ERROR',
      metrics: {
        coverage: 45,
        duplication: 7.2,
        bugs: 3,
        vulnerabilities: 1,
        securityHotspots: 2,
        codeSmells: 18,
      },
      thresholds: { minCoverage: 80, maxDuplication: 3 },
      projectKey: 'proyecto-gps',
    }),
  },
  {
    id: 'caso-2-metrica-ausente',
    description: 'Quality Gate OK con complejidad no disponible y métricas ajustadas.',
    report: evaluateQuality({
      qualityGate: 'OK',
      metrics: { coverage: 82, duplication: 1.5, bugs: 0, vulnerabilities: 0, securityHotspots: 0 },
      thresholds: { minCoverage: 80, maxComplexity: 20, maxDuplication: 3 },
      projectKey: 'proyecto-gps',
    }),
  },
];

const VERSIONS = ['basic', 'improved'];

async function main() {
  const results = [];

  for (const testCase of CASES) {
    for (const promptVersion of VERSIONS) {
      const entry = {
        caseId: testCase.id,
        description: testCase.description,
        promptVersion,
        context: buildUserContext(testCase.report),
        systemPrompt: buildMessages(testCase.report, promptVersion)[0].content,
      };
      try {
        const result = await summarizeQualityReport(testCase.report, { promptVersion });
        Object.assign(entry, { ok: true, ...result, error: null });
      } catch (error) {
        Object.assign(entry, { ok: false, error: error.message });
      }
      results.push(entry);
      console.log(`\n=== ${testCase.id} / ${promptVersion} ===`);
      console.log(entry.ok ? entry.summary : `ERROR: ${entry.error}`);
      if (entry.ok) {
        console.log(`(${entry.wordCount} palabras, finish_reason=${entry.finishReason})`);
      }
    }
  }

  const outputPath = path.resolve(__dirname, '..', 'docs', 'p11', 'resultados-comparacion.json');
  const payload = {
    generatedAt: new Date().toISOString(),
    model: process.env.AI_MODEL || null,
    results,
  };
  fs.writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`\nGuardado en ${outputPath}`);
}

if (require.main === module) {
  void main();
}

module.exports = { CASES, VERSIONS };
