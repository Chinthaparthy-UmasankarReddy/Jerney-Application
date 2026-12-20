const pino = require('pino');
const pinoHttp = require('pino-http');
const client = require('prom-client');

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  base: { service: 'jerney-backend', env: process.env.NODE_ENV || 'production' },
  timestamp: pino.stdTimeFunctions.isoTime,
});

const httpLogger = pinoHttp({
  logger,
  autoLogging: { ignore: (req) => req.url === '/metrics' || req.url === '/api/health' },
  customProps: (req) => ({ requestId: req.headers['x-request-id'] || req.id }),
});

const register = new client.Registry();
client.collectDefaultMetrics({ register, prefix: 'jerney_node_' });

const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.025, 0.05, 0.1, 0.3, 0.5, 1, 2.5, 5],
  registers: [register],
});

const httpRequests = new client.Counter({
  name: 'http_requests_total',
  help: 'Total HTTP requests',
  labelNames: ['method', 'route', 'status_code'],
  registers: [register],
});

function metricsMiddleware(req, res, next) {
  if (req.path === '/metrics' || req.path === '/api/health') return next();
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const durationSec = Number(process.hrtime.bigint() - start) / 1e9;
    const route = req.baseUrl ? `${req.baseUrl}${req.route?.path || ''}` : req.path;
    const labels = { method: req.method, route, status_code: String(res.statusCode) };
    httpDuration.observe(labels, durationSec);
    httpRequests.inc(labels);
  });
  next();
}

async function metricsHandler(_req, res) {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
}

module.exports = { logger, httpLogger, metricsMiddleware, metricsHandler };