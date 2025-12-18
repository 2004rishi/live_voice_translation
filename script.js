// MedBridge Translator prototype
// Core responsibilities:
// - Browser speech recognition -> live transcript
// - Text translation via pluggable async translateText()
// - Text-to-speech playback of translated text

const state = {
  recognizing: false,
  recognition: null,
  partialTranscript: "",
  fullTranscript: "",
  lastTranslated: "",
  voices: [],
};

const sourceLangSelect = document.getElementById("sourceLang");
const targetLangSelect = document.getElementById("targetLang");
const toggleMicBtn = document.getElementById("toggleMic");
const micLabel = document.getElementById("micLabel");
const micState = document.getElementById("micState");
const liveTranscriptEl = document.getElementById("liveTranscript");
const manualInput = document.getElementById("manualInput");
const sendManualBtn = document.getElementById("sendManual");
const translatedTextEl = document.getElementById("translatedText");
const playAudioBtn = document.getElementById("playAudio");
const stopAudioBtn = document.getElementById("stopAudio");
const statusText = document.getElementById("statusText");
const logList = document.getElementById("logList");
const clearLogBtn = document.getElementById("clearLog");

// Minimal curated language set for demo (BCP-47 codes)
const LANG_OPTIONS = [
  { code: "en-US", label: "English (United States)" },
  { code: "es-ES", label: "Spanish (Spain)" },
  { code: "es-MX", label: "Spanish (Mexico)" },
  { code: "fr-FR", label: "French (France)" },
  { code: "pt-BR", label: "Portuguese (Brazil)" },
  { code: "ar-SA", label: "Arabic (Saudi Arabia)" },
  { code: "de-DE", label: "German" },
  { code: "hi-IN", label: "Hindi (India)" },
  { code: "zh-CN", label: "Chinese Mandarin (Simplified)" },
];

function populateLanguageSelects() {
  LANG_OPTIONS.forEach((opt) => {
    const from = document.createElement("option");
    from.value = opt.code;
    from.textContent = opt.label;
    sourceLangSelect.appendChild(from);

    const to = document.createElement("option");
    to.value = opt.code;
    to.textContent = opt.label;
    targetLangSelect.appendChild(to);
  });

  // Default typical encounter: provider English, patient Spanish
  sourceLangSelect.value = "en-US";
  targetLangSelect.value = "es-ES";
}

function setStatus(message) {
  statusText.textContent = message;
}

function setMicUI({ active, label, stateText, stateClass }) {
  state.recognizing = active;
  toggleMicBtn.classList.toggle("mic-active", !!active);
  micLabel.textContent = label;
  micState.textContent = stateText;
  micState.className = "mic-state " + stateClass;
}

function updateLiveTranscript(text, isFinal = false) {
  if (isFinal) {
    state.fullTranscript = (state.fullTranscript + " " + text).trim();
    state.partialTranscript = "";
  } else {
    state.partialTranscript = text;
  }
  const display =
    (state.fullTranscript + " " + state.partialTranscript).trim() || "";
  liveTranscriptEl.textContent =
    display || "Spoken words will appear here in real time…";
  liveTranscriptEl.classList.toggle("has-text", !!display);
}

function appendToLog({ sourceText, targetText, sourceLang, targetLang }) {
  const item = document.createElement("div");
  item.className = "log-item";

  const meta = document.createElement("div");
  meta.className = "log-meta";
  const now = new Date();
  const time = now.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
  const srcLangLabel =
    LANG_OPTIONS.find((l) => l.code === sourceLang)?.label || sourceLang;
  const trgLangLabel =
    LANG_OPTIONS.find((l) => l.code === targetLang)?.label || targetLang;

  meta.innerHTML = `
    <span class="log-speaker">${srcLangLabel} → ${trgLangLabel}</span>
    <span class="log-time">${time}</span>
  `;

  const src = document.createElement("div");
  src.className = "log-src";
  src.innerHTML = `<span class="log-label">Source</span><br>${escapeHtml(
    sourceText
  )}`;

  const trg = document.createElement("div");
  trg.className = "log-trg";
  trg.innerHTML = `<span class="log-label">Translated</span><br>${escapeHtml(
    targetText
  )}`;

  item.appendChild(meta);
  item.appendChild(src);
  item.appendChild(trg);

  logList.appendChild(item);
  logList.scrollTop = logList.scrollHeight;
}

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// ---- Speech recognition (Web Speech API) -------------------------------

function initSpeechRecognition() {
  const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;

  if (!SpeechRecognition) {
    setStatus(
      "Speech recognition not available in this browser. Use manual text input."
    );
    toggleMicBtn.disabled = true;
    micState.textContent = "Unavailable in this browser";
    micState.className = "mic-state mic-error";
    return;
  }

  const recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = sourceLangSelect.value;

  recognition.onstart = () => {
    setMicUI({
      active: true,
      label: "Listening… tap to stop",
      stateText: "Listening",
      stateClass: "mic-listening",
    });
    setStatus("Listening and transcribing speech in real time…");
  };

  recognition.onerror = (event) => {
    console.error("Speech recognition error:", event.error);
    setMicUI({
      active: false,
      label: "Start listening",
      stateText: "Error – " + event.error,
      stateClass: "mic-error",
    });
    setStatus(
      "Speech error: " +
        event.error +
        ". You can still type and translate manually."
    );
  };

  recognition.onend = () => {
    // Called when user stops or on error
    if (!state.recognizing) return;
    setMicUI({
      active: false,
      label: "Start listening",
      stateText: "Idle",
      stateClass: "mic-idle",
    });
    setStatus("Speech stopped. Tap again to resume.");
  };

  recognition.onresult = async (event) => {
    let finalTranscriptChunk = "";
    let interimTranscript = "";

    for (let i = event.resultIndex; i < event.results.length; ++i) {
      const result = event.results[i];
      if (result.isFinal) {
        finalTranscriptChunk += result[0].transcript;
      } else {
        interimTranscript += result[0].transcript;
      }
    }

    if (interimTranscript) {
      updateLiveTranscript(interimTranscript, false);
    }
    if (finalTranscriptChunk) {
      updateLiveTranscript(finalTranscriptChunk, true);
      await handleTextForTranslation(finalTranscriptChunk.trim());
    }
  };

  state.recognition = recognition;
}

