import { DEFAULT_LIMITS, DEFAULT_WEIGHTS, type SoftWeights, type SolverLimits } from './domain/types';

/** TDD 10.4 -- solver tuning comes from the environment, not from code. */
export function solverWeights(): SoftWeights {
  const raw = process.env.SOLVER_WEIGHTS_JSON;
  if (!raw) return DEFAULT_WEIGHTS;
  try {
    const parsed = JSON.parse(raw) as Partial<SoftWeights>;
    return { ...DEFAULT_WEIGHTS, ...parsed };
  } catch {
    console.warn(JSON.stringify({ event: 'config.invalid', key: 'SOLVER_WEIGHTS_JSON' }));
    return DEFAULT_WEIGHTS;
  }
}

export function solverLimits(): SolverLimits {
  const max = Number(process.env.SOLVER_MAX_BACKTRACKS);
  return {
    maxBacktracks: Number.isFinite(max) && max >= 0 ? max : DEFAULT_LIMITS.maxBacktracks,
    maxUnwind: DEFAULT_LIMITS.maxUnwind,
  };
}
