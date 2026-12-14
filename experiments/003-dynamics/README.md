# 003 — Held-out action-conditioned transition

## Question and novelty

Experiment 001 established a hand-designed history state; 002 compared tracking time constants. This experiment tests one distinct claim: whether the explicit current state plus current action can predict subsequent state on unseen synthetic action sequences better than a state-only model, a model trained with shuffled actions, and persistence. `novelty_key`: `heldout-action-conditioned-transition-vs-state-only-and-shuffled-action-rollout`.

## Technical route and reproduction

The runner generates 16 training and 16 held-out trajectories. Each has 180 frames; target coordinates change every 15 frames and a voice-energy proxy changes every 10. State is `[x,y,vx,vy,ink_density]`; action is `[target_x,target_y,voice_energy_proxy]`. A least-squares linear transition is fit with a tiny ridge term. It is evaluated both one step ahead and in free rollouts using the held-out action stream. The three fitted comparisons are action-conditioned, zero-action/state-only, and training-action-shuffled. Persistence repeats the last observed state.

Run `npm test` and `npm run experiment:dynamics`. Raw generated trajectories, JSON report, metric trace, stdout log and TAP test output are retained in `results/`. The JSONL rows identify split and seed. `input_sha256` covers the exact raw JSONL bytes; `source_sha256` covers the runner and preregistered protocol.

## Preregistered experiment and thresholds

See [`protocol.json`](protocol.json). Before the run, the gates were fixed at action-conditioned one-step NRMSE ≤ 0.03, 30-step free-rollout NRMSE ≤ 0.12, and at least 50% relative H30 improvement against both state-only and action-shuffled. NRMSE divides each state dimension by `[2,2,2,2,1]`, then pools squared errors. Thresholds are exploratory engineering gates, not user efficacy measures.

## Results

The fixed held-out seeds passed all four gates. Action-conditioned one-step NRMSE was `1.75e-12` and H30 was `2.14e-11`; state-only H30 was `0.17561`, shuffled-action H30 `0.17541`, persistence H30 `0.23422`. Relative H30 improvement was effectively 100% against state-only and shuffled-action. These very low errors are expected because the simulator is linear and the fitted model class matches it; they do not establish generalization beyond this synthetic transition family.

An initial run exposed a threshold field-name mismatch in the gate code: the recorded numeric result was below the threshold but the boolean H30 gate read a missing key and became false. That run was not accepted as a result. The diagnostic is retained at [`results/attempts/threshold-key-mismatch/`](results/attempts/threshold-key-mismatch/); after correcting the key, tests and the experiment were rerun, and the final report records the corrected run.

## Interpretation, risks, next iteration

This validates an action-conditioned linear predictive baseline on held-out synthetic seeds only. State remains explicit and hand-designed, so this is neither a learned latent representation nor a general world model. No human, real sensor, camera, TouchDesigner, live MediaPipe, or AIGC generation was involved. The voice channel is only a synthetic energy proxy; it says nothing about breathing or mental state.

The clear next test is generalization to a different nonlinear dynamics family with disturbances, keeping the same held-out action protocol. If performance collapses there, diagnose feature/model-class mismatch and rollout drift before making a broader model claim.
