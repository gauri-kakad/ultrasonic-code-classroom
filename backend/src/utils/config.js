// Optional tuning values. Every one has a safe default, so existing deployments
// keep working without adding new environment variables.
const num = (name, def, min, max) => {
  const v = Number(process.env[name]);
  if (!Number.isFinite(v)) return def;
  return Math.min(max, Math.max(min, v));
};

module.exports = {
  get roundSeconds()        { return num('ROUND_SECONDS', 120, 45, 600); },
  get roundOverlapSeconds() { return 15; },
  get graceMs()             { return 20000; },
  get sessionMaxMinutes()   { return num('SESSION_MAX_MINUTES', 60, 5, 240); },
  get syncWindowHours()     { return num('OFFLINE_SYNC_WINDOW_HOURS', 24, 1, 168); },
  get freqToleranceHz()     { return num('FREQ_TOLERANCE_HZ', 75, 20, 400); },
  get maxAnswerAttempts()   { return num('MAX_ANSWER_ATTEMPTS', 2, 1, 5); },
  get maxSignalAttempts()   { return num('MAX_SIGNAL_ATTEMPTS', 6, 1, 20); },
  get jwtSecret()           { return process.env.JWT_SECRET || 'secret'; },
};
