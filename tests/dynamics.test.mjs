import test from 'node:test';
import assert from 'node:assert/strict';
import { fitTransition, makeTrajectory, predict } from '../scripts/run-dynamics-experiment.mjs';

test('synthetic trajectories reproduce exactly for a fixed seed', () => {
  assert.deepEqual(makeTrajectory(42), makeTrajectory(42));
  assert.notDeepEqual(makeTrajectory(42), makeTrajectory(43));
});

test('fitted transition uses actions to predict held-out synthetic transitions', () => {
  const train = Array.from({ length: 12 }, (_, i) => makeTrajectory(3100 + i));
  const testTrajectory = makeTrajectory(9200);
  const model = fitTransition(train);
  let squared = 0;
  let count = 0;
  for (let t = 0; t < testTrajectory.actions.length; t += 1) {
    const prediction = predict(model, testTrajectory.states[t], testTrajectory.actions[t]);
    for (let i = 0; i < prediction.length; i += 1) {
      squared += (prediction[i] - testTrajectory.states[t + 1][i]) ** 2;
      count += 1;
    }
  }
  assert.ok(Math.sqrt(squared / count) < 1e-4);
});
