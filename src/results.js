export const ACHIEVEMENTS = [
  { id: 'harbor', name: 'Port of call', goal: 'Reach the harbor.', earned: () => true },
  { id: 'perfect', name: 'Bolts', goal: 'Stick a perfect landing.', earned: (r) => r.perfects > 0 },
  { id: 'combo', name: 'Three deep', goal: 'Land a ×3 combo or better.', earned: (r) => r.maxCombo >= 3 },
  { id: 'clean', name: 'One take', goal: 'Finish without resetting to a checkpoint.', earned: (r) => !r.retries },
  { id: 'gold', name: 'Last express', goal: 'Finish Time Trial in under 74 seconds.', earned: (r) => r.mode === 'time' && r.time < 74 },
  { id: 'attack', name: 'After hours', goal: 'Bank 5,000 points in Trick Attack.', earned: (r) => r.mode === 'attack' && r.score >= 5000 },
];

/** Evaluate only completed rides. Best times and high scores have opposite ordering. */
export function evaluateRun(ride, previous, unlocked) {
  const attack = ride.mode === 'attack';
  const value = attack ? ride.score : ride.time;
  const record = previous == null || (attack ? value > previous : value < previous);
  const earned = ACHIEVEMENTS.filter((a) => !unlocked.includes(a.id) && a.earned(ride));
  return { record, best: record ? value : previous, earned };
}
