// Grabación de voz para los mensajes de la organización (mantener pulsado
// para hablar). Usa MediaRecorder (AAC en Safari/iOS, Opus en Chrome) y, si el
// navegador lo permite, el dictado del sistema para sacar la transcripción.
export function recorderSupported() {
  return typeof window !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && typeof window.MediaRecorder !== 'undefined';
}

function pickMime() {
  const options = ['audio/mp4', 'audio/aac', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  return options.find((m) => window.MediaRecorder.isTypeSupported?.(m)) || '';
}

const blobToBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
  reader.onerror = reject;
  reader.readAsDataURL(blob);
});

// start() → { stop(): Promise<{ base64, mime, duration, transcript }>, cancel() }
export async function startRecording({ lang = 'es-ES', onLevel } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const mime = pickMime();
  const recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 48000 } : undefined);
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  const startedAt = performance.now();
  recorder.start(250);

  // Nivel de voz para animar el botón.
  let raf = null; let ctx = null;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    ctx = new Ctx();
    const analyser = ctx.createAnalyser(); analyser.fftSize = 256;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Uint8Array(analyser.frequencyBinCount);
    const loop = () => { analyser.getByteFrequencyData(buf); onLevel?.(buf.reduce((a, b) => a + b, 0) / buf.length / 255); raf = requestAnimationFrame(loop); };
    loop();
  } catch { /* sin nivel */ }

  // Transcripción con el dictado del navegador (si existe).
  let transcript = '';
  let recognition = null;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) {
    try {
      recognition = new SR();
      recognition.lang = lang; recognition.continuous = true; recognition.interimResults = false;
      recognition.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) transcript += `${e.results[i][0].transcript} `;
      };
      recognition.onerror = () => {};
      recognition.start();
    } catch { recognition = null; }
  }

  const cleanup = () => {
    cancelAnimationFrame(raf);
    try { ctx?.close(); } catch { /* nada */ }
    stream.getTracks().forEach((t) => t.stop());
    try { recognition?.stop(); } catch { /* nada */ }
  };

  return {
    mime: recorder.mimeType || mime,
    async stop() {
      const duration = (performance.now() - startedAt) / 1000;
      await new Promise((resolve) => { recorder.onstop = resolve; try { recorder.stop(); } catch { resolve(); } });
      // El dictado entrega el último trozo un poco después de parar.
      if (recognition) await new Promise((r) => setTimeout(r, 600));
      cleanup();
      const type = (recorder.mimeType || mime || 'audio/webm').split(';')[0];
      const blob = new Blob(chunks, { type });
      return { base64: await blobToBase64(blob), mime: type, duration, transcript: transcript.trim(), blob };
    },
    cancel() { try { recorder.stop(); } catch { /* nada */ } cleanup(); },
  };
}
