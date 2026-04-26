require('dotenv').config();
const express = require('express');
const { createServer } = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const Groq = require('groq-sdk');
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');

const app = express();
app.use(cors());
app.use(express.json());

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: '*' },
  maxHttpBufferSize: 10e6 // 10MB max for audio blobs
});

// --- Groq client ---
const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

// --- Data files ---
const dialectGlossary = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'data', 'dialect_glossary.json'), 'utf-8')
);
const knowledgeBase = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'data', 'knowledge_base.json'), 'utf-8')
);

// --- Learning loop storage ---
const correctionsPath = path.join(__dirname, '..', 'data', 'corrections.json');
function loadCorrections() {
  try {
    return JSON.parse(fs.readFileSync(correctionsPath, 'utf-8'));
  } catch {
    return [];
  }
}

// --- Dialect detection (keyword-based) ---
function detectDialect(transcript) {
  const lower = transcript.toLowerCase();
  let bestMatch = { dialect: 'unknown', confidence: 0, matchedKeywords: [] };

  for (const [dialect, data] of Object.entries(dialectGlossary)) {
    const matched = data.keywords.filter(kw => lower.includes(kw));
    if (matched.length > bestMatch.confidence) {
      bestMatch = { dialect, confidence: matched.length, matchedKeywords: matched };
    }
  }

  return bestMatch;
}

// --- ASR via Sarvam AI / Groq Whisper ---
async function transcribeAudio(audioBuffer, language = null) {
  // Save buffer to temp file (Groq SDK needs a file stream)
  const tmpDir = path.join(__dirname, 'tmp');
  if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir);
  const tmpPath = path.join(tmpDir, `audio_${Date.now()}.webm`);

  try {
    fs.writeFileSync(tmpPath, Buffer.from(audioBuffer));

    // 1. Try Sarvam ASR first (if key is present and language is an Indic language or auto)
    if (process.env.SARVAM_API_KEY && (!language || language === 'kn' || language === 'hi')) {
      try {
        console.log(`Attempting Sarvam ASR...`);
        const formData = new FormData();
        const buffer = fs.readFileSync(tmpPath);
        formData.append('file', new Blob([buffer]), 'audio.webm');
        formData.append('model', 'saaras:v3');

        const response = await fetch('https://api.sarvam.ai/speech-to-text', {
          method: 'POST',
          headers: {
            'api-subscription-key': process.env.SARVAM_API_KEY
          },
          body: formData
        });
        
        if (!response.ok) {
           throw new Error(`HTTP ${response.status}: ${await response.text()}`);
        }
        
        const data = await response.json();
        if (data && data.transcript) {
          console.log(`Sarvam ASR successful.`);
          return { text: data.transcript }; // match Groq's response format
        }
        throw new Error('No transcript in Sarvam response');
      } catch (err) {
        console.warn(`Sarvam ASR failed, falling back to Groq: ${err.message}`);
      }
    }

    // 2. Fallback to Groq Whisper
    const params = {
      file: fs.createReadStream(tmpPath),
      model: 'whisper-large-v3',
      response_format: 'verbose_json',
    };
    // Set language hint so Whisper doesn't default to English
    if (language) params.language = language;
    const transcription = await groq.audio.transcriptions.create(params);
    return transcription;
  } finally {
    // Clean up temp file
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
  }
}

