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
const PORT = process.env.PORT || 10000;

// Gantikan dengan URL sebenar sistem tempahan / website anda bila sudah ada
const BOOKING_URL = process.env.BOOKING_URL || 'https://laksana-wa-bot.onrender.com';

let qrCodeDataUrl = null;
let connectionStatus = 'Memulakan sambungan WhatsApp...';

const MENU_TEXT =
    '*Laksana Barbershop (Permatang Pauh)*\n' +
    '• Normal cut / Normal fade: RM 15\n' +
    '• Detailing fade: RM 18\n' +
    '• Extra Detail Fade + styling: RM 20–22\n' +
    '• Servis colour sahaja: RM 25\n' +
    '• Colour sahaja: RM 50\n' +
    '• Keratin: RM 85\n' +
    '• Colour Rambut + bleaching: RM 100\n' +
    '• Kerinting: RM 145\n\n' +
    'Waktu operasi: 10:00 AM–5:00 PM & 5:00 PM–12:00 AM\n' +
    'Telefon: 017-473 0433 | TikTok: @laksanabarber';

function buildReply(rawText) {
    const t = rawText.toLowerCase().trim();

    if (/^(hai|hi|hello|assalamualaikum|salam|wsalam)/.test(t)) {
        return (
            'Waalaikumussalam / Hai! Selamat datang ke *Laksana Barbershop*.\n\n' +
            'Taip:\n' +
            '• *harga* — senarai servis & harga\n' +
            '• *booking* — pautan / cara tempahan\n' +
            '• *waktu* — waktu operasi & lokasi'
        );
    }

    if (t.includes('harga') || t.includes('price') || t.includes('rate') || t.includes('cut') || t.includes('fade')) {
        return MENU_TEXT;
    }

    if (t.includes('booking') || t.includes('tempah') || t.includes('slot') || t.includes('book') || t.includes('mcm')) {
        return (
            'Untuk tempahan slot *Laksana Barbershop*:\n' +
            `Pautan: ${BOOKING_URL}\n\n` +
            'Atau nyatakan *nama, tarikh, masa & jenis servis* di sini, dan hubungi *017-473 0433* untuk pengesahan.'
        );
    }

    if (t.includes('waktu') || t.includes('buka') || t.includes('tutup') || t.includes('lokasi') || t.includes('alamat') || t.includes('mana')) {
        return (
            '*Lokasi:* Kampung Kota, Permatang Pauh, Pulau Pinang\n' +
            '*Syif:* 10:00 AM–5:00 PM & 5:00 PM–12:00 AM\n' +
            '*Hubungi:* 017-473 0433'
        );
    }

    return (
        'Terima kasih kerana menghubungi *Laksana Barbershop*.\n\n' +
        MENU_TEXT +
        `\n\nTempahan: ${BOOKING_URL}`
    );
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
            qrCodeDataUrl = await QRCode.toDataURL(qr);
            connectionStatus = 'Sila imbas (scan) QR Code di bawah menggunakan WhatsApp anda.';
        }

        if (connection === 'close') {
            const shouldReconnect =
                lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
            connectionStatus = shouldReconnect
                ? 'Sambungan terputus. Sedang menyambung semula...'
                : 'Anda telah log keluar. Sila refresh untuk QR baru.';
            qrCodeDataUrl = null;
            if (shouldReconnect) {
                setTimeout(connectToWhatsApp, 3000);
            }
        } else if (connection === 'open') {
            qrCodeDataUrl = null;
            connectionStatus = 'BERJAYA! WhatsApp Bot Laksana Barbershop telah disambungkan.';
            console.log('WhatsApp Berjaya Disambungkan!');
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

        await sock.sendMessage(sender, { text: buildReply(text) });
    });
}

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
                ${qrCodeDataUrl ? `<img src="${qrCodeDataUrl}" alt="QR Code WhatsApp" />` : '<p>Halaman ini akan dikemas kini secara automatik setiap 10 saat.</p>'}
            </div>
        </body>
        </html>
    `);
});

app.listen(PORT, () => {
    console.log(`Server Bot Laksana berjalan di port ${PORT}`);
    connectToWhatsApp();
});
