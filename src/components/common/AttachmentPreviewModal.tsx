import React, { useEffect, useState } from 'react';
import { Download, RotateCcw, X, ZoomIn, ZoomOut, FileText } from 'lucide-react';

export interface PreviewDocumentPayload {
  title: string;
  subtitle?: string;
  fileName: string;
  fileFormat: 'image' | 'pdf' | 'video';
  dataUrl: string;
}

interface AttachmentPreviewModalProps {
  preview: PreviewDocumentPayload | null;
  onClose: () => void;
}

export function AttachmentPreviewModal({ preview, onClose }: AttachmentPreviewModalProps) {
  const [zoom, setZoom] = useState(1);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setZoom(1);
    setImgFailed(false);
  }, [preview?.dataUrl]);

  if (!preview) return null;

  const handleDownload = () => {
    const anchor = document.createElement('a');
    anchor.href = preview.dataUrl;
    anchor.download = preview.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  return (
    <div className="fixed inset-0 z-[70] bg-slate-900/75 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl w-full max-w-4xl h-[88vh] flex flex-col overflow-hidden border border-slate-200">
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#0F2C59] truncate">{preview.title}</p>
            {preview.subtitle && (
              <p className="text-[11px] text-slate-500 truncate mt-0.5">{preview.subtitle}</p>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {preview.fileFormat === 'image' && (
              <>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                  title="تصغير"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="text-xs font-mono-num text-slate-600 px-1.5">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                  className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                  title="تكبير لقراءة الخط بوضوح"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                {zoom !== 1 && (
                  <button
                    type="button"
                    onClick={() => setZoom(1)}
                    className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                    title="إعادة الحجم الطبيعي"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#0F2C59] text-[#0F2C59] text-xs font-semibold hover:bg-[#0F2C59]/5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>تنزيل</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setImgFailed(false);
                onClose();
              }}
              className="p-2 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
              title="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 bg-slate-100 p-4 overflow-auto flex items-center justify-center">
          {preview.fileFormat === 'pdf' ? (
            <iframe
              title={preview.fileName}
              src={preview.dataUrl}
              className="w-full h-full rounded border border-slate-200 bg-white"
            />
          ) : preview.fileFormat === 'video' ? (
            <video
              controls
              src={preview.dataUrl}
              className="max-w-full max-h-full rounded bg-black shadow-sm"
            />
          ) : imgFailed ? (
            <div className="text-center p-8 bg-white border border-slate-200 rounded-lg space-y-2">
              <FileText className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-xs font-semibold text-slate-700">تعذر عرض الصورة في المعاينة.</p>
              <button
                type="button"
                onClick={handleDownload}
                className="text-xs text-[#0F2C59] font-bold hover:underline cursor-pointer"
              >
                تنزيل الملف بدلاً من ذلك
              </button>
            </div>
          ) : (
            <img
              src={preview.dataUrl}
              alt={preview.fileName}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
              className="max-w-full max-h-full object-contain rounded transition-transform duration-150 bg-white shadow-sm"
            />
          )}
        </div>
      </div>
    </div>
  );
}