// --- NLU via Groq LLM (multi-turn conversational) ---
async function analyzeIssue(conversationHistory, dialectInfo, language = 'kn') {
  const corrections = loadCorrections();
  const fewShotExamples = corrections.slice(-5).map(c =>
    `Original: "${c.original}" → Corrected interpretation: "${c.corrected}"`
  ).join('\n');

  const langNames = { kn: 'Kannada', hi: 'Hindi', en: 'English' };
  const citizenLang = langNames[language] || 'Kannada';

  let dialectInstruction = '';
  if (language === 'kn' && dialectInfo.dialect && dialectInfo.dialect !== 'unknown') {
    const readableDialect = dialectInfo.dialect.replace('_', ' ');
    dialectInstruction = ` CRITICAL: Phrase questions naturally using the ${readableDialect} dialect of Kannada to make the citizen feel comfortable.`;
  }

  const systemPrompt = `You are an AI assistant for the Karnataka 1092 government helpline.
The citizen is speaking in ${citizenLang}.
You are having a conversation to understand their issue. You will receive the full conversation so far.

Your job is to ensure accurate understanding before any response is done:
1. Process the user's issue and determine what information is necessary to resolve it (e.g., specific location, nature of problem, duration).
2. If you NEED MORE INFO, set status to "gathering" and ask a specific follow-up question in ${citizenLang} to collect the missing details. Repeat this until you have enough info to make a decision.
3. If you HAVE ENOUGH INFO to make a decision, set status to "ready" and provide a polite yes/no verification question in ${citizenLang} that explicitly verifies all the collected information with the citizen.
4. If it is NOT POSSIBLE to resolve the issue, or if it is an emergency, set status to "escalate".

Return a JSON object with these fields:
- status: "gathering" if you need more info, "ready" if you can verify the full issue, or "escalate" if it cannot be resolved.
- issue_summary: A clear, one-sentence summary of the citizen's issue in English (best effort even if gathering).
- category: One of: electricity, water, ration, health, roads, municipal, other.
- dialect: The detected Kannada dialect region (north_karnataka, mysuru_mandya, coastal_karnataka, or unknown). If not Kannada, set to "not_applicable". Keyword detection suggests: ${dialectInfo.dialect}.
- sentiment: One of: calm, confused, distressed, angry, fearful, urgent.
- confidence: A number 0-100 indicating how confident you are in your understanding.
- follow_up_question: (ONLY if status is "gathering") A specific question in ${citizenLang} to gather the missing information.${dialectInstruction}
- verification_question: (ONLY if status is "ready") A polite yes/no question in ${citizenLang} to explicitly confirm all collected details of the issue. MUST be in ${citizenLang}.${dialectInstruction}

${fewShotExamples ? `Learn from these past corrections:\n${fewShotExamples}\n` : ''}
Return ONLY valid JSON, no other text.`;

  // Build messages from conversation history
  const messages = [
    { role: 'system', content: systemPrompt },
    ...conversationHistory.map(turn => ({ role: turn.role, content: turn.content }))
  ];

  const completion = await groq.chat.completions.create({
    model: 'llama-3.3-70b-versatile',
    messages,
    response_format: { type: 'json_object' },
    temperature: 0.3,
  });

  try {
    return JSON.parse(completion.choices[0].message.content);
  } catch {
    return { error: 'Failed to parse LLM response', raw: completion.choices[0].message.content };
  }
}

// --- TTS via Sarvam AI with Edge TTS / Google TTS fallback ---
const googleTTS = require('google-tts-api');

