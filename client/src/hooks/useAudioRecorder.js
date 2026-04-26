import { useState, useRef, useCallback } from 'react';

export default function useAudioRecorder() {
  const [recording, setRecording] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const analyserRef = useRef(null);
  const animFrameRef = useRef(null);
  
  // Acoustic stats tracking
  const statsTrackerRef = useRef(null);

  const startRecording = useCallback(async (onAutoStop) => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
    mediaRecorderRef.current = mediaRecorder;
    chunksRef.current = [];

    // Set up audio level monitoring via AnalyserNode
    const audioCtx = new AudioContext();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 1024; // Better resolution for pitch
    source.connect(analyser);
    analyserRef.current = { audioCtx, analyser, source };

    statsTrackerRef.current = {
      rmsList: [],
      pitchList: [],
      silenceFrames: 0,
      totalFrames: 0,
      startTime: Date.now()
    };

    // Monitor audio level for visual feedback and feature extraction
    const timeData = new Uint8Array(analyser.frequencyBinCount);
    const freqData = new Uint8Array(analyser.frequencyBinCount);
    let hasSpoken = false;
    let continuousSilenceFrames = 0;
    const SILENCE_THRESHOLD = 0.02;
    const SILENCE_FRAMES_TO_STOP = 240; // Approx 4.0 seconds at 60fps

    const updateLevel = () => {
      analyser.getByteTimeDomainData(timeData);
      analyser.getByteFrequencyData(freqData);
      
      // Calculate RMS
      let sum = 0;
      for (let i = 0; i < timeData.length; i++) {
        const val = (timeData[i] - 128) / 128;
        sum += val * val;
      }
      const rms = Math.sqrt(sum / timeData.length);
      setAudioLevel(rms);
      
      const tracker = statsTrackerRef.current;
      if (tracker) {
        tracker.totalFrames++;
        tracker.rmsList.push(rms);
        
        // Silence detection
        if (rms < SILENCE_THRESHOLD) {
          tracker.silenceFrames++;
          if (hasSpoken) continuousSilenceFrames++;
        } else {
          hasSpoken = true;
          continuousSilenceFrames = 0;
        }
        
        // Auto-stop on silence (Real-time VAD)
        if (hasSpoken && continuousSilenceFrames > SILENCE_FRAMES_TO_STOP) {
          if (mediaRecorder.state === 'recording') {
            if (onAutoStop) onAutoStop();
            return; // Exit animation loop
          }
        }
        
        // Pitch estimation (dominant frequency)
        let maxVal = -1;
        let maxIndex = -1;
        for (let i = 0; i < freqData.length; i++) {
          if (freqData[i] > maxVal) {
            maxVal = freqData[i];
            maxIndex = i;
          }
        }
        // If not silent, record pitch
        if (maxVal > 50) {
          const dominantFreq = maxIndex * (audioCtx.sampleRate / analyser.fftSize);
          tracker.pitchList.push(dominantFreq);
        }
      }

      animFrameRef.current = requestAnimationFrame(updateLevel);
    };
    updateLevel();

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };

    mediaRecorder.start();
    setRecording(true);
  }, []);

  const stopRecording = useCallback(() => {
    return new Promise((resolve) => {
      const mediaRecorder = mediaRecorderRef.current;
      if (!mediaRecorder || mediaRecorder.state === 'inactive') {
        resolve({ audioBuffer: null, acousticStats: null });
        return;
      }

      mediaRecorder.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        const arrayBuffer = await blob.arrayBuffer();

        // Stop audio monitoring
        cancelAnimationFrame(animFrameRef.current);
        setAudioLevel(0);
        
        let acousticStats = null;
        if (statsTrackerRef.current) {
          const tracker = statsTrackerRef.current;
          const durationSec = (Date.now() - tracker.startTime) / 1000;
          
          const avgRms = tracker.rmsList.reduce((a, b) => a + b, 0) / (tracker.rmsList.length || 1);
          const rmsStdDev = Math.sqrt(tracker.rmsList.reduce((sq, n) => sq + Math.pow(n - avgRms, 2), 0) / (tracker.rmsList.length || 1));
          
          const avgPitch = tracker.pitchList.reduce((a, b) => a + b, 0) / (tracker.pitchList.length || 1);
          const pitchStdDev = Math.sqrt(tracker.pitchList.reduce((sq, n) => sq + Math.pow(n - avgPitch, 2), 0) / (tracker.pitchList.length || 1));
          
          const silenceRatio = tracker.silenceFrames / (tracker.totalFrames || 1);

          acousticStats = {
            durationSec,
            avgRms,
            rmsStdDev,
            avgPitch,
            pitchStdDev,
            silenceRatio
          };
        }

        if (analyserRef.current) {
          analyserRef.current.audioCtx.close();
          analyserRef.current = null;
        }

        // Stop all tracks
        mediaRecorder.stream.getTracks().forEach(t => t.stop());
        setRecording(false);
        resolve({ audioBuffer: arrayBuffer, acousticStats });
      };

      mediaRecorder.stop();
    });
  }, []);

  return { recording, audioLevel, startRecording, stopRecording };
}
