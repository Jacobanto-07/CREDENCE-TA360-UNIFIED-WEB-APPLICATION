import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  Check,
  Copy,
  Edit3,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Mail,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import {
  fetchCompanies,
  fetchTrackerState,
  provisionCompanyResourcesWithList,
  TrackerApiError,
  upsertCompanyWithList,
  upsertTrackerUser,
} from '../../services/trackerApi';
import type {
  CompanyRecord,
  CompanyStatus,
  TrackerUser,
  UserStatus,
} from '../../types/tracker';
import {
  COMPANY_LOGO_ACCEPT_ATTR,
  getSafeCompanyLogoPreviewUrl,
  readAndValidateCompanyLogoFile,
} from '../../utils/companyLogo';

import {
  isAdminManagerRole,
  isCredenceCompanyRecord,
  isSuperAdminRole,
  toBackendUserRole,
} from '../../utils/authAccess';

function isCredenceBrightLabs(company: Pick<CompanyRecord, 'companyId' | 'companyName' | 'legacyCompanyId'>): boolean {
  return isCredenceCompanyRecord(company);
}

function isWorkspaceProvisioned(company: CompanyRecord): boolean {
  if (isCredenceBrightLabs(company)) {
    return true;
  }
  return Boolean(
    company.folderId &&
      company.spreadsheetId &&
      company.resumesFolderId &&
      company.offersFolderId &&
      company.onboardingDocsFolderId &&
      company.backupsFolderId
  );
}

function getRegistrationUrlForCompany(company: CompanyRecord): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const refId = company.legacyCompanyId || company.companyId;
  return `${origin}/register?companyId=${encodeURIComponent(refId)}`;
}

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      return document.execCommand('copy');
    } finally {
      document.body.removeChild(textarea);
    }
  }
  return false;
}

