import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import {
  Ministry,
  MinistryRequestLink,
  WHATSAPP_TEMPLATE_TYPE_LABELS,
  WhatsAppGroup,
  WhatsAppTemplate,
} from '../../types/poms';
import { WhatsAppGroupFormModal, WhatsAppGroupPrefill } from './WhatsAppGroupFormModal';

export interface WhatsAppPermissions {
  canView: boolean;
  canOpen: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canTemplates: boolean;
}

interface WhatsAppContextValue {
  groups: WhatsAppGroup[];
  templates: WhatsAppTemplate[];
  ministries: Ministry[];
  requestMinistries: MinistryRequestLink[];
  perms: WhatsAppPermissions;
  refresh: () => Promise<void>;
  /** Writes an audit entry; opening a group or copying text is not proof that anything was sent. */
  logEvent: (event: {
    action: 'open' | 'copy';
    groupId?: string;
    requestId?: string;
    ministryId?: string;
    templateId?: string;
    context?: string;
  }) => void;
  /** Opens the add / edit group form from any screen. */
  openGroupForm: (prefill?: WhatsAppGroupPrefill, editing?: WhatsAppGroup) => void;
}

const WhatsAppContext = createContext<WhatsAppContextValue | null>(null);

interface WhatsAppProviderProps {
  groups: WhatsAppGroup[];
  templates: WhatsAppTemplate[];
  ministries: Ministry[];
  requestMinistries: MinistryRequestLink[];
  onRefresh: () => Promise<void>;
  children: React.ReactNode;
}

export function WhatsAppProvider({
  groups,
  templates,
  ministries,
  requestMinistries,
  onRefresh,
  children,
}: WhatsAppProviderProps) {
  const { hasPermission } = useAuth();
  const [form, setForm] = useState<{ prefill?: WhatsAppGroupPrefill; editing?: WhatsAppGroup } | null>(null);

  const perms = useMemo<WhatsAppPermissions>(() => {
    const canView = hasPermission('whatsapp.view');
    return {
      canView,
      canOpen: canView && hasPermission('whatsapp.open'),
      canCreate: canView && hasPermission('whatsapp.create'),
      canEdit: canView && hasPermission('whatsapp.edit'),
      canDelete: canView && hasPermission('whatsapp.delete'),
      canTemplates: hasPermission('whatsapp.templates'),
    };
  }, [hasPermission]);

  const logEvent = useCallback<WhatsAppContextValue['logEvent']>((event) => {
    void apiRequest('/api/whatsapp/events', { method: 'POST', body: JSON.stringify(event) }).catch(() => {
      // Logging must never block the employee from using WhatsApp.
    });
  }, []);

  const openGroupForm = useCallback<WhatsAppContextValue['openGroupForm']>((prefill, editing) => {
    setForm({ prefill, editing });
  }, []);

  // Templates follow the order of the template types (follow-up, new request, urgent, ...), then by name.
  const sortedTemplates = useMemo(() => {
    const order = Object.keys(WHATSAPP_TEMPLATE_TYPE_LABELS);
    return [...templates].sort(
      (a, b) => order.indexOf(a.templateType) - order.indexOf(b.templateType) || a.name.localeCompare(b.name, 'ar')
    );
  }, [templates]);

  const value = useMemo<WhatsAppContextValue>(
    () => ({ groups, templates: sortedTemplates, ministries, requestMinistries, perms, refresh: onRefresh, logEvent, openGroupForm }),
    [groups, sortedTemplates, ministries, requestMinistries, perms, onRefresh, logEvent, openGroupForm]
  );

  return (
    <WhatsAppContext.Provider value={value}>
      {children}
      {form && (
        <WhatsAppGroupFormModal
          ministries={ministries}
          prefill={form.prefill}
          editing={form.editing}
          onClose={() => setForm(null)}
          onSaved={onRefresh}
        />
      )}
    </WhatsAppContext.Provider>
  );
}

export function useWhatsApp(): WhatsAppContextValue {
  const ctx = useContext(WhatsAppContext);
  if (!ctx) throw new Error('useWhatsApp must be used inside WhatsAppProvider');
  return ctx;
}
