import React, { useEffect, useRef, useState } from 'react';
import { Camera, Upload, X, Check, FileText, Eye, Trash2 } from 'lucide-react';
import {
  compressDocumentImageDataUrl,
  formatBytesLabel,
  readMultiAttachmentFile,
} from '../../utils/formatters';
import { useToast } from '../../context/ToastContext';

export interface PendingScanAttachment {
  tempId: string;
  fileName: string;
  fileFormat: 'image' | 'pdf';
  mimeType: string;
  fileSize: number;
  dataUrl: string;
}

interface DocumentScanInputProps {
  label: string;
  optionalLabel?: string;
  helperText?: string;
  value: PendingScanAttachment[];
  onChange: (next: PendingScanAttachment[]) => void;
  onPreview?: (item: PendingScanAttachment) => void;
  maxFiles?: number;
  capturePrefix?: string;
}

export function DocumentScanInput({
  label,
  optionalLabel = 'اختياري',
  helperText,
  value,
  onChange,
  onPreview,
  maxFiles = 10,
  capturePrefix = 'مستند',
}: DocumentScanInputProps) {
  const { showToast } = useToast();
  const [processing, setProcessing] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturedInSession, setCapturedInSession] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    return () => stopCamera();
  }, []);

  const openCamera = async () => {
    if (value.length >= maxFiles) {
      showToast(`الحد الأقصى للمرفقات هو ${maxFiles} ملفات.`, 'warning');
      return;
    }
    setCameraError(null);
    setCapturedInSession(0);
    setCameraOpen(true);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('المتصفح لا يدعم تشغيل الكاميرا مباشرة. يمكنك استخدام زر فتح كاميرا الجهاز أو رفع الملفات.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch {
      setCameraError('تعذر تشغيل الكاميرا المباشرة. يرجى منح إذن الكاميرا أو استخدام كاميرا الجهاز أدناه.');
    }
  };

  const closeCamera = () => {
    stopCamera();
    setCameraOpen(false);
  };

  const capturePhoto = async (keepOpenAfterCapture: boolean) => {
    const video = videoRef.current;
    if (!video) return;
    if (value.length >= maxFiles) {
      showToast(`تم الوصول للحد الأقصى (${maxFiles} مرفقات).`, 'warning');
      closeCamera();
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 960;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const rawDataUrl = canvas.toDataURL('image/jpeg', 0.92);

    setProcessing(true);
    try {
      const compressed = await compressDocumentImageDataUrl(rawDataUrl);
      const nextIndex = value.length + 1;
      const newItem: PendingScanAttachment = {
        tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        fileName: `${capturePrefix}_صفحة_${nextIndex}.jpg`,
        fileFormat: 'image',
        mimeType: compressed.mimeType,
        fileSize: compressed.size,
        dataUrl: compressed.dataUrl,
      };
      onChange([...value, newItem]);
      setCapturedInSession((prev) => prev + 1);
      showToast(`تم التقاط الصورة رقم ${nextIndex} بنجاح.`, 'success');
      if (!keepOpenAfterCapture) {
        closeCamera();
      }
    } catch {
      showToast('تعذر حفظ الصورة الملتقطة.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length === 0) return;

    const remainingSlots = maxFiles - value.length;
    if (remainingSlots <= 0) {
      showToast(`تم الوصول للحد الأقصى للمرفقات (${maxFiles} ملفات).`, 'warning');
      return;
    }

    const toProcess = picked.slice(0, remainingSlots);
    if (picked.length > remainingSlots) {
      showToast(`سيتم إضافة أول ${remainingSlots} ملفات فقط التزاماً بالحد الأقصى (${maxFiles}).`, 'warning');
    }

    setProcessing(true);
    const added: PendingScanAttachment[] = [];
    for (const file of toProcess) {
      try {
        const parsed = await readMultiAttachmentFile(file);
        added.push({
          tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          ...parsed,
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : `تعذر قراءة الملف ${file.name}.`, 'error');
      }
    }
    if (added.length > 0) {
      onChange([...value, ...added]);
    }
    setProcessing(false);
  };

  const removeItem = (tempId: string) => {
    onChange(value.filter((item) => item.tempId !== tempId));
  };

  return (
    <div className="rounded-lg border border-dashed border-slate-300 p-4 bg-[#F5F7FA]/70 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-bold text-[#0F2C59]">
            <span>{label}</span>
            <span className="text-[11px] font-normal text-slate-500">({optionalLabel})</span>
            {value.length > 0 && (
              <span className="text-[11px] font-mono-num text-emerald-700 font-semibold">
                · {value.length} / {maxFiles}
              </span>
            )}
          </div>
          {helperText && <p className="text-[11px] text-slate-500 leading-relaxed">{helperText}</p>}
        </div>

        {value.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer whitespace-nowrap shrink-0"
          >
            مسح الكل
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <label className="flex items-center justify-center gap-2 min-h-[44px] py-2.5 px-4 rounded-lg border border-slate-200 bg-white text-slate-800 hover:border-[#0F2C59] hover:text-[#0F2C59] cursor-pointer transition-colors">
          <Upload className="w-4 h-4 shrink-0" />
          <span className="text-xs font-semibold whitespace-nowrap">
            {processing ? 'جارٍ التجهيز...' : 'رفع صور متعددة أو PDF'}
          </span>
          <input
            type="file"
            multiple
            disabled={processing || value.length >= maxFiles}
            accept="image/jpeg,image/png,image/webp,.pdf,application/pdf"
            onChange={(e) => void handleFilesSelected(e)}
            className="hidden"
          />
        </label>

        <button
          type="button"
          disabled={processing || value.length >= maxFiles}
          onClick={() => void openCamera()}
          className="flex items-center justify-center gap-2 min-h-[44px] py-2.5 px-4 rounded-lg border border-[#C5A253] bg-[#C5A253]/12 text-[#0F2C59] hover:bg-[#C5A253]/22 disabled:opacity-50 cursor-pointer transition-colors"
        >
          <Camera className="w-4 h-4 shrink-0" />
          <span className="text-xs font-semibold whitespace-nowrap">تصوير الورقة بالكاميرا</span>
        </button>
      </div>

      {value.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
          {value.map((item, idx) => (
            <div
              key={item.tempId}
              className="border border-slate-200 bg-white rounded-lg p-2.5 flex items-center gap-2.5"
            >
              {item.fileFormat === 'image' ? (
                <img
                  src={item.dataUrl}
                  alt={item.fileName}
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 rounded object-cover border border-slate-200 shrink-0 bg-slate-50"
                />
              ) : (
                <div className="w-12 h-12 rounded border border-rose-200 bg-rose-50 text-rose-700 flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
              )}

              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-slate-900 truncate" title={item.fileName}>
                  {item.fileName}
                </p>
                <p className="text-[11px] text-slate-500 font-mono-num">
                  صفحة {idx + 1} · {item.fileFormat === 'pdf' ? 'PDF' : 'صورة'} · {formatBytesLabel(item.fileSize)}
                </p>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {onPreview && (
                  <button
                    type="button"
                    onClick={() => onPreview(item)}
                    className="p-1.5 rounded hover:bg-slate-100 text-[#0F2C59] cursor-pointer"
                    title="معاينة"
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => removeItem(item.tempId)}
                  className="p-1.5 rounded hover:bg-red-50 text-red-600 cursor-pointer"
                  title="حذف"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {cameraOpen && (
        <div className="fixed inset-0 z-[60] bg-slate-900/80 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl w-full max-w-lg overflow-hidden border border-slate-200">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div>
                <p className="text-sm font-bold text-[#0F2C59]">تصوير {label}</p>
                {capturedInSession > 0 && (
                  <p className="text-[11px] text-emerald-700 font-mono-num mt-0.5">
                    تم التقاط {capturedInSession} صورة في هذه الجلسة
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={closeCamera}
                className="p-1.5 rounded hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 bg-slate-950 flex items-center justify-center min-h-[280px]">
              {cameraError ? (
                <div className="text-center text-white space-y-3 p-4">
                  <p className="text-xs text-amber-300 leading-relaxed">{cameraError}</p>
                  <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#C5A253] text-[#0F2C59] text-xs font-bold cursor-pointer">
                    <Camera className="w-4 h-4" />
                    <span>فتح كاميرا الجهاز</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => {
                        closeCamera();
                        void handleFilesSelected(e);
                      }}
                      className="hidden"
                    />
                  </label>
                </div>
              ) : (
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full max-h-[360px] rounded object-contain"
                />
              )}
            </div>

            <div className="px-4 py-3 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2 bg-white">
              <button
                type="button"
                onClick={closeCamera}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {capturedInSession > 0 ? 'إنهاء والعودة' : 'إلغاء'}
              </button>
              {!cameraError && (
                <>
                  <button
                    type="button"
                    disabled={processing || value.length >= maxFiles}
                    onClick={() => void capturePhoto(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#0F2C59] text-[#0F2C59] text-xs font-semibold hover:bg-[#0F2C59]/5 cursor-pointer whitespace-nowrap"
                  >
                    <Camera className="w-4 h-4" />
                    <span>التقاط وإضافة صفحة أخرى</span>
                  </button>
                  <button
                    type="button"
                    disabled={processing || value.length >= maxFiles}
                    onClick={() => void capturePhoto(false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F2C59] text-white text-xs font-semibold hover:bg-[#0A1E3D] cursor-pointer whitespace-nowrap"
                  >
                    <Check className="w-4 h-4" />
                    <span>التقاط وإنهاء</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
