export type LanguageCode = 'en' | 'te' | 'hi' | 'ta' | 'kn' | 'ml' | 'other';
export type SupportedUILang = 'en' | 'te' | 'hi';

export type ComplaintCategory =
  | 'Garbage accumulation'
  | 'Drainage problems'
  | 'Water leakage'
  | 'Electricity interruptions'
  | 'Damaged streetlights'
  | 'Road damage'
  | 'Other civic issue';

export type Department =
  | 'Sanitation Department'
  | 'Municipal Administration'
  | 'Water Supply Department'
  | 'Electricity Department'
  | 'Municipal Corporation'
  | 'Roads and Infrastructure Department'
  | 'General Grievance Cell';

export type Priority = 'Low' | 'Medium' | 'High' | 'Critical';

export type ComplaintStatus =
  | 'Complaint Submitted'
  | 'AI Verified'
  | 'Forwarded to Department'
  | 'Department Reviewing'
  | 'Work in Progress'
  | 'Issue Resolved';

export type LocationSource = 'gps' | 'manual';

export const CATEGORY_TO_DEPT: Record<ComplaintCategory, Department> = {
  'Garbage accumulation': 'Sanitation Department',
  'Drainage problems': 'Municipal Administration',
  'Water leakage': 'Water Supply Department',
  'Electricity interruptions': 'Electricity Department',
  'Damaged streetlights': 'Municipal Corporation',
  'Road damage': 'Roads and Infrastructure Department',
  'Other civic issue': 'General Grievance Cell',
};

export const ALL_CATEGORIES = Object.keys(CATEGORY_TO_DEPT) as ComplaintCategory[];
export const ALL_DEPARTMENTS = Object.values(CATEGORY_TO_DEPT) as Department[];
export const ALL_PRIORITIES: Priority[] = ['Low', 'Medium', 'High', 'Critical'];

export const STAGES: ComplaintStatus[] = [
  'Complaint Submitted',
  'AI Verified',
  'Forwarded to Department',
  'Department Reviewing',
  'Work in Progress',
  'Issue Resolved',
];

export const COMPLAINT_CODE_REGEX = /^JSA-[0-9]{4}-[A-Z0-9]{6}$/;
export const MAX_EVIDENCE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_EVIDENCE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const EVIDENCE_URL_REGEX = /^(\/api\/evidence\/[a-zA-Z0-9_\-]+\.(jpg|png|webp))?$/;

export const LIMITS = {
  citizenNameMin: 1,
  citizenNameMax: 100,
  descriptionMin: 10,
  descriptionMax: 2000,
  summaryMin: 5,
  summaryMax: 500,
  recommendedActionMax: 400,
  locationAddressMin: 3,
  locationAddressMax: 400,
  locationAreaMax: 200,
  estimatedResolutionMax: 120,
  remarksMax: 1000,
} as const;

export const LANG_CONFIG: Record<
  SupportedUILang,
  {
    label: string;
    locale: string;
    greeting: string;
    inputPlaceholder: string;
    locationPlaceholder: string;
    clarificationFallback: string;
    askLocationPrompt: string;
  }
