import makeWASocket, { DisconnectReason, useMultiFileAuthState } from '@whiskeysockets/baileys';
import pino from 'pino';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';
import axios from 'axios';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const logger = pino();

// Crear carpeta de creds si no existe
const credsDir = path.join(__dirname, 'auth_info_baileys');
if (!fs.existsSync(credsDir)) {
  fs.mkdirSync(credsDir, { recursive: true });
}

async function connectToWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');

  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
  });

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === 'close') {
      const shouldReconnect =
        lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      console.log(
        'Connection closed. Reason:',
        lastDisconnect?.error
      );
      if (shouldReconnect) {
        connectToWhatsApp();
      }
    } else if (connection === 'open') {
      console.log('✅ Bot conectado a WhatsApp');
    }
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('messages.upsert', async (m) => {
    const message = m.messages[0];

    if (!message.message) return;

    const from = message.key.remoteJid;
    const isGroup = from?.endsWith('@g.us');
    const senderJid = message.key.participant || from;
    const senderName = message.pushName || 'Usuario';

    // Extraer el texto del mensaje
    const text =
      message.message.conversation ||
      message.message.extendedTextMessage?.text ||
      '';

    console.log(`📨 Mensaje de ${senderName} en ${isGroup ? 'grupo' : 'privado'}: ${text}`);

    // Comando: crear sticker
    if (text.toLowerCase().startsWith('!sticker') || text.toLowerCase().startsWith('!s')) {
      await handleStickerCommand(sock, message, from, senderJid);
    }

    // Comando: ayuda
    if (text.toLowerCase() === '!help' || text.toLowerCase() === '!ayuda') {
      const helpMessage = `
🤖 *Comandos disponibles:*

1. *!sticker* o *!s* - Convierte una imagen en sticker
   (Responde a una imagen con este comando)

2. *!help* o *!ayuda* - Muestra este mensaje

*Nota:* El bot saludará automáticamente a nuevos miembros del grupo.
      `;
      await sock.sendMessage(from, { text: helpMessage });
    }
  });

  // Evento para detectar nuevos miembros en grupos
  sock.ev.on('group-participants.update', async (update) => {
    const { id, participants, action } = update;

    if (action === 'add') {
      for (const participant of participants) {
        const participantJid = participant;
        
        try {
          const participantName = await sock.getUserName(participantJid);
          
          const welcomeMessage = `
👋 ¡Bienvenido/a ${participantName || 'compañero'}!

Te damos la bienvenida al grupo. 

Aquí tenemos un bot que puede ayudarte a:
• Crear stickers (usa: !sticker)
• Ver comandos disponibles (usa: !help)

¡Esperamos que disfrutes en el grupo! 🎉
          `;

          await sock.sendMessage(id, {
            text: welcomeMessage,
            mentions: [participantJid],
          });

          console.log(`✅ Bienvenida enviada a ${participantName || participantJid}`);
        } catch (error) {
          console.error(`Error al dar bienvenida: ${error.message}`);
        }
      }
    }
  });

  return sock;
}

async function handleStickerCommand(sock, message, from, senderJid) {
  try {
    // Verificar si hay una imagen en el mensaje actual
    const imageMessage =
      message.message.imageMessage ||
      message.message.extendedTextMessage?.contextInfo?.quotedMessage?.imageMessage;

    if (!imageMessage) {
      await sock.sendMessage(from, {
        text: '❌ Por favor, responde a una imagen con el comando !sticker',
      });
      return;
    }

    // Descargar la imagen
    await sock.sendMessage(from, {
      text: '⏳ Creando sticker... por favor espera',
    });

    const imageBuffer = await sock.downloadMediaMessage(message.message.imageMessage || 
      message.message.extendedTextMessage?.contextInfo?.quotedMessage?.imageMessage);

    // Convertir a sticker usando sharp
    const stickerBuffer = await sharp(imageBuffer)
      .resize(512, 512, {
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 0 },
      })
      .webp()
      .toBuffer();

    // Enviar sticker
    await sock.sendMessage(from, {
      sticker: stickerBuffer,
    });

    console.log('✅ Sticker creado exitosamente');
  } catch (error) {
    console.error('Error al crear sticker:', error);
    await sock.sendMessage(from, {
      text: `❌ Error al crear el sticker: ${error.message}`,
    });
  }
}

// Iniciar el bot
connectToWhatsApp().catch((error) => {
  console.error('Error al conectar:', error);
  process.exit(1);
});
