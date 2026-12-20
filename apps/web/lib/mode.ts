/**
 * Two ways to run the same screens:
 *
 *  real  (VITE_BACKEND=real)  the UI talks to the Fastify API, PostgreSQL, Redis and the Python service over HTTP.
 *                             `pnpm dev:real` serves it and proxies /api to the API.
 *  demo  (default)            the backend runs inside the page with sample data, so the build is one static file.
 */
export const REAL = import.meta.env.VITE_BACKEND === 'real';
