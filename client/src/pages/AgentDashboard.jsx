import { useState, useEffect } from 'react';
import useSocket from '../hooks/useSocket';

export default function AgentDashboard() {
  const { socket, connected } = useSocket();
  const [calls, setCalls] = useState([]);
  const [selectedCall, setSelectedCall] = useState(null);
  const [editedSummary, setEditedSummary] = useState('');
  const [correctionSaved, setCorrectionSaved] = useState(false);

  useEffect(() => {
    const s = socket.current;
    if (!s) return;

    const handleCallUpdate = (data) => {
      setCalls(prev => {
        const existing = prev.findIndex(c => c.socketId === data.socketId);
        if (existing >= 0) {
          const updated = [...prev];
          const merged = { ...updated[existing], ...data };
          updated[existing] = merged;
          // Keep selectedCall in sync
          setSelectedCall(sel => sel?.socketId === data.socketId ? merged : sel);
          return updated;
        }
        return [data, ...prev];
      });
    };

    s.on('call-update', handleCallUpdate);
    return () => s.off('call-update', handleCallUpdate);
  }, [socket]);

  const sentimentColor = (s) => {
    const map = { calm: '#4ade80', confused: '#fbbf24', distressed: '#f87171', angry: '#ef4444', fearful: '#c084fc', urgent: '#ef4444' };
    return map[s] || '#94a3b8';
  };

  const handleTakeOver = (call) => {
    // In production: mute AI, connect agent microphone
    alert('Take Over: In a live system, this would connect your microphone to the citizen.');
  };

  const handleCorrection = () => {
    if (!selectedCall || editedSummary === selectedCall.analysis?.issue_summary) return;
    socket.current.emit('agent-correction', {
      original: selectedCall.analysis?.issue_summary,
      corrected: editedSummary,
      dialect: selectedCall.dialect?.dialect,
      transcript: selectedCall.transcript,
    });
    setCorrectionSaved(true);
    setTimeout(() => setCorrectionSaved(false), 3000);
  };

  return (
    <div className="page agent-page">
      <header className="page-header">
        <div className="logo">
          <span className="logo-icon">🖥️</span>
          <h1>Agent Dashboard</h1>
        </div>
        <div className={`connection-badge ${connected ? 'connected' : 'disconnected'}`}>
          {connected ? '● Live' : '○ Disconnected'}
        </div>
      </header>

      <div className="agent-layout">
        {/* Call queue */}
        <aside className="call-queue">
          <h3>Active Calls</h3>
          {calls.length === 0 && <p className="empty-text">No active calls</p>}
          {calls.map((call, i) => (
            <div
              key={call.socketId || i}
              className={`call-card ${selectedCall?.socketId === call.socketId ? 'selected' : ''}`}
              onClick={() => { setSelectedCall(call); setEditedSummary(call.analysis?.issue_summary || ''); setCorrectionSaved(false); }}
            >
              <div className="call-card-header">
                <span className="call-id">Call #{calls.length - i}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {(call.escalated || call.analysis?.escalated) && (
                    <span className="badge" style={{ backgroundColor: '#ef4444', color: 'white', fontSize: '0.7rem' }}>ESCALATED</span>
                  )}
                  <span
                    className="sentiment-dot"
                    style={{ backgroundColor: sentimentColor(call.analysis?.sentiment) }}
                    title={call.analysis?.sentiment}
                  />
                </div>
              </div>
              <p className="call-summary">{call.analysis?.issue_summary || 'Processing...'}</p>
              <div className="call-meta">
                <span className="badge small">{call.dialect?.dialect?.replace(/_/g, ' ') || '...'}</span>
                <span className="badge small">{call.analysis?.category || '...'}</span>
              </div>
            </div>
          ))}
        </aside>

        {/* Call detail */}
        <main className="call-detail">
          {!selectedCall ? (
            <div className="empty-state">
              <p>Select a call from the queue to view details</p>
            </div>
          ) : (
            <div className="detail-content">
              {(selectedCall.escalated || selectedCall.analysis?.escalated) && (
                <div className="escalation-banner" style={{ background: '#fef2f2', border: '1px solid #ef4444', color: '#b91c1c', padding: '12px 16px', borderRadius: '8px', marginBottom: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <strong style={{ display: 'block', fontSize: '1.1rem', marginBottom: '4px' }}>⚠️ Human Takeover Required</strong>
                    <span>Reason: {selectedCall.escalationReason || selectedCall.analysis?.escalationReason}</span>
                  </div>
                  <button className="btn btn-danger take-over-btn" onClick={() => handleTakeOver(selectedCall)}>
                    🎙️ Connect Audio
                  </button>
                </div>
              )}
              
              <div className="detail-header">
                <h2>Call Details</h2>
                {!(selectedCall.escalated || selectedCall.analysis?.escalated) && (
                  <button className="btn btn-danger take-over-btn" onClick={() => handleTakeOver(selectedCall)}>
                    🎙️ Take Over
                  </button>
                )}
              </div>

              {/* Transcript */}
              <section className="detail-section">
                <h4>Transcript</h4>
                <p className="transcript-text">{selectedCall.fullTranscript || selectedCall.transcript}</p>
              </section>

              {/* AI Interpretation */}
              <section className="detail-section">
                <h4>AI Interpretation</h4>
                <div className="detail-grid">
                  <div className="detail-item" style={{ gridColumn: '1 / -1' }}>
                    <span className="detail-label">Issue Summary (editable)</span>
                    <textarea
                      className="detail-value"
                      value={editedSummary}
                      onChange={(e) => { setEditedSummary(e.target.value); setCorrectionSaved(false); }}
                      rows={2}
                      style={{ width: '100%', resize: 'vertical', padding: '8px', borderRadius: '6px', border: '1px solid var(--color-border, #333)', background: 'var(--color-surface, #1a1a2e)', color: 'inherit', fontFamily: 'inherit', fontSize: 'inherit' }}
                    />
                    <div style={{ display: 'flex', gap: '8px', marginTop: '8px', alignItems: 'center' }}>
                      <button className="btn btn-primary" onClick={handleCorrection} disabled={editedSummary === selectedCall.analysis?.issue_summary}>
                        💾 Save Correction
                      </button>
                      {correctionSaved && <span style={{ color: '#4ade80', fontSize: '0.85rem' }}>✅ Correction saved — will improve future calls</span>}
                    </div>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label">Category</span>
                    <span className="badge">{selectedCall.analysis?.category}</span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label">Dialect</span>
                    <span className="badge">{selectedCall.dialect?.dialect?.replace(/_/g, ' ')}</span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label">Sentiment</span>
                    <span className="badge" style={{ backgroundColor: sentimentColor(selectedCall.analysis?.sentiment), color: '#fff' }}>
                      {selectedCall.analysis?.sentiment}
                    </span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label">Urgency Score</span>
                    <div className="confidence-bar">
                      <div className="confidence-fill" style={{ width: `${selectedCall.analysis?.urgencyScore || 0}%`, backgroundColor: selectedCall.analysis?.urgencyScore >= 70 ? '#ef4444' : (selectedCall.analysis?.urgencyScore >= 40 ? '#fbbf24' : '#4ade80') }} />
                      <span className="confidence-text">{selectedCall.analysis?.urgencyScore || 0}/100</span>
                    </div>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label">Confidence</span>
                    <div className="confidence-bar">
                      <div className="confidence-fill" style={{ width: `${selectedCall.analysis?.confidence}%` }} />
                      <span className="confidence-text">{selectedCall.analysis?.confidence}%</span>
                    </div>
                  </div>
                </div>
              </section>

              {/* Acoustic Signals */}
              {selectedCall.acousticStats && (
                <section className="detail-section">
                  <h4>Acoustic Signals</h4>
                  <div className="detail-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
                    <div className="detail-item">
                      <span className="detail-label">Speech Rate</span>
                      <span className="detail-value">
                        {((selectedCall.transcript?.split(/\s+/).length || 0) / selectedCall.acousticStats.durationSec).toFixed(1)} w/s
                      </span>
                    </div>
                    <div className="detail-item">
                      <span className="detail-label">Volume (RMS)</span>
                      <span className="detail-value">{selectedCall.acousticStats.avgRms.toFixed(3)}</span>
                    </div>
                    <div className="detail-item">
                      <span className="detail-label">Vol. Variance</span>
                      <span className="detail-value">{selectedCall.acousticStats.rmsStdDev.toFixed(3)}</span>
                    </div>
                    <div className="detail-item">
                      <span className="detail-label">Avg Pitch</span>
                      <span className="detail-value">{Math.round(selectedCall.acousticStats.avgPitch)} Hz</span>
                    </div>
                  </div>
                </section>
              )}

              {/* Verification Question */}
              {selectedCall.analysis?.verification_question && (
                <section className="detail-section">
                  <h4>Verification Question</h4>
                  <p className="verification-question-text">"{selectedCall.analysis.verification_question}"</p>
                </section>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
