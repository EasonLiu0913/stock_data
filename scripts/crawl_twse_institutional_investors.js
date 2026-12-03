const fs = require('fs');
const path = require('path');

const API_URL = 'https://www.twse.com.tw/rwd/zh/fund/T86';
const OUTPUT_DIR = path.join(__dirname, '../data_twse_institutional_investors');
const RATE_LIMIT_STATUS_CODES = new Set([307, 429]);
const TRANSIENT_HTTP_STATUS_CODES = new Set([502, 503, 504]);
const DEFAULT_MIN_DELAY_MS = 3000;
const DEFAULT_MAX_DELAY_MS = 5000;
const DEFAULT_MISMATCH_COOLDOWN_MS = 90000;
const args = process.argv.slice(2);

function getArg(flag) {
    const idx = args.indexOf(flag);
    return (idx !== -1 && args[idx + 1]) ? args[idx + 1] : null;
}

function getPositionalDate() {
    const flagsWithValue = new Set(['--date']);
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (flagsWithValue.has(arg)) {
            i++;
            continue;
        }
        if (/^\d{8}$/.test(arg)) return arg;
    }
    return '';
}

function normalizeDateInput(value) {
    if (!value) return '';
    const normalized = String(value).replace(/[/-]/g, '');
    if (!/^\d{8}$/.test(normalized)) {
        throw new Error(`Invalid date: ${value}. Expected YYYYMMDD, YYYY-MM-DD, or YYYY/MM/DD.`);
    }
    return normalized;
}

function getNumberArg(flag, fallback) {
    const value = getArg(flag);
    if (value == null) return fallback;
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) {
        throw new Error(`Invalid ${flag}: ${value}`);
    }
    return number;
}

function getTaipeiTodayCompact() {
    const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Taipei',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    });
    const parts = Object.fromEntries(
        formatter.formatToParts(new Date()).map(part => [part.type, part.value])
    );
    return `${parts.year}${parts.month}${parts.day}`;
}

function refreshFilesJson() {
    const files = fs.readdirSync(OUTPUT_DIR)
        .filter(file => /^\d{8}_twse_institutional_investors\.json$/.test(file))
        .sort();
    fs.writeFileSync(path.join(OUTPUT_DIR, 'files.json'), JSON.stringify(files, null, 2), 'utf8');
}

function validatePayload(payload) {
    if (!payload || payload.stat !== 'OK') throw new Error('TWSE response status is not OK');
    const requiredArrays = ['fields', 'data'];
    for (const key of requiredArrays) {
        if (!Array.isArray(payload[key])) {
            throw new Error(`TWSE response missing array field: ${key}`);
        }
    }

    if (payload.fields.length !== 19 || payload.data.length === 0 || payload.data.some(row => !Array.isArray(row) || row.length !== payload.fields.length)) {
        throw new Error('TWSE T86 response has invalid field or row count');
    }

    if (!payload.date || !/^\d{8}$/.test(payload.date)) {
        throw new Error(`TWSE response has invalid date: ${payload.date || '(empty)'}`);
    }
}

function getDebugHeaders(response) {
    return {
        location: response.headers.get('location') || '',
        contentType: response.headers.get('content-type') || '',
        xCache: response.headers.get('x-cache') || '',
        xRequestId: response.headers.get('x-request-id') || '',
        server: response.headers.get('server') || ''
    };
}

function formatDebugHeaders(headers) {
    return Object.entries(headers)
        .filter(([, value]) => value)
        .map(([key, value]) => `${key}=${value}`)
        .join(', ');
}

function buildTwseError(response, url) {
    const headers = getDebugHeaders(response);
    const detail = formatDebugHeaders(headers);
    const error = new Error(`TWSE request failed: ${response.status} ${response.statusText}${detail ? ` (${detail})` : ''}`);
    error.status = response.status;
    error.url = url;
    error.headers = headers;
    return error;
}

async function fetchTwseForeignInvestorsOnce(dateStr = '', { cacheBust = false, fetchImpl = fetch } = {}) {
    const params = new URLSearchParams({ selectType: 'ALL', response: 'json' });
    if (dateStr) params.set('date', dateStr);
    if (cacheBust) params.set('_', String(Date.now()));
    const url = `${API_URL}?${params.toString()}`;
    const response = await fetchImpl(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(90000),
        headers: {
            accept: 'application/json, text/plain, */*',
            'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
        }
    });

    if (!response.ok) {
        const error = buildTwseError(response, url);
        if (response.body) await response.body.cancel().catch(() => {});
        throw error;
    }

    const payload = await response.json();
    validatePayload(payload);
    return payload;
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function randomDelay(minMs, maxMs) {
    if (maxMs <= minMs) return minMs;
    return minMs + Math.floor(Math.random() * (maxMs - minMs + 1));
}

