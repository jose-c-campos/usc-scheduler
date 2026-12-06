// The login-token secret (server/lib/jwtSecret.js; claude/SPRINT_HANDOFF.md §8.4 item 2.2).
// In production the API refuses to start without a real JWT_SECRET; anywhere else the
// development fallback is fine. No database: requiring a routes file builds its pg pool,
// which only connects on a query.
const { jwtSecret, DEV_JWT_SECRET } = require('../lib/jwtSecret');

describe('jwtSecret', () => {
  it('returns the secret that is set, in production and elsewhere', () => {
    expect(jwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'a-real-secret' })).toBe('a-real-secret');
    expect(jwtSecret({ NODE_ENV: 'development', JWT_SECRET: 'a-real-secret' })).toBe('a-real-secret');
  });

  it.each([
    ['missing', {}],
    ['empty (docker compose passes an unset ${JWT_SECRET} as "")', { JWT_SECRET: '' }],
    ['only spaces', { JWT_SECRET: '   ' }],
    ['the public development default', { JWT_SECRET: DEV_JWT_SECRET }],
  ])('refuses to start in production when the secret is %s', (_label, env) => {
    expect(() => jwtSecret({ NODE_ENV: 'production', ...env })).toThrow(/JWT_SECRET/);
  });

  it.each([['development'], ['test'], [undefined]])(
    'falls back to the development secret when NODE_ENV is %s',
    (nodeEnv) => {
      expect(jwtSecret({ NODE_ENV: nodeEnv })).toBe(DEV_JWT_SECRET);
      expect(jwtSecret({ NODE_ENV: nodeEnv, JWT_SECRET: '' })).toBe(DEV_JWT_SECRET);
    },
  );
});

// Both files that sign or check tokens read the secret when they load, so in production
// without one `node server.js` stops before it listens.
describe('the routes that use the secret', () => {
  const saved = {};
  beforeEach(() => {
    for (const key of ['NODE_ENV', 'JWT_SECRET']) saved[key] = process.env[key];
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it.each([['../routes/auth'], ['../routes/schedules']])(
    '%s refuses to load in production without a secret',
    (modulePath) => {
      process.env.NODE_ENV = 'production';
      delete process.env.JWT_SECRET;
      jest.isolateModules(() => {
        expect(() => require(modulePath)).toThrow(/JWT_SECRET/);
      });
    },
  );

  it.each([['../routes/auth'], ['../routes/schedules']])(
    '%s loads in production with a real secret',
    (modulePath) => {
      process.env.NODE_ENV = 'production';
      process.env.JWT_SECRET = 'a-real-secret';
      jest.isolateModules(() => {
        expect(() => require(modulePath)).not.toThrow();
      });
    },
  );
});
