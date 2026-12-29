import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  COMPLAINT_CODE_REGEX,
  extractLocationArea,
  generateComplaintCode,
  LIMITS,
  type ComplaintCategory,
  type ComplaintRecord,
  type ComplaintStatus,
  type Department,
  type EvidenceAsset,
  type LanguageCode,
  type LocationState,
  type NotificationRecord,
  type Priority,
  type PublicTrackingRecord,
  type StatusHistoryEvent,
} from '../shared/constants';

function toDateOrNull(val: unknown): Date | null {
  if (val instanceof Timestamp) return val.toDate();
  if (val && typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate();
  }
  return null;
}

function mapComplaintDoc(id: string, data: Record<string, unknown>): ComplaintRecord {
  return {
    id,
    complaintCode: String(data.complaintCode || id),
    citizenUid: String(data.citizenUid || ''),
    citizenName: String(data.citizenName || 'Citizen'),
    language: (data.language as LanguageCode) || 'en',
    category: data.category as ComplaintCategory,
    department: data.department as Department,
    priority: data.priority as Priority,
    description: String(data.description || ''),
    summary: String(data.summary || ''),
    recommendedAction: String(data.recommendedAction || ''),
    locationAddress: String(data.locationAddress || ''),
    locationSource: (data.locationSource as 'gps' | 'manual') || 'manual',
    latitude: typeof data.latitude === 'number' ? data.latitude : undefined,
    longitude: typeof data.longitude === 'number' ? data.longitude : undefined,
    locationAccuracyMeters:
      typeof data.locationAccuracyMeters === 'number' ? data.locationAccuracyMeters : undefined,
    evidenceUrl: typeof data.evidenceUrl === 'string' && data.evidenceUrl ? data.evidenceUrl : undefined,
    evidenceMimeType: (data.evidenceMimeType as '' | 'image/jpeg' | 'image/png' | 'image/webp') || undefined,
    evidenceSizeBytes: typeof data.evidenceSizeBytes === 'number' ? data.evidenceSizeBytes : undefined,
    status: data.status as ComplaintStatus,
    estimatedResolution: typeof data.estimatedResolution === 'string' ? data.estimatedResolution : undefined,
    remarks: typeof data.remarks === 'string' ? data.remarks : undefined,
    createdAt: toDateOrNull(data.createdAt),
    updatedAt: toDateOrNull(data.updatedAt),
  };
}

export interface SubmitComplaintInput {
  citizenUid: string;
  citizenName: string;
  language: LanguageCode;
  category: ComplaintCategory;
  department: Department;
  priority: Priority;
  description: string;
  summary: string;
  recommendedAction: string;
  location: LocationState;
  evidence: EvidenceAsset | null;
}

