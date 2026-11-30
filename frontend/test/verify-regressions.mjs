import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../..', import.meta.url));
const output = path.join(root, 'frontend/.local');
mkdirSync(output, { recursive: true });
const cases = [
  ['SSE CRLF', 'frontend', 'src/features/ai/api/streamAIRequest.ts',
    "buffer = buffer.replace(/\\r\\n/g, '\\n')", '', 'streamAIRequest', 'parses fragmented'],
  ['AbortController', 'frontend', 'src/features/ai/composables/useAIAction.ts',
    'activeController.abort()', 'void 0', 'aiAction', 'aborts on cancel'],
  ['AI request identity', 'frontend', 'src/features/ai/composables/useAIAction.ts',
    'return controller === activeController;', 'return true;', 'aiAction', 'cannot overwrite'],
  ['search requestId', 'frontend', 'src/features/documents/composables/useDocumentSearch.ts',
    'if (requestId !== latestRequestId) return;', 'if (false) return;', 'search', 'requestId drops old resolve'],
  ['frontend token refresh deduplication', 'frontend', 'src/shared/api/request.ts',
    'if (!refreshPromise) {', 'if (true) {', 'authRefresh', 'concurrent 401s'],
  ['original text verification', 'frontend', 'src/features/editor/components/MyMdEditor.vue',
    'if(currentText !== expectedText){', 'if(false){', 'acceptReview', 'rejects a stale candidate'],
  ['quality fallback', 'frontend', 'src/features/quality/composables/useMarkdownQualityCheck.ts',
    'aiStatus.value = "failed";', 'issues.value = []; aiStatus.value = "failed";', 'quality', 'keeps real remark'],
  ['backend token refresh deduplication', 'backend', 'src/modules/user/service.ts',
    'if (refreshPromises.has(payload.userId)) {', 'if (false) {', 'authRefresh', 'deduplicates concurrent'],
];
const results = [];
function run(project, file, report) {
  const cwd = path.join(root, project);
  rmSync(report, { force: true });
  return spawnSync(process.execPath, [path.join(cwd, 'node_modules/vitest/vitest.mjs'), 'run',
    `test/unit/${file}.test.ts`, '--reporter=json', `--outputFile=${report}`], {
    cwd, encoding: 'utf8', timeout: 30_000,
  });
}

// Establish a green baseline for every targeted suite before touching any business source.
for (const entry of new Set(cases.map(([, project, , , , suite]) => `${project}:${suite}`))) {
  const [project, suite] = entry.split(':');
  const baseline = run(project, suite, path.join(output, 'baseline.json'));
  if (baseline.status !== 0) throw new Error(`Baseline failed: ${entry}\n${baseline.stdout}\n${baseline.stderr}`);
}

for (const [name, project, relative, before, after, suite, expectedTitle] of cases) {
  const target = path.join(root, project, relative);
  const original = readFileSync(target); // Restore exact bytes, including the user's pre-existing changes.
  const source = original.toString('utf8');
  if (source.split(before).length !== 2) throw new Error(`Mutation anchor must occur once: ${name}`);
  const reportPath = path.join(output, 'mutant.json');
  let result;
  try {
    writeFileSync(target, source.replace(before, after));
    result = run(project, suite, reportPath);
  } finally {
    writeFileSync(target, original);
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const failures = report.testResults.flatMap((file) => file.assertionResults)
    .filter((assertion) => assertion.status === 'failed').map((assertion) => assertion.fullName);
  if (result.status !== 1 || !failures.some((title) => title.includes(expectedTitle))) {
    throw new Error(`Required business assertion did not catch ${name}:\n${result.stdout}\n${result.stderr}`);
  }
  results.push({ name, caught: true, failures });
  console.log(`Caught injected error: ${name}`);
}
writeFileSync(path.join(output, 'regressions.json'), JSON.stringify(results, null, 2) + '\n');
console.log(`${results.length}/${cases.length} injected errors caught; all source files restored.`);
