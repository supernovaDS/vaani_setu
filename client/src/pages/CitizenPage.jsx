import { useState, useCallback, useRef } from 'react';
import useSocket from '../hooks/useSocket';
import useAudioRecorder from '../hooks/useAudioRecorder';

const STATUS = {
  IDLE: 'idle',
  RECORDING: 'recording',
  PROCESSING: 'processing',
  FOLLOW_UP: 'follow_up',
  VERIFICATION: 'verification',
  CONFIRMED: 'confirmed',
  ESCALATED: 'escalated',
};

export default function CitizenPage() {
  const { socket, connected } = useSocket();
  const { recording, audioLevel, startRecording, stopRecording } = useAudioRecorder();
  const [status, setStatus] = useState(STATUS.IDLE);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [language, setLanguage] = useState('kn');
  const [verificationAttempts, setVerificationAttempts] = useState(0);
  const [conversationLog, setConversationLog] = useState([]);
  const audioRef = useRef(null);

  const handleCall = useCallback(async () => {
    setError(null);
    setResult(null);
    setConversationLog([]);
    socket.current.emit('reset-conversation');
    await startRecording(() => document.getElementById('stop-btn-process')?.click());
    setStatus(STATUS.RECORDING);
  }, [startRecording, socket]);

  const handleStopAndProcess = useCallback(async () => {
    const { audioBuffer, acousticStats } = await stopRecording();
    if (!audioBuffer) return;

    setStatus(STATUS.PROCESSING);

    socket.current.emit('process-audio', { audio: audioBuffer, language, acousticStats }, (response) => {
      if (response.success) {
        const data = response.data;
        setResult(data);

        // Add citizen turn to log
        setConversationLog(prev => [...prev, { role: 'citizen', text: data.transcript }]);

        // Play TTS audio (follow-up, verification, or handoff)
        if (data.ttsAudio) {
          const audioBytes = Uint8Array.from(atob(data.ttsAudio), c => c.charCodeAt(0));
          const blob = new Blob([audioBytes], { type: 'audio/mp3' });
          const url = URL.createObjectURL(blob);
          if (audioRef.current) {
            audioRef.current.src = url;
            audioRef.current.play().catch(() => {});
          }
        }

        // Route based on analysis status
        if (data.analysis?.escalated) {
          setConversationLog(prev => [...prev, { role: 'ai', text: 'Connecting you to an officer...' }]);
          setStatus(STATUS.ESCALATED);
        } else if (data.analysis?.status === 'gathering') {
          setConversationLog(prev => [...prev, { role: 'ai', text: data.analysis.follow_up_question }]);
          setStatus(STATUS.FOLLOW_UP);
        } else {
          // status === 'ready'
          if (data.analysis?.verification_question) {
            setConversationLog(prev => [...prev, { role: 'ai', text: data.analysis.verification_question }]);
          }
          setStatus(STATUS.VERIFICATION);
        }

        // Browser SpeechSynthesis fallback (only if no TTS audio)
        if (!data.ttsAudio) {
          const spokenText = data.analysis?.follow_up_question || data.analysis?.verification_question;
          if (spokenText && window.speechSynthesis) {
            const utterance = new SpeechSynthesisUtterance(spokenText);
            utterance.lang = /[\u0C80-\u0CFF]/.test(spokenText) ? 'kn-IN' : /[\u0900-\u097F]/.test(spokenText) ? 'hi-IN' : 'en-IN';
            utterance.rate = 0.9;
            window.speechSynthesis.speak(utterance);
          }
        }
      } else {
        setError(response.error);
        setStatus(STATUS.IDLE);
      }
    });
  }, [stopRecording, socket, language]);

  const handleStartVerification = useCallback(async () => {
    await startRecording(() => document.getElementById('stop-btn-verification')?.click());
  }, [startRecording]);

  const handleStopVerification = useCallback(async () => {
    const { audioBuffer } = await stopRecording();
    if (!audioBuffer) return;

    setStatus(STATUS.PROCESSING);

    socket.current.emit('verification-response', { audio: audioBuffer, language }, (response) => {
      if (response.success) {
        const { classification } = response.data;
        if (classification === 'yes') {
          setStatus(STATUS.CONFIRMED);
        } else if (classification === 'no') {
          setStatus(STATUS.ESCALATED);
          socket.current.emit('escalate-call', { reason: 'Citizen Rejected Verification' });
        } else {
          // partial or unclear
          setVerificationAttempts(prev => {
            const nextAttempts = prev + 1;
            if (nextAttempts >= 2) {
              setStatus(STATUS.ESCALATED); // Escalate after 2 failed verifications
              socket.current.emit('escalate-call', { reason: 'Verification Failed Twice' });
              return nextAttempts;
            }
            // Ask to repeat
            setStatus(STATUS.VERIFICATION);
            return nextAttempts;
          });
        }
      } else {
        setError(response.error);
        setStatus(STATUS.IDLE);
      }
    });
  }, [stopRecording, socket, language]);

  const handleReset = useCallback(() => {
    setStatus(STATUS.IDLE);
    setResult(null);
    setError(null);
    setVerificationAttempts(0);
    setConversationLog([]);
    socket.current.emit('reset-conversation');
  }, [socket]);

  const confidenceColor = (score) => {
    if (score >= 85) return 'var(--color-success)';
    if (score >= 50) return 'var(--color-warning)';
    return 'var(--color-danger)';
  };

  const sentimentEmoji = (s) => {
    const map = { calm: '😌', confused: '😕', distressed: '😰', angry: '😠', fearful: '😨', urgent: '🚨' };
    return map[s] || '❓';
  };

  return (
    <div className="page citizen-page">
      <header className="page-header">
        <div className="logo">
          <span className="logo-icon">📞</span>
          <h1>Vaani-Setu <span className="logo-sub">1092</span></h1>
        </div>
        <div className={`connection-badge ${connected ? 'connected' : 'disconnected'}`}>
          {connected ? '● Connected' : '○ Disconnected'}
        </div>
      </header>

      <main className="citizen-main">
        {/* Call button */}
        {status === STATUS.IDLE && (
          <div className="call-section">
            <p className="call-prompt">Speak freely in Kannada, Hindi, or English</p>
            <div className="language-selector">
              <button className={`lang-btn ${language === 'kn' ? 'active' : ''}`} onClick={() => setLanguage('kn')}>ಕನ್ನಡ</button>
              <button className={`lang-btn ${language === 'hi' ? 'active' : ''}`} onClick={() => setLanguage('hi')}>हिन्दी</button>
              <button className={`lang-btn ${language === 'en' ? 'active' : ''}`} onClick={() => setLanguage('en')}>English</button>
            </div>
            <button className="call-btn" onClick={handleCall} disabled={!connected}>
              <span className="call-btn-icon">📞</span>
              Call 1092
            </button>
          </div>
        )}

        {/* Recording state */}
        {status === STATUS.RECORDING && (
          <div className="recording-section">
            <div className="recording-indicator">
              <div className="pulse-ring" style={{ transform: `scale(${1 + audioLevel * 3})` }} />
              <div className="pulse-dot" />
            </div>
            <p className="recording-label">Listening...</p>
            <p className="recording-hint">Describe your issue, then tap Stop</p>
            <button id="stop-btn-process" className="stop-btn" onClick={handleStopAndProcess}>
              ⏹ Stop & Submit
            </button>
          </div>
        )}

        {/* Processing state */}
        {status === STATUS.PROCESSING && (
          <div className="processing-section">
            <div className="spinner" />
            <p>Understanding your message...</p>
          </div>
        )}

        {/* Follow-up: AI is asking for more info */}
        {status === STATUS.FOLLOW_UP && result && (
          <div className="verification-section">
            {/* Conversation log */}
            <div className="conversation-log">
              {conversationLog.map((turn, i) => (
                <div key={i} className={`chat-bubble ${turn.role}`}>
                  <span className="chat-role">{turn.role === 'citizen' ? '🗣️ You' : '🤖 AI'}</span>
                  <p>{turn.text}</p>
                </div>
              ))}
            </div>

            {recording ? (
              <div className="recording-section">
                <div className="recording-indicator">
                  <div className="pulse-ring" style={{ transform: `scale(${1 + audioLevel * 3})` }} />
                  <div className="pulse-dot" />
                </div>
                <p className="recording-label">Listening...</p>
                <button id="stop-btn-process" className="stop-btn" onClick={handleStopAndProcess}>
                  ⏹ Send Reply
                </button>
              </div>
            ) : (
              <div className="verification-prompt">
                <button className="call-btn" onClick={() => startRecording(() => document.getElementById('stop-btn-process')?.click())}>
                  🎙️ Tap to Reply
                </button>
              </div>
            )}
          </div>
        )}

        {/* Verification state */}
        {status === STATUS.VERIFICATION && result && (
          <div className="verification-section">
            {/* Conversation log */}
            {conversationLog.length > 0 && (
              <div className="conversation-log">
                {conversationLog.map((turn, i) => (
                  <div key={i} className={`chat-bubble ${turn.role}`}>
                    <span className="chat-role">{turn.role === 'citizen' ? '🗣️ You' : '🤖 AI'}</span>
                    <p>{turn.text}</p>
                  </div>
                ))}
              </div>
            )}

            <div className="result-card">
              <h3>Here's what I understood:</h3>

              <div className="result-row">
                <span className="result-label">Your issue:</span>
                <span className="result-value">{result.analysis.issue_summary}</span>
              </div>

              <div className="result-row">
                <span className="result-label">Category:</span>
                <span className="badge">{result.analysis.category}</span>
              </div>

              <div className="result-row">
                <span className="result-label">Confidence:</span>
                <div className="confidence-bar">
                  <div
                    className="confidence-fill"
                    style={{
                      width: `${result.analysis.confidence}%`,
                      backgroundColor: confidenceColor(result.analysis.confidence),
                    }}
                  />
                  <span className="confidence-text">{result.analysis.confidence}%</span>
                </div>
              </div>
            </div>

            <div className="verification-buttons">
              {recording ? (
                <div className="recording-section">
                  <div className="recording-indicator">
                    <div className="pulse-ring" style={{ transform: `scale(${1 + audioLevel * 3})` }} />
                    <div className="pulse-dot" />
                  </div>
                  <p className="recording-label">Listening for your reply...</p>
                  <button id="stop-btn-verification" className="stop-btn" onClick={handleStopVerification}>
                    ⏹ Send Reply
                  </button>
                </div>
              ) : (
                <div className="verification-prompt">
                  {verificationAttempts > 0 && <p className="error-text">Didn't catch that clearly. Please try again.</p>}
                  <p>Please reply Yes or No to confirm.</p>
                  <button className="call-btn" onClick={handleStartVerification}>
                    🎙️ Tap to Reply
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Confirmed state */}
        {status === STATUS.CONFIRMED && (
          <div className="confirmed-section">
            <div className="success-icon">✅</div>
            <h3>Issue Confirmed</h3>
            <p>Your issue has been sent to an agent. Help is on the way.</p>
            <button className="btn btn-primary" onClick={handleReset}>New Call</button>
          </div>
        )}

        {/* Escalated state */}
        {status === STATUS.ESCALATED && (
          <div className="escalated-section">
            <div className="escalate-icon">🧑‍💼</div>
            <h3>Connecting to Agent</h3>
            <p>We're connecting you to a human officer who can help directly.</p>
            <button className="btn btn-primary" onClick={handleReset}>New Call</button>
          </div>
        )}

        {/* Conversation log (always shown when available, for escalated/confirmed) */}
        {conversationLog.length > 0 && (status === STATUS.CONFIRMED || status === STATUS.ESCALATED) && (
          <div className="transcript-section">
            <h4>Conversation</h4>
            {conversationLog.map((turn, i) => (
              <div key={i} style={{ marginBottom: '8px' }}>
                <strong>{turn.role === 'citizen' ? '🗣️ You: ' : '🤖 AI: '}</strong>
                <span>{turn.text}</span>
              </div>
            ))}
          </div>
        )}

        {error && (
          <div className="error-banner">
            <p>⚠ {error}</p>
            <button onClick={handleReset}>Try Again</button>
          </div>
        )}
      </main>

      <audio ref={audioRef} />
    </div>
  );
}
