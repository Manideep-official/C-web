// ============================================================
//  C-web BullMQ Background Worker — Rate-Controlled Upload Processor
// ============================================================
require('dotenv').config();

const fs = require('fs');
const path = require('path');
const {
    UPLOAD_QUEUE_NAME,
    startUploadWorker,
    sweepStaleTempFiles,
    closeUploadQueue
} = require('./src/uploadQueue');
const b2 = require('./src/b2');
const { closeRedis } = require('./src/redis');

const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || './uploads');
const UPLOAD_TMP_DIR = path.join(UPLOAD_DIR, 'tmp');
const CONCURRENCY = Math.max(1, Number(process.env.WORKER_UPLOAD_CONCURRENCY) || 2);

if (!process.env.REDIS_URL) {
    console.error('  ❌ REDIS_URL must be configured to run the BullMQ worker.');
    process.exit(1);
}

fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });
startUploadWorker({ concurrency: CONCURRENCY });

console.log(`
  ╔══════════════════════════════════════════════════╗
  ║          ⚙️  C-web BullMQ Upload Worker          ║
  ╠══════════════════════════════════════════════════╣
  ║  Queue       : ${UPLOAD_QUEUE_NAME.padEnd(33)}║
  ║  Concurrency : ${String(CONCURRENCY).padEnd(33)}║
  ║  Storage     : ${(b2.isB2Configured() ? 'Backblaze B2 (Stream)' : 'Local Disk Fallback').padEnd(33)}║
  ║  Temp Dir    : ${UPLOAD_TMP_DIR.slice(-33).padEnd(33)}║
  ╚══════════════════════════════════════════════════╝
`);

// Periodically clean orphaned temp files older than 1 hour
const sweepTimer = setInterval(async () => {
    const removed = await sweepStaleTempFiles(UPLOAD_TMP_DIR);
    if (removed > 0) {
        console.log(`  🧹 [Worker] Removed ${removed} stale temp upload file(s).`);
    }
}, 15 * 60 * 1000);
sweepTimer.unref();

const shutdown = async (signal) => {
    console.log(`\n  🛑 [Worker] ${signal} received. Closing BullMQ worker...`);
    clearInterval(sweepTimer);
    await closeUploadQueue();
    await closeRedis();
    process.exit(0);
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
