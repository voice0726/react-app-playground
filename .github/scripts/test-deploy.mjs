import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ci = fs.readFileSync(new URL('../workflows/ci.yml', import.meta.url), 'utf8');
let total = 0;

const group = ci.match(/\nconcurrency:\n  group: >-\n([\s\S]*?)\n  cancel-in-progress:/)[1].trim();
function groupKey(event, task) {
  return group.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, expression) => new Function('github', 'inputs', `return (${expression})`)(
    { workflow: 'CI and Deploy', event_name: event, ref: 'refs/heads/main' }, { task }));
}
assert.equal(groupKey('push'), groupKey('workflow_dispatch', 'deploy')); total++;
assert.notEqual(groupKey('push'), groupKey('workflow_dispatch', 'update-vrt')); total++;
assert.notEqual(groupKey('pull_request'), groupKey('workflow_dispatch', 'deploy')); total++;

const guard = ci.match(/        run: \|\n(          main_sha=[\s\S]*?)\n        env:/)[1].replace(/^          /gm, '');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-guard-'));
try {
  for (const sha of ['current-sha', 'old-sha']) {
    const output = path.join(temp, sha);
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', `gh() { echo current-sha; }\n${guard}`], {
      encoding: 'utf8', env: { ...process.env, GITHUB_REPOSITORY: 'example/project', DEPLOY_SHA: sha, GITHUB_OUTPUT: output },
    });
    assert.equal(result.status, 0);
    assert.equal(fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : '', sha === 'current-sha' ? 'deploy=true\n' : '');
    total++;
  }
} finally {
  fs.rmSync(temp, { recursive: true });
}
assert.match(ci, /if: steps.current.outputs.deploy == 'true'/);
console.log(`${total} cases passed`);