function toggleMic() {
  if (!state.recognition) {
    initSpeechRecognition();
  }
  if (!state.recognition) return; // still not available

  if (state.recognizing) {
    state.recognizing = false;
    state.recognition.stop();
    setMicUI({
      active: false,
      label: "Start listening",
      stateText: "Stopped",
      stateClass: "mic-idle",
    });
    setStatus("Listening stopped.");
  } else {
    state.recognition.lang = sourceLangSelect.value;
    state.recognizing = true;
    state.recognition.start();
  }
}

// ---- Translation layer (pluggable) ------------------------------------

/**
 * Translate text using MyMemory free API (no API key needed).
 */
async function translateText({ text, from, to }) {
  if (!text.trim()) return "";
  if (from === to) return text;

  try {
    const fromLang = from.split('-')[0]; // en from en-US
    const toLang = to.split('-')[0];     // es from es-ES
    
    const response = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${fromLang}|${toLang}`
    );

    if (!response.ok) {
      throw new Error(`MyMemory API error: ${response.status}`);
    }

    const data = await response.json();
    
    if (data.responseStatus !== 200) {
      throw new Error(`Translation failed: ${data.responseDetails}`);
    }

    return data.responseData.translatedText;
  } catch (err) {
    console.error("MyMemory translation error:", err);
    throw err;
  }
}

async function handleTextForTranslation(text) {
  if (!text) return;
  const from = sourceLangSelect.value;
  const to = targetLangSelect.value;

  translatedTextEl.textContent = "Translating…";
  translatedTextEl.classList.add("has-text");
  setStatus("Translating text…");

  try {
    const translated = await translateText({ text, from, to });
    state.lastTranslated = translated;

    translatedTextEl.textContent = translated;
    translatedTextEl.classList.add("has-text");
    setStatus("Translation ready. You can play back audio in the target language.");

    appendToLog({
      sourceText: text,
      targetText: translated,
      sourceLang: from,
      targetLang: to,
    });

    speakTranslated(); // auto-play for a more fluid prototype
  } catch (err) {
    console.error("translateText error:", err);
    translatedTextEl.textContent =
      "Unable to translate right now. Please try again.";
    setStatus("Translation error: " + err.message);
  }
}

// ---- Text to Speech ----------------------------------------------------

function loadVoices() {
  state.voices = window.speechSynthesis
    ? window.speechSynthesis.getVoices()
    : [];
}

function speakTranslated() {
  if (!window.speechSynthesis) {
    setStatus("Text-to-speech is not available in this browser.");
    return;
  }

  const text = state.lastTranslated || translatedTextEl.textContent;
  if (!text) return;

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  const targetLang = targetLangSelect.value.split("-")[0];

  // Try to pick a voice that matches the target language
  const match =
    state.voices.find((v) => v.lang.startsWith(targetLang)) ||
    state.voices.find((v) => v.lang.toLowerCase().startsWith(targetLang)) ||
    null;

  if (match) {
    utterance.voice = match;
  }

  utterance.onstart = () => {
    setStatus("Playing translated audio…");
  };
  utterance.onend = () => {
    setStatus("Translation complete.");
  };
  utterance.onerror = (e) => {
    console.error("TTS error:", e.error);
    setStatus("Audio playback error: " + e.error);
  };

  window.speechSynthesis.speak(utterance);
}

function stopSpeaking() {
  if (window.speechSynthesis) {
    window.speechSynthesis.cancel();
    setStatus("Audio playback stopped.");
  }
}

// ---- Event wiring ------------------------------------------------------

function wireEvents() {
  toggleMicBtn.addEventListener("click", toggleMic);

  sendManualBtn.addEventListener("click", async () => {
    const text = manualInput.value.trim();
    if (!text) return;
    await handleTextForTranslation(text);
  });

  manualInput.addEventListener("keydown", async (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      const text = manualInput.value.trim();
      if (!text) return;
      await handleTextForTranslation(text);
    }
  });

  playAudioBtn.addEventListener("click", speakTranslated);
  stopAudioBtn.addEventListener("click", stopSpeaking);

  clearLogBtn.addEventListener("click", () => {
    logList.innerHTML = "";
  });

  sourceLangSelect.addEventListener("change", () => {
    if (state.recognizing && state.recognition) {
      state.recognition.lang = sourceLangSelect.value;
    }
  });

  if (window.speechSynthesis) {
    window.speechSynthesis.onvoiceschanged = () => {
      loadVoices();
    };
  }
}

// ---- Boot --------------------------------------------------------------

function init() {
  populateLanguageSelects();
  wireEvents();
  loadVoices();
  updateLiveTranscript("");
}

document.addEventListener("DOMContentLoaded", init);