> = {
  en: {
    label: 'English',
    locale: 'en-IN',
    greeting: 'Hello! Welcome to JANASETU AI. Please tell me about your civic problem, or ask how to report an issue.',
    inputPlaceholder: 'Describe your problem or say hello...',
    locationPlaceholder: 'Enter street, area, landmark, and city...',
    clarificationFallback: 'Could you share a bit more detail about the civic issue you are facing (for example: water leakage, road damage, garbage, drainage, streetlights, or power outage)?',
    askLocationPrompt: 'Thank you. Please detect your location using GPS or enter the street/area address in the Location section before confirming your complaint.',
  },
  te: {
    label: 'తెలుగు',
    locale: 'te-IN',
    greeting: 'నమస్కారం! JANASETU AI కు స్వాగతం. దయచేసి మీ సమస్యను చెప్పండి లేదా ఎలా ఫిర్యాదు చేయాలో అడగండి.',
    inputPlaceholder: 'మీ సమస్యను వివరించండి లేదా నమస్కారం చెప్పండి...',
    locationPlaceholder: 'వీధి, ప్రాంతం, ల్యాండ్‌మార్క్ మరియు నగరం నమోదు చేయండి...',
    clarificationFallback: 'దయచేసి మీ సమస్య గురించి కొంచెం వివరంగా చెప్పండి (ఉదా: నీటి లీకేజీ, రోడ్డు గుంతలు, చెత్త, డ్రైనేజీ, వీధి దీపాలు లేదా విద్యుత్ సమస్య).',
    askLocationPrompt: 'ధన్యవాదాలు. దయచేసి GPS ద్వారా మీ స్థానాన్ని గుర్తించండి లేదా లొకేషన్ విభాగంలో చిరునామాను నమోదు చేసి ఫిర్యాదును నిర్ధారించండి.',
  },
  hi: {
    label: 'हिन्दी',
    locale: 'hi-IN',
    greeting: 'नमस्ते! JANASETU AI में आपका स्वागत है। कृपया अपनी नागरिक समस्या बताएं या शिकायत दर्ज करने के बारे में पूछें।',
    inputPlaceholder: 'अपनी समस्या लिखें या नमस्ते कहें...',
    locationPlaceholder: 'सड़क, क्षेत्र, लैंडमार्क और शहर दर्ज करें...',
    clarificationFallback: 'कृपया अपनी समस्या के बारे में थोड़ा और विस्तार से बताएं (जैसे: पानी का रिसाव, सड़क का गड्ढा, कचरा, नाली, स्ट्रीट लाइट या बिजली की समस्या)।',
    askLocationPrompt: 'धन्यवाद। कृपया GPS से अपना स्थान चुनें या स्थान अनुभाग में पूरा पता लिखकर शिकायत की पुष्टि करें।',
  },
};

export interface ClassifyResponse {
  intent: 'greeting' | 'complaint' | 'clarification' | 'general_question';
  detectedLanguage: LanguageCode;
  languageName: string;
  translatedToEnglish: string;
  replyInUserLanguage: string;
  needsLocation: boolean;
  category: ComplaintCategory | null;
  department: Department | null;
  priority: Priority | null;
  summary: string | null;
  recommendedAction: string | null;
  confidence: number;
}

export interface EvidenceAsset {
  url: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  originalName: string;
}

export interface LocationState {
  address: string;
  source: LocationSource;
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
}

export interface ComplaintRecord {
  id: string;
  complaintCode: string;
  citizenUid: string;
  citizenName: string;
  language: LanguageCode;
  category: ComplaintCategory;
  department: Department;
  priority: Priority;
  description: string;
  summary: string;
  recommendedAction: string;
  locationAddress: string;
  locationSource: LocationSource;
  latitude?: number;
  longitude?: number;
  locationAccuracyMeters?: number;
  evidenceUrl?: string;
  evidenceMimeType?: '' | 'image/jpeg' | 'image/png' | 'image/webp';
  evidenceSizeBytes?: number;
  status: ComplaintStatus;
  estimatedResolution?: string;
  remarks?: string;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export interface PublicTrackingRecord {
  complaintCode: string;
  category: ComplaintCategory;
  department: Department;
  priority: Priority;
  status: ComplaintStatus;
  summary: string;
  locationArea: string;
  estimatedResolution?: string;
  remarks?: string;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export interface StatusHistoryEvent {
  id: string;
  status: ComplaintStatus;
  department: string;
  remarks: string;
  updatedByUid: string;
  createdAt: Date | null;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  complaintCode: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: Date | null;
}

export function generateComplaintCode(): string {
  const year = new Date().getFullYear();
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `JSA-${year}-${suffix}`;
}

export function extractLocationArea(address: string): string {
  const clean = address.trim().replace(/\s+/g, ' ');
  if (clean.length <= LIMITS.locationAreaMax) return clean;
  return clean.slice(0, LIMITS.locationAreaMax - 3) + '...';
}

export const BOOTSTRAP_ADMIN_EMAIL = '26l31a43f1@gmail.com';
