// The key that signs and checks login tokens (claude/SPRINT_HANDOFF.md §8.4 item 2.2).
//
// In production the API won't start without a real one. The old fallback,
// 'your_jwt_secret_key', is in this public repo: with it, anyone could sign a token
// as any student. docker-compose passes ${JWT_SECRET}, so a secret missing from the
// box's .env arrives as '' and used to fall through to that fallback silently. Now
// startup stops with an error, and the deploy's health check fails loudly.
//
// Anywhere else (a laptop, CI, the tests) the fallback is fine.
const DEV_JWT_SECRET = 'your_jwt_secret_key';

function jwtSecret(env = process.env) {
  const secret = (env.JWT_SECRET || '').trim() ? env.JWT_SECRET : '';
  if (env.NODE_ENV === 'production' && (!secret || secret === DEV_JWT_SECRET)) {
    throw new Error(
      'JWT_SECRET is missing, empty, or the public development default. In production ' +
      "the API won't start without a real secret: set JWT_SECRET in the server's .env."
    );
  }
  return secret || DEV_JWT_SECRET;
}

module.exports = { jwtSecret, DEV_JWT_SECRET };