export async function submitComplaintToFirestore(
  input: SubmitComplaintInput
): Promise<ComplaintRecord> {
  const complaintCode = generateComplaintCode();
  const complaintRef = doc(db, 'complaints', complaintCode);
  const publicRef = doc(db, 'publicTracking', complaintCode);
  const historyRef = doc(db, 'complaints', complaintCode, 'history', 'evt_initial');
  const notifRef = doc(db, 'notifications', `notif_${complaintCode}_created`);

  const safeName = (input.citizenName.trim() || 'Citizen').slice(0, LIMITS.citizenNameMax);
  const safeDesc = input.description.trim().slice(0, LIMITS.descriptionMax);
  const safeSummary = (input.summary.trim() || safeDesc).slice(0, LIMITS.summaryMax);
  const safeAction = (
    input.recommendedAction.trim() ||
    'Inspect the reported location and assign the appropriate field team.'
  ).slice(0, LIMITS.recommendedActionMax);
  const safeAddress = input.location.address.trim().slice(0, LIMITS.locationAddressMax);
  const safeArea = extractLocationArea(safeAddress);

  const complaintPayload: Record<string, unknown> = {
    complaintCode,
    citizenUid: input.citizenUid,
    citizenName: safeName,
    language: input.language,
    category: input.category,
    department: input.department,
    priority: input.priority,
    description: safeDesc,
    summary: safeSummary,
    recommendedAction: safeAction,
    locationAddress: safeAddress,
    locationSource: input.location.source,
    status: 'Forwarded to Department',
    estimatedResolution: '',
    remarks: `Complaint registered and routed to ${input.department}.`,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (
    input.location.source === 'gps' &&
    typeof input.location.latitude === 'number' &&
    typeof input.location.longitude === 'number'
  ) {
    complaintPayload.latitude = Number(input.location.latitude.toFixed(6));
    complaintPayload.longitude = Number(input.location.longitude.toFixed(6));
    if (typeof input.location.accuracyMeters === 'number') {
      complaintPayload.locationAccuracyMeters = Math.round(input.location.accuracyMeters);
    }
  }

  if (input.evidence) {
    complaintPayload.evidenceUrl = input.evidence.url;
    complaintPayload.evidenceMimeType = input.evidence.mimeType;
    complaintPayload.evidenceSizeBytes = input.evidence.sizeBytes;
  }

  const publicPayload: Record<string, unknown> = {
    complaintCode,
    category: input.category,
    department: input.department,
    priority: input.priority,
    status: 'Forwarded to Department',
    summary: safeSummary,
    locationArea: safeArea,
    estimatedResolution: '',
    remarks: `Complaint registered and routed to ${input.department}.`,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const historyPayload = {
    status: 'Forwarded to Department',
    department: input.department,
    remarks: `Submitted by citizen and forwarded to ${input.department}.`,
    updatedByUid: input.citizenUid,
    createdAt: serverTimestamp(),
  };

  const notifPayload = {
    userId: input.citizenUid,
    complaintCode,
    title: `Complaint Registered (${complaintCode})`,
    message: `Your ${input.category.toLowerCase()} report was routed to the ${input.department}.`,
    read: false,
    createdAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(complaintRef, complaintPayload);
  batch.set(publicRef, publicPayload);
  batch.set(historyRef, historyPayload);
  batch.set(notifRef, notifPayload);

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `complaints/${complaintCode}`);
  }

  const now = new Date();
  return {
    id: complaintCode,
    complaintCode,
    citizenUid: input.citizenUid,
    citizenName: safeName,
    language: input.language,
    category: input.category,
    department: input.department,
    priority: input.priority,
    description: safeDesc,
    summary: safeSummary,
    recommendedAction: safeAction,
    locationAddress: safeAddress,
    locationSource: input.location.source,
    latitude: complaintPayload.latitude as number | undefined,
    longitude: complaintPayload.longitude as number | undefined,
    locationAccuracyMeters: complaintPayload.locationAccuracyMeters as number | undefined,
    evidenceUrl: input.evidence?.url,
    evidenceMimeType: input.evidence?.mimeType,
    evidenceSizeBytes: input.evidence?.sizeBytes,
    status: 'Forwarded to Department',
    estimatedResolution: '',
    remarks: String(complaintPayload.remarks),
    createdAt: now,
    updatedAt: now,
  };
}

export async function trackComplaintByCode(rawCode: string): Promise<{
  publicRecord: PublicTrackingRecord | null;
  fullRecord: ComplaintRecord | null;
  history: StatusHistoryEvent[];
}> {
  const code = rawCode.trim().toUpperCase();
  if (!COMPLAINT_CODE_REGEX.test(code)) {
    throw new Error('Please enter a valid Complaint ID (format: JSA-2026-AB12CD).');
  }

  let publicRecord: PublicTrackingRecord | null = null;
  try {
    const snap = await getDoc(doc(db, 'publicTracking', code));
    if (snap.exists()) {
      const d = snap.data();
      publicRecord = {
        complaintCode: String(d.complaintCode || code),
        category: d.category as ComplaintCategory,
        department: d.department as Department,
        priority: d.priority as Priority,
        status: d.status as ComplaintStatus,
        summary: String(d.summary || ''),
        locationArea: String(d.locationArea || ''),
        estimatedResolution: typeof d.estimatedResolution === 'string' ? d.estimatedResolution : undefined,
        remarks: typeof d.remarks === 'string' ? d.remarks : undefined,
        createdAt: toDateOrNull(d.createdAt),
        updatedAt: toDateOrNull(d.updatedAt),
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `publicTracking/${code}`);
  }

  if (!publicRecord) {
    return { publicRecord: null, fullRecord: null, history: [] };
  }

  let fullRecord: ComplaintRecord | null = null;
  let history: StatusHistoryEvent[] = [];
  try {
    const compSnap = await getDoc(doc(db, 'complaints', code));
    if (compSnap.exists()) {
      fullRecord = mapComplaintDoc(compSnap.id, compSnap.data());
      const histSnap = await getDocs(
        query(collection(db, 'complaints', code, 'history'), limit(30))
      );
      history = histSnap.docs
        .map((h) => {
          const hd = h.data();
          return {
            id: h.id,
            status: hd.status as ComplaintStatus,
            department: String(hd.department || ''),
            remarks: String(hd.remarks || ''),
            updatedByUid: String(hd.updatedByUid || ''),
            createdAt: toDateOrNull(hd.createdAt),
          };
        })
        .sort((a, b) => (a.createdAt?.getTime() || 0) - (b.createdAt?.getTime() || 0));
    }
  } catch {
    // Public tracking remains available when viewer is not the complaint owner/admin
  }

  return { publicRecord, fullRecord, history };
}

export async function fetchCitizenComplaints(uid: string): Promise<ComplaintRecord[]> {
  try {
    const q = query(
      collection(db, 'complaints'),
      where('citizenUid', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapComplaintDoc(d.id, d.data()))
      .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'complaints');
  }
}

export async function fetchAllComplaintsForAdmin(): Promise<ComplaintRecord[]> {
  try {
    const q = query(collection(db, 'complaints'), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapComplaintDoc(d.id, d.data()))
      .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'complaints');
  }
}

export async function updateComplaintAsAdmin(params: {
  complaint: ComplaintRecord;
  adminUid: string;
  status: ComplaintStatus;
  department: Department;
  priority: Priority;
  estimatedResolution: string;
  remarks: string;
}): Promise<void> {
  const { complaint, adminUid, status, department, priority } = params;
  const code = complaint.complaintCode;
  const safeEst = params.estimatedResolution.trim().slice(0, LIMITS.estimatedResolutionMax);
  const safeRemarks = (
    params.remarks.trim() || `Status updated to ${status} by ${department}.`
  ).slice(0, LIMITS.remarksMax);

  const complaintRef = doc(db, 'complaints', code);
  const publicRef = doc(db, 'publicTracking', code);
  const historyRef = doc(db, 'complaints', code, 'history', `evt_${Date.now()}`);
  const notifRef = doc(db, 'notifications', `notif_${code}_${Date.now()}`);

  const batch = writeBatch(db);
  batch.update(complaintRef, {
    status,
    department,
    priority,
    estimatedResolution: safeEst,
    remarks: safeRemarks,
    updatedAt: serverTimestamp(),
  });
  batch.update(publicRef, {
    status,
    department,
    priority,
    estimatedResolution: safeEst,
    remarks: safeRemarks,
    updatedAt: serverTimestamp(),
  });
  batch.set(historyRef, {
    status,
    department,
    remarks: safeRemarks,
    updatedByUid: adminUid,
    createdAt: serverTimestamp(),
  });
  batch.set(notifRef, {
    userId: complaint.citizenUid,
    complaintCode: code,
    title: status === 'Issue Resolved' ? `Issue Resolved (${code})` : `Status Updated (${code})`,
    message: `${department} marked your complaint as "${status}".`,
    read: false,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `complaints/${code}`);
  }
}

export async function fetchUserNotifications(uid: string): Promise<NotificationRecord[]> {
  try {
    const q = query(
      collection(db, 'notifications'),
      where('userId', '==', uid),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          userId: String(data.userId || ''),
          complaintCode: String(data.complaintCode || ''),
          title: String(data.title || ''),
          message: String(data.message || ''),
          read: Boolean(data.read),
          createdAt: toDateOrNull(data.createdAt),
        };
      })
      .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'notifications');
  }
}

export async function markNotificationRead(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', id), { read: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${id}`);
  }
}

export async function checkUserIsAdmin(uid: string, email: string | null, verified: boolean): Promise<boolean> {
  if (!verified) return false;
  if (email === '26l31a43f1@gmail.com') return true;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}
