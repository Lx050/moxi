import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const protocolPath = resolve(root, 'experiments/003-dynamics/protocol.json');
const resultsDir = resolve(root, 'experiments/003-dynamics/results');
const STATE_SCALE = [2, 2, 2, 2, 1];

function hash(text) { return createHash('sha256').update(text).digest('hex'); }
function mulberry32(seed) {
  return () => {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeTrajectory(seed, steps = 180) {
  const random = mulberry32(seed);
  const states = [[0, 0, 0, 0, 0.2]];
  const actions = [];
  let target = [0, 0];
  let voice = 0.2;
  for (let t = 0; t < steps; t += 1) {
    if (t % 15 === 0) target = [random() * 1.6 - 0.8, random() * 1.6 - 0.8];
    if (t % 10 === 0) voice = random();
    const action = [...target, voice];
    const [x, y, vx, vy, ink] = states.at(-1);
    const nextVx = 0.82 * vx + 0.18 * (target[0] - x);
    const nextVy = 0.82 * vy + 0.18 * (target[1] - y);
    const next = [x + nextVx, y + nextVy, nextVx, nextVy, 0.97 * ink + 0.03 * voice];
    actions.push(action);
    states.push(next);
  }
  return { seed, states, actions };
}

function solve(matrix, vector) {
  const a = matrix.map((row, i) => [...row, vector[i]]);
  const n = vector.length;
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    if (Math.abs(a[col][col]) < 1e-12) throw new Error(`singular normal equation at column ${col}`);
    const divisor = a[col][col];
    for (let j = col; j <= n; j += 1) a[col][j] /= divisor;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = a[row][col];
      for (let j = col; j <= n; j += 1) a[row][j] -= factor * a[col][j];
    }
  }
  return a.map(row => row[n]);
}

function feature(state, action) { return [1, ...state, ...action]; }

export function fitTransition(trajectories, { shuffleActions = false, seed = 1, useActions = true } = {}) {
  const rows = [];
  for (const trajectory of trajectories) {
    for (let t = 0; t < trajectory.actions.length; t += 1) {
      rows.push({ state: trajectory.states[t], next: trajectory.states[t + 1], action: trajectory.actions[t] });
    }
  }
  if (shuffleActions) {
    const random = mulberry32(seed);
    for (let i = rows.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [rows[i].action, rows[j].action] = [rows[j].action, rows[i].action];
    }
  }
  const dimensions = useActions ? 9 : 6;
  const gram = Array.from({ length: dimensions }, () => Array(dimensions).fill(0));
  const cross = Array.from({ length: 5 }, () => Array(dimensions).fill(0));
  for (const row of rows) {
    const x = feature(row.state, useActions ? row.action : [0, 0, 0]).slice(0, dimensions);
    for (let i = 0; i < dimensions; i += 1) {
      for (let j = 0; j < dimensions; j += 1) gram[i][j] += x[i] * x[j];
      for (let k = 0; k < 5; k += 1) cross[k][i] += x[i] * row.next[k];
    }
  }
  // Tiny ridge only stabilizes redundant state/action dimensions; it does not touch intercept.
  for (let i = 1; i < dimensions; i += 1) gram[i][i] += 1e-9;
  const coefficients = cross.map(target => solve(gram, target));
  return { useActions, coefficients };
}

export function predict(model, state, action) {
  const x = feature(state, model.useActions ? action : [0, 0, 0]).slice(0, model.coefficients[0].length);
  return model.coefficients.map(row => row.reduce((sum, value, index) => sum + value * x[index], 0));
}

function rmse(pairs) {
  let squared = 0;
  let count = 0;
  for (const [actual, estimate] of pairs) for (let i = 0; i < 5; i += 1) {
    squared += ((actual[i] - estimate[i]) / STATE_SCALE[i]) ** 2;
    count += 1;
  }
  return Math.sqrt(squared / count);
}

function evaluate(model, trajectories) {
  const oneStep = [];
  const free = Object.fromEntries([1, 5, 15, 30].map(h => [h, []]));
  const perTrajectory30 = [];
  for (const trajectory of trajectories) {
    for (let t = 0; t < trajectory.actions.length; t += 1) {
      oneStep.push([trajectory.states[t + 1], predict(model, trajectory.states[t], trajectory.actions[t])]);
    }
    const rolloutPairs = Object.fromEntries(Object.keys(free).map(h => [h, []]));
    const horizon30Errors = [];
    for (let start = 0; start + 30 < trajectory.states.length; start += 1) {
      let state = [...trajectory.states[start]];
      for (let h = 1; h <= 30; h += 1) {
        state = predict(model, state, trajectory.actions[start + h - 1]);
        if ([1, 5, 15, 30].includes(h)) rolloutPairs[h].push([trajectory.states[start + h], [...state]]);
        if (h === 30) horizon30Errors.push(...state.map((v, i) => ((trajectory.states[start + h][i] - v) / STATE_SCALE[i]) ** 2));
      }
    }
    for (const h of [1, 5, 15, 30]) free[h].push(...rolloutPairs[h]);
    perTrajectory30.push({ seed: trajectory.seed, nrmse: Math.sqrt(horizon30Errors.reduce((a, b) => a + b, 0) / horizon30Errors.length) });
  }
  return { one_step_normalized_rmse: rmse(oneStep), free_rollout_normalized_rmse: Object.fromEntries(Object.entries(free).map(([h, pairs]) => [h, rmse(pairs)])), per_trajectory_h30: perTrajectory30 };
}

