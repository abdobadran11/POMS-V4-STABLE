import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Ministry } from '../../types/poms';
import { useWhatsApp } from './WhatsAppContext';
import { WhatsAppGroupsList } from './WhatsAppGroupsList';
import { EntityWhatsAppButton } from './MinistryWhatsAppButton';
import { WHATSAPP_BUTTON_CLASS, WhatsAppIcon } from './whatsappUtils';

/** «مجموعات واتساب» section of one ministry; it edits the same rows as the central WhatsApp settings. */
export function MinistryWhatsAppPanelButton({ ministry }: { ministry: Ministry }) {
  const { groups, perms, openGroupForm } = useWhatsApp();
  const [open, setOpen] = useState(false);
  if (!perms.canView) return null;
  const ministryGroups = groups.filter((g) => g.ministryId === ministry.id);
  const activeCount = ministryGroups.filter((g) => g.isActive).length;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={WHATSAPP_BUTTON_CLASS.compact}
        title={`مجموعات واتساب ${ministry.name}`}
      >
        <WhatsAppIcon className="w-3.5 h-3.5" />
        <span>واتساب ({activeCount})</span>
      </button>
      {open && (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto" dir="rtl">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-4 sm:p-5 space-y-4 text-right my-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#0F2C59] truncate">مجموعات واتساب · {ministry.name}</h3>
                <p className="text-[11px] text-slate-500">التعديلات هنا تظهر مباشرة في «إعدادات واتساب».</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="p-1.5 rounded hover:bg-slate-100 text-slate-500 cursor-pointer" aria-label="إغلاق">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {perms.canCreate && (
                <button
                  type="button"
                  onClick={() => openGroupForm({ groupType: 'ministry', ministryId: ministry.id })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F2C59] text-white text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-4 h-4" /> إضافة مجموعة
                </button>
              )}
              {activeCount > 0 && (
                <EntityWhatsAppButton
                  ministryId={ministry.id}
                  ministryName={ministry.name}
                  context="صفحة الوزارة"
                  compact={false}
                  label="مراسلة الجهة"
                />
              )}
            </div>
            <WhatsAppGroupsList
              groups={ministryGroups}
              hideTarget
              context="صفحة الوزارة"
              emptyText="لم يتم تسجيل مجموعة واتساب لهذه الجهة حتى الآن."
            />
          </div>
        </div>
      )}
    </>
  );
}
