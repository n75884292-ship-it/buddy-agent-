
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
} from '@whiskeysockets/baileys';

import qrcode from 'qrcode-terminal';
import Groq from 'groq-sdk';
import pino from 'pino';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

const SYSTEM_PROMPT = fs.readFileSync(
  path.join(__dirname, 'system-prompt.txt'),
  'utf8'
);

const NOTES_DIR = path.join(__dirname, 'notes');
fs.mkdirSync(NOTES_DIR, { recursive: true });

const STATE_FILE = path.join(__dirname, 'state.json');
const history = new Map();

let agentOn = true;
let waitingNotesUpload = false;
let deleteList = null;
let tiPending = false;
let pendingJid = null; // jis chat se /notes ya /delete aaya, agla PDF/number sirf wahi se

const sentIds = new Set();

let todayInstruction = '';

let personalInfo =
  'Nauman software engineer, AI engineer aur agentic AI engineer hai. Government Graduate College Samanabad me Software Engineering kar raha hai, 7th semester me hai.';

try {
  const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));

  todayInstruction = s.todayInstruction || '';
  personalInfo = s.personalInfo || personalInfo;
} catch {}

const saveState = () =>
  fs.writeFileSync(
    STATE_FILE,
    JSON.stringify({ todayInstruction, personalInfo }, null, 2)
  );

const pkHour = () =>
  Number(
    new Date().toLocaleString('en-US', {
      timeZone: 'Asia/Karachi',
      hour: 'numeric',
      hour12: false,
    })
  );

// Notes dhoondo: "SQL ke notes bhejo" -> SQL.pdf mil jaye
function findNotes(text) {
  const files = fs
    .readdirSync(NOTES_DIR)
    .filter((f) => f.toLowerCase().endsWith('.pdf'));

  if (!files.length) return null;

  const stop = [
    'notes',
    'note',
    'bhejo',
    'send',
    'kar',
    'karo',
    'mujhe',
    'please',
    'chahiye',
    'bhai',
    'nauman',
    'the',
    'ke',
    'ki',
    'ka',
  ];

  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !stop.includes(w));

  let best = null;
  let bestScore = 0;

  for (const f of files) {
    const name = f.toLowerCase().replace('.pdf', '');
    const score = words.filter(
      (w) => name.includes(w) || w.includes(name)
    ).length;

    if (score > bestScore) {
      bestScore = score;
      best = f;
    }
  }

  if (bestScore > 0) return best;

  return null;
}

async function askLLM(jid, text, extra = '') {
  const msgs = history.get(jid) || [];

  msgs.push({
    role: 'user',
    content: text + extra,
  });

  const system =
    SYSTEM_PROMPT +
    `\n\nNauman Boss ke baare me maloomat: ${personalInfo}\nKoi Nauman ke baare me pooche to yehi batao, is se zyada khud se mat banao.` +
    `\n\nAbhi Pakistan ka time: ${new Date().toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })} (ghanta ${pkHour()}). Raat 11 se subah 4 tak ho to keh do Nauman Boss so rahe hain, subah uth kar reply karen ge. Din me koi pooche Nauman kahan hai to keh do Nauman Boss busy hain, kaam kar rahe hain.` +
    (todayInstruction
      ? `\n\nAaj ki instruction jo Nauman Boss ne di hai: ${todayInstruction}\nKoi pooche Nauman kahan hai / kya kar raha hai / kab free hai to LAZMI isi instruction ke hisaab se jawab do, maslan office hai aur shaam 6 baje free hai to yehi batao. Ye instruction busy/so raha hai wali baat se zyada ahem hai, usay mat kaho.`
      : '');

  const res = await groq.chat.completions.create({
    model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
    messages: [
      { role: 'system', content: system },
      ...msgs.slice(-10),
    ],
  });

  const reply = res.choices[0].message.content.trim();

  msgs.push({
    role: 'assistant',
    content: reply,
  });

  history.set(jid, msgs.slice(-20));

  return reply;
}