async function generateSpeech(text, language = 'kn') {
  const sarvamLangMap = {
    kn: 'kn-IN',
    hi: 'hi-IN',
    en: 'en-IN',
  };

  const voiceMap = {
    kn: 'kn-IN-SapnaNeural',
    hi: 'hi-IN-SwaraNeural',
    en: 'en-IN-NeerjaNeural',
  };

  // 1. Try Sarvam TTS first
  if (process.env.SARVAM_API_KEY) {
    try {
      console.log(`Attempting Sarvam TTS for ${language}...`);
      const response = await fetch('https://api.sarvam.ai/text-to-speech', {
        method: 'POST',
        headers: {
          'api-subscription-key': process.env.SARVAM_API_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          inputs: [text],
          text: text, // Add 'text' property as required by some endpoints
          target_language_code: sarvamLangMap[language] || 'kn-IN',
          speaker: 'priya', // 'priya' is supported by bulbul:v3
          model: 'bulbul:v3'
        })
      });
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${await response.text()}`);
      }
      
      const data = await response.json();
      if (data && data.audios && data.audios.length > 0) {
        console.log(`Sarvam TTS successful.`);
        return Buffer.from(data.audios[0], 'base64');
      } else if (data && data.audio) { // legacy support
        console.log(`Sarvam TTS successful.`);
        return Buffer.from(data.audio, 'base64');
      }
      throw new Error('No audio returned in Sarvam response');
    } catch (error) {
      console.warn(`Sarvam TTS failed, falling back to Edge TTS: ${error.message}`);
    }
  }

  // 2. Fallback to Edge TTS
  try {
    const tts = new MsEdgeTTS();
    await tts.setMetadata(voiceMap[language] || voiceMap.kn, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);

    const readable = tts.toStream(text);
    const chunks = [];
    for await (const chunk of readable) {
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } catch (error) {
    console.warn(`Edge TTS failed for ${language}, falling back to Google TTS:`, error.message);
    try {
      // 3. Fallback to google-tts-api
      const base64Audio = await googleTTS.getAudioBase64(text, { lang: language, slow: false });
      return Buffer.from(base64Audio, 'base64');
    } catch (fallbackError) {
      console.error('Google TTS fallback also failed:', fallbackError.message);
      throw fallbackError; // Will be caught in process-audio
    }
  }
}

// --- Fusion: Urgency Score Calculation ---
function calculateUrgency(transcript, sentiment, acousticStats) {
  let urgency = 0;
  
  // 1. Text Sentiment (0-40 points)
  const sentimentMap = { calm: 0, confused: 10, angry: 30, distressed: 35, fearful: 35, urgent: 40 };
  urgency += (sentimentMap[sentiment] || 0);

  if (acousticStats && acousticStats.durationSec > 0) {
    // 2. Speech Rate (0-20 points)
    const words = transcript.trim().split(/\s+/).length;
    const rate = words / acousticStats.durationSec;
    if (rate > 3.5) urgency += 20; // Fast / panic
    else if (rate > 2.5) urgency += 10;
    
    // 3. Volume / Shouting (0-20 points)
    if (acousticStats.avgRms > 0.15) urgency += 20;
    else if (acousticStats.avgRms > 0.08) urgency += 10;

    // 4. Volume Variability / Instability (0-10 points)
    if (acousticStats.rmsStdDev > 0.05) urgency += 10;

    // 5. Pitch / Stress (0-10 points)
    if (acousticStats.avgPitch > 300) urgency += 10;
    else if (acousticStats.avgPitch > 200) urgency += 5;

    // 6. Silence Ratio / Hesitation (0-10 points)
    if (acousticStats.silenceRatio > 0.4) urgency += 10; // High hesitation
  }

  return Math.min(100, Math.round(urgency));
}

// --- Socket.IO handlers ---
// Per-socket conversation state
const conversations = new Map();

io.on('connection', (socket) => {
  console.log(`Client connected: ${socket.id}`);
  conversations.set(socket.id, []);

  socket.on('process-audio', async ({ audio, language, acousticStats }, callback) => {
    try {
      console.log(`Received audio: ${audio.byteLength} bytes, language: ${language || 'auto'}`);

      // Step 1: ASR
      const asrResult = await transcribeAudio(audio, language);
      const transcript = asrResult.text;
      console.log(`Transcript: ${transcript}`);

      // Step 2: Dialect detection (keyword-based, across all turns)
      const history = conversations.get(socket.id) || [];
      const allText = history.filter(t => t.role === 'user').map(t => t.content).join(' ') + ' ' + transcript;
      const dialectInfo = detectDialect(allText);
      console.log(`Dialect: ${dialectInfo.dialect} (${dialectInfo.matchedKeywords.join(', ')})`);

      // Append citizen turn to conversation
      history.push({ role: 'user', content: transcript });
      conversations.set(socket.id, history);

      // Step 3: NLU (conversational — LLM decides if more info is needed)
      const analysis = await analyzeIssue(history, dialectInfo, language);
      console.log(`Analysis (status: ${analysis.status}):`, analysis);

      // Step 3.5: Fusion - Urgency Score
      const urgencyScore = calculateUrgency(transcript, analysis.sentiment, acousticStats);
      analysis.urgencyScore = urgencyScore;
      console.log(`Urgency Score: ${urgencyScore}`);

      // Step 4: Decide next action
      let ttsAudio = null;
      const needsEscalation = urgencyScore >= 70 || analysis.confidence < 40 || analysis.status === 'escalate';

      if (needsEscalation) {
        analysis.escalated = true;
        
        let reason = 'Low Confidence';
        if (urgencyScore >= 70) reason = 'High Urgency';
        else if (analysis.status === 'escalate') reason = 'LLM requested escalation (unresolvable)';
        
        analysis.status = 'escalated';
        analysis.escalationReason = reason;
        try {
          const handoffMsg = language === 'kn' ? 'ನಾನು ನಿಮ್ಮನ್ನು ಈಗಲೇ ಅಧಿಕಾರಿಗೆ ಸಂಪರ್ಕಿಸುತ್ತಿದ್ದೇನೆ.' :
                             language === 'hi' ? 'मैं आपको तुरंत एक अधिकारी से जोड़ रहा हूँ।' :
                             'I am connecting you to an officer right away.';
          ttsAudio = await generateSpeech(handoffMsg, language);
        } catch (ttsError) {
          console.warn('TTS failed for handoff:', ttsError.message);
        }
      } else if (analysis.status === 'gathering' && analysis.follow_up_question) {
        // AI needs more info — speak the follow-up question
        history.push({ role: 'assistant', content: analysis.follow_up_question });
        conversations.set(socket.id, history);
        try {
          const lang = /[\u0C80-\u0CFF]/.test(analysis.follow_up_question) ? 'kn'
                     : /[\u0900-\u097F]/.test(analysis.follow_up_question) ? 'hi'
                     : 'en';
          ttsAudio = await generateSpeech(analysis.follow_up_question, lang);
        } catch (ttsError) {
          console.warn('TTS failed for follow-up:', ttsError.message);
        }
      } else if (analysis.status === 'ready' && analysis.verification_question) {
        // AI has enough info — speak the verification question
        try {
          const lang = /[\u0C80-\u0CFF]/.test(analysis.verification_question) ? 'kn'
                     : /[\u0900-\u097F]/.test(analysis.verification_question) ? 'hi'
                     : 'en';
          ttsAudio = await generateSpeech(analysis.verification_question, lang);
        } catch (ttsError) {
          console.warn('TTS failed (falling back to browser SpeechSynthesis):', ttsError.message || ttsError);
        }
      }

      // Send results back
      const result = {
        transcript,
        fullTranscript: history.filter(t => t.role === 'user').map(t => t.content).join(' | '),
        dialect: dialectInfo,
        analysis,
        acousticStats,
        ttsAudio: ttsAudio ? ttsAudio.toString('base64') : null,
      };

      if (callback) callback({ success: true, data: result });

      // Also broadcast to agent dashboard
      io.emit('call-update', {
        socketId: socket.id,
        ...result,
        conversationTurns: history.length,
        timestamp: new Date().toISOString(),
      });

    } catch (error) {
      console.error('Processing error:', error);
      if (callback) callback({ success: false, error: error.message });
    }
  });

  // Handle verification response (yes/no/partial)
  socket.on('verification-response', async ({ audio, language }, callback) => {
    try {
      const asrResult = await transcribeAudio(audio, language);
      const transcript = asrResult.text.toLowerCase();

      // Classify response
      const yesPatterns = ['yes', 'haan', 'howdu', 'ha', 'correct', 'sari', 'right', 'yeah', 'yep', 'ji'];
      const noPatterns = ['no', 'illa', 'beda', 'wrong', 'thappu', 'galat', 'nope', 'nah'];
      const partialPatterns = ['partially', 'konjam', 'swalpa', 'half', 'kind of'];

      let classification = 'unclear';
      if (yesPatterns.some(p => transcript.includes(p))) classification = 'yes';
      else if (noPatterns.some(p => transcript.includes(p))) classification = 'no';
      else if (partialPatterns.some(p => transcript.includes(p))) classification = 'partial';

      if (callback) callback({ success: true, data: { transcript, classification } });
      
      // Broadcast verification result to agent
      io.emit('call-update', {
        socketId: socket.id,
        verification: classification,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Verification error:', error);
      if (callback) callback({ success: false, error: error.message });
    }
  });

  // Explicit escalation from client
  socket.on('escalate-call', (data) => {
    console.log(`Call escalated: ${socket.id}`, data);
    io.emit('call-update', {
      socketId: socket.id,
      escalated: true,
      escalationReason: data?.reason || 'Manual Escalation',
      timestamp: new Date().toISOString(),
    });
  });

  // Agent corrections (learning loop)
  socket.on('agent-correction', (correction) => {
    const corrections = loadCorrections();
    corrections.push({
      ...correction,
      timestamp: new Date().toISOString(),
    });
    fs.writeFileSync(correctionsPath, JSON.stringify(corrections, null, 2));
    console.log('Correction saved:', correction);
  });

  socket.on('reset-conversation', () => {
    conversations.set(socket.id, []);
    console.log(`Conversation reset: ${socket.id}`);
  });

  socket.on('disconnect', () => {
    conversations.delete(socket.id);
    console.log(`Client disconnected: ${socket.id}`);
  });
});

// --- Health check ---
app.get('/health', (req, res) => {
  res.json({ status: 'ok', groqConfigured: !!process.env.GROQ_API_KEY });
});

// --- Start server ---
const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, () => {
  console.log(`Vaani-Setu server running on port ${PORT}`);
  console.log(`Groq API key: ${process.env.GROQ_API_KEY ? 'configured' : 'MISSING — set GROQ_API_KEY in .env'}`);
  console.log(`Sarvam API key: ${process.env.SARVAM_API_KEY ? 'configured' : 'NOT CONFIGURED — using fallbacks'}`);
});
