import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Send,
  Volume2,
  VolumeX,
  Square,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  LogIn,
  FileEdit,
  ArrowRight,
  Sparkles,
} from 'lucide-react';
import {
  ALL_CATEGORIES,
  ALL_PRIORITIES,
  CATEGORY_TO_DEPT,
  LANG_CONFIG,
  LIMITS,
  type ClassifyResponse,
  type ComplaintCategory,
  type ComplaintRecord,
  type EvidenceAsset,
  type LanguageCode,
  type LocationState,
  type Priority,
  type SupportedUILang,
} from '../shared/constants';
import { CameraEvidence } from './CameraEvidence';
import { LocationPicker } from './LocationPicker';
import { submitComplaintToFirestore } from '../lib/complaintsService';
import { formatUserFacingFirestoreError } from '../lib/firebase';
import type { User } from 'firebase/auth';

interface SpeechRecognitionResultItem {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionResultItem;
}
interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionErrorEventLike {
  error: string;
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface ChatMessage {
  id: string;
  sender: 'ai' | 'citizen';
  text: string;
  meta?: string;
  lang?: LanguageCode;
}

interface ReportPageProps {
  user: User | null;
  onSignIn: () => Promise<void>;
  onSubmitted: (ticket: ComplaintRecord) => void;
  onTrackTicket: (code: string) => void;
}

export const ReportPage: React.FC<ReportPageProps> = ({
  user,
  onSignIn,
  onSubmitted,
  onTrackTicket,
}) => {
  const [lang, setLang] = useState<SupportedUILang>('en');
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [ttsHint, setTtsHint] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [liveTranscript, setLiveTranscript] = useState('');

  const [typedText, setTypedText] = useState('');
  const [isClassifying, setIsClassifying] = useState(false);
  const [classifyError, setClassifyError] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: 'init', sender: 'ai', text: LANG_CONFIG.en.greeting },
  ]);

  // Structured draft fields (populated by AI or edited/entered manually)
  const [draftActive, setDraftActive] = useState(false);
  const [category, setCategory] = useState<ComplaintCategory>('Road damage');
  const [priority, setPriority] = useState<Priority>('Medium');
  const [description, setDescription] = useState('');
  const [summary, setSummary] = useState('');
  const [recommendedAction, setRecommendedAction] = useState('');
  const [detectedLanguage, setDetectedLanguage] = useState<LanguageCode>('en');
  const [citizenName, setCitizenName] = useState(user?.displayName || '');
  const [location, setLocation] = useState<LocationState>({
    address: '',
    source: 'manual',
  });
  const [evidence, setEvidence] = useState<EvidenceAsset | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedTicket, setSubmittedTicket] = useState<ComplaintRecord | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const submittingLockRef = useRef(false);
  const classifyingLockRef = useRef(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsRequestIdRef = useRef(0);
  const browserVoicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const speakTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (user?.displayName && !citizenName) {
      setCitizenName(user.displayName);
    }
  }, [user?.displayName, citizenName]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages, isClassifying]);

  const stopSpeaking = () => {
    ttsRequestIdRef.current += 1;
    if (speakTimerRef.current) {
      clearTimeout(speakTimerRef.current);
      speakTimerRef.current = null;
    }
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        audioRef.current.src = '';
      } catch {
        // ignore audio stop errors
      }
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore cancel errors
      }
    }
    setIsSpeaking(false);
    setSpeakingMsgId(null);
  };

  // Preload browser speechSynthesis voices & clean up on unmount
  useEffect(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const loadVoices = () => {
        try {
          browserVoicesRef.current = window.speechSynthesis.getVoices();
        } catch {
          // ignore
        }
      };
      loadVoices();
      window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
      return () => {
        window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
        try {
          recRef.current?.abort();
        } catch {
          // ignore cleanup errors
        }
        recRef.current = null;
        stopSpeaking();
      };
    }

    return () => {
      try {
        recRef.current?.abort();
      } catch {
        // ignore cleanup errors
      }
      recRef.current = null;
      stopSpeaking();
    };
  }, []);

  const pickBestBrowserVoice = (locale: string): SpeechSynthesisVoice | null => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
    const voices = browserVoicesRef.current.length
      ? browserVoicesRef.current
      : window.speechSynthesis.getVoices();
    if (!voices.length) return null;

    const targetLower = locale.toLowerCase();
    const prefix = targetLower.split('-')[0];
    return (
      voices.find((v) => v.lang.toLowerCase() === targetLower) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(`${prefix}-`) || v.lang.toLowerCase() === prefix) ||
      voices.find((v) => v.lang.toLowerCase() === 'en-in') ||
      voices.find((v) => v.lang.toLowerCase().startsWith('en-')) ||
      voices.find((v) => v.default) ||
      voices[0] ||
      null
    );
  };

  const speakWithBrowserFallback = (
    text: string,
    targetLang: LanguageCode,
    requestId: number,
    msgId?: string
  ) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setIsSpeaking(false);
      setSpeakingMsgId(null);
      setTtsHint('Voice output is not supported in this browser.');
      return;
    }

    const localeMap: Record<LanguageCode, string> = {
      en: 'en-IN',
      te: 'te-IN',
      hi: 'hi-IN',
      ta: 'ta-IN',
      kn: 'kn-IN',
      ml: 'ml-IN',
      other: 'en-IN',
    };
    const locale = localeMap[targetLang] || 'en-IN';
    const synth = window.speechSynthesis;

    try {
      if (synth.speaking || synth.pending) {
        synth.cancel();
      }
      const startSpeech = () => {
        if (ttsRequestIdRef.current !== requestId) return;
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = locale;
        const voice = pickBestBrowserVoice(locale);
        if (voice) {
          utterance.voice = voice;
        }
        utterance.rate = 0.98;
        utterance.pitch = 1;
        utterance.volume = 1;

        utterance.onstart = () => {
          if (ttsRequestIdRef.current !== requestId) return;
          setIsSpeaking(true);
          setSpeakingMsgId(msgId ?? null);
          setTtsHint(null);
        };
        utterance.onend = () => {
          if (ttsRequestIdRef.current !== requestId) return;
          setIsSpeaking(false);
          setSpeakingMsgId(null);
        };
        utterance.onerror = (event) => {
          if (ttsRequestIdRef.current !== requestId) return;
          setIsSpeaking(false);
          setSpeakingMsgId(null);
          if (event.error === 'not-allowed') {
            setTtsHint('Browser blocked autoplay audio. Tap "Listen" under the reply to hear it.');
          } else if (event.error !== 'canceled' && event.error !== 'interrupted') {
            setTtsHint('Could not play browser voice output. Tap "Listen" to retry.');
          }
        };

        try {
          synth.resume();
        } catch {
          // ignore
        }
        synth.speak(utterance);
      };

      // Small delay avoids Chrome silently dropping speech immediately after cancel()
      speakTimerRef.current = setTimeout(startSpeech, 60);
    } catch {
      setIsSpeaking(false);
      setSpeakingMsgId(null);
      setTtsHint('Could not play voice output on this device.');
    }
  };

  const speak = async (
    text: string,
    targetLang: LanguageCode = lang,
    msgId?: string,
    force = false
  ) => {
    const clean = text.trim();
    if (!clean) return;
    if (!force && !ttsEnabled) return;

    stopSpeaking();
    const requestId = ttsRequestIdRef.current;
    setTtsHint(null);
    setIsSpeaking(true);
    setSpeakingMsgId(msgId ?? null);

    // Primary: real server-side TTS (Sarvam Bulbul v3 / Gemini 3.8 Flash Lite TTS)
    const controller = new AbortController();
    ttsAbortRef.current = controller;
    try {
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: clean.slice(0, 800),
          language: targetLang,
        }),
        signal: controller.signal,
      });

      if (!resp.ok) {
        throw new Error(`TTS HTTP ${resp.status}`);
      }
      const blob = await resp.blob();
      if (ttsRequestIdRef.current !== requestId) return;
      if (!blob.size) {
        throw new Error('Empty audio response');
      }

      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = audioRef.current ?? new Audio();
      audioRef.current = audio;
      audio.src = url;
      audio.onended = () => {
        if (ttsRequestIdRef.current !== requestId) return;
        setIsSpeaking(false);
        setSpeakingMsgId(null);
        if (audioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          audioUrlRef.current = null;
        }
      };
      audio.onerror = () => {
        if (ttsRequestIdRef.current !== requestId) return;
        speakWithBrowserFallback(clean, targetLang, requestId, msgId);
      };

      try {
        await audio.play();
      } catch (playErr) {
        if (ttsRequestIdRef.current !== requestId) return;
        const name = playErr instanceof Error ? playErr.name : '';
        if (name === 'NotAllowedError') {
          setIsSpeaking(false);
          setSpeakingMsgId(null);
          setTtsHint('Browser paused automatic audio. Tap "Listen" under the reply to hear it.');
        } else {
          speakWithBrowserFallback(clean, targetLang, requestId, msgId);
        }
      }
    } catch (err) {
      if (ttsRequestIdRef.current !== requestId) return;
      if (err instanceof Error && err.name === 'AbortError') return;
      speakWithBrowserFallback(clean, targetLang, requestId, msgId);
    } finally {
      if (ttsAbortRef.current === controller) {
        ttsAbortRef.current = null;
      }
    }
  };

  const resetAll = (newLang: SupportedUILang = lang) => {
    try {
      recRef.current?.abort();
    } catch {
      // ignore
    }
    stopSpeaking();
    setIsListening(false);
    setLiveTranscript('');
    setVoiceError(null);
    setTtsHint(null);
    setClassifyError(null);
    setSubmitError(null);
    setTypedText('');
    setDraftActive(false);
    setDescription('');
    setSummary('');
    setRecommendedAction('');
    setDetectedLanguage(newLang);
    setLocation({ address: '', source: 'manual' });
    setEvidence(null);
    setConfirmed(false);
    setSubmittedTicket(null);
    setMessages([{ id: `init_${Date.now()}`, sender: 'ai', text: LANG_CONFIG[newLang].greeting }]);
  };

  const handleLanguageChange = (next: SupportedUILang) => {
    setLang(next);
    if (!draftActive && messages.length <= 1 && !submittedTicket) {
      resetAll(next);
    }
  };

  const sendMessage = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || classifyingLockRef.current || submittedTicket) return;

    classifyingLockRef.current = true;
    setClassifyError(null);
    setVoiceError(null);
    setTypedText('');
    setLiveTranscript('');

    setMessages((prev) => [
      ...prev,
      { id: `c_${Date.now()}`, sender: 'citizen', text: clean },
    ]);
    setIsClassifying(true);

    try {
      const resp = await fetch('/api/classify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: clean,
          preferredLanguage: lang,
          hasLocation: location.address.trim().length >= LIMITS.locationAddressMin,
          locationAddress: location.address.trim(),
        }),
      });

      const data = (await resp.json().catch(() => ({}))) as Partial<ClassifyResponse> & {
        error?: string;
      };

      if (!resp.ok) {
        throw new Error(data.error || `Classification request failed (HTTP ${resp.status}).`);
      }

      const aiReply = data.replyInUserLanguage || LANG_CONFIG[lang].clarificationFallback;
      const metaLabel =
        data.intent === 'greeting'
          ? 'Greeting'
          : data.intent === 'clarification'
            ? 'Needs more detail'
            : data.intent === 'general_question'
              ? 'Information'
              : data.category
                ? `Detected: ${data.category} · ${data.languageName || data.detectedLanguage}`
                : undefined;

      const detected = (data.detectedLanguage as LanguageCode) || lang;
      const aiMsgId = `a_${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        {
          id: aiMsgId,
          sender: 'ai',
          text: aiReply,
          meta: metaLabel,
          lang: detected,
        },
      ]);

      void speak(aiReply, detected, aiMsgId);

      // Strictly ONLY populate draft complaint when AI confirms intent === 'complaint'
      if (data.intent === 'complaint' && data.category) {
        setDraftActive(true);
        setCategory(data.category);
        setPriority(data.priority || 'Medium');
        setDetectedLanguage(detected);
        setDescription(clean);
        setSummary(data.summary || data.translatedToEnglish || clean);
        setRecommendedAction(
          data.recommendedAction ||
            'Inspect the reported location and assign the appropriate municipal team.'
        );
        setConfirmed(false);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to analyze your message right now. You can use the manual form on the right.';
      setClassifyError(msg);
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          sender: 'ai',
          text: 'I could not reach the classification service just now. Please retry or click "Fill Form Manually" to submit your complaint directly.',
        },
      ]);
    } finally {
      setIsClassifying(false);
      classifyingLockRef.current = false;
    }
  };

  const toggleMic = () => {
    setVoiceError(null);
    if (isListening) {
      try {
        recRef.current?.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setVoiceError(
        'Voice recognition is not supported in this browser. Please type your complaint below or use Chrome/Edge on HTTPS.'
      );
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = LANG_CONFIG[lang].locale;
      rec.interimResults = true;
      rec.continuous = false;

      let finalText = '';

      rec.onresult = (event) => {
        let interim = '';
        for (let i = 0; i < event.results.length; i++) {
          const item = event.results[i];
          if (item.isFinal) {
            finalText += item[0].transcript + ' ';
          } else {
            interim += item[0].transcript;
          }
        }
        setLiveTranscript((finalText + interim).trim());
      };

      rec.onerror = (event) => {
        setIsListening(false);
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setVoiceError(
            'Microphone permission was denied. Allow microphone access in browser settings or type your message below.'
          );
        } else if (event.error === 'no-speech') {
          setVoiceError('No speech was detected. Please try speaking closer to the microphone.');
        } else if (event.error === 'audio-capture') {
          setVoiceError('No microphone was found on this device. You can type your message below.');
        } else if (event.error === 'network') {
          setVoiceError('Voice recognition hit a network error. Please type your message below or retry.');
        } else if (event.error !== 'aborted') {
          setVoiceError(`Voice recognition stopped (${event.error}). You can retry or type below.`);
        }
      };

      rec.onend = () => {
        setIsListening(false);
        recRef.current = null;
        const textToSend = finalText.trim();
        if (textToSend) {
          void sendMessage(textToSend);
        }
      };

      recRef.current = rec;
      setLiveTranscript('');
      setIsListening(true);
      rec.start();
    } catch {
      setIsListening(false);
      setVoiceError('Could not start voice recording. Please type your complaint instead.');
    }
  };

  const handleOpenManualForm = () => {
    setDraftActive(true);
    setConfirmed(false);
    setSubmitError(null);
    if (!recommendedAction) {
      setRecommendedAction('Inspect the reported location and assign the appropriate field team.');
    }
  };

  const handleInlineSignIn = async () => {
    setSubmitError(null);
    setSigningIn(true);
    try {
      await onSignIn();
    } catch {
      setSubmitError('Google sign-in was cancelled or failed. Please try again to submit your complaint.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingLockRef.current) return;
    setSubmitError(null);

    if (!user) {
      setSubmitError('Please sign in with Google before submitting so your complaint can be saved and tracked.');
      return;
    }

    const cleanDesc = description.trim();
    const cleanAddr = location.address.trim();

    if (cleanDesc.length < LIMITS.descriptionMin) {
      setSubmitError(`Please enter a complaint description of at least ${LIMITS.descriptionMin} characters.`);
      return;
    }
    if (cleanAddr.length < LIMITS.locationAddressMin) {
      setSubmitError('Please detect your location or enter a readable street/area address.');
      return;
    }
    if (!confirmed) {
      setSubmitError('Please check the confirmation box to confirm these complaint details before submitting.');
      return;
    }

    submittingLockRef.current = true;
    setIsSubmitting(true);

    try {
      const department = CATEGORY_TO_DEPT[category];
      const finalSummary = (summary.trim() || cleanDesc).slice(0, LIMITS.summaryMax);
      const saved = await submitComplaintToFirestore({
        citizenUid: user.uid,
        citizenName: citizenName.trim() || user.displayName || 'Citizen',
        language: detectedLanguage || lang,
        category,
        department,
        priority,
        description: cleanDesc,
        summary: finalSummary,
        recommendedAction:
          recommendedAction.trim() ||
          `Assign ${department} field staff to verify and resolve this issue.`,
        location: {
          ...location,
          address: cleanAddr,
        },
        evidence,
      });

      setSubmittedTicket(saved);
      onSubmitted(saved);
    } catch (err) {
      setSubmitError(formatUserFacingFirestoreError(err));
    } finally {
      setIsSubmitting(false);
      submittingLockRef.current = false;
    }
  };

  if (submittedTicket) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12">
        <div className="glass-panel rounded-3xl p-8 space-y-6 border-emerald-400/35">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-8 h-8 text-emerald-400 shrink-0" />
            <div>
              <h1 className="text-2xl font-bold text-white">Complaint Registered</h1>
              <p className="text-sm text-slate-300 mt-1">
                Your complaint has been saved to the database and routed to the {submittedTicket.department}.
              </p>
            </div>
          </div>

          <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-5 space-y-3 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-800">
              <span className="text-slate-400">Complaint ID</span>
              <span className="font-mono text-2xl font-semibold text-cyan-300 tabular-nums">
                {submittedTicket.complaintCode}
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Category</span>
              <span className="text-white font-medium text-right">{submittedTicket.category}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Department</span>
              <span className="text-cyan-200 font-medium text-right">{submittedTicket.department}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Priority</span>
              <span className="text-amber-300 font-medium">{submittedTicket.priority}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Status</span>
              <span className="text-emerald-300 font-medium">{submittedTicket.status}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Location</span>
              <span className="text-slate-200 text-right max-w-[65%]">{submittedTicket.locationAddress}</span>
            </div>
            {submittedTicket.evidenceUrl && (
              <div className="pt-2">
                <img
                  src={submittedTicket.evidenceUrl}
                  alt="Submitted complaint evidence"
                  className="max-h-48 rounded-xl border border-slate-700 object-contain"
                  referrerPolicy="no-referrer"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => onTrackTicket(submittedTicket.complaintCode)}
              className="glow-btn flex-1 py-3 px-5 rounded-xl font-semibold text-sm text-white inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              Track This Complaint <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => resetAll(lang)}
              className="px-5 py-3 rounded-xl border border-slate-700 text-sm font-medium text-slate-200 hover:border-cyan-400/50 whitespace-nowrap"
            >
              Report Another Issue
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white">Report a Civic Issue</h1>
          <p className="text-sm text-slate-400 mt-1">
            Speak or type in English, Telugu, or Hindi. Review and confirm all details before submitting.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="glass-panel rounded-xl p-1 flex items-center gap-1" role="group" aria-label="Language selector">
            {(Object.entries(LANG_CONFIG) as Array<[SupportedUILang, (typeof LANG_CONFIG)[SupportedUILang]]>).map(
              ([code, cfg]) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => handleLanguageChange(code)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    lang === code ? 'glow-btn text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {cfg.label}
                </button>
              )
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              if (ttsEnabled) {
                stopSpeaking();
                setTtsEnabled(false);
              } else {
                setTtsEnabled(true);
                setTtsHint(null);
              }
            }}
            className={`h-9 px-3 rounded-xl border text-xs inline-flex items-center gap-1.5 whitespace-nowrap ${
              isSpeaking
                ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-700 bg-slate-900/70 text-slate-200 hover:border-cyan-400/50'
            }`}
            title={ttsEnabled ? 'Mute voice replies' : 'Enable voice replies'}
          >
            {ttsEnabled ? (
              <Volume2 className={`w-4 h-4 text-cyan-300 ${isSpeaking ? 'animate-pulse' : ''}`} />
            ) : (
              <VolumeX className="w-4 h-4 text-slate-400" />
            )}
            {isSpeaking ? 'Speaking...' : ttsEnabled ? 'Voice On' : 'Muted'}
          </button>

          <button
            type="button"
            onClick={() => resetAll(lang)}
            className="h-9 px-3 rounded-xl border border-slate-700 bg-slate-900/70 text-xs text-slate-200 hover:border-cyan-400/50 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
        </div>
      </div>

      <div className="grid lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: Voice & Conversation + Camera + Location */}
        <div className="lg:col-span-6 space-y-6">
          {/* Voice Control Card */}
          <div className="glass-panel rounded-2xl p-6 text-center space-y-4">
            <button
              type="button"
              onClick={toggleMic}
              aria-label={isListening ? 'Stop listening' : 'Start speaking'}
              className={`mx-auto h-20 w-20 rounded-full flex items-center justify-center transition-all ${
                isListening
                  ? 'bg-rose-600 ring-4 ring-rose-400/35 shadow-[0_0_32px_rgba(225,29,72,0.55)]'
                  : 'glow-btn'
              }`}
            >
              {isListening ? (
                <MicOff className="w-8 h-8 text-white" />
              ) : (
                <Mic className="w-8 h-8 text-white" />
              )}
            </button>

            <div className="flex justify-center gap-1.5 h-7 items-center" aria-hidden="true">
              {[0.3, 0.7, 1, 0.5, 0.9, 0.4, 0.8, 0.6].map((h, i) => (
                <span
                  key={i}
                  style={{ height: isListening ? `${h * 26}px` : '5px', animationDelay: `${i * 80}ms` }}
                  className={`w-1 rounded-full ${isListening ? 'bg-cyan-300 animate-wave' : 'bg-cyan-500/30'}`}
                />
              ))}
            </div>

            <div className="flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={toggleMic}
                className="glow-btn px-4 py-2 rounded-xl text-sm font-semibold text-white whitespace-nowrap"
              >
                {isListening ? 'Stop Listening' : 'Start Speaking'}
              </button>
              <button
                type="button"
                onClick={handleOpenManualForm}
                className="px-4 py-2 rounded-xl border border-slate-700 bg-slate-900/70 text-xs font-medium text-slate-200 hover:border-cyan-400/50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <FileEdit className="w-3.5 h-3.5" /> Fill Form Manually
              </button>
            </div>

            {liveTranscript && (
              <div className="p-3 rounded-xl bg-slate-950/80 border border-cyan-400/30 text-left text-sm">
                <div className="text-[11px] text-cyan-300 font-semibold">Live Transcription</div>
                <div className="mt-1 text-slate-100">{liveTranscript}</div>
              </div>
            )}

            {voiceError && (
              <div
                role="alert"
                className="flex items-start gap-2 p-3 rounded-xl bg-amber-950/45 border border-amber-500/40 text-xs text-amber-200 text-left"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                <span>{voiceError}</span>
              </div>
            )}
          </div>

          {/* Chat Assistant */}
          <div className="glass-panel rounded-2xl p-5 space-y-4">
            <div className="h-60 overflow-y-auto space-y-3 pr-1">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.sender === 'citizen' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[85%] px-4 py-2.5 rounded-2xl text-sm leading-relaxed ${
                      m.sender === 'citizen'
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-950/85 border border-slate-800 text-slate-100'
                    }`}
                  >
                    {m.text}
                  </div>
                  <div className="flex items-center gap-2 mt-1 px-1">
                    {m.meta && (
                      <span className="text-[11px] text-slate-400">{m.meta}</span>
                    )}
                    {m.sender === 'ai' && (
                      <button
                        type="button"
                        onClick={() => {
                          if (speakingMsgId === m.id && isSpeaking) {
                            stopSpeaking();
                          } else {
                            void speak(m.text, m.lang || lang, m.id, true);
                          }
                        }}
                        className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:text-cyan-200 transition-colors"
                        aria-label={speakingMsgId === m.id && isSpeaking ? 'Stop speaking' : 'Listen to this message'}
                      >
                        {speakingMsgId === m.id && isSpeaking ? (
                          <>
                            <Square className="w-2.5 h-2.5 fill-current" /> Stop
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-3 h-3" /> Listen
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {isClassifying && (
                <div className="flex items-center gap-2 text-xs text-cyan-300 px-1">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Understanding your message...</span>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {ttsHint && (
              <div
                role="status"
                className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-950/40 border border-amber-500/35 text-xs text-amber-200"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                <span>{ttsHint}</span>
              </div>
            )}

            {classifyError && (
              <div
                role="alert"
                className="flex items-start gap-2 p-3 rounded-xl bg-rose-950/45 border border-rose-500/35 text-xs text-rose-200"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{classifyError}</span>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(typedText);
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={typedText}
                onChange={(e) => setTypedText(e.target.value)}
                placeholder={LANG_CONFIG[lang].inputPlaceholder}
                maxLength={LIMITS.descriptionMax}
                disabled={isClassifying}
                className="flex-1 rounded-xl bg-slate-950 border border-slate-700 px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={isClassifying || !typedText.trim()}
                aria-label="Send message"
                className="glow-btn px-4 rounded-xl flex items-center justify-center text-white"
              >
                {isClassifying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </button>
            </form>
          </div>
        </div>

        {/* Right Column: Evidence, Location & Confirmed Submission Form */}
        <div className="lg:col-span-6 space-y-6">
          <LocationPicker
            location={location}
            onLocationChange={setLocation}
            placeholder={LANG_CONFIG[lang].locationPlaceholder}
            disabled={isSubmitting}
          />

          <CameraEvidence
            evidence={evidence}
            onEvidenceChange={setEvidence}
            disabled={isSubmitting}
          />

          {!draftActive ? (
            <div className="glass-panel rounded-2xl p-8 text-center space-y-3">
              <Sparkles className="w-8 h-8 text-cyan-300 mx-auto" />
              <h2 className="text-lg font-bold text-white">Ready to Review & Submit</h2>
              <p className="text-sm text-slate-300 max-w-md mx-auto">
                Describe a real civic problem in the chat or voice box. Greetings and unclear messages will never create a complaint automatically.
              </p>
              <button
                type="button"
                onClick={handleOpenManualForm}
                className="mt-2 px-4 py-2 rounded-xl border border-cyan-400/40 bg-cyan-500/10 text-xs font-semibold text-cyan-200 hover:border-cyan-300 whitespace-nowrap"
              >
                Or Fill Complaint Details Manually
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmitComplaint} className="glass-panel rounded-2xl p-6 space-y-5 border-cyan-400/35">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
                <h2 className="text-lg font-bold text-white">Confirm Complaint Details</h2>
                <span className="text-xs text-slate-400">
                  Department: <strong className="text-cyan-300 font-semibold">{CATEGORY_TO_DEPT[category]}</strong>
                </span>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="category-select" className="text-xs text-slate-300 font-medium">
                    Complaint Category
                  </label>
                  <select
                    id="category-select"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as ComplaintCategory)}
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
                  >
                    {ALL_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="priority-select" className="text-xs text-slate-300 font-medium">
                    Priority
                  </label>
                  <select
                    id="priority-select"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as Priority)}
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
                  >
                    {ALL_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="citizen-name-input" className="text-xs text-slate-300 font-medium">
                    Your Name (Optional)
                  </label>
                  <input
                    id="citizen-name-input"
                    type="text"
                    maxLength={LIMITS.citizenNameMax}
                    value={citizenName}
                    onChange={(e) => setCitizenName(e.target.value)}
                    placeholder="Citizen name"
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="lang-select" className="text-xs text-slate-300 font-medium">
                    Preferred Language
                  </label>
                  <select
                    id="lang-select"
                    value={detectedLanguage}
                    onChange={(e) => setDetectedLanguage(e.target.value as LanguageCode)}
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
                  >
                    <option value="en">English</option>
                    <option value="te">Telugu (తెలుగు)</option>
                    <option value="hi">Hindi (हिन्दी)</option>
                    <option value="ta">Tamil</option>
                    <option value="kn">Kannada</option>
                    <option value="ml">Malayalam</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="description-input" className="text-xs text-slate-300 font-medium">
                  Complaint Description
                </label>
                <textarea
                  id="description-input"
                  rows={3}
                  minLength={LIMITS.descriptionMin}
                  maxLength={LIMITS.descriptionMax}
                  required
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    if (!summary) setSummary(e.target.value.slice(0, LIMITS.summaryMax));
                  }}
                  placeholder="Describe the civic issue clearly (at least 10 characters)..."
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none resize-y"
                />
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>Minimum {LIMITS.descriptionMin} characters</span>
                  <span className="tabular-nums">{description.length}/{LIMITS.descriptionMax}</span>
                </div>
              </div>

              {recommendedAction && (
                <div className="text-xs text-slate-300 bg-slate-950/70 border border-slate-800 rounded-xl p-3">
                  <span className="text-slate-400">Suggested response: </span>
                  {recommendedAction}
                </div>
              )}

              <div className="flex items-start gap-2.5 pt-1">
                <input
                  id="confirm-checkbox"
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-slate-600 bg-slate-950 text-cyan-400 focus:ring-cyan-400"
                />
                <label htmlFor="confirm-checkbox" className="text-xs text-slate-300 leading-relaxed">
                  I confirm that the category, description, location{evidence ? ', and photo evidence' : ''} above are accurate and ready to submit.
                </label>
              </div>

              {submitError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                  <span>{submitError}</span>
                </div>
              )}

              {!user ? (
                <div className="space-y-3 pt-1">
                  <p className="text-xs text-slate-300">
                    Sign in with Google to securely save your complaint, get a unique tracking ID, and receive status updates. Your drafted details will stay right here.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleInlineSignIn()}
                    disabled={signingIn}
                    className="glow-btn w-full py-3 rounded-xl font-semibold text-sm text-white inline-flex items-center justify-center gap-2"
                  >
                    {signingIn ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
                    {signingIn ? 'Signing in...' : 'Sign in with Google to Submit'}
                  </button>
                </div>
              ) : (
                <button
                  type="submit"
                  disabled={isSubmitting || !confirmed}
                  className="glow-btn w-full py-3.5 rounded-xl font-semibold text-sm text-white inline-flex items-center justify-center gap-2"
                >
                  {isSubmitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  {isSubmitting ? 'Saving Complaint...' : 'Confirm & Submit Complaint'}
                </button>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
