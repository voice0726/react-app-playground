import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { MARKER, buildReport, extractLogTail, latestDecisions, latestRuns, run } from './report.mjs';

const SHA = '51bf6a6614c60dd4d9683472cc10a4125f6e6404';
const CI = '.github/workflows/ci.yml';
const DECISIONS = '.github/workflows/decisions.yml';

function eventFile(event) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-report-'));
  const file = path.join(dir, 'event.json');
  fs.writeFileSync(file, JSON.stringify(event));
  return file;
}

function mockFetch(handlers) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method: init.method ?? 'GET', body });
    const handler = handlers.find(([method, pattern]) => (init.method ?? 'GET') === method && url.includes(pattern));
    if (!handler) throw new Error(`unexpected fetch ${init.method ?? 'GET'} ${url}`);
    const [status, payload] = handler[2](body);
    const text = typeof payload === 'string' ? payload : payload === undefined ? '' : JSON.stringify(payload);
    return { ok: status < 300, status, text: async () => text };
  };
  return { fetchImpl, calls };
}

const job = (overrides) => ({
  id: 1,
  name: 'check',
  status: 'completed',
  conclusion: 'success',
  html_url: 'https://github.com/o/r/actions/runs/10/job/1',
  steps: [],
  ...overrides,
});

test('latestRuns は workflow と event ごとに最新の run だけを残し、対象外の workflow と event を除く', () => {
  const runs = latestRuns([
    { id: 1, path: DECISIONS, event: 'pull_request_target' },
    { id: 2, path: DECISIONS, event: 'pull_request_target' },
    { id: 3, path: CI, event: 'pull_request' },
    { id: 4, path: CI, event: 'push' },
    { id: 5, path: '.github/workflows/react-doctor.yml', event: 'pull_request' },
  ]);
  assert.deepEqual(runs.map((item) => item.id), [3, 2]);
});

test('latestRuns は concurrency で中止された run より、ID が小さくても中止以外の run を選ぶ', () => {
  const runs = latestRuns([
    { id: 10, path: DECISIONS, event: 'pull_request_review', status: 'completed', conclusion: 'success' },
    { id: 11, path: DECISIONS, event: 'pull_request_review', status: 'completed', conclusion: 'cancelled' },
    { id: 20, path: CI, event: 'pull_request', status: 'completed', conclusion: 'cancelled' },
    { id: 21, path: CI, event: 'pull_request', status: 'in_progress', conclusion: null },
    { id: 30, path: DECISIONS, event: 'pull_request', status: 'completed', conclusion: 'cancelled' },
    { id: 31, path: DECISIONS, event: 'pull_request', status: 'completed', conclusion: 'cancelled' },
  ]);
  assert.deepEqual(runs.map((item) => item.id), [21, 10, 31]);
});

test('latestDecisions は判定スクリプトが作った check run の最新だけを残す', () => {
  const decisions = latestDecisions([
    { id: 1, name: 'decision/deps-risk', output: { title: '古い判定' } },
    { id: 2, name: 'decision/deps-risk', output: { title: null } },
    { id: 3, name: 'decision/deps-risk', output: { title: 'リスク 1.00 / 4' } },
    { id: 4, name: 'check', output: { title: 'x' } },
  ]);
  assert.deepEqual(decisions.map((item) => item.id), [3]);
});

test('extractLogTail は時刻と制御文字を除き、最後の error までの末尾を返す', () => {
  const log = [
    '2026-11-28T16:10:00.0000000Z ##[group]Run pnpm test',
    '2026-11-28T16:10:01.0000000Z \x1b[31mFAIL\x1b[39m src/a.test.ts',
    '2026-11-28T16:10:02.0000000Z ##[endgroup]',
    '2026-11-28T16:10:03.0000000Z ##[error]Process completed with exit code 1.',
    '2026-11-28T16:10:04.0000000Z Post job cleanup.',
  ].join('\n');
  assert.equal(extractLogTail(log), 'Run pnpm test\nFAIL src/a.test.ts\nerror: Process completed with exit code 1.');
  assert.equal(extractLogTail('a\nb\nc\n', 2), 'b\nc');
});

test('extractLogTail は長い行と長いログを切り詰め、失敗が重なっても後続の節を本文に残す', () => {
  const tail = extractLogTail(`${'x'.repeat(61_000)}\n${'y'.repeat(400)}\n`.repeat(40));
  assert.ok(tail.length <= 6001);
  assert.ok(tail.split('\n').every((line) => line.length <= 501));

  const failed = (id) => job({ id, name: `job${id}`, conclusion: 'failure', logTail: tail });
  const body = buildReport({
    headSha: SHA,
    runs: [{ run: { id: 10, path: CI, html_url: 'u' }, jobs: [1, 2, 3, 4].map(failed), artifacts: [{ id: 9, name: 'report' }] }],
    decisions: [{ name: 'decision/deps-risk', output: { title: '判定', summary: 'z'.repeat(5000) } }],
  });
  assert.ok(body.length < 60_000);
  assert.ok(body.trimEnd().endsWith('</details>'));
  assert.match(body, /保存されたレポート/);
});