async function transcribe(buffer) {
  const file = new File([buffer], 'voice.ogg', {
    type: 'audio/ogg',
  });

  const res = await groq.audio.transcriptions.create({
    file,
    model: 'whisper-large-v3-turbo',
    language: 'ur',
    prompt: 'Roman Urdu aur English mix. SQL, notes, Nauman, bhejo, send karo.',
  });

  return res.text;
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState(
    path.join(__dirname, 'auth')
  );

  const { version } = await fetchLatestBaileysVersion();

  console.log('WhatsApp se connect ho raha hai, QR ka intzaar karo...');

  const sock = makeWASocket({
    version,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(
        state.keys,
        pino({ level: 'silent' })
      ),
    },
    logger: pino({ level: 'silent' }),
    browser: ['Buddy Queries Handler', 'Chrome', '1.0.0'],
  });

  const _send = sock.sendMessage.bind(sock);

  sock.sendMessage = async (...a) => {
    const r = await _send(...a);

    if (r?.key?.id) {
      sentIds.add(r.key.id);
    }

    return r;
  };

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on(
    'connection.update',
    ({ connection, qr, lastDisconnect }) => {
      if (qr) {
        console.log('WhatsApp se ye QR scan karo:');
        qrcode.generate(qr, { small: true });
      }

      if (connection === 'open') {
        console.log('✅ WhatsApp connect ho gaya, agent chal raha hai');
      }

      if (
        connection === 'close' &&
        lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut
      ) {
        start();
      }
    }
  );

  sock.ev.on('messages.upsert', async ({ messages }) => {
    for (const m of messages) {
      try {
        if (!m.message) continue;

        const jid = m.key.remoteJid || '';
        const myNumber = (sock.user?.id || '')
          .split(':')[0]
          .split('@')[0];

        // Yourself chat: apna number wala jid ya @lid wala jid, group nahi
        const myLid = (sock.user?.lid || '')
          .split(':')[0]
          .split('@')[0];

        const isSelfChat =
          !jid.endsWith('@g.us') &&
          (
            jid.startsWith(myNumber) ||
            (myLid && jid.startsWith(myLid)) ||
            (m.key.fromMe && jid === pendingJid) ||
            (
              m.key.fromMe &&
              /^\/(notes|delete|stop|start|ti|chpinfo)/i.test(
                (
                  m.message.conversation ||
                  m.message.extendedTextMessage?.text ||
                  ''
                ).trim()
              )
            )
          );

        const ownText =
          m.message.conversation ||
          m.message.extendedTextMessage?.text ||
          '';

        // --- Nauman ki apni commands, sirf Yourself chat me ---
        if (m.key.fromMe && isSelfChat) {
          if (sentIds.has(m.key.id)) continue;

          const doc =
            m.message.documentMessage ||
            m.message.documentWithCaptionMessage?.message?.documentMessage;

          if (doc?.mimetype === 'application/pdf') {
            const buf = await downloadMediaMessage(m, 'buffer', {});
            const name = doc.fileName || `notes-${Date.now()}.pdf`;

            fs.writeFileSync(path.join(NOTES_DIR, name), buf);

            waitingNotesUpload = false;

            if (jid === pendingJid) {
              pendingJid = null;
            }

            console.log('📄 Notes save:', name);

            await sock.sendMessage(jid, {
              text: `✅ Notes save ho gaye: ${name}`,
            });
          } else if (/^\/notes/i.test(ownText)) {
            waitingNotesUpload = true;
            pendingJid = jid;

            const files = fs
              .readdirSync(NOTES_DIR)
              .filter((f) => f.toLowerCase().endsWith('.pdf'));

            await sock.sendMessage(jid, {
              text:
                (files.length
                  ? '📚 Mere paas ye notes hain:\n' +
                    files.map((f) => '• ' + f).join('\n') +
                    '\n'
                  : '📚 Mere paas abhi koi notes nahi hain.\n') +
                'Agar koi aur upload karni hai to kar do, main save kar dun ga.',
            });
          } else if (/^\/delete/i.test(ownText)) {
            pendingJid = jid;

            deleteList = fs
              .readdirSync(NOTES_DIR)
              .filter((f) => f.toLowerCase().endsWith('.pdf'));

            await sock.sendMessage(jid, {
              text: deleteList.length
                ? '🗑️ Ye PDFs mere paas hain:\n' +
                  deleteList
                    .map((f, i) => (i + 1) + '. ' + f)
                    .join('\n') +
                  '\nJo delete karni hai, us ka number likh kar bhejo.'
                : '🗑️ Mere paas koi PDF nahi hai.',
            });

            if (!deleteList.length) {
              deleteList = null;
              pendingJid = null;
            }
          } else if (deleteList && /\d/.test(ownText)) {
            const nums = [
              ...new Set((ownText.match(/\d+/g) || []).map(Number)),
            ];

            const deleted = [];

            for (const n of nums) {
              const file = deleteList[n - 1];

              if (file) {
                fs.unlinkSync(path.join(NOTES_DIR, file));
                deleted.push(file);
              }
            }

            await sock.sendMessage(jid, {
              text: deleted.length
                ? '✅ Delete ho gayi: ' +
                  deleted.join(', ') +
                  ' (sirf mere paas se, kisi chat se nahi)'
                : '❌ Ye number list me nahi hai.',
            });

            deleteList = null;
            pendingJid = null;
          } else if (/^\/stop/i.test(ownText)) {
            agentOn = false;

            await sock.sendMessage(jid, {
              text: '⛔ Agent ruk gaya hai. Dobara chalane ke liye /start likho.',
            });
          } else if (/^\/start/i.test(ownText)) {
            agentOn = true;

            await sock.sendMessage(jid, {
              text: '▶️ Agent chal para hai, ab messages ka jawab de ga.',
            });
          } else if (/^\/chpinfo/i.test(ownText)) {
            personalInfo = ownText.replace(/^\/chpinfo/i, '').trim();

            saveState();

            await sock.sendMessage(jid, {
              text: '✅ Personal info update ho gayi hai.',
            });
          } else if (/^\/ti\b/i.test(ownText)) {
            const val = ownText.replace(/^\/ti\b/i, '').trim();

            if (val) {
              todayInstruction = val;

              saveState();

              tiPending = false;

              await sock.sendMessage(jid, {
                text: '✅ Aaj ki instruction save ho gayi hai.',
              });
            } else {
              tiPending = !!todayInstruction;

              await sock.sendMessage(jid, {
                text: todayInstruction
                  ? '📌 Save instruction:\n1. ' +
                    todayInstruction +
                    '\nDelete karni hai to 1 likh kar bhejo, nayi deni hai to /TI ke saath likh do.'
                  : '📌 Abhi koi instruction save nahi hai. /TI ke saath likh kar de do.',
              });
            }
          } else if (tiPending && ownText.trim() === '1') {
            todayInstruction = '';

            saveState();

            tiPending = false;

            await sock.sendMessage(jid, {
              text: '✅ Instruction delete ho gayi hai.',
            });
          }

          continue;
        }

        if (m.key.fromMe || !agentOn) continue;

        // --- Doosron ke messages ---
        const isGroup = jid.endsWith('@g.us');
        const msg = m.message;

        if (msg.imageMessage || msg.videoMessage) continue; // call/image/video: jawab nahi

        let text =
          msg.conversation ||
          msg.extendedTextMessage?.text ||
          '';

        if (msg.stickerMessage) {
          try {
            const buf = await downloadMediaMessage(m, 'buffer', {});

            const vis = await groq.chat.completions.create({
              model: 'meta-llama/llama-4-scout-17b-16e-instruct',
              messages: [
                {
                  role: 'user',
                  content: [
                    {
                      type: 'text',
                      text: 'Ye WhatsApp sticker hai. Is me kya likha/dikh raha hai, mukhtasar Roman Urdu me batao. Agar Assalamualaikum likha hai to sirf likho: Assalamualaikum',
                    },
                    {
                      type: 'image_url',
                      image_url: {
                        url:
                          'data:image/webp;base64,' +
                          buf.toString('base64'),
                      },
                    },
                  ],
                },
              ],
            });

            const desc = vis.choices[0].message.content.trim();

            text =
              `[Dost ne sticker bheja hai, sticker me hai: ${desc}. Is ke mutabiq jawab do — Assalamualaikum ho to Waalaikum Assalam kaho, warna mood ke mutabiq emoji ya chhota jawab do]`;
          } catch {
            text =
              '[Dost ne sticker bheja hai, mood ke mutabiq sirf emoji se jawab do]';
          }
        }

        if (msg.audioMessage) {
          const buf = await downloadMediaMessage(m, 'buffer', {});
          text = await transcribe(buf);
        }

        const ctx =
          msg.extendedTextMessage?.contextInfo ||
          msg.audioMessage?.contextInfo ||
          msg.stickerMessage?.contextInfo ||
          {};

        const mentioned = ctx.mentionedJid || [];

        const tagged = mentioned.some(
          (x) =>
            x.startsWith(myNumber) ||
            (myLid && x.startsWith(myLid))
        );

        const quotedMe =
          !!ctx.quotedMessage &&
          (
            String(ctx.participant || '').startsWith(myNumber) ||
            (myLid && String(ctx.participant || '').startsWith(myLid))
          );

        if (
          isGroup &&
          !tagged &&
          !quotedMe &&
          !/(nauman|نعمان|numan|noman)/i.test(text)
        ) {
          continue;
        }

        if (!text.trim()) continue;

        console.log(
          `[${isGroup ? 'group' : 'chat'}] ${m.pushName || ''}: ${text}`
        );

        let extra = '';

        if (
          /notes|نوٹس|नोट|bhej|بھیج|send/i.test(text) ||
          findNotes(text)
        ) {
          const files = fs
            .readdirSync(NOTES_DIR)
            .filter((f) => f.toLowerCase().endsWith('.pdf'));

          const file = findNotes(text);

          const subjectWords = text
            .toLowerCase()
            .replace(/[^a-z0-9 ]/g, ' ')
            .split(/\s+/)
            .filter(
              (w) =>
                w.length > 1 &&
                ![
                  'notes',
                  'note',
                  'bhejo',
                  'send',
                  'kar',
                  'karo',
                  'mujhe',
                  'please',
                  'chahiye',
                  'bhai',
                  'nauman',
                  'the',
                  'ke',
                  'ki',
                  'ka',
                ].includes(w)
            );

          if (file && subjectWords.length) {
            await sock.sendMessage(jid, {
              document: fs.readFileSync(path.join(NOTES_DIR, file)),
              mimetype: 'application/pdf',
              fileName: file,
            });

            extra = `\n[System: notes ki PDF "${file}" bhej di gayi hai]`;
          } else if (files.length) {
            extra =
              `\n[System: ye notes pare hain:\n${files
                .map((f) => '• ' + f)
                .join('\n')}\nList isi tarah bhej do aur keh do: jo notes chahiye, us ka naam likh kar bhejo, main send kar deta hun.]`;
          } else {
            extra = '\n[System: notes nahi mile]';
          }
        }

        const reply = await askLLM(jid, text, extra);

        await sock.sendMessage(jid, {
          text: reply,
        });
      } catch (e) {
        console.error('Error:', e.message);
      }
    }
  });
}

start();

process.on('unhandledRejection', (e) =>
  console.error('Error (agent chal raha hai):', e?.message || e)
);
