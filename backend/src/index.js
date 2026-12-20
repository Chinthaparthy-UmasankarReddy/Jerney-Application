require('dotenv').config();
const express = require('express');
const cors = require('cors');
const postRoutes = require('./routes/posts');
const commentRoutes = require('./routes/comments');
const db = require('./db');
const { logger, httpLogger, metricsMiddleware, metricsHandler } = require('./observability');

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(httpLogger);
app.use(metricsMiddleware);

// Liveness (no DB hit so ALB/kubelet probes never trigger DB cascades)
app.get('/api/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Readiness (checks PostgreSQL pool connectivity)
app.get('/api/ready', async (_req, res) => {
  try {
    await db.checkDB();
    res.status(200).json({ status: 'ready' });
  } catch (err) {
    logger.error({ err }, 'Readiness check failed');
    res.status(503).json({ status: 'not_ready' });
  }
});

// Prometheus scrape endpoint (keep internal via ServiceMonitor / NetworkPolicy)
app.get('/metrics', metricsHandler);

app.use('/api/posts', postRoutes);
app.use('/api/comments', commentRoutes);

let server;
async function start() {
  try {
    await db.initDB();
    server = app.listen(PORT, '0.0.0.0', () => {
      logger.info({ port: PORT }, 'Jerney backend started');
    });
  } catch (err) {
    logger.fatal({ err }, 'Failed to start server');
    process.exit(1);
  }
}

function shutdown(signal) {
  logger.warn({ signal }, 'Graceful shutdown initiated');
  if (!server) return process.exit(0);
  server.close(async () => {
    await db.pool.end().catch(() => {});
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

start();