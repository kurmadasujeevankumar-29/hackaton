import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  RefreshCw,
  Trash2,
  Upload,
  X,
  AlertCircle,
  Loader2,
  SwitchCamera,
} from 'lucide-react';
import {
  ALLOWED_EVIDENCE_MIME_TYPES,
  MAX_EVIDENCE_SIZE_BYTES,
  type EvidenceAsset,
} from '../shared/constants';

interface CameraEvidenceProps {
  evidence: EvidenceAsset | null;
  onEvidenceChange: (asset: EvidenceAsset | null) => void;
  disabled?: boolean;
}

interface PendingPreview {
  dataUrl: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  originalName: string;
  source: 'camera' | 'file';
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function deleteServerEvidence(url: string) {
  const filename = url.split('/').pop();
  if (!filename) return;
  fetch(`/api/evidence/${encodeURIComponent(filename)}`, { method: 'DELETE' }).catch(() => {
    // Non-blocking cleanup
  });
}

export const CameraEvidence: React.FC<CameraEvidenceProps> = ({
  evidence,
  onEvidenceChange,
  disabled = false,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [pending, setPending] = useState<PendingPreview | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const autoTriedRef = useRef(false);
  const mountedRef = useRef(true);

  const stopCameraTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopCameraTracks();
      xhrRef.current?.abort();
    };
  }, [stopCameraTracks]);

  // Attach active MediaStream whenever the preview element mounts
  useEffect(() => {
    if (cameraOpen && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => {
        // Autoplay handled by muted + playsInline
      });
    }
  }, [cameraOpen]);

  const startCamera = useCallback(async (mode: 'environment' | 'user' = 'environment', isAuto = false) => {
    setError(null);
    setPending(null);

    if (
      !window.isSecureContext &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1'
    ) {
      if (!isAuto) {
        setError('Camera access requires a secure HTTPS connection (or localhost). Please upload an existing photo instead.');
      }
      return;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      if (!isAuto) {
        setError('Your browser does not support live camera capture. Please use "Upload Image" instead.');
      }
      return;
    }

    stopCameraTracks();
    setCameraLoading(true);

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch (firstErr) {
        // Fallback for desktop cameras that reject facingMode constraints
        const name = firstErr instanceof DOMException ? firstErr.name : '';
        if (name === 'OverconstrainedError' || name === 'NotFoundError') {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } else {
          throw firstErr;
        }
      }

      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;
      setFacingMode(mode);
      setCameraOpen(true);
    } catch (err) {
      stopCameraTracks();
      if (!mountedRef.current) return;
      setCameraOpen(false);
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setError('Camera permission was denied. Enable camera access in your browser site settings and click "Open Camera" again, or upload an existing image.');
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setError('No camera was found on this device. Please use "Upload Image" instead.');
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        setError('Your camera is currently in use by another app or tab. Close it and retry, or upload an existing image.');
      } else if (!isAuto) {
        setError('Could not start the camera. You can retry or upload an existing photo instead.');
      }
    } finally {
      if (mountedRef.current) {
        setCameraLoading(false);
      }
    }
  }, [stopCameraTracks]);

  // Auto-start live camera preview once when opening Report Issue
  useEffect(() => {
    if (autoTriedRef.current || disabled || evidence || pending) return;
    autoTriedRef.current = true;

    let cancelled = false;
    const run = async () => {
      if (navigator.permissions && typeof navigator.permissions.query === 'function') {
        try {
          const perm = await navigator.permissions.query({ name: 'camera' as PermissionName });
          if (cancelled) return;
          if (perm.state === 'denied') {
            setError('Camera permission is blocked in your browser. Enable it and click "Open Camera", or upload an existing image.');
            return;
          }
        } catch {
          // Fall through if Permissions API does not support 'camera'
        }
      }
      if (!cancelled) {
        void startCamera('environment', true);
      }
    };
    void run();

    return () => {
      cancelled = true;
    };
  }, [disabled, evidence, pending, startCamera]);

  const closeCamera = () => {
    stopCameraTracks();
    setCameraOpen(false);
  };

  const capturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setError('Camera feed is still initializing. Please wait a second and try again.');
      return;
    }

    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setError('Could not capture the photo frame on this browser.');
      return;
    }

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    const base64Part = dataUrl.split(',')[1] || '';
    const sizeBytes = Math.round((base64Part.length * 3) / 4);

    if (sizeBytes > MAX_EVIDENCE_SIZE_BYTES) {
      setError('Captured photo exceeds 5 MB. Please try capturing from a slightly wider view.');
      return;
    }

    // Stop camera tracks immediately after capture
    closeCamera();
    setError(null);
    setPending({
      dataUrl,
      mimeType: 'image/jpeg',
      sizeBytes,
      originalName: `camera_evidence_${Date.now()}.jpg`,
      source: 'camera',
    });
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    closeCamera();

    if (!ALLOWED_EVIDENCE_MIME_TYPES.includes(file.type as (typeof ALLOWED_EVIDENCE_MIME_TYPES)[number])) {
      setError('Unsupported image format. Please choose a JPEG, PNG, or WebP photo.');
      return;
    }

    if (file.size === 0) {
      setError('The selected file is empty.');
      return;
    }

    if (file.size > MAX_EVIDENCE_SIZE_BYTES) {
      setError(`File is ${formatBytes(file.size)}, which exceeds the 5 MB limit.`);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) {
        setError('Could not read the selected image.');
        return;
      }
      setPending({
        dataUrl: result,
        mimeType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
        sizeBytes: file.size,
        originalName: file.name,
        source: 'file',
      });
    };
    reader.onerror = () => {
      setError('Failed to read the selected file.');
    };
    reader.readAsDataURL(file);
  };

  const uploadPendingEvidence = () => {
    if (!pending) return;
    setError(null);
    setUploading(true);
    setUploadProgress(0);

    const payload = JSON.stringify({
      mimeType: pending.mimeType,
      dataBase64: pending.dataUrl,
      originalName: pending.originalName,
    });

    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    xhr.open('POST', '/api/evidence', true);
    xhr.setRequestHeader('Content-Type', 'application/json');

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        setUploadProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };

    xhr.onload = () => {
      setUploading(false);
      xhrRef.current = null;
      try {
        const json = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300 && json.url) {
          if (evidence?.url) deleteServerEvidence(evidence.url);
          onEvidenceChange({
            url: json.url,
            mimeType: json.mimeType,
            sizeBytes: json.sizeBytes,
            originalName: json.originalName,
          });
          setPending(null);
          setUploadProgress(100);
        } else {
          setError(json.error || `Upload failed (HTTP ${xhr.status}). Please retry.`);
        }
      } catch {
        setError('Server returned an unexpected response while uploading the image.');
      }
    };

    xhr.onerror = () => {
      setUploading(false);
      xhrRef.current = null;
      setError('Network error while uploading image evidence. Please check your connection and retry.');
    };

    xhr.onabort = () => {
      setUploading(false);
      xhrRef.current = null;
    };

    xhr.send(payload);
  };

  const handleRemove = () => {
    setError(null);
    setPending(null);
    setUploadProgress(0);
    if (evidence?.url) {
      deleteServerEvidence(evidence.url);
      onEvidenceChange(null);
    }
  };

  const handleRetake = () => {
    const source = pending?.source || 'camera';
    setPending(null);
    setError(null);
    if (evidence?.url) {
      deleteServerEvidence(evidence.url);
      onEvidenceChange(null);
    }
    if (source === 'camera') {
      void startCamera(facingMode);
    } else {
      fileInputRef.current?.click();
    }
  };

  return (
    <div className="glass-panel rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-white">Photo Evidence (Optional)</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Live camera preview starts automatically when permission allows, or upload JPEG, PNG, or WebP up to 5 MB.
          </p>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleFileSelected}
        className="hidden"
        disabled={disabled || uploading}
      />

      {!cameraOpen && !pending && !evidence && (
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => void startCamera(facingMode)}
            disabled={disabled || cameraLoading}
            className="glow-btn px-4 py-2.5 rounded-xl text-sm font-semibold text-white inline-flex items-center gap-2 whitespace-nowrap"
          >
            {cameraLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Camera className="w-4 h-4" />
            )}
            {cameraLoading ? 'Opening Camera...' : 'Open Camera'}
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled}
            className="px-4 py-2.5 rounded-xl text-sm font-medium border border-cyan-400/35 bg-slate-900/70 text-cyan-200 hover:border-cyan-300 inline-flex items-center gap-2 whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            Upload Image
          </button>
        </div>
      )}

      {cameraOpen && (
        <div className="space-y-3">
          <div className="relative rounded-xl overflow-hidden bg-slate-950 border border-cyan-400/30 aspect-video">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={capturePhoto}
              className="glow-btn px-4 py-2.5 rounded-xl text-sm font-semibold text-white inline-flex items-center gap-2"
            >
              <Camera className="w-4 h-4" />
              Capture Photo
            </button>
            <button
              type="button"
              onClick={() => void startCamera(facingMode === 'environment' ? 'user' : 'environment')}
              className="px-3.5 py-2.5 rounded-xl text-xs font-medium border border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-400/50 inline-flex items-center gap-1.5"
            >
              <SwitchCamera className="w-4 h-4" />
              Switch Camera
            </button>
            <button
              type="button"
              onClick={closeCamera}
              className="px-3.5 py-2.5 rounded-xl text-xs font-medium border border-slate-700 text-slate-300 hover:text-white inline-flex items-center gap-1.5"
            >
              <X className="w-4 h-4" />
              Close Camera
            </button>
          </div>
        </div>
      )}

      {pending && !evidence && (
        <div className="space-y-3">
          <div className="rounded-xl overflow-hidden bg-slate-950 border border-slate-700 max-h-72 flex items-center justify-center">
            <img
              src={pending.dataUrl}
              alt="Preview of captured complaint evidence"
              className="max-h-72 w-full object-contain"
            />
          </div>
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="truncate max-w-[65%]">{pending.originalName}</span>
            <span className="tabular-nums">{formatBytes(pending.sizeBytes)}</span>
          </div>

          {uploading && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-cyan-300 tabular-nums">
                <span>Uploading evidence...</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-cyan-400 transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={uploadPendingEvidence}
              disabled={uploading || disabled}
              className="glow-btn px-4 py-2.5 rounded-xl text-sm font-semibold text-white inline-flex items-center gap-2"
            >
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              {uploading ? 'Uploading...' : 'Use This Photo'}
            </button>
            <button
              type="button"
              onClick={handleRetake}
              disabled={uploading}
              className="px-3.5 py-2.5 rounded-xl text-xs font-medium border border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-400/50 inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-4 h-4" />
              Retake
            </button>
            <button
              type="button"
              onClick={handleRemove}
              disabled={uploading}
              className="px-3.5 py-2.5 rounded-xl text-xs font-medium border border-rose-500/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20 inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-4 h-4" />
              Remove
            </button>
          </div>
        </div>
      )}

      {evidence && (
        <div className="space-y-3">
          <div className="rounded-xl overflow-hidden bg-slate-950 border border-emerald-500/35 max-h-64 flex items-center justify-center">
            <img
              src={evidence.url}
              alt="Uploaded complaint evidence"
              className="max-h-64 w-full object-contain"
              referrerPolicy="no-referrer"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-emerald-300 inline-flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="w-4 h-4" />
              Uploaded · {formatBytes(evidence.sizeBytes)}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void startCamera(facingMode)}
                disabled={disabled}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:border-cyan-400/50 inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retake
              </button>
              <button
                type="button"
                onClick={handleRemove}
                disabled={disabled}
                className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-200 hover:bg-rose-500/15 inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
};