async function fetchTwseForeignInvestors(dateStr = '', {
    maxRetries = getNumberArg('--max-retries', 3),
    httpRetries = getNumberArg('--http-retries', 2),
    rateLimitCooldownMs = getNumberArg('--rate-limit-cooldown', 90000),
    cacheBust = false,
    fetchImpl = fetch,
    sleepImpl = sleep,
} = {}) {
    let transientAttempts = 0;
    let rateAttempts = 0;
    while (true) {
        try {
            return await fetchTwseForeignInvestorsOnce(dateStr, { cacheBust, fetchImpl });
        } catch (error) {
            const networkFailure = error.name === 'TimeoutError' || error.name === 'AbortError'
                || (error instanceof TypeError && ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT'].includes(error.cause?.code));
            let cooldown;
            if (RATE_LIMIT_STATUS_CODES.has(error.status)) {
                if (rateAttempts >= maxRetries) throw error;
                cooldown = rateLimitCooldownMs * ++rateAttempts;
            } else if (TRANSIENT_HTTP_STATUS_CODES.has(error.status) || networkFailure) {
                if (transientAttempts >= httpRetries) throw error;
                ++transientAttempts;
                // Keep 503 on the conservative rate-limit cooldown, not a rapid retry.
                cooldown = error.status === 503 ? rateLimitCooldownMs * transientAttempts : 15000 * 2 ** (transientAttempts - 1);
            } else {
                throw error;
            }
            console.log(`TWSE ${error.status || error.name}; cooling down ${Math.round(cooldown / 1000)}s before retry (HTTP ${transientAttempts}/${httpRetries}, rate-limit ${rateAttempts}/${maxRetries})`);
            if (error.url) console.log(`   URL: ${error.url}`);
            if (error.headers) console.log(`   Headers: ${formatDebugHeaders(error.headers) || '(none)'}`);
            await sleepImpl(cooldown);
        }
    }
}

async function main() {
    try {
        const targetDate = normalizeDateInput(getArg('--date') || getPositionalDate()) || getTaipeiTodayCompact();
        const maxRetries = getNumberArg('--max-retries', 3);
        const minDelayMs = getNumberArg('--min-delay', DEFAULT_MIN_DELAY_MS);
        const maxDelayMs = getNumberArg('--max-delay', DEFAULT_MAX_DELAY_MS);
        const mismatchCooldownMs = getNumberArg('--mismatch-cooldown', DEFAULT_MISMATCH_COOLDOWN_MS);
        let payload = null;

        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            payload = await fetchTwseForeignInvestors(targetDate, { cacheBust: attempt > 0 });
            if (!targetDate || payload.date === targetDate) break;

            if (attempt >= maxRetries) {
                throw new Error(`TWSE returned ${payload.date} for requested ${targetDate} after ${attempt + 1} attempts`);
            }

            const retryDelay = attempt === 0
                ? randomDelay(minDelayMs, maxDelayMs)
                : mismatchCooldownMs * attempt;
            console.log(`🕒 Requested ${targetDate} but got ${payload.date}; waiting ${Math.round(retryDelay / 1000)}s before mismatch retry ${attempt + 1}/${maxRetries}`);
            await sleep(retryDelay);
        }

        fs.mkdirSync(OUTPUT_DIR, { recursive: true });

        const outputFile = `${payload.date}_twse_institutional_investors.json`;
        const outputPath = path.join(OUTPUT_DIR, outputFile);
        fs.writeFileSync(outputPath, JSON.stringify(payload, null, 2), 'utf8');
        refreshFilesJson();

        console.log(`✅ Saved ${payload.title || payload.date}`);
        console.log(`📁 ${outputPath}`);
        console.log(`📊 Rows: ${payload.data.length}, Fields: ${payload.fields.length}`);
    } catch (error) {
        console.error(`❌ Failed to crawl TWSE institutional investors data: ${error.message}`);
        process.exit(1);
    }
}

if (require.main === module) main();
module.exports = { fetchTwseForeignInvestorsOnce, fetchTwseForeignInvestors, validatePayload };
