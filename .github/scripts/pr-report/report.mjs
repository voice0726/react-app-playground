// 使い方: node report.mjs（workflow_run イベントで実行する）
// PR の head コミットで動いた CI と Decisions の最新 run をまとめ、PR のコメント 1 件を上書きする。
// PR 側のコードは実行しない。API で読んだ結果を本文に載せるだけにする。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const MARKER = '<!-- pr-report -->';
const GITHUB_API = 'https://api.github.com';
const GITHUB_TIMEOUT_MS = 30_000;
const BOT_LOGIN = 'github-actions[bot]';
const WORKFLOWS = new Map([
  ['.github/workflows/ci.yml', 'CI'],
  ['.github/workflows/decisions.yml', 'Decisions'],
]);
const PR_EVENTS = new Set(['pull_request', 'pull_request_target', 'pull_request_review']);
// decision/deps-risk の後段は既定ブランチの head で動くため、判定した PR の head SHA を run-name から受け取る
const DEPS_RISK_WORKFLOW = '.github/workflows/decisions-deps-risk.yml';
const DEPS_RISK_TITLE = /^decision\/deps-risk ([0-9a-f]{40})$/;
const LOG_LINES = 40;
// 失敗 job がいくつ重なっても、表・artifact・Decisions の判定を本文の上限内に残すための予算
const LOG_LINE_CHARS = 500;
const LOG_CHARS = 6000;
const LOG_TOTAL_CHARS = 30_000;
const SUMMARY_LIMIT = 3000;
// コメント本文の上限は 65536 文字
const BODY_LIMIT = 60_000;

const STATUS_LABELS = {
  success: '✅ 成功',
  failure: '❌ 失敗',
  cancelled: '⏹️ 中止',
  timed_out: '⌛ タイムアウト',
  neutral: '➖ neutral',
  action_required: '⚠️ 要対応',
};

