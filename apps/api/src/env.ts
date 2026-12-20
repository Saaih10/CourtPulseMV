const e = process.env;

export const env = {
  port: Number(e.PORT ?? 4000),
  databaseUrl: e.DATABASE_URL ?? 'postgres://courtpulse:courtpulse@127.0.0.1:54329/courtpulse',
  redisUrl: e.REDIS_URL ?? 'redis://127.0.0.1:6380',
  analyticsUrl: e.ANALYTICS_URL ?? 'http://localhost:8000',
  /** How long to wait for the Python analytics service before falling back to the rule-based ranking. */
  analyticsTimeoutMs: Number(e.ANALYTICS_TIMEOUT_MS ?? 800),
  jwtSecret: e.JWT_SECRET ?? 'dev-only-change-me-dev-only-change-me',
  qrSecret: e.QR_SECRET ?? 'dev-only-qr-secret-dev-only-qr-secret',
  resendKey: e.RESEND_API_KEY ?? '',
  mailFrom: e.MAIL_FROM ?? 'CourtPulse <onboarding@resend.dev>',
  /** Sample roles sign in with one click, no password. Turn off (0) for anything that is not a local demo. */
  demoOneClick: e.DEMO_ONE_CLICK !== '0',
  samplePassword: e.SAMPLE_PASSWORD ?? 'demo1234',
  cookieSecure: e.COOKIE_SECURE === '1',
  corsOrigin: e.CORS_ORIGIN ?? 'http://localhost:3000',
  isProd: e.NODE_ENV === 'production',
};

if (env.isProd && (env.jwtSecret.startsWith('dev-only') || env.qrSecret.startsWith('dev-only')) && e.ALLOW_DEV_SECRETS !== '1') {
  // eslint-disable-next-line no-console
  console.warn('WARNING: running with development secrets. Set JWT_SECRET and QR_SECRET before any real deployment.');
}