async function main() {
  const protocolText = await readFile(protocolPath, 'utf8');
  const protocol = JSON.parse(protocolText);
  const train = Array.from({ length: 16 }, (_, i) => makeTrajectory(3100 + i, protocol.data.steps_per_trajectory));
  const test = Array.from({ length: 16 }, (_, i) => makeTrajectory(9100 + i, protocol.data.steps_per_trajectory));
  const sourcePaths = ['scripts/run-dynamics-experiment.mjs', 'experiments/003-dynamics/protocol.json'];
  const sourceSha256 = {};
  for (const path of sourcePaths) sourceSha256[path] = hash(await readFile(resolve(root, path)));
  const rawLines = [...train.map(t => ({ split: 'train', ...t })), ...test.map(t => ({ split: 'test', ...t }))].map(row => JSON.stringify(row)).join('\n') + '\n';
  const inputSha256 = hash(rawLines);
  await mkdir(resultsDir, { recursive: true });
  await writeFile(resolve(resultsDir, 'trajectories.jsonl'), rawLines);

  const models = {
    action_conditioned: fitTransition(train),
    state_only_zero_action: fitTransition(train, { useActions: false }),
    action_shuffled_within_training_split: fitTransition(train, { shuffleActions: true, seed: 3303 }),
  };
  const metrics = Object.fromEntries(Object.entries(models).map(([name, model]) => [name, evaluate(model, test)]));
  const persistence = test.flatMap(tr => tr.actions.map((_, t) => [tr.states[t + 1], tr.states[t]]));
  const persistenceFree = Object.fromEntries([1, 5, 15, 30].map(h => [h, []]));
  for (const trajectory of test) for (let start = 0; start + 30 < trajectory.states.length; start += 1) {
    for (const h of [1, 5, 15, 30]) persistenceFree[h].push([trajectory.states[start + h], trajectory.states[start]]);
  }
  metrics.persistence_previous_state = {
    one_step_normalized_rmse: rmse(persistence),
    free_rollout_normalized_rmse: Object.fromEntries(Object.entries(persistenceFree).map(([h, pairs]) => [h, rmse(pairs)])),
    per_trajectory_h30: null,
  };
  const full30 = metrics.action_conditioned.free_rollout_normalized_rmse['30'];
  const state30 = metrics.state_only_zero_action.free_rollout_normalized_rmse['30'];
  const shuffled30 = metrics.action_shuffled_within_training_split.free_rollout_normalized_rmse['30'];
  const relativeImprovement = baseline => 1 - full30 / baseline;
  const gates = {
    one_step: metrics.action_conditioned.one_step_normalized_rmse <= protocol.thresholds.action_conditioned_test_one_step_nrmse_max,
    h30: full30 <= protocol.thresholds.action_conditioned_test_h30_nrmse_max,
    beats_state_only_by_margin: relativeImprovement(state30) >= protocol.thresholds.action_conditioned_h30_relative_improvement_vs_state_only_min,
    beats_shuffled_by_margin: relativeImprovement(shuffled30) >= protocol.thresholds.action_conditioned_h30_relative_improvement_vs_shuffled_min,
  };
  const report = {
    experiment: protocol.id,
    executed_at: new Date().toISOString(),
    runtime: process.version,
    data_kind: protocol.data.kind,
    input_sha256: inputSha256,
    source_sha256: sourceSha256,
    split: { train_trajectories: train.length, test_trajectories: test.length, train_seeds: [3100, 3115], test_seeds: [9100, 9115], steps_per_trajectory: protocol.data.steps_per_trajectory },
    metrics,
    h30_relative_improvement: { vs_state_only: relativeImprovement(state30), vs_action_shuffled: relativeImprovement(shuffled30) },
    pre_registered_gates: gates,
    engineering_hypothesis: Object.values(gates).every(Boolean) ? 'passed' : 'failed',
    limitations: ['synthetic data only', 'linear dynamics intentionally match linear model class', 'no human, sensor, camera, TouchDesigner runtime, MediaPipe live inference, or AIGC generation', 'explicit state is not a learned latent representation', 'predictive baseline is not claimed as a general world model'],
    next_iteration: Object.values(gates).every(Boolean) ? 'Test generalization on a distinct nonlinear dynamics family before broader claims.' : 'Inspect action attribution versus compounding rollout error; retain this failure as baseline.',
  };
  await writeFile(resolve(resultsDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  const trace = Object.entries(metrics).map(([condition, result]) => JSON.stringify({ condition, one_step_normalized_rmse: result.one_step_normalized_rmse, free_rollout_normalized_rmse: result.free_rollout_normalized_rmse } )).join('\n') + '\n';
  await writeFile(resolve(resultsDir, 'trace.jsonl'), trace);
  console.log(JSON.stringify({ experiment: report.experiment, input_sha256: report.input_sha256, metrics: Object.fromEntries(Object.entries(metrics).map(([k, v]) => [k, { one_step: v.one_step_normalized_rmse, h30: v.free_rollout_normalized_rmse?.['30'] ?? null }])), gates, outcome: report.engineering_hypothesis }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