export function githubClient({ token, repository, fetchImpl = fetch }) {
  async function request(method, path, { body, raw = false } = {}) {
    const response = await fetchImpl(`${GITHUB_API}/repos/${repository}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`GitHub API ${method} ${path} が ${response.status} を返しました: ${truncate(text, 500)}`);
    if (raw) return text;
    return text ? JSON.parse(text) : null;
  }

  return {
    get: (path) => request('GET', path),
    getText: (path) => request('GET', path, { raw: true }),
    post: (path, body) => request('POST', path, { body }),
    patch: (path, body) => request('PATCH', path, { body }),
  };
}

function truncate(text, limit) {
  return text.length <= limit ? text : `${text.slice(0, limit)}…`;
}

export function statusLabel({ status, conclusion }) {
  if (status !== 'completed') return '⏳ 実行中';
  return STATUS_LABELS[conclusion] ?? conclusion;
}

// 同じ workflow・同じ event の run は最新の 1 件だけを使う。
// concurrency で中止された run は、後から起動した run より ID が大きいことがあるので、中止以外の run を優先する
export function latestRuns(runs) {
  const latest = new Map();
  const kept = (run) => run.conclusion !== 'cancelled';
  const newer = (a, b) => (kept(a) === kept(b) ? a.id > b.id : kept(a));
  for (const run of runs) {
    if (!WORKFLOWS.has(run.path) || !PR_EVENTS.has(run.event)) continue;
    const key = `${run.path}|${run.event}`;
    if (!latest.has(key) || newer(run, latest.get(key))) latest.set(key, run);
  }
  const order = [...WORKFLOWS.keys()];
  return [...latest.values()].sort((a, b) => order.indexOf(a.path) - order.indexOf(b.path) || a.id - b.id);
}

// Decisions の判定内容は job ではなく、判定スクリプトが作る check run の output に入る
export function latestDecisions(checkRuns) {
  const latest = new Map();
  for (const check of checkRuns) {
    if (!check.name.startsWith('decision/') || !check.output?.title) continue;
    if (!latest.has(check.name) || latest.get(check.name).id < check.id) latest.set(check.name, check);
  }
  return [...latest.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function extractLogTail(text, limit = LOG_LINES) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/, '').replace(/\x1b\[[0-9;]*m/g, ''))
    .filter((line) => !line.startsWith('##[endgroup]'))
    .map((line) => line.replace(/^##\[(group|error|warning|notice)\]/, (_, kind) => (kind === 'group' ? '' : `${kind}: `)));
  // 失敗した step の出力は最後の ##[error] で終わる。その後ろは後片付けの step なので切り捨てる
  let end = lines.findLastIndex((line) => line.startsWith('error: '));
  if (end === -1) end = lines.findLastIndex((line) => line.trim() !== '');
  const tail = lines
    .slice(Math.max(0, end - limit + 1), end + 1)
    .map((line) => truncate(line, LOG_LINE_CHARS))
    .join('\n');
  return keepEnd(tail, LOG_CHARS);
}

function keepEnd(text, limit) {
  return text.length <= limit ? text : `…${text.slice(-limit)}`;
}

function fenced(text) {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}text\n${text}\n${fence}`;
}

function cell(text) {
  return text.replaceAll('|', '\\|').replaceAll('\n', ' ');
}

// 本文が上限に収まるまでログの予算を半分にして組み立て直す。予算が尽きたらログを省き、
// それでも収まらなければ失敗 job ごとの節を省いて、表・artifact・Decisions の判定を残す
export function buildReport({ headSha, runs, decisions }) {
  const failedCount = runs.flatMap(({ jobs }) => jobs).filter((job) => job.conclusion === 'failure').length;
  let logBudget = Math.floor(LOG_TOTAL_CHARS / Math.max(1, failedCount));
  let body = renderReport({ headSha, runs, decisions, logBudget });
  while (body.length > BODY_LIMIT && logBudget !== null) {
    if (logBudget === 0) logBudget = null;
    else logBudget = logBudget < 200 ? 0 : Math.floor(logBudget / 2);
    body = renderReport({ headSha, runs, decisions, logBudget });
  }
  return body.length <= BODY_LIMIT ? body : `${body.slice(0, BODY_LIMIT - 1)}…`;
}

function renderReport({ headSha, runs, decisions, logBudget }) {
  const lines = [MARKER, '### CI の結果', '', `対象コミット: \`${headSha.slice(0, 7)}\`。push のたびにこのコメントを上書きします。`, ''];

  const rows = runs.flatMap(({ run, jobs }) => jobs.map((job) => ({ run, job })));
  if (rows.length === 0) {
    lines.push('このコミットで動いた job はまだありません。');
  } else {
    lines.push('| workflow | job | 結果 |', '| --- | --- | --- |');
    for (const { run, job } of rows) {
      lines.push(`| ${WORKFLOWS.get(run.path)} | [${cell(job.name)}](${job.html_url}) | ${statusLabel(job)} |`);
    }
  }

  if (logBudget === null) {
    lines.push('', '失敗した job が多く本文に収まらないため、job ごとの詳細を省きました。表のリンクから各 job のログを開いてください。');
  }

  for (const { run, jobs, artifacts } of runs) {
    for (const job of logBudget === null ? [] : jobs.filter((item) => item.conclusion === 'failure')) {
      const steps = (job.steps ?? []).filter((step) => step.conclusion === 'failure').map((step) => `\`${step.name}\``);
      lines.push('', `#### ❌ ${WORKFLOWS.get(run.path)} / ${job.name}`, '');
      if (steps.length > 0) lines.push(`失敗した step: ${steps.join('、')}`, '');
      if (job.logTail === null) {
        lines.push(`ログを取得できませんでした。[job のログ](${job.html_url})を開いてください。`);
      } else if (logBudget === 0) {
        lines.push(`失敗した job が多く本文に収まらないため、ログを省きました。[job のログ](${job.html_url})を開いてください。`);
      } else {
        lines.push('<details open><summary>ログ末尾</summary>', '', fenced(keepEnd(job.logTail, logBudget)), '', '</details>');
      }
    }
    if (artifacts.length > 0 && jobs.some((job) => job.conclusion === 'failure')) {
      const links = artifacts.map((item) => `[${item.name}](${run.html_url}/artifacts/${item.id})`);
      lines.push('', `保存されたレポート: ${links.join('、')}`);
    }
  }

  if (decisions.length > 0) {
    lines.push('', '### Decisions の判定');
    for (const check of decisions) {
      lines.push(
        '',
        `#### ${check.name}: ${cell(check.output.title)}`,
        '',
        '<details><summary>判定の詳細</summary>',
        '',
        truncate(check.output.summary ?? '', SUMMARY_LIMIT),
        '',
        '</details>',
      );
    }
  }

  return lines.join('\n');
}

export async function findPullRequest(github, trigger) {
  let number = trigger.pull_requests?.[0]?.number;
  if (!number) {
    const pulls = await github.get(`/commits/${trigger.head_sha}/pulls`);
    number = pulls.find((pull) => pull.state === 'open')?.number;
  }
  if (!number) return null;
  const pull = await github.get(`/pulls/${number}`);
  // 後続の push があれば、その run の完了時に新しい head で報告し直す
  if (pull.state !== 'open' || pull.head.sha !== trigger.head_sha) return null;
  return pull;
}

export async function collectRuns(github, headSha) {
  const { workflow_runs: allRuns } = await github.get(`/actions/runs?head_sha=${headSha}&per_page=100`);
  const results = [];
  for (const run of latestRuns(allRuns)) {
    const { jobs: allJobs } = await github.get(`/actions/runs/${run.id}/jobs?per_page=100`);
    const jobs = allJobs.filter((job) => job.conclusion !== 'skipped');
    if (jobs.length === 0) continue;
    for (const job of jobs.filter((item) => item.conclusion === 'failure')) {
      try {
        job.logTail = extractLogTail(await github.getText(`/actions/jobs/${job.id}/logs`));
      } catch {
        job.logTail = null;
      }
    }
    const artifacts = jobs.some((job) => job.conclusion === 'failure')
      ? (await github.get(`/actions/runs/${run.id}/artifacts?per_page=100`)).artifacts
      : [];
    results.push({ run, jobs, artifacts });
  }
  return results;
}

async function upsertComment(github, number, body) {
  for (let page = 1; page <= 20; page += 1) {
    const comments = await github.get(`/issues/${number}/comments?per_page=100&page=${page}`);
    const existing = comments.find((comment) => comment.user?.login === BOT_LOGIN && comment.body?.startsWith(MARKER));
    if (existing) {
      if (existing.body !== body) await github.patch(`/issues/comments/${existing.id}`, { body });
      return existing.id;
    }
    if (comments.length < 100) break;
  }
  return (await github.post(`/issues/${number}/comments`, { body })).id;
}

export function reportTarget(run) {
  if (PR_EVENTS.has(run.event)) return run;
  if (run.event === 'workflow_run' && run.path === DEPS_RISK_WORKFLOW) {
    const headSha = DEPS_RISK_TITLE.exec(run.display_title ?? '')?.[1];
    if (headSha) return { head_sha: headSha, pull_requests: [] };
  }
  return null;
}

export async function run({ env, fetchImpl = fetch, log = console.log }) {
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const trigger = reportTarget(event.workflow_run);
  if (!trigger) {
    log(`PR 由来の run ではないため報告しません（event: ${event.workflow_run.event}）`);
    return null;
  }
  const github = githubClient({ token: env.GITHUB_TOKEN, repository: env.GITHUB_REPOSITORY, fetchImpl });
  const pull = await findPullRequest(github, trigger);
  if (!pull) {
    log('この run の head を指す open な PR が無いため報告しません');
    return null;
  }

  const runs = await collectRuns(github, trigger.head_sha);
  const { check_runs: checkRuns } = await github.get(`/commits/${trigger.head_sha}/check-runs?per_page=100`);
  const body = buildReport({ headSha: trigger.head_sha, runs, decisions: latestDecisions(checkRuns) });

  if (env.PR_REPORT_DRY_RUN) {
    log(body);
    return body;
  }
  await upsertComment(github, pull.number, body);
  log(`#${pull.number} のコメントを更新しました`);
  return body;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await run({ env: process.env });
}
