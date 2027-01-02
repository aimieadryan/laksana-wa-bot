const express = require('express');
const cors = require('cors');
const QRCode = require('qrcode');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

let latestQr = '';
let isConnected = false;
let bookingsQueue = [];
let sock = null;

async function startWA() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth_laksana');
  sock = makeWASocket({ auth: state, printQRInTerminal: false });

  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) latestQr = await QRCode.toDataURL(qr);
    if (connection === 'open') {
      isConnected = true;
      latestQr = '';
    }
    if (connection === 'close') {
      isConnected = false;
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code !== DisconnectReason.loggedOut) startWA();
    }
  });

  sock.ev.on('messages.upsert', async ({ messages }) => {
    const msg = messages[0];
    if (!msg?.message || msg.key.fromMe) return;
    const from = msg.key.remoteJid;
    const text = msg.message.conversation || msg.message.extendedTextMessage?.text || '';

    // Contoh balasan asas (boleh sambung ke Gemini API untuk faham bahasa ringkas & baca resit)
    if (text) {
      await sock.sendMessage(from, {
        text: 'Salam Laksana Barbershop (Permatang Pauh HQ). Nak tempah slot 40 minit? Hantar Nama, Servis & Barber pilihan, kemudian deposit RM 15 & gambar resit.'
      });
    }
  });
}

app.get('/status', (req, res) => {
  res.json({ connected: isConnected, qr: latestQr, bookings: bookingsQueue });
});

app.post('/approve', async (req, res) => {
  const { id, phone, message } = req.body;
  bookingsQueue = bookingsQueue.map(b => b.id === id ? { ...b, status: 'DISAHKAN' } : b);
  if (sock && phone) {
    await sock.sendMessage(`${phone}@s.whatsapp.net`, { text: message || 'Tempahan anda telah DISAHKAN. Terima kasih!' });
  }
  res.json({ ok: true });
});

app.post('/unlink', async (req, res) => {
  if (sock) await sock.logout();
  isConnected = false;
  latestQr = '';
  res.json({ ok: true });
});

startWA();
app.listen(process.env.PORT || 3000, () => console.log('Laksana WA AI running'));
