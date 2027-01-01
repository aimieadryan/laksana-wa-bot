// server.js — Pelayan Bot AI WhatsApp 24 Jam untuk Laksana Barbershop
const express = require('express');
const cors = require('cors');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;

let sock = null;
let latestQr = null;
let connectionStatus = 'DISCONNECTED';

async function startWhatsApp() {
  try {
    const { state, saveCreds } = await useMultiFileAuthState('./auth_info_laksana');
    const { version } = await fetchLatestBaileysVersion();

    sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      browser: ['Laksana Barbershop', 'Chrome', '1.0.0']
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        latestQr = qr;
        connectionStatus = 'QR_READY';
      }

      if (connection === 'open') {
        latestQr = null;
        connectionStatus = 'CONNECTED';
        console.log('WhatsApp Laksana berjaya disambungkan.');
      }

      if (connection === 'close') {
        connectionStatus = 'DISCONNECTED';
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

        if (shouldReconnect) {
          setTimeout(() => startWhatsApp(), 3000);
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      const msg = messages[0];
      if (!msg?.message || msg.key.fromMe) return;

      const text =
        msg.message.conversation ||
        msg.message.extendedTextMessage?.text ||
        '';
      const lower = text.toLowerCase();

      if (lower.includes('harga') || lower.includes('rate') || lower.includes('tempah')) {
        await sock.sendMessage(msg.key.remoteJid, {
          text: 'Assalamualaikum! Terima kasih kerana menghubungi Laksana Barbershop (HQ Permatang Pauh). Untuk tempahan & semakan giliran terkini, sila rujuk portal rasmi kami atau balas *ADMIN* untuk bantuan staf.'
        });
      }
    });
  } catch (err) {
    connectionStatus = 'ERROR';
    console.error('Ralat memulakan WhatsApp:', err.message);
  }
}

app.get('/status', (req, res) => {
  res.json({
    status: connectionStatus,
    qr: latestQr
  });
});

app.post('/pair', async (req, res) => {
  try {
    const rawPhone = String(req.body?.phone || '').replace(/\D/g, '');
    if (!rawPhone || rawPhone.length < 9) {
      return res.status(400).json({ error: 'Nombor telefon tidak sah (sertakan kod negara, cth: 60123456789).' });
    }

    if (!sock) {
      await startWhatsApp();
    }

    const code = await sock.requestPairingCode(rawPhone);
    res.json({ ok: true, pairingCode: code });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Gagal menjana kod pairing.' });
  }
});

app.post('/unlink', async (req, res) => {
  try {
    if (sock) {
      await sock.logout();
    }
    latestQr = null;
    connectionStatus = 'DISCONNECTED';
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Gagal memutuskan sambungan.' });
  }
});

app.listen(PORT, () => {
  console.log(`Server Bot Laksana berjalan di port ${PORT}`);
  startWhatsApp();
});