test('buildReport は失敗 job が多くてもログの合計を予算内に収め、後続の節を残す', () => {
  const failed = (id) => job({ id, name: `job${id}`, conclusion: 'failure', logTail: 'x'.repeat(6000) });
  const body = buildReport({
    headSha: SHA,
    runs: [{ run: { id: 10, path: CI, html_url: 'u' }, jobs: Array.from({ length: 20 }, (_, i) => failed(i + 1)), artifacts: [{ id: 9, name: 'report' }] }],
    decisions: [{ name: 'decision/deps-risk', output: { title: '判定', summary: 'z'.repeat(3000) } }],
  });
  assert.ok(body.length < 60_000);
  assert.ok(body.trimEnd().endsWith('</details>'));
  assert.match(body, /保存されたレポート/);
  assert.match(body, /decision\/deps-risk/);
});

test('buildReport は見出しや step 名を含めて上限を超えるとき、ログや job ごとの節を省いてでも後続の節を残す', () => {
  const failed = (id) =>
    job({
      id,
      name: `job${id}`.padEnd(200, 'n'),
      conclusion: 'failure',
      steps: [{ name: 's'.repeat(300), conclusion: 'failure' }],
      logTail: 'x'.repeat(6000),
    });
  const build = (count) => buildReport({
    headSha: SHA,
    runs: [{ run: { id: 10, path: CI, html_url: 'u' }, jobs: Array.from({ length: count }, (_, i) => failed(i + 1)), artifacts: [{ id: 9, name: 'report' }] }],
    decisions: [{ name: 'decision/deps-risk', output: { title: '判定', summary: 'z'.repeat(3000) } }],
  });
  for (const [count, omitted] of [[60, /ログを省きました|…x/], [120, /job ごとの詳細を省きました/]]) {
    const body = build(count);
    assert.ok(body.length <= 60_000, `${count}: ${body.length}`);
    assert.ok(body.trimEnd().endsWith('</details>'));
    assert.match(body, /保存されたレポート/);
    assert.match(body, /decision\/deps-risk/);
    assert.match(body, omitted);
  }
});

