import React from 'react';
import { AlertTriangle, RotateCcw, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'حدث خطأ غير متوقع أثناء عرض الصفحة.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('ErrorBoundary caught:', error, info);
  }

  private handleHardReset = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
      if (window.location.hash) {
        window.history.replaceState({}, '', window.location.pathname);
      }
    } catch {
      // Ignore cleanup errors and proceed with reload
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F5F7FA] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-8 text-center">
            <div className="w-12 h-12 rounded-lg bg-red-50 text-red-700 flex items-center justify-center mx-auto mb-4">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-slate-900 mb-2">تعذر تحميل الواجهة</h2>
            <p className="text-sm text-slate-600 mb-4 leading-relaxed">
              حدث خطأ أثناء معالجة البيانات أو بسبب ملفات تخزين مؤقت قديمة في المتصفح.
            </p>
            {this.state.message && (
              <div
                dir="ltr"
                className="mb-5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-[11px] font-mono-num text-slate-600 break-words"
              >
                {this.state.message}
              </div>
            )}
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void this.handleHardReset()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F2C59] text-white text-sm font-semibold hover:bg-[#0A1E3D] transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                إصلاح وتحديث الواجهة
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                إعادة التحميل
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
