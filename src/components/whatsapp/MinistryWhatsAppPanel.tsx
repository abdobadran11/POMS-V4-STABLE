import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button, Modal } from '../../ui';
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
      <Modal open={open} onClose={() => setOpen(false)} title={`مجموعات واتساب · ${ministry.name}`} description="التعديلات هنا تظهر مباشرة في «إعدادات واتساب»." className="max-w-2xl">
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {perms.canCreate && <Button size="sm" icon={<Plus className="size-4" aria-hidden="true" />} onClick={() => openGroupForm({ groupType: 'ministry', ministryId: ministry.id })}>إضافة مجموعة</Button>}
            {activeCount > 0 && <EntityWhatsAppButton ministryId={ministry.id} ministryName={ministry.name} context="صفحة الوزارة" compact={false} label="مراسلة الجهة" />}
          </div>
          <WhatsAppGroupsList groups={ministryGroups} hideTarget context="صفحة الوزارة" emptyText="لم يتم تسجيل مجموعة واتساب لهذه الجهة حتى الآن." />
        </div>
      </Modal>
    </>
  );
}