function formatOfficeTimeDisplay(value?: string): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const match = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return raw;
  const hour24 = Number(match[1]);
  const minutes = match[2];
  if (Number.isNaN(hour24) || hour24 < 0 || hour24 > 23) return raw;
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${minutes} ${period}`;
}

function formatOfficeTimings(company: CompanyRecord): string {
  const days = String(company.officeWorkingDays || '').trim();
  const open = formatOfficeTimeDisplay(company.officeOpeningTime);
  const close = formatOfficeTimeDisplay(company.officeClosingTime);
  const hours = open && close ? `${open} – ${close}` : open || close;
  if (days && hours) return `${days}, ${hours}`;
  if (days) return days;
  if (hours) return hours;
  return String(company.interviewDateTime || '').trim();
}

interface ClientFormState {
  companyId: string;
  companyName: string;
  status: CompanyStatus;
  companyWebsite: string;
  poc1Name: string;
  poc1Email: string;
  poc1Contact: string;
  poc2Name: string;
  poc2Email: string;
  poc2Contact: string;
  officeWorkingDays: string;
  officeOpeningTime: string;
  officeClosingTime: string;
  notes: string;
  logoPreviewUrl: string;
  logoFileName: string;
  logoMimeType: string;
  logoBase64Content: string;
  removeLogo: boolean;
  logoError: string | null;
}

const EMPTY_FORM: ClientFormState = {
  companyId: '',
  companyName: '',
  status: 'Active',
  companyWebsite: '',
  poc1Name: '',
  poc1Email: '',
  poc1Contact: '',
  poc2Name: '',
  poc2Email: '',
  poc2Contact: '',
  officeWorkingDays: '',
  officeOpeningTime: '',
  officeClosingTime: '',
  notes: '',
  logoPreviewUrl: '',
  logoFileName: '',
  logoMimeType: '',
  logoBase64Content: '',
  removeLogo: false,
  logoError: null,
};

export function ClientsPage() {
  const { token, handleAuthFailure } = useAuth();
  const { selectedCompanyId, isInspectingCompany, setSelectedCompanyId, applyCompanies } = useTracker();
  const navigate = useNavigate();

  const [companies, setCompanies] = useState<CompanyRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyCompanyId, setBusyCompanyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | CompanyStatus>('ALL');

  const [formOpen, setFormOpen] = useState(false);
  const [editingCompany, setEditingCompany] = useState<CompanyRecord | null>(null);
  const [form, setForm] = useState<ClientFormState>(EMPTY_FORM);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const [detailCompanyId, setDetailCompanyId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [detailCompanyUsers, setDetailCompanyUsers] = useState<TrackerUser[]>([]);
  const [detailAdminsLoading, setDetailAdminsLoading] = useState(false);
  const [detailAdminsError, setDetailAdminsError] = useState<string | null>(null);
  const [busyAdminId, setBusyAdminId] = useState<string | null>(null);
  const detailUsersReqIdRef = useRef(0);

  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [editingAdmin, setEditingAdmin] = useState<TrackerUser | null>(null);
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminContact, setAdminContact] = useState('');
  const [adminStatus, setAdminStatus] = useState<UserStatus>('Active');
  const [adminSaving, setAdminSaving] = useState(false);
  const [adminFormError, setAdminFormError] = useState<string | null>(null);
  const [reassignCandidate, setReassignCandidate] = useState<{
    userId: string;
    name: string;
    email: string;
    role: string;
    storedRole?: string;
    companyId: string;
    status: UserStatus;
    contactNumber?: string;
  } | null>(null);

  const loadCompanies = useCallback(async () => {
    if (!token || isInspectingCompany) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const items = await fetchCompanies(token);
      setCompanies(items);
    } catch (err) {
      handleAuthFailure(err);
      setError(err instanceof Error ? err.message : 'Unable to load client companies.');
    } finally {
      setLoading(false);
    }
  }, [token, isInspectingCompany, handleAuthFailure]);

  useEffect(() => {
    if (isInspectingCompany) {
      setFormOpen(false);
      setEditingCompany(null);
      return;
    }
    void loadCompanies();
  }, [isInspectingCompany, loadCompanies]);

  useEffect(() => {
    document.title = 'Clients management — Super Admin Portal | Credence TA360';
  }, []);

  const externalCompanies = useMemo(
    () => companies.filter((c) => !isCredenceBrightLabs(c)),
    [companies]
  );

  const detailCompany = useMemo(
    () => externalCompanies.find((c) => c.companyId === detailCompanyId) ?? null,
    [externalCompanies, detailCompanyId]
  );

  const companyNameById = useMemo(
    () => new Map(companies.map((c) => [c.companyId, c.companyName])),
    [companies]
  );

  const detailCompanyAdmins = useMemo(() => {
    if (!detailCompany) return [];
    return detailCompanyUsers.filter(
      (u) =>
        u.companyId === detailCompany.companyId &&
        !isSuperAdminRole(u.role) &&
        isAdminManagerRole(u.role) &&
        toBackendUserRole(u.storedRole ?? u.role) === 'Admin'
    );
  }, [detailCompany, detailCompanyUsers]);

  const displayedAdminEmail = useMemo(() => {
    const activeAdmin = detailCompanyAdmins.find((u) => u.status === 'Active');
    if (activeAdmin?.email) return activeAdmin.email;
    if (detailCompanyAdmins[0]?.email) return detailCompanyAdmins[0].email;
    return detailCompany?.primaryAdminEmail || '';
  }, [detailCompanyAdmins, detailCompany?.primaryAdminEmail]);

  const loadDetailCompanyUsers = useCallback(
    async (companyId: string) => {
      if (!token || isInspectingCompany || !companyId) {
        setDetailCompanyUsers([]);
        setDetailAdminsLoading(false);
        return;
      }
      const reqId = ++detailUsersReqIdRef.current;
      setDetailAdminsLoading(true);
      setDetailAdminsError(null);
      try {
        const res = await fetchTrackerState(token, companyId);
        if (reqId !== detailUsersReqIdRef.current) return;
        setDetailCompanyUsers(
          res.state.users.filter(
            (u) => u.companyId === companyId && !isSuperAdminRole(u.role)
          )
        );
      } catch (err) {
        if (reqId !== detailUsersReqIdRef.current) return;
        handleAuthFailure(err);
        setDetailCompanyUsers([]);
        setDetailAdminsError(
          err instanceof Error ? err.message : 'Unable to load assigned Client Admins.'
        );
      } finally {
        if (reqId === detailUsersReqIdRef.current) {
          setDetailAdminsLoading(false);
        }
      }
    },
    [token, isInspectingCompany, handleAuthFailure]
  );

  useEffect(() => {
    setAdminModalOpen(false);
    setEditingAdmin(null);
    setAdminFormError(null);
    setReassignCandidate(null);
    if (!detailCompany || isInspectingCompany) {
      setDetailCompanyUsers([]);
      setDetailAdminsError(null);
      setDetailAdminsLoading(false);
      return;
    }
    void loadDetailCompanyUsers(detailCompany.companyId);
  }, [detailCompany?.companyId, isInspectingCompany, loadDetailCompanyUsers]);

  const stats = useMemo(() => {
    const total = externalCompanies.length;
    const active = externalCompanies.filter((c) => c.status === 'Active').length;
    const inactive = total - active;
    const provisioned = externalCompanies.filter((c) => isWorkspaceProvisioned(c)).length;
    return { total, active, inactive, provisioned };
  }, [externalCompanies]);

  const filteredCompanies = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return externalCompanies.filter((company) => {
      if (statusFilter !== 'ALL' && company.status !== statusFilter) {
        return false;
      }
      if (!query) return true;
      return (
        company.companyName.toLowerCase().includes(query) ||
        company.companyId.toLowerCase().includes(query) ||
        String(company.primaryAdminEmail || '').toLowerCase().includes(query) ||
        String(company.domain || '').toLowerCase().includes(query)
      );
    });
  }, [externalCompanies, searchQuery, statusFilter]);

  function openCreateForm() {
    setEditingCompany(null);
    setForm(EMPTY_FORM);
    setFormOpen(true);
    setError(null);
    setSuccess(null);
  }

  function openEditForm(company: CompanyRecord) {
    setEditingCompany(company);
    setForm({
      companyId: company.companyId,
      companyName: company.companyName,
      status: isCredenceBrightLabs(company) ? 'Active' : company.status,
      companyWebsite: company.companyWebsite || '',
      poc1Name: company.poc1Name || '',
      poc1Email: company.poc1Email || '',
      poc1Contact: company.poc1Contact || '',
      poc2Name: company.poc2Name || '',
      poc2Email: company.poc2Email || '',
      poc2Contact: company.poc2Contact || '',
      officeWorkingDays: company.officeWorkingDays || '',
      officeOpeningTime: company.officeOpeningTime || '',
      officeClosingTime: company.officeClosingTime || '',
      notes: company.notes || '',
      logoPreviewUrl: getSafeCompanyLogoPreviewUrl(company.logoDataUri),
      logoFileName: company.logoFileName || '',
      logoMimeType: company.logoMimeType || '',
      logoBase64Content: '',
      removeLogo: false,
      logoError: null,
    });
    setFormOpen(true);
    setError(null);
    setSuccess(null);
  }

  function closeForm() {
    setFormOpen(false);
    setEditingCompany(null);
    setForm(EMPTY_FORM);
    if (logoInputRef.current) {
      logoInputRef.current.value = '';
    }
  }

  async function handleLogoFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const payload = await readAndValidateCompanyLogoFile(file);
      setForm((prev) => ({
        ...prev,
        logoPreviewUrl: payload.dataUri,
        logoFileName: payload.fileName,
        logoMimeType: payload.mimeType,
        logoBase64Content: payload.base64Content,
        removeLogo: false,
        logoError: null,
      }));
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to read selected company logo image.';
      setForm((prev) => ({
        ...prev,
        logoError: msg,
      }));
    }
  }

  function handleRemoveLogo() {
    if (logoInputRef.current) {
      logoInputRef.current.value = '';
    }
    setForm((prev) => ({
      ...prev,
      logoPreviewUrl: '',
      logoFileName: '',
      logoMimeType: '',
      logoBase64Content: '',
      removeLogo: Boolean(editingCompany?.logoFileId),
      logoError: null,
    }));
  }

  async function handleCopy(key: string, value: string) {
    const ok = await copyText(value);
    if (!ok) {
      setError('Unable to copy to clipboard.');
      return;
    }
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2000);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!token || isInspectingCompany) return;

    const trimmedName = form.companyName.trim();
    if (!trimmedName) {
      setError('Company name is required.');
      return;
    }

    if (form.logoError) {
      setError(form.logoError);
      return;
    }

    if (
      !editingCompany &&
      isCredenceBrightLabs({
        companyId: form.companyId.trim(),
        companyName: trimmedName,
      })
    ) {
      setError(
        'Credence Bright Labs (COMP-DEFAULT) is managed under Internal Company and cannot be added as an external client.'
      );
      return;
    }

    const isProtected = editingCompany ? isCredenceBrightLabs(editingCompany) : false;

    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const logoPayload = form.logoBase64Content
        ? {
            logoUpload: {
              fileName: form.logoFileName || 'company-logo.png',
              mimeType: form.logoMimeType || 'image/png',
              base64Content: form.logoBase64Content,
            },
          }
        : editingCompany && form.removeLogo
          ? { removeLogo: true }
          : {};

      const res = await upsertCompanyWithList(token, {
        companyId: editingCompany ? editingCompany.companyId : form.companyId.trim() || undefined,
        companyName: trimmedName,
        status: isProtected ? 'Active' : form.status,
        companyWebsite: form.companyWebsite.trim(),
        poc1Name: form.poc1Name.trim(),
        poc1Email: form.poc1Email.trim(),
        poc1Contact: form.poc1Contact.trim(),
        poc2Name: form.poc2Name.trim(),
        poc2Email: form.poc2Email.trim(),
        poc2Contact: form.poc2Contact.trim(),
        officeWorkingDays: form.officeWorkingDays.trim(),
        officeOpeningTime: form.officeOpeningTime.trim(),
        officeClosingTime: form.officeClosingTime.trim(),
        notes: form.notes.trim(),
        provisionResources: !editingCompany,
        ...logoPayload,
      });
      const saved = res.company;
      if (res.companies) {
        setCompanies(res.companies);
        applyCompanies(res.companies);
      } else {
        const exists = companies.some((item) => item.companyId === saved.companyId);
        const next = exists
          ? companies.map((item) => (item.companyId === saved.companyId ? saved : item))
          : [...companies, saved];
        setCompanies(next);
        applyCompanies(next);
      }

      setSuccess(
        editingCompany
          ? `Updated ${saved.companyName}.`
          : `Created ${saved.companyName} (${saved.companyId}) and initialized its workspace.`
      );
      closeForm();
      setDetailCompanyId(saved.companyId);
    } catch (err) {
      handleAuthFailure(err);
      setError(err instanceof Error ? err.message : 'Unable to save client company.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus(company: CompanyRecord) {
    if (!token || isInspectingCompany || isCredenceBrightLabs(company)) return;
    const nextStatus: CompanyStatus = company.status === 'Active' ? 'Inactive' : 'Active';

    setBusyCompanyId(company.companyId);
    setError(null);
    setSuccess(null);
    try {
      const res = await upsertCompanyWithList(token, {
        companyId: company.companyId,
        companyName: company.companyName,
        status: nextStatus,
        primaryAdminEmail: company.primaryAdminEmail,
        domain: company.domain,
        companyWebsite: company.companyWebsite,
        recruiterName: company.recruiterName,
        recruiterRole: company.recruiterRole,
        interviewDateTime: company.interviewDateTime,
        poc1Name: company.poc1Name,
        poc1Email: company.poc1Email,
        poc1Contact: company.poc1Contact,
        poc2Name: company.poc2Name,
        poc2Email: company.poc2Email,
        poc2Contact: company.poc2Contact,
        officeWorkingDays: company.officeWorkingDays,
        officeOpeningTime: company.officeOpeningTime,
        officeClosingTime: company.officeClosingTime,
        notes: company.notes,
      });
      if (res.companies) {
        setCompanies(res.companies);
        applyCompanies(res.companies);
      } else {
        const next = companies.map((item) =>
          item.companyId === res.company.companyId ? res.company : item
        );
        setCompanies(next);
        applyCompanies(next);
      }
      setSuccess(
        nextStatus === 'Active'
          ? `Activated ${company.companyName}.`
          : `Deactivated ${company.companyName}. Public registrations for this client are now paused.`
      );
    } catch (err) {
      handleAuthFailure(err);
      setError(err instanceof Error ? err.message : 'Unable to update client status.');
    } finally {
      setBusyCompanyId(null);
    }
  }

  function openAddAdminModal() {
    if (!detailCompany || isInspectingCompany) return;
    setEditingAdmin(null);
    setAdminName('');
    setAdminEmail('');
    setAdminContact('');
    setAdminStatus('Active');
    setAdminFormError(null);
    setReassignCandidate(null);
    setAdminModalOpen(true);
  }

  function openEditAdminModal(adminUser: TrackerUser) {
    if (!detailCompany || isInspectingCompany) return;
    setEditingAdmin(adminUser);
    setAdminName(adminUser.name);
    setAdminEmail(adminUser.email);
    setAdminContact(adminUser.contactNumber || '');
    setAdminStatus(adminUser.status);
    setAdminFormError(null);
    setReassignCandidate(null);
    setAdminModalOpen(true);
  }

  function closeAdminModal() {
    setAdminModalOpen(false);
    setEditingAdmin(null);
    setAdminName('');
    setAdminEmail('');
    setAdminContact('');
    setAdminStatus('Active');
    setAdminFormError(null);
    setReassignCandidate(null);
  }

  async function syncPrimaryAdminEmailIfEmpty(company: CompanyRecord, emailValue: string) {
    if (!token || isInspectingCompany || isCredenceBrightLabs(company)) return;
    if (company.primaryAdminEmail && company.primaryAdminEmail.trim()) return;
    const normalized = emailValue.trim().toLowerCase();
    if (!normalized) return;
    try {
      const compRes = await upsertCompanyWithList(token, {
        companyId: company.companyId,
        companyName: company.companyName,
        status: company.status,
        primaryAdminEmail: normalized,
        domain: company.domain,
        companyWebsite: company.companyWebsite,
        recruiterName: company.recruiterName,
        recruiterRole: company.recruiterRole,
        interviewDateTime: company.interviewDateTime,
        poc1Name: company.poc1Name,
        poc1Email: company.poc1Email,
        poc1Contact: company.poc1Contact,
        poc2Name: company.poc2Name,
        poc2Email: company.poc2Email,
        poc2Contact: company.poc2Contact,
        officeWorkingDays: company.officeWorkingDays,
        officeOpeningTime: company.officeOpeningTime,
        officeClosingTime: company.officeClosingTime,
        notes: company.notes,
      });
      if (compRes.companies) {
        setCompanies(compRes.companies);
        applyCompanies(compRes.companies);
      } else {
        const next = companies.map((item) =>
          item.companyId === compRes.company.companyId ? compRes.company : item
        );
        setCompanies(next);
        applyCompanies(next);
      }
    } catch {
      // Admin account is already saved; keep UI smooth if optional metadata sync fails
    }
  }

  async function submitClientAdmin(allowReassign: boolean) {
    if (!token || !detailCompany || isInspectingCompany) return;

    const cleanName = adminName.trim();
    const cleanEmail = adminEmail.trim().toLowerCase();
    const cleanContact = adminContact.trim();

    if (!cleanName || !cleanEmail) {
      setAdminFormError('Enter both Admin Name and Email Address.');
      return;
    }

    // Prevent duplicate accounts within the selected company when adding a new Admin
    if (!editingAdmin && !allowReassign) {
      const duplicateInCompany = detailCompanyUsers.find(
        (u) => u.email.trim().toLowerCase() === cleanEmail
      );
      if (duplicateInCompany) {
        setAdminFormError(
          `An account with ${cleanEmail} already exists in ${detailCompany.companyName} (${duplicateInCompany.name}). Edit the existing account instead of creating a duplicate.`
        );
        return;
      }
    }

    setAdminSaving(true);
    setAdminFormError(null);
    if (!allowReassign) {
      setReassignCandidate(null);
    }

    try {
      const res = await upsertTrackerUser(token, {
        userId: editingAdmin?.userId,
        name: cleanName,
        email: cleanEmail,
        contactNumber: cleanContact,
        role: 'Admin',
        status: editingAdmin ? adminStatus : 'Active',
        companyId: detailCompany.companyId,
        rejectDuplicate: !editingAdmin && !allowReassign,
        allowReassign,
      });

      setDetailCompanyUsers(
        res.state.users.filter(
          (u) => u.companyId === detailCompany.companyId && !isSuperAdminRole(u.role)
        )
      );

      if (!detailCompany.primaryAdminEmail && res.user.email) {
        void syncPrimaryAdminEmailIfEmpty(detailCompany, res.user.email);
      }

      setSuccess(
        editingAdmin
          ? `Updated Client Admin ${res.user.name} for ${detailCompany.companyName}.`
          : allowReassign
            ? `Assigned ${res.user.name} (${res.user.email}) as Client Admin for ${detailCompany.companyName}.`
            : `Created Client Admin ${res.user.name} for ${detailCompany.companyName}. They can sign in with Email OTP.`
      );
      closeAdminModal();
    } catch (err) {
      handleAuthFailure(err);
      if (
        err instanceof TrackerApiError &&
        err.code === 'DUPLICATE_EMAIL' &&
        err.data &&
        err.data.canReassign === true &&
        err.data.existingUser &&
        typeof err.data.existingUser === 'object'
      ) {
        const existing = err.data.existingUser as {
          userId?: string;
          name?: string;
          email?: string;
          role?: string;
          storedRole?: string;
          companyId?: string;
          status?: UserStatus;
          contactNumber?: string;
        };
        if (existing.userId && existing.email && existing.companyId) {
          setReassignCandidate({
            userId: existing.userId,
            name: existing.name || existing.email,
            email: existing.email,
            role: existing.role || 'ADMIN_MANAGER',
            storedRole: existing.storedRole,
            companyId: existing.companyId,
            status: existing.status === 'Inactive' ? 'Inactive' : 'Active',
            contactNumber: existing.contactNumber || '',
          });
          setAdminFormError(null);
          return;
        }
      }
      setAdminFormError(
        err instanceof Error ? err.message : 'Unable to save Client Admin.'
      );
    } finally {
      setAdminSaving(false);
    }
  }

  async function handleToggleAdminStatus(adminUser: TrackerUser) {
    if (!token || !detailCompany || isInspectingCompany) return;
    if (isSuperAdminRole(adminUser.role)) return;

    const nextStatus: UserStatus = adminUser.status === 'Active' ? 'Inactive' : 'Active';
    setBusyAdminId(adminUser.userId);
    setDetailAdminsError(null);
    setError(null);
    setSuccess(null);
    try {
      const res = await upsertTrackerUser(token, {
        userId: adminUser.userId,
        name: adminUser.name,
        email: adminUser.email,
        contactNumber: adminUser.contactNumber,
        role: 'Admin',
        status: nextStatus,
        companyId: detailCompany.companyId,
      });
      setDetailCompanyUsers(
        res.state.users.filter(
          (u) => u.companyId === detailCompany.companyId && !isSuperAdminRole(u.role)
        )
      );
      setSuccess(
        `${nextStatus === 'Active' ? 'Activated' : 'Deactivated'} Client Admin ${adminUser.name} for ${detailCompany.companyName}.`
      );
    } catch (err) {
      handleAuthFailure(err);
      setDetailAdminsError(
        err instanceof Error ? err.message : 'Unable to update Client Admin status.'
      );
    } finally {
      setBusyAdminId(null);
    }
  }

  async function handleProvision(company: CompanyRecord) {
    if (!token || isInspectingCompany || isCredenceBrightLabs(company) || busyCompanyId) return;
    setBusyCompanyId(company.companyId);
    setError(null);
    setSuccess(null);
    try {
      const res = await provisionCompanyResourcesWithList(token, company);
      const updated = res.company;
      if (res.companies) {
        setCompanies(res.companies);
        applyCompanies(res.companies);
      } else {
        const next = companies.map((item) =>
          item.companyId === updated.companyId ? updated : item
        );
        setCompanies(next);
        applyCompanies(next);
      }
      setSuccess(
        `Verified and provisioned Drive folder, tracker spreadsheet, and subfolders for ${updated.companyName}.`
      );
      setDetailCompanyId(updated.companyId);
    } catch (err) {
      handleAuthFailure(err);
      setError(err instanceof Error ? err.message : 'Unable to provision client workspace.');
    } finally {
      setBusyCompanyId(null);
    }
  }

  if (isInspectingCompany) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
        Clients management is hidden and disabled while Client View is active. Return to Internal Company mode to manage client companies.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Clients management</h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage client companies, isolated Drive folders, tracker spreadsheets, and registration links.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadCompanies()}
            disabled={loading}
            className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={openCreateForm}
            className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-xs font-medium text-white inline-flex items-center gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add Client</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3.5">
          <p className="text-xs font-medium text-slate-500">Total Clients</p>
          <p className="text-2xl font-semibold text-slate-900 mt-1 tabular-nums">{stats.total}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3.5">
          <p className="text-xs font-medium text-slate-500">Active</p>
          <p className="text-2xl font-semibold text-slate-900 mt-1 tabular-nums">{stats.active}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3.5">
          <p className="text-xs font-medium text-slate-500">Provisioned Workspaces</p>
          <p className="text-2xl font-semibold text-slate-900 mt-1 tabular-nums">{stats.provisioned}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3.5">
          <p className="text-xs font-medium text-slate-500">Inactive</p>
          <p className="text-2xl font-semibold text-slate-900 mt-1 tabular-nums">{stats.inactive}</p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-start justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="text-red-500 hover:text-red-700"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {success && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 flex items-start justify-between gap-3"
        >
          <span>{success}</span>
          <button
            type="button"
            onClick={() => setSuccess(null)}
            aria-label="Dismiss notice"
            className="text-emerald-600 hover:text-emerald-800"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {formOpen && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-slate-900">
                {editingCompany
                  ? `Edit Client · ${editingCompany.companyName}`
                  : 'Register New Client Company'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {editingCompany
                  ? isCredenceBrightLabs(editingCompany)
                    ? 'Credence Bright Labs uses the protected primary workspace, existing tracker spreadsheet, and Drive folders.'
                    : 'Update client registration details without recreating existing Drive folders or spreadsheets.'
                  : 'Automatically creates a company Drive folder, tracker spreadsheet, and Resumes, Offers, Onboarding_Documents, and Backups subfolders.'}
              </p>
            </div>
            <div className="flex items-end gap-2 shrink-0">
              <div className="w-48 sm:w-52">
                <label htmlFor="client-company-id" className="block text-[11px] font-medium text-slate-600 mb-1">
                  Company ID <span className="font-normal text-slate-400">(auto if blank)</span>
                </label>
                <input
                  id="client-company-id"
                  type="text"
                  disabled={Boolean(editingCompany)}
                  value={form.companyId}
                  onChange={(e) => setForm((prev) => ({ ...prev, companyId: e.target.value }))}
                  placeholder="COMP-ACME"
                  className="w-full min-h-[34px] rounded-lg border border-slate-300 bg-slate-50/70 px-2.5 py-1 text-xs font-mono text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>
              <button
                type="button"
                onClick={closeForm}
                aria-label="Close form"
                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="client-company-name" className="block text-xs font-medium text-slate-700 mb-1">
                Company Name *
              </label>
              <input
                id="client-company-name"
                type="text"
                required
                value={form.companyName}
                onChange={(e) => setForm((prev) => ({ ...prev, companyName: e.target.value }))}
                placeholder="Acme Staffing Pvt Ltd"
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              />
            </div>

            <div>
              <label htmlFor="client-status" className="block text-xs font-medium text-slate-700 mb-1">
                Status
              </label>
              <select
                id="client-status"
                disabled={Boolean(editingCompany && isCredenceBrightLabs(editingCompany))}
                value={form.status}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, status: e.target.value as CompanyStatus }))
                }
                className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>

            <div>
              <label htmlFor="client-website" className="block text-xs font-medium text-slate-700 mb-1">
                Company Website
              </label>
              <input
                id="client-website"
                type="url"
                value={form.companyWebsite}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, companyWebsite: e.target.value }))
                }
                placeholder="https://clientcompany.com"
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              />
            </div>

          </div>

          <div className="pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-4">
                <div className="h-16 w-16 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                  {form.logoPreviewUrl ? (
                    <img
                      src={form.logoPreviewUrl}
                      alt={`${form.companyName || 'Company'} logo preview`}
                      className="h-full w-full object-contain p-1.5 bg-white"
                    />
                  ) : (
                    <ImageIcon className="h-6 w-6 text-slate-400" aria-hidden="true" />
                  )}
                </div>

                <div className="space-y-1.5">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900">
                      Company Logo <span className="font-normal text-slate-500">(Optional)</span>
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      PNG, JPEG, or WebP up to 500 KB. Stored in this company&apos;s Drive workspace and shown on its interview emails.
                    </p>
                    {editingCompany && isCredenceBrightLabs(editingCompany) && (
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Internal interviews continue to use Credence TA360 branding.
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <input
                      ref={logoInputRef}
                      id="client-logo-input"
                      type="file"
                      accept={COMPANY_LOGO_ACCEPT_ATTR}
                      onChange={(e) => void handleLogoFileChange(e)}
                      className="sr-only"
                    />
                    <label
                      htmlFor="client-logo-input"
                      className="cursor-pointer min-h-[32px] px-3 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{form.logoPreviewUrl ? 'Replace Logo' : 'Upload Logo'}</span>
                    </label>
                    {form.logoPreviewUrl && (
                      <button
                        type="button"
                        onClick={handleRemoveLogo}
                        className="min-h-[32px] px-3 py-1 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-xs font-medium text-red-600 inline-flex items-center gap-1.5"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Remove Logo</span>
                      </button>
                    )}
                    {form.logoFileName && (
                      <span className="text-[11px] font-mono text-slate-600 truncate max-w-[220px]">
                        {form.logoFileName}
                      </span>
                    )}
                  </div>

                  {form.logoError && (
                    <p role="alert" className="text-xs text-red-600 pt-0.5">
                      {form.logoError}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-4 pt-2 border-t border-slate-100">
            <div>
              <h3 className="text-xs font-semibold text-slate-900">
                POC 1 – Head <span className="font-normal text-slate-500">(Optional)</span>
              </h3>
              <div className="mt-2 grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="client-poc1-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Name
                  </label>
                  <input
                    id="client-poc1-name"
                    type="text"
                    value={form.poc1Name}
                    onChange={(e) => setForm((prev) => ({ ...prev, poc1Name: e.target.value }))}
                    placeholder="e.g. Priya Sharma"
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="client-poc1-email" className="block text-xs font-medium text-slate-700 mb-1">
                    Email ID
                  </label>
                  <input
                    id="client-poc1-email"
                    type="email"
                    value={form.poc1Email}
                    onChange={(e) => setForm((prev) => ({ ...prev, poc1Email: e.target.value }))}
                    placeholder="head@clientcompany.com"
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="client-poc1-contact" className="block text-xs font-medium text-slate-700 mb-1">
                    Contact Number
                  </label>
                  <input
                    id="client-poc1-contact"
                    type="tel"
                    value={form.poc1Contact}
                    onChange={(e) => setForm((prev) => ({ ...prev, poc1Contact: e.target.value }))}
                    placeholder="+91 98765 43210"
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                  />
                </div>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-slate-900">
                POC 2 – Manager <span className="font-normal text-slate-500">(Optional)</span>
              </h3>
              <div className="mt-2 grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="client-poc2-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Name
                  </label>
                  <input
                    id="client-poc2-name"
                    type="text"
                    value={form.poc2Name}
                    onChange={(e) => setForm((prev) => ({ ...prev, poc2Name: e.target.value }))}
                    placeholder="e.g. Rohan Mehta"
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="client-poc2-email" className="block text-xs font-medium text-slate-700 mb-1">
                    Email ID
                  </label>
                  <input
                    id="client-poc2-email"
                    type="email"
                    value={form.poc2Email}
                    onChange={(e) => setForm((prev) => ({ ...prev, poc2Email: e.target.value }))}
                    placeholder="manager@clientcompany.com"
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="client-poc2-contact" className="block text-xs font-medium text-slate-700 mb-1">
                    Contact Number
                  </label>
                  <input
                    id="client-poc2-contact"
                    type="tel"
                    value={form.poc2Contact}
                    onChange={(e) => setForm((prev) => ({ ...prev, poc2Contact: e.target.value }))}
                    placeholder="+91 98765 43211"
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                  />
                </div>
              </div>
            </div>

            <p className="text-[11px] text-slate-500">
              POC details are stored as client reference contacts only and do not create recruiter or user accounts.
            </p>
          </div>

          <div className="pt-2 border-t border-slate-100">
            <h3 className="text-xs font-semibold text-slate-900">Office Timings</h3>
            <div className="mt-2 grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="client-office-working-days" className="block text-xs font-medium text-slate-700 mb-1">
                  Working Days
                </label>
                <input
                  id="client-office-working-days"
                  type="text"
                  value={form.officeWorkingDays}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, officeWorkingDays: e.target.value }))
                  }
                  placeholder="e.g. Mon – Fri"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>
              <div>
                <label htmlFor="client-office-opening-time" className="block text-xs font-medium text-slate-700 mb-1">
                  Opening Time
                </label>
                <input
                  id="client-office-opening-time"
                  type="time"
                  value={form.officeOpeningTime}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, officeOpeningTime: e.target.value }))
                  }
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>
              <div>
                <label htmlFor="client-office-closing-time" className="block text-xs font-medium text-slate-700 mb-1">
                  Closing Time
                </label>
                <input
                  id="client-office-closing-time"
                  type="time"
                  value={form.officeClosingTime}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, officeClosingTime: e.target.value }))
                  }
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>
            </div>
          </div>

          <div>
            <label htmlFor="client-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Registration Notes
            </label>
            <textarea
              id="client-notes"
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
              placeholder="Optional onboarding notes or internal tenant context"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            />
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={saving}
              className="min-h-[38px] px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-2 disabled:opacity-60"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              <span>
                {editingCompany ? 'Save Client Details' : 'Create Client & Provision Workspace'}
              </span>
            </button>
            <button
              type="button"
              onClick={closeForm}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        <div className={`${detailCompany ? 'xl:col-span-2' : 'xl:col-span-3'} bg-white border border-slate-200 rounded-xl overflow-hidden`}>
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search
                className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by company, ID, email, or domain..."
                className="w-full min-h-[36px] pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              />
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="client-status-filter" className="text-xs font-medium text-slate-500">
                Status
              </label>
              <select
                id="client-status-filter"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'ALL' | CompanyStatus)}
                className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              >
                <option value="ALL">All</option>
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">Client</th>
                  <th className="px-4 py-3">Company ID</th>
                  <th className="px-4 py-3">Workspace</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-sm text-slate-500">
                      <span className="inline-flex items-center gap-2">
                        <Loader2 className="h-4 w-4 animate-spin text-slate-400" aria-hidden="true" />
                        Loading client companies...
                      </span>
                    </td>
                  </tr>
                ) : filteredCompanies.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-sm text-slate-500">
                      {externalCompanies.length === 0
                        ? 'No client companies registered yet. Click Add Client to onboard your first tenant.'
                        : 'No clients match your current search or filter.'}
                    </td>
                  </tr>
                ) : (
                  filteredCompanies.map((company) => {
                    const protectedClient = isCredenceBrightLabs(company);
                    const provisioned = isWorkspaceProvisioned(company);
                    const isBusy = busyCompanyId === company.companyId;
                    const isSelectedDetail = detailCompanyId === company.companyId;

                    return (
                      <tr
                        key={company.companyId}
                        className={`transition-colors ${
                          isSelectedDetail ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td className="px-4 py-3 align-top">
                          <div className="flex items-start gap-2.5">
                            {getSafeCompanyLogoPreviewUrl(company.logoDataUri) ? (
                              <img
                                src={getSafeCompanyLogoPreviewUrl(company.logoDataUri)}
                                alt={`${company.companyName} logo`}
                                className="h-7 w-7 rounded-md border border-slate-200 bg-white object-contain p-0.5 shrink-0 mt-0.5"
                              />
                            ) : (
                              <Building2
                                className="h-4 w-4 text-slate-400 mt-0.5 shrink-0"
                                aria-hidden="true"
                              />
                            )}
                            <div className="min-w-0">
                              <p className="font-medium text-slate-900">
                                {company.companyName}
                                {protectedClient && (
                                  <span className="ml-2 text-[11px] font-medium text-slate-500">
                                    (Primary · Protected)
                                  </span>
                                )}
                              </p>
                              {(company.primaryAdminEmail || company.domain) && (
                                <p className="text-xs text-slate-500 mt-0.5 truncate">
                                  {company.primaryAdminEmail || company.domain}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top font-mono text-xs text-slate-700 whitespace-nowrap">
                          {company.companyId}
                        </td>
                        <td className="px-4 py-3 align-top whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                              provisioned ? 'text-slate-700' : 'text-amber-700'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                provisioned ? 'bg-emerald-500' : 'bg-amber-500'
                              }`}
                              aria-hidden="true"
                            />
                            {provisioned ? 'Provisioned' : 'Pending setup'}
                          </span>
                        </td>
                        <td className="px-4 py-3 align-top whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                              company.status === 'Active' ? 'text-emerald-700' : 'text-slate-500'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                company.status === 'Active' ? 'bg-emerald-600' : 'bg-slate-400'
                              }`}
                              aria-hidden="true"
                            />
                            {company.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setDetailCompanyId((prev) =>
                                  prev === company.companyId ? null : company.companyId
                                )
                              }
                              className={`min-h-[30px] px-2.5 rounded-md border text-xs font-medium ${
                                isSelectedDetail
                                  ? 'border-slate-900 bg-slate-900 text-white'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              Details
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditForm(company)}
                              className="min-h-[30px] px-2.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Edit
                            </button>
                            {!protectedClient && !provisioned && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleProvision(company)}
                                className="min-h-[30px] px-2.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 inline-flex items-center gap-1"
                              >
                                {isBusy && (
                                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                )}
                                <span>Provision</span>
                              </button>
                            )}
                            {!protectedClient && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleStatus(company)}
                                className="min-h-[30px] px-2.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                              >
                                {company.status === 'Active' ? 'Deactivate' : 'Activate'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {detailCompany && (
          <aside className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="h-12 w-12 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                  {getSafeCompanyLogoPreviewUrl(detailCompany.logoDataUri) ? (
                    <img
                      src={getSafeCompanyLogoPreviewUrl(detailCompany.logoDataUri)}
                      alt={`${detailCompany.companyName} logo`}
                      className="h-full w-full object-contain p-1 bg-white"
                    />
                  ) : (
                    <Building2 className="h-5 w-5 text-slate-400" aria-hidden="true" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">Client Workspace</p>
                  <h2 className="text-base font-semibold text-slate-900 mt-0.5 truncate">
                    {detailCompany.companyName}
                  </h2>
                  <p className="font-mono text-xs text-slate-600 mt-0.5">
                    {detailCompany.companyId}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailCompanyId(null)}
                aria-label="Close client details"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {isCredenceBrightLabs(detailCompany) && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 flex items-start gap-2">
                <ShieldCheck className="h-4 w-4 text-slate-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Credence Bright Labs is protected. Its existing Company ID, legacy UUID, Drive folder, tracker spreadsheet, and live data cannot be overwritten or deactivated.
                </span>
              </div>
            )}

            <div className="space-y-2.5 text-xs">
              <p className="font-semibold text-slate-900">Registration Details</p>
              <dl className="divide-y divide-slate-100 border-t border-b border-slate-100">
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-slate-500">Status</dt>
                  <dd className="font-medium text-slate-900">{detailCompany.status}</dd>
                </div>
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-slate-500">Company Logo</dt>
                  <dd className="text-slate-900 truncate">
                    {detailCompany.logoFileId
                      ? detailCompany.logoFileName || 'Stored in Drive'
                      : 'Not uploaded'}
                  </dd>
                </div>
                <div className="py-2 flex items-center justify-between gap-3">
                  <dt className="text-slate-500 shrink-0">Admin Email</dt>
                  <dd className="flex items-center justify-end gap-2 min-w-0">
                    <span className="text-slate-900 truncate">
                      {displayedAdminEmail || '—'}
                    </span>
                    <button
                      type="button"
                      onClick={openAddAdminModal}
                      className="shrink-0 min-h-[26px] px-2 py-0.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-800 inline-flex items-center gap-1"
                    >
                      <UserPlus className="h-3 w-3" aria-hidden="true" />
                      <span>Add Admin</span>
                    </button>
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-slate-500">Domain</dt>
                  <dd className="text-slate-900 truncate">{detailCompany.domain || '—'}</dd>
                </div>
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-slate-500">Website</dt>
                  <dd className="text-slate-900 truncate">{detailCompany.companyWebsite || '—'}</dd>
                </div>
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-slate-500 shrink-0">POC 1 – Head</dt>
                  <dd className="text-slate-900 text-right min-w-0">
                    {detailCompany.poc1Name || detailCompany.poc1Email || detailCompany.poc1Contact ? (
                      <div className="space-y-0.5">
                        {detailCompany.poc1Name && <p className="font-medium truncate">{detailCompany.poc1Name}</p>}
                        {detailCompany.poc1Email && <p className="text-[11px] text-slate-600 truncate">{detailCompany.poc1Email}</p>}
                        {detailCompany.poc1Contact && <p className="text-[11px] text-slate-600 truncate">{detailCompany.poc1Contact}</p>}
                      </div>
                    ) : (
                      '—'
                    )}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-slate-500 shrink-0">POC 2 – Manager</dt>
                  <dd className="text-slate-900 text-right min-w-0">
                    {detailCompany.poc2Name || detailCompany.poc2Email || detailCompany.poc2Contact ? (
                      <div className="space-y-0.5">
                        {detailCompany.poc2Name && <p className="font-medium truncate">{detailCompany.poc2Name}</p>}
                        {detailCompany.poc2Email && <p className="text-[11px] text-slate-600 truncate">{detailCompany.poc2Email}</p>}
                        {detailCompany.poc2Contact && <p className="text-[11px] text-slate-600 truncate">{detailCompany.poc2Contact}</p>}
                      </div>
                    ) : (
                      '—'
                    )}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-slate-500 shrink-0">Office Timings</dt>
                  <dd className="text-slate-900 text-right min-w-0 truncate">
                    {formatOfficeTimings(detailCompany) || '—'}
                  </dd>
                </div>
                {detailCompany.legacyCompanyId && (
                  <div className="py-2 flex justify-between gap-3">
                    <dt className="text-slate-500">Legacy UUID</dt>
                    <dd className="font-mono text-[11px] text-slate-700 truncate">
                      {detailCompany.legacyCompanyId}
                    </dd>
                  </div>
                )}
              </dl>
              {detailCompany.notes && (
                <p className="text-xs text-slate-600 pt-1">{detailCompany.notes}</p>
              )}
            </div>

            <div className="space-y-2.5 text-xs pt-1 border-t border-slate-100">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  <span>Assigned Client Admins</span>
                </p>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {detailCompanyAdmins.length}
                </span>
              </div>

              {detailAdminsError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700"
                >
                  {detailAdminsError}
                </div>
              )}

              {detailAdminsLoading ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-3 text-[11px] text-slate-500 inline-flex items-center gap-2 w-full">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" aria-hidden="true" />
                  <span>Loading assigned admins...</span>
                </div>
              ) : detailCompanyAdmins.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-3 py-2.5 text-[11px] text-slate-500">
                  No Client Admin assigned yet. Use Add Admin above to create or assign one for Email OTP login.
                </p>
              ) : (
                <div className="space-y-2">
                  {detailCompanyAdmins.map((adminUser) => {
                    const isBusy = busyAdminId === adminUser.userId;
                    return (
                      <div
                        key={adminUser.userId}
                        className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 truncate">
                              {adminUser.name}
                            </p>
                            <p className="text-[11px] text-slate-600 inline-flex items-center gap-1 truncate max-w-full mt-0.5">
                              <Mail className="h-3 w-3 text-slate-400 shrink-0" aria-hidden="true" />
                              <span className="truncate">{adminUser.email}</span>
                            </p>
                            {adminUser.contactNumber && (
                              <p className="text-[11px] text-slate-600 inline-flex items-center gap-1 truncate max-w-full mt-0.5">
                                <Phone className="h-3 w-3 text-slate-400 shrink-0" aria-hidden="true" />
                                <span className="truncate">{adminUser.contactNumber}</span>
                              </p>
                            )}
                          </div>
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-medium shrink-0 ${
                              adminUser.status === 'Active' ? 'text-emerald-700' : 'text-slate-500'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                adminUser.status === 'Active' ? 'bg-emerald-600' : 'bg-slate-400'
                              }`}
                              aria-hidden="true"
                            />
                            {adminUser.status}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openEditAdminModal(adminUser)}
                            className="min-h-[26px] px-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 disabled:opacity-60"
                          >
                            <Edit3 className="h-3 w-3" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleAdminStatus(adminUser)}
                            className="min-h-[26px] px-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 disabled:opacity-60 inline-flex items-center gap-1"
                          >
                            {isBusy && (
                              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                            )}
                            <span>{adminUser.status === 'Active' ? 'Deactivate' : 'Activate'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                  <HardDrive className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  <span>Mapped Google Workspace IDs</span>
                </p>
                {!isCredenceBrightLabs(detailCompany) && (
                  <button
                    type="button"
                    disabled={busyCompanyId === detailCompany.companyId}
                    onClick={() => void handleProvision(detailCompany)}
                    className="text-xs font-medium text-slate-700 hover:text-slate-900 underline underline-offset-2 disabled:opacity-60"
                  >
                    {isWorkspaceProvisioned(detailCompany) ? 'Verify' : 'Provision'}
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {[
                  { label: 'Client Folder ID', value: detailCompany.folderId },
                  { label: 'Tracker Sheet ID', value: detailCompany.spreadsheetId },
                  { label: 'Resumes Folder', value: detailCompany.resumesFolderId },
                  { label: 'Offers Folder', value: detailCompany.offersFolderId },
                  { label: 'Onboarding Docs', value: detailCompany.onboardingDocsFolderId },
                  { label: 'Backups Folder', value: detailCompany.backupsFolderId },
                  ...(detailCompany.logoFileId
                    ? [{ label: 'Logo File ID', value: detailCompany.logoFileId }]
                    : []),
                ].map((entry) => (
                  <div
                    key={entry.label}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 bg-slate-50/60"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] text-slate-500">{entry.label}</p>
                      <p className="font-mono text-[11px] text-slate-800 truncate">
                        {entry.value || (isCredenceBrightLabs(detailCompany) ? 'Primary Script Property' : 'Not provisioned')}
                      </p>
                    </div>
                    {entry.value && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(`${detailCompany.companyId}-${entry.label}`, entry.value!)
                        }
                        aria-label={`Copy ${entry.label}`}
                        className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 shrink-0"
                      >
                        {copiedKey === `${detailCompany.companyId}-${entry.label}` ? (
                          <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-1 border-t border-slate-100">
              <p className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                <FolderOpen className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>Candidate Registration Link</span>
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={getRegistrationUrlForCompany(detailCompany)}
                  aria-label="Public candidate registration URL"
                  className="flex-1 min-w-0 min-h-[34px] rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-mono text-slate-700"
                />
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy(
                      `${detailCompany.companyId}-reg`,
                      getRegistrationUrlForCompany(detailCompany)
                    )
                  }
                  aria-label="Copy candidate registration link"
                  className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-300 bg-white hover:bg-slate-50 inline-flex items-center justify-center text-slate-700"
                >
                  {copiedKey === `${detailCompany.companyId}-reg` ? (
                    <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCompanyId(detailCompany.companyId);
                    navigate('/super-admin');
                  }}
                  className={`flex-1 min-h-[34px] px-3 rounded-lg border text-xs font-medium ${
                    selectedCompanyId === detailCompany.companyId
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {selectedCompanyId === detailCompany.companyId
                    ? 'Active Workspace Scope'
                    : 'Switch Portal Scope'}
                </button>
                {detailCompany.status === 'Active' && (
                  <a
                    href={getRegistrationUrlForCompany(detailCompany)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[34px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
                  >
                    <span>Open</span>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          </aside>
        )}
      </div>

      {adminModalOpen && detailCompany && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="client-workspace-admin-modal-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div className="min-w-0">
                <h2
                  id="client-workspace-admin-modal-title"
                  className="text-sm font-semibold text-slate-900"
                >
                  {editingAdmin ? 'Edit Client Admin' : 'Add Client Admin'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {detailCompany.companyName} ({detailCompany.companyId}) · Email OTP login
                </p>
              </div>
              <button
                type="button"
                onClick={closeAdminModal}
                aria-label="Close Client Admin modal"
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitClientAdmin(false);
              }}
              className="space-y-4 p-5"
            >
              {adminFormError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700"
                >
                  {adminFormError}
                </div>
              )}

              {reassignCandidate && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-950 space-y-2.5">
                  <p>
                    <span className="font-semibold">{reassignCandidate.name}</span> ({reassignCandidate.email}) is already registered under{' '}
                    <span className="font-semibold">
                      {companyNameById.get(reassignCandidate.companyId) || reassignCandidate.companyId}
                    </span>{' '}
                    as <span className="font-medium">{reassignCandidate.storedRole || reassignCandidate.role}</span>.
                    Assign this existing user to{' '}
                    <span className="font-semibold">{detailCompany.companyName}</span> as Client Admin?
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={adminSaving}
                      onClick={() => void submitClientAdmin(true)}
                      className="min-h-[32px] px-3 rounded-md bg-amber-900 hover:bg-amber-800 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      {adminSaving && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      )}
                      <span>Assign to {detailCompany.companyName}</span>
                    </button>
                    <button
                      type="button"
                      disabled={adminSaving}
                      onClick={() => setReassignCandidate(null)}
                      className="min-h-[32px] px-2.5 rounded-md border border-amber-300 bg-white hover:bg-amber-100 text-xs font-medium text-amber-900"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="client-workspace-admin-name"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Admin Name <span className="text-red-600">*</span>
                </label>
                <input
                  id="client-workspace-admin-name"
                  type="text"
                  required
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  placeholder="e.g. Priya Sharma"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="client-workspace-admin-email"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Email Address <span className="text-red-600">*</span>
                </label>
                <input
                  id="client-workspace-admin-email"
                  type="email"
                  required
                  value={adminEmail}
                  onChange={(e) => {
                    setAdminEmail(e.target.value);
                    setReassignCandidate(null);
                  }}
                  placeholder="admin@clientcompany.com"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="client-workspace-admin-contact"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Contact Number <span className="font-normal text-slate-400">(Optional)</span>
                </label>
                <input
                  id="client-workspace-admin-contact"
                  type="tel"
                  value={adminContact}
                  onChange={(e) => setAdminContact(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>

              {editingAdmin && (
                <div>
                  <label
                    htmlFor="client-workspace-admin-status"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Status
                  </label>
                  <select
                    id="client-workspace-admin-status"
                    value={adminStatus}
                    onChange={(e) => setAdminStatus(e.target.value as UserStatus)}
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
              )}

              <p className="text-[11px] text-slate-500">
                Role is locked to <span className="font-medium text-slate-700">Client Admin</span> and scoped strictly to{' '}
                <span className="font-medium text-slate-700">{detailCompany.companyName}</span>.
              </p>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={closeAdminModal}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={adminSaving}
                  className="min-h-[36px] px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {adminSaving && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  )}
                  <span>{editingAdmin ? 'Save Changes' : 'Create & Assign Admin'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