test('buildReport は成否の表、失敗ログ、artifact、Decisions の判定を載せる', () => {
  const body = buildReport({
    headSha: SHA,
    runs: [
      {
        run: { id: 10, path: CI, html_url: 'https://github.com/o/r/actions/runs/10' },
        jobs: [
          job({}),
          job({
            id: 2,
            name: 'browser',
            conclusion: 'failure',
            steps: [{ name: 'pnpm test:vrt', conclusion: 'failure' }],
            logTail: 'diff ``` here',
          }),
          job({ id: 3, name: 'deploy', status: 'in_progress', conclusion: null }),
        ],
        artifacts: [{ id: 99, name: 'browser-test-report' }],
      },
    ],
    decisions: [{ name: 'decision/deps-risk', output: { title: 'リスク | 低', summary: '詳細' } }],
  });

  assert.ok(body.startsWith(MARKER));
  assert.match(body, /`51bf6a6`/);
  assert.match(body, /\| CI \| \[check\]\(.+\) \| ✅ 成功 \|/);
  assert.match(body, /\| CI \| \[deploy\]\(.+\) \| ⏳ 実行中 \|/);
  assert.match(body, /失敗した step: `pnpm test:vrt`/);
  assert.match(body, /````text\ndiff ``` here\n````/);
  assert.match(body, /\[browser-test-report\]\(https:\/\/github.com\/o\/r\/actions\/runs\/10\/artifacts\/99\)/);
  assert.match(body, /#### decision\/deps-risk: リスク \\\| 低/);
});

test('buildReport は成功だけのとき失敗の節も artifact も出さない', () => {
  const body = buildReport({
    headSha: SHA,
    runs: [{ run: { id: 10, path: CI, html_url: 'u' }, jobs: [job({})], artifacts: [{ id: 1, name: 'x' }] }],
    decisions: [],
  });
  assert.doesNotMatch(body, /❌|保存されたレポート|Decisions/);
});

function prHandlers({ headSha = SHA, comments = [] } = {}) {
  return [
    ['GET', '/pulls/7', () => [200, { number: 7, state: 'open', head: { sha: headSha } }]],
    ['GET', '/actions/runs?head_sha=', () => [200, { workflow_runs: [{ id: 10, path: CI, event: 'pull_request', html_url: 'u' }] }]],
    ['GET', '/actions/runs/10/jobs', () => [200, { jobs: [job({ conclusion: 'failure' }), job({ id: 5, conclusion: 'skipped' })] }]],
    ['GET', '/actions/jobs/1/logs', () => [200, 'boom\n##[error]Process completed with exit code 1.']],
    ['GET', '/actions/runs/10/artifacts', () => [200, { artifacts: [] }]],
    ['GET', '/check-runs', () => [200, { check_runs: [] }]],
    ['GET', '/issues/7/comments', () => [200, comments]],
    ['PATCH', '/issues/comments/', () => [200, {}]],
    ['POST', '/issues/7/comments', () => [201, { id: 50 }]],
  ];
}

const env = (event) => ({ GITHUB_EVENT_PATH: eventFile(event), GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/r' });
const trigger = (overrides = {}) => ({ workflow_run: { event: 'pull_request', head_sha: SHA, pull_requests: [{ number: 7 }], ...overrides } });

test('run は既存コメントが無ければ新規に投稿する', async () => {
  const { fetchImpl, calls } = mockFetch(prHandlers());
  await run({ env: env(trigger()), fetchImpl, log: () => {} });
  const post = calls.find((call) => call.method === 'POST');
  assert.ok(post.body.body.startsWith(MARKER));
  assert.match(post.body.body, /boom/);
  assert.ok(!calls.some((call) => call.url.includes('/jobs/5/')));
});

test('run は bot の既存コメントを上書きし、他人のコメントには触れない', async () => {
  const comments = [
    { id: 30, user: { login: 'someone' }, body: `${MARKER} 引用` },
    { id: 31, user: { login: 'github-actions[bot]' }, body: `${MARKER}\n古い結果` },
  ];
  const { fetchImpl, calls } = mockFetch(prHandlers({ comments }));
  await run({ env: env(trigger()), fetchImpl, log: () => {} });
  const patch = calls.find((call) => call.method === 'PATCH');
  assert.match(patch.url, /\/issues\/comments\/31$/);
  assert.ok(!calls.some((call) => call.method === 'POST'));
});

test('run は pull_requests が空なら commit から PR を引く', async () => {
  const handlers = [['GET', `/commits/${SHA}/pulls`, () => [200, [{ number: 7, state: 'open' }]]], ...prHandlers()];
  const { fetchImpl, calls } = mockFetch(handlers);
  await run({ env: env(trigger({ pull_requests: [] })), fetchImpl, log: () => {} });
  assert.ok(calls.some((call) => call.method === 'POST'));
});

test('run は PR の head が進んでいれば報告しない', async () => {
  const { fetchImpl, calls } = mockFetch(prHandlers({ headSha: 'newer' }));
  assert.equal(await run({ env: env(trigger()), fetchImpl, log: () => {} }), null);
  assert.equal(calls.length, 1);
});

test('run は push 由来の run では API を呼ばない', async () => {
  const { fetchImpl, calls } = mockFetch([]);
  assert.equal(await run({ env: env(trigger({ event: 'push' })), fetchImpl, log: () => {} }), null);
  assert.equal(calls.length, 0);
});

test('run は deps-risk 後段の run なら run-name の head SHA から PR を引いて報告する', async () => {
  const handlers = [['GET', `/commits/${SHA}/pulls`, () => [200, [{ number: 7, state: 'open' }]]], ...prHandlers()];
  const { fetchImpl, calls } = mockFetch(handlers);
  const depsRisk = { event: 'workflow_run', path: '.github/workflows/decisions-deps-risk.yml', head_sha: 'f'.repeat(40), display_title: `decision/deps-risk ${SHA}`, pull_requests: [] };
  await run({ env: env({ workflow_run: depsRisk }), fetchImpl, log: () => {} });
  assert.ok(calls.some((call) => call.url.includes(`/commits/${SHA}/check-runs`)));
  assert.ok(calls.some((call) => call.method === 'POST'));
});

test('run は deps-risk 後段以外の workflow_run や run-name が形式外の run では API を呼ばない', async () => {
  const base = { event: 'workflow_run', path: '.github/workflows/decisions-deps-risk.yml', head_sha: SHA, display_title: `decision/deps-risk ${SHA}` };
  for (const workflowRun of [{ ...base, path: '.github/workflows/other.yml' }, { ...base, display_title: 'decision/deps-risk main' }]) {
    const { fetchImpl, calls } = mockFetch([]);
    assert.equal(await run({ env: env({ workflow_run: workflowRun }), fetchImpl, log: () => {} }), null);
    assert.equal(calls.length, 0);
  }
});

test('run はログを取得できなくても job のリンクを載せて投稿する', async () => {
  const handlers = prHandlers().map((handler) => (handler[1] === '/actions/jobs/1/logs' ? ['GET', handler[1], () => [410, 'gone']] : handler));
  const { fetchImpl, calls } = mockFetch(handlers);
  await run({ env: env(trigger()), fetchImpl, log: () => {} });
  assert.match(calls.find((call) => call.method === 'POST').body.body, /ログを取得できませんでした/);
});
