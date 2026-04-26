# Vaani-Setu 1092

**AI-Assisted Voice-to-Voice Helpline for Citizen Services**

Vaani-Setu ("voice bridge") is an empathy-first co-pilot designed for the Karnataka 1092 helpline. It ensures that a citizen’s concern is understood correctly before any response is given, bridging gaps in language, dialect, culture, and emotion.

## Features

- **Multilingual, Dialect-Aware Voice Interface**: Natural speech input in Kannada, Hindi, or English. Powered by Sarvam AI and Groq for robust ASR, TTS, and NLU.
- **Dialect Fingerprinting**: Identifies regional dialect groups (e.g., Mysuru-Mandya, North Karnataka) to adapt vocabulary and phrasing.
- **Sentiment & Emotional Awareness**: Combines real-time acoustic analysis (Volume, Speech Rate, Silence, Pitch) with text-based sentiment to build an emotional profile and calculate urgency.
- **Verification Firewall**: The system conducts multi-turn info-gathering, asks targeted follow-up questions, and explicitly verifies the issue via voice before logging it.
- **Real-Time VAD (Voice Activity Detection)**: The browser continuously monitors acoustic levels and automatically processes speech when the citizen pauses for ~4 seconds, creating a fluid voice-to-voice experience without clicking buttons.
- **Seamless Human Takeover**: Automatically escalates to a human agent on high distress, low AI confidence, or explicit LLM request.
- **Agent Empowerment Dashboard**: A pristine, minimal white UI that provides agents with live transcripts, AI-suggested summaries, sentiment indicators, and an easy editing tool for continuous learning.

## Tech Stack

- **Frontend**: React + Vite + Web Audio API (for acoustic VAD and sentiment)
- **Backend**: Node.js + Express + Socket.io
- **AI / ML Pipelines**:
  - ASR (Speech-to-Text): Sarvam AI API / Groq Whisper
  - NLU (Issue Extraction): Groq Llama-3.3-70B API
  - TTS (Voice Output): Sarvam AI TTS / Edge TTS / Google TTS
  - Knowledge Base: `all-MiniLM-L6-v2` via `transformers.js`

## Running Locally

1. **Install Dependencies**:
   ```bash
   cd server && npm install
   cd ../client && npm install
   ```

2. **Environment Variables**:
   Create a `.env` file in the `server` directory with the following keys:
   ```env
   SARVAM_API_KEY=your_sarvam_key
   GROQ_API_KEY=your_groq_key
   PORT=5000
   ```

3. **Start the Application**:
   Run both the backend server and frontend client.
   ```bash
   # Terminal 1 (Server)
   cd server
   node index.js

   # Terminal 2 (Client)
   cd client
   npm run dev
   ```

4. **Access the App**:
   - Citizen Page: `http://localhost:5173/`
   - Agent Dashboard: `http://localhost:5173/agent`
