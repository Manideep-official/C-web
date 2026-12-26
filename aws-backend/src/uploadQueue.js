const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Queue, Worker, QueueEvents } = require('bullmq');
const b2 = require('./b2');
const { createQueueConnection, isRedisConfigured } = require('./redis');

const UPLOAD_QUEUE_NAME = 'cweb-uploads';
const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';
const DEFAULT_CONCURRENCY = Number(process.env.WORKER_UPLOAD_CONCURRENCY) || 2;
const DEFAULT_WAIT_TIMEOUT_MS = Number(process.env.UPLOAD_QUEUE_WAIT_MS) || 120000;

let uploadQueue = null;
let uploadQueueEvents = null;
let queueConn = null;
let eventsConn = null;
let workerInstance = null;
let workerConn = null;

async function safeUnlink(filePath) {
    if (!filePath) return;
    try {
        await fs.promises.unlink(filePath);
    } catch (err) {
        if (err && err.code !== 'ENOENT') {
            console.warn('  ⚠️ Could not remove temp upload file:', filePath, err.message);
        }
    }
}

async function processUploadToStorage({
    tempFilePath,
    originalName,
    contentType,
    sizeBytes,
    ownerRole,
    category,
    userFolder,
    userId
}) {
    if (!tempFilePath || !fs.existsSync(tempFilePath)) {
        const err = new Error('Temporary upload file not found.');
        err.statusCode = 400;
        throw err;
    }

    const { ext } = b2.validateUploadMeta(contentType, sizeBytes, originalName);

    if (b2.isB2Configured()) {
        const uploaded = await b2.uploadFilePathToB2({
            ownerRole,
            category: category || 'general',
            userFolder,
            userId,
            filePath: tempFilePath,
            contentType,
            sizeBytes,
            originalName
        });
        return uploaded;
    }

    // Local disk fallback when Backblaze B2 is not configured
    const filename = `${Date.now()}-${crypto.randomUUID()}${ext}`;
    const destDir = path.resolve(UPLOAD_DIR);
    await fs.promises.mkdir(destDir, { recursive: true });
    const destPath = path.join(destDir, filename);
    try {
        await fs.promises.rename(tempFilePath, destPath);
    } catch (renameErr) {
        if (renameErr.code === 'EXDEV') {
            await fs.promises.copyFile(tempFilePath, destPath);
        } else {
            throw renameErr;
        }
    }
    return {
        url: `/uploads/${filename}`,
        id: filename,
        size: sizeBytes
    };
}

function getQueueHandles() {
    if (!isRedisConfigured() || !process.env.REDIS_URL) return null;
    if (!uploadQueue) {
        queueConn = createQueueConnection();
        eventsConn = createQueueConnection();
        uploadQueue = new Queue(UPLOAD_QUEUE_NAME, {
            connection: queueConn,
            defaultJobOptions: {
                attempts: 3,
                backoff: { type: 'exponential', delay: 1500 },
                removeOnComplete: { age: 300, count: 200 },
                removeOnFail: { age: 3600, count: 100 }
            }
        });
        uploadQueueEvents = new QueueEvents(UPLOAD_QUEUE_NAME, { connection: eventsConn });
        uploadQueueEvents.on('error', (err) => {
            if (!process.env.SUPPRESS_REDIS_LOGS) {
                console.warn('  ⚠️ BullMQ QueueEvents error:', err.message);
            }
        });
    }
    return { queue: uploadQueue, queueEvents: uploadQueueEvents };
}

async function enqueueUploadJob(payload, { timeoutMs = DEFAULT_WAIT_TIMEOUT_MS } = {}) {
    const handles = getQueueHandles();
    if (!handles) {
        throw new Error('BullMQ upload queue is not configured.');
    }
    const { queue, queueEvents } = handles;
    await queueEvents.waitUntilReady();

    const job = await queue.add('process-upload', payload);
    const result = await job.waitUntilFinished(queueEvents, timeoutMs);
    return result;
}

function startUploadWorker({ concurrency = DEFAULT_CONCURRENCY } = {}) {
    if (workerInstance) return workerInstance;
    workerConn = createQueueConnection();
    if (!workerConn) {
        throw new Error('REDIS_URL is required to start the BullMQ upload worker.');
    }

    workerInstance = new Worker(
        UPLOAD_QUEUE_NAME,
        async (job) => {
            try {
                const result = await processUploadToStorage(job.data);
                await safeUnlink(job.data.tempFilePath);
                return result;
            } catch (err) {
                const maxAttempts = job.opts?.attempts || 1;
                const currentAttempt = (job.attemptsMade || 0) + 1;
                // Only clean up temp file on final failed attempt so retries can still read it
                if (currentAttempt >= maxAttempts) {
                    await safeUnlink(job.data.tempFilePath);
                }
                throw err;
            }
        },
        {
            connection: workerConn,
            concurrency: Math.max(1, Number(concurrency) || DEFAULT_CONCURRENCY)
        }
    );

    workerInstance.on('completed', (job) => {
        console.log(`  ✅ [Worker] Upload job ${job.id} completed (${job.data?.category || 'general'})`);
    });
    workerInstance.on('failed', (job, err) => {
        console.warn(`  ⚠️ [Worker] Upload job ${job?.id} failed:`, err?.message || err);
    });
    workerInstance.on('error', (err) => {
        console.warn('  ⚠️ [Worker] BullMQ error:', err?.message || err);
    });

    return workerInstance;
}

async function sweepStaleTempFiles(tmpDir, maxAgeMs = 60 * 60 * 1000) {
    let removed = 0;
    try {
        const entries = await fs.promises.readdir(tmpDir);
        const now = Date.now();
        for (const name of entries) {
            const fullPath = path.join(tmpDir, name);
            try {
                const stat = await fs.promises.stat(fullPath);
                if (stat.isFile() && now - stat.mtimeMs > maxAgeMs) {
                    await fs.promises.unlink(fullPath);
                    removed++;
                }
            } catch (_) {}
        }
    } catch (_) {}
    return removed;
}

async function closeUploadQueue() {
    if (workerInstance) {
        try { await workerInstance.close(); } catch (_) {}
        workerInstance = null;
    }
    if (workerConn) {
        try { await workerConn.quit(); } catch (_) { workerConn.disconnect(); }
        workerConn = null;
    }
    if (uploadQueueEvents) {
        try { await uploadQueueEvents.close(); } catch (_) {}
        uploadQueueEvents = null;
    }
    if (eventsConn) {
        try { await eventsConn.quit(); } catch (_) { eventsConn.disconnect(); }
        eventsConn = null;
    }
    if (uploadQueue) {
        try { await uploadQueue.close(); } catch (_) {}
        uploadQueue = null;
    }
    if (queueConn) {
        try { await queueConn.quit(); } catch (_) { queueConn.disconnect(); }
        queueConn = null;
    }
}

module.exports = {
    UPLOAD_QUEUE_NAME,
    safeUnlink,
    processUploadToStorage,
    enqueueUploadJob,
    startUploadWorker,
    sweepStaleTempFiles,
    closeUploadQueue
};
