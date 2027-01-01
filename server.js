const express = require('express');
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');
const QRCode = require('qrcode');
const pino = require('pino');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 10000;
const BOOKING_URL = process.env.BOOKING_URL || 'https://playful-toffee-a4f889.netlify.app';
const SITE_DATA_URL = process.env.SITE_DATA_URL || '';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';

let qrCodeDataUrl = null;
let connectionStatus = 'Memulakan sambungan WhatsApp...';
let isConnected = false;
let cachedSiteData = null;
let lastFetchedAt = 0;

app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    next();
});

const FALLBACK_DATA = {
    shopName: 'Laksana Barbershop',
    location: 'Kampung Kota, Permatang Pauh, Pulau Pinang',
    shifts: '10:00 AM–5:00 PM & 5:00 PM–12:00 AM',
    phone: '017-473 0433',
    tiktok: '@laksanabarber',
    bookingUrl: BOOKING_URL,
    services: [
        'Normal cut / Normal fade: RM 15',
        'Detailing fade: RM 18',
        'Extra Detail Fade + styling: RM 20–22',
        'Servis colour sahaja: RM 25',
        'Colour sahaja: RM 50',
        'Keratin: RM 85',
        'Colour Rambut + bleaching: RM 100',
        'Kerinting: RM 145'
    ]
};

async function getSiteData() {
    const now = Date.now();
    if (cachedSiteData && now - lastFetchedAt < 2 * 60 * 1000) {
        return cachedSiteData;
    }
    if (!SITE_DATA_URL) return FALLBACK_DATA;

    try {
        const res = await fetch(SITE_DATA_URL, { signal: AbortSignal.timeout(5000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        cachedSiteData = { ...FALLBACK_DATA, ...json };
        lastFetchedAt = now;
        return cachedSiteData;
    } catch {
        return cachedSiteData || FALLBACK_DATA;
    }
}

async function askGemini(userMessage, siteData) {
    if (!GEMINI_API_KEY) return null;

    const prompt = [
        'Kamu staf WhatsApp Laksana Barbershop. Balas ringkas, mesra, dan natural seperti manusia.',
        'Rujuk DATA SISTEM sahaja untuk harga, syif, lokasi, dan link tempahan. Jangan reka harga/slot.',
        `DATA SISTEM: ${JSON.stringify(siteData)}`,
        `MESEJ: ${userMessage}`
    ].join('\n');

    const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
            signal: AbortSignal.timeout(12000)
        }
    );

    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
}

function fallbackReply(rawText, siteData) {
    const t = rawText.toLowerCase().trim();
    const list = (siteData.services || []).map((s) => `• ${s}`).join('\n');

    if (t.includes('harga') || t.includes('servis') || t.includes('cut') || t.includes('fade')) {
        return `*${siteData.shopName}*\n${list}\n\nTempah: ${siteData.bookingUrl}`;
    }
    if (t.includes('booking') || t.includes('tempah') || t.includes('slot') || t.includes('giliran')) {
        return `Semak giliran & booking di: ${siteData.bookingUrl}\nAtau hubungi ${siteData.phone}.`;
    }
    return `Hai! *${siteData.shopName}* (${siteData.location})\nSyif: ${siteData.shifts}\nInfo/Tempah: ${siteData.bookingUrl}`;
}

async function connectToWhatsApp() {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
        version,
        auth: state,
        logger: pino({ level: 'silent' })
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            isConnected = false;
            qrCodeDataUrl = await QRCode.toDataURL(qr);
            connectionStatus = 'Sila imbas QR Code menggunakan WhatsApp.';
        }

        if (connection === 'close') {
            isConnected = false;
            const shouldReconnect =
                lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
            connectionStatus = shouldReconnect
                ? 'Terputus. Menyambung semula...'
                : 'Log keluar. Refresh untuk QR baru.';
            qrCodeDataUrl = null;
            if (shouldReconnect) setTimeout(connectToWhatsApp, 3000);
        } else if (connection === 'open') {
            isConnected = true;
            qrCodeDataUrl = null;
            connectionStatus = 'BERJAYA! WhatsApp Bot Laksana Barbershop aktif.';
        }
    });

    sock.ev.on('messages.upsert', async ({ messages }) => {
        const msg = messages[0];
        if (!msg.message || msg.key.fromMe) return;

        const sender = msg.key.remoteJid;
        const text =
            msg.message.conversation ||
            msg.message.extendedTextMessage?.text ||
            '';
        if (!text) return;

        const siteData = await getSiteData();
        let replyText = null;
        try {
            replyText = await askGemini(text, siteData);
        } catch {
            replyText = null;
        }

        await sock.sendMessage(sender, {
            text: replyText || fallbackReply(text, siteData)
        });
    });
}

app.get('/api/status', (req, res) => {
    res.json({
        connected: isConnected,
        status: connectionStatus,
        qrCodeDataUrl,
        bookingUrl: BOOKING_URL,
        siteDataUrl: SITE_DATA_URL || null
    });
});

app.get('/api/bot-data', async (req, res) => {
    const siteData = await getSiteData();
    res.json(siteData);
});

app.get('/', (req, res) => {
    res.send(`
        <!DOCTYPE html>
        <html lang="ms">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <meta http-equiv="refresh" content="10">
            <title>Bot WhatsApp Laksana Barbershop</title>
            <style>
                body { font-family: sans-serif; text-align: center; padding: 40px 20px; background: #f4f4f9; color: #333; }
                .card { background: white; max-width: 400px; margin: auto; padding: 30px; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); }
                img { width: 250px; height: 250px; margin: 20px 0; border: 1px solid #ddd; border-radius: 8px; }
                .status { font-weight: bold; color: #007bff; }
            </style>
        </head>
        <body>
            <div class="card">
                <h2>Bot WhatsApp Laksana Barbershop</h2>
                <p class="status">${connectionStatus}</p>
                ${qrCodeDataUrl ? `<img src="${qrCodeDataUrl}" alt="QR Code WhatsApp" />` : '<p>Auto-refresh setiap 10 saat.</p>'}
            </div>
        </body>
        </html>
    `);
});

app.listen(PORT, () => {
    console.log(`Server Bot Laksana berjalan di port ${PORT}`);
    connectToWhatsApp();
});
