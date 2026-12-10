import { useState, useEffect } from 'react';
import { Search, Plus, Pencil, CheckCircle, Trash2, Users } from 'lucide-react';
import Button from '../components/Button';
import { EmptyTableRow } from '../components/EmptyState';
import Modal from '../components/Modal';
import Pagination from '../components/Pagination';
import FormField from '../components/FormField';
import Alert from '../components/Alert';
import PageCover from '../components/PageCover';
import SortableHeader, { sortRows } from '../components/SortableHeader';
import { useData } from '../context/DataContext';
import { displayValue } from '../utils/display';

function emailValid(v) { return /^[^\s@]+@lnhs\.com$/i.test(v.trim()); }
const PAGE_SIZE = 10;

function TeacherModal({ onClose, onSave, existing, sections }) {
  const [form, setForm] = useState(existing ? {
    id: existing.id, uid: existing.uid,
    name: existing.name, email: existing.email, strand: existing.strand,
    sectionId: existing.sectionId || '', approved: existing.approved, password: '', confirmPassword: '',
  } : { name: '', email: '', strand: 'STEM', sectionId: '', approved: true, password: '', confirmPassword: '' });
  const [errs, setErrs]     = useState({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const validate = () => {
    const e = {};
    if (!form.name.trim())         e.name  = 'Full name is required.';
    if ((!existing || form.email.trim().toLowerCase() !== existing.email.trim().toLowerCase()) && !emailValid(form.email)) {
      e.email = 'Must be a valid @lnhs.com address.';
    }
    if (!existing && form.password.length < 6) e.password = 'Password must be at least 6 characters.';
    if (form.password && form.password !== form.confirmPassword) e.confirmPassword = 'Passwords do not match.';
    return e;
  };

  const handleSave = async () => {
    const e = validate();
    if (Object.keys(e).length) { setErrs(e); return; }
    setSaving(true);
    setSaveError('');
    try {
      await onSave({ ...form, id: existing?.id, uid: existing?.uid });
      onClose();
    } catch (error) {
      setSaveError(error.message || 'Unable to save the teacher account. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={existing ? 'Edit Teacher Account' : 'Add Teacher Account'} onClose={onClose} maxWidth="480px" portal
      footer={<>
        <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
        <Button variant="primary" size="sm" loading={saving} onClick={handleSave}>
          {existing ? 'Save Changes' : 'Create Account'}
        </Button>
      </>}>
      <div className="space-y-4">
        <FormField label="Full Name" required id="name" error={errs.name}>
          <input id="name" className={`field-input${errs.name?' error':''}`} placeholder="e.g. Juan Dela Cruz"
            value={form.name} onChange={(e)=>set('name',e.target.value)} onBlur={()=>setErrs(p=>({...p,name:validate().name}))} />
        </FormField>
        <FormField label="School Email" required id="email" error={errs.email} hint="Must end in @lnhs.com">
          <input id="email" type="email" className={`field-input${errs.email?' error':''}`} placeholder="e.g. juan@lnhs.com"
            value={form.email} onChange={(e)=>set('email',e.target.value)} onBlur={()=>setErrs(p=>({...p,email:validate().email}))} disabled={!!existing} />
        </FormField>
        {(!existing || existing.uid) && (
          <div className="grid grid-cols-2 gap-3">
            <FormField label={existing ? 'New Password (optional)' : 'Password'} required={!existing} id="teacher-password" error={errs.password} hint="At least 6 characters. Stored securely in Firebase Authentication.">
              <input id="teacher-password" type="password" className={`field-input${errs.password?' error':''}`} value={form.password} onChange={(e)=>set('password',e.target.value)} placeholder="At least 6 characters" autoComplete="new-password" />
            </FormField>
            <FormField label="Confirm Password" required={!existing} id="teacher-confirm-password" error={errs.confirmPassword}>
              <input id="teacher-confirm-password" type="password" className={`field-input${errs.confirmPassword?' error':''}`} value={form.confirmPassword} onChange={(e)=>set('confirmPassword',e.target.value)} placeholder="Re-enter password" autoComplete="new-password" />
            </FormField>
          </div>
        )}
        <FormField label="Strand" id="strand">
          <select id="strand" className="field-input" value={form.strand} onChange={(e)=>set('strand',e.target.value)}>
            {['STEM','ABM','HUMSS','TVL','GAS'].map(s=><option key={s}>{s}</option>)}
          </select>
        </FormField>
        <FormField label="Assigned Section" id="teacher-section">
          <select id="teacher-section" className="field-input" value={form.sectionId} onChange={(e)=>set('sectionId',e.target.value)}>
            <option value="">No section assigned</option>
            {sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
          </select>
        </FormField>
        <div className="flex items-center gap-3">
          <input type="checkbox" id="approved" checked={form.approved}
            onChange={(e)=>set('approved',e.target.checked)} style={{ accentColor: 'var(--navy-800)', width:16, height:16 }} />
          <label htmlFor="approved" style={{ fontFamily:'Work Sans', fontWeight:600, fontSize:'.875rem', color:'var(--text-primary)', cursor:'pointer' }}>
            Mark as approved immediately
          </label>
        </div>
        {!existing && (
          <Alert type="warn">
            A Firebase Authentication account will be created with this password. Passwords are never stored in Firestore.
          </Alert>
        )}
        {saveError && <Alert type="error" onClose={() => setSaveError('')}>{saveError}</Alert>}
      </div>
    </Modal>
  );
}

function TeacherDeleteModal({ teacher, onClose, onConfirm, loading, error }) {
  return (
    <Modal title="Delete Teacher" onClose={onClose} maxWidth="420px" portal
      footer={<>
        <Button variant="ghost" size="sm" onClick={onClose} disabled={loading}>Cancel</Button>
        <Button variant="destructive" size="sm" loading={loading} onClick={onConfirm}>
          <Trash2 size={13} /> Delete
        </Button>
      </>}>
      <div className="space-y-3">
        <p>Delete {teacher.name}? This cannot be undone.</p>
        {error && <Alert type="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

export default function Teachers() {
  const { teachers: liveTeachers, sections, saveTeacher, deleteTeacher } = useData();
  const [teachers, setTeachers]   = useState([]);
  const [search, setSearch]       = useState('');
  const [sortColumn, setSortColumn] = useState('name');
  const [sortDirection, setSortDirection] = useState('asc');
  const [currentPage, setCurrentPage] = useState(1);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing]     = useState(null);
  const [success, setSuccess]     = useState('');
  const [approvingId, setApprovingId] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);

  useEffect(() => setTeachers(liveTeachers), [liveTeachers]);

  const filtered = teachers.filter((t) => {
    const q = search.toLowerCase();
    return !q || t.name.toLowerCase().includes(q) || t.email.toLowerCase().includes(q);
  });
  useEffect(() => setCurrentPage(1), [search]);
  const sectionNameById = new Map(sections.map((section) => [section.id, section.name]));
  const sortedTeachers = sortRows(filtered, sortColumn, sortDirection);
  const pageTeachers = sortedTeachers.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const changeSort = (column) => {
    if (sortColumn === column) setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc');
    else {
      setSortColumn(column);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };

  const handleSave = async (data) => {
    await saveTeacher(data);
    setSuccess(`${data.name} ${editing?'updated':'created'} successfully.`);
    setTimeout(() => setSuccess(''), 4000);
  };

  const approve = async (teacherId) => {
    const teacher = teachers.find((item) => (item.uid || item.id) === teacherId);
    if (!teacher) return;
    setApprovingId(teacherId);
    try {
      await saveTeacher({ ...teacher, approved: true });
      setSuccess(teacher.uid
        ? 'Teacher approved. Role claims will be assigned by the backend.'
        : 'Teacher record approved. No Firebase Auth account is linked.');
      setTimeout(() => setSuccess(''), 4000);
    } catch {
      return;
    } finally {
      setApprovingId('');
    }
  };

  const requestDelete = (teacher) => {
    const teacherIds = new Set([teacher.id, teacher.uid].filter(Boolean).map(String));
    const assignedSections = new Set([
      teacher.sectionId,
      ...(Array.isArray(teacher.sections) ? teacher.sections : []),
    ].filter(Boolean).map(String));
    const advisedSections = sections.filter((section) => {
      return assignedSections.has(section.id)
        || assignedSections.has(section.name);
    });
    if (advisedSections.length) {
      setDeleteError(`Cannot delete: teacher is still assigned to ${advisedSections.map((section) => section.name).join(', ')}. Set the section to “No section assigned” and save first.`);
      return;
    }
    if (!teacher.id && !teacher.uid) {
      setDeleteError('Cannot delete: teacher record has no document ID.');
      return;
    }
    setDeleteError('');
    setDeleting(teacher);
  };

  const confirmDelete = async () => {
    const teacherId = deleting?.id || deleting?.uid;
    if (!teacherId) return;
    setDeleteLoading(true);
    setDeleteError('');
    try {
      await deleteTeacher(teacherId);
      setTeachers((current) => current.filter((teacher) => teacher.id !== deleting.id && teacher.uid !== deleting.uid));
      setSuccess(`${deleting.name} deleted successfully.`);
      setTimeout(() => setSuccess(''), 4000);
      setDeleting(null);
    } catch (error) {
      setDeleteError(error.message || 'Unable to delete teacher.');
    } finally {
      setDeleteLoading(false);
    }
  };

  return (
    <div className="animate-fade-in">
      {deleting && (
        <TeacherDeleteModal
          teacher={deleting}
          onClose={() => { if (!deleteLoading) { setDeleting(null); setDeleteError(''); } }}
          onConfirm={confirmDelete}
          loading={deleteLoading}
          error={deleteError}
        />
      )}
      {(showModal || editing) && (
        <TeacherModal
          key={editing?.id || editing?.uid || 'new-teacher'}
          onClose={() => { setShowModal(false); setEditing(null); }}
          onSave={handleSave}
          existing={editing}
          sections={sections}
        />
      )}

      <PageCover
        eyebrow="Administrator Panel"
        title="Teachers"
        subtitle={`${teachers.length} accounts · ${teachers.filter(t=>t.approved).length} approved`}
        actions={<Button variant="primary" size="sm" onClick={() => { setEditing(null); setShowModal(true); }}><Plus size={13} /> Add Teacher</Button>}
      />

      {success && <Alert type="success" onClose={() => setSuccess('')} className="mb-4">{success}</Alert>}
      {deleteError && !deleting && <Alert type="error" onClose={() => setDeleteError('')} className="mb-4">{deleteError}</Alert>}

      <div className="relative mb-4" style={{ maxWidth: '340px' }}>
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color:'var(--text-muted)', pointerEvents:'none' }} />
        <input className="field-input pl-9" placeholder="Search by name or email…" value={search} onChange={(e)=>setSearch(e.target.value)} />
      </div>

      <div className="card overflow-hidden paginated-data-table">
        <div className="overflow-x-auto mobile-card-table-wrap paginated-data-table__viewport">
          <table className="data-table w-full teachers-table mobile-card-table">
            <thead>
              <tr>
                <SortableHeader label="Name" column="name" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <SortableHeader label="Email" column="email" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <SortableHeader label="Strand" column="strand" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <th>Assigned Sections</th>
                <SortableHeader label="Approval" column="approved" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageTeachers.map((t) => {
                const assignedSections = (t.sections || (t.sectionId ? [t.sectionId] : []))
                  .map((section) => displayValue(sectionNameById.get(section) || section));
                return <tr key={t.uid || t.id} className="mobile-card-row">
                  <td data-label="Name">
                    <div style={{ fontWeight:600, color:'var(--text-main)' }}>{displayValue(t.name)}</div>
                    <div className="teacher-row-id" style={{ fontFamily:'JetBrains Mono', fontSize:'.7rem', color:'var(--text-muted)' }}>{displayValue(t.uid || t.id)}</div>
                  </td>
                  <td data-label="Email" style={{ fontFamily:'JetBrains Mono', fontSize:'.8rem', color:'var(--text-sub)' }}>{displayValue(String(t.email || '').toLowerCase())}</td>
                  <td data-label="Strand"><span className="pill-strand" data-strand={t.strand}>{displayValue(t.strand)}</span></td>
                  <td data-label="Assigned sections">
                    <div className="flex flex-wrap gap-1">
                      {assignedSections.length ? assignedSections.map((section) => (
                        <span key={section} style={{ fontSize:'.74rem', background:'var(--surface-alt)', color:'var(--text-primary)', border:'1px solid var(--border)', borderRadius:'3px', padding:'1px 6px', overflowWrap:'anywhere' }}>
                          {section}
                        </span>
                      )) : <span className="text-muted">—</span>}
                    </div>
                  </td>
                  <td data-label="Approval">
                    <span className={`pill-status ${t.approved ? 'pill-status--approved' : 'pill-status--pending'}`}>
                      {t.approved ? 'Approved' : 'Pending'}
                    </span>
                  </td>
                  <td data-label="Actions">
                    <div className="row-actions">
                      <Button variant="outline" className="table-action--edit" size="sm" onClick={() => setEditing(t)} title="Edit teacher" aria-label={`Edit ${t.name || 'teacher'}`}>
                        <Pencil size={12} /> Edit
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="table-action--delete"
                        onClick={() => requestDelete(t)}
                        title="Delete teacher"
                        aria-label={`Delete ${t.name || 'teacher'}`}
                      >
                        <Trash2 size={12} /> Delete
                      </Button>
                      {!t.approved && (
                        <Button variant="outline" className="table-action--approve" size="sm" loading={approvingId === (t.uid || t.id)} onClick={() => approve(t.uid || t.id)} title="Approve teacher" aria-label={`Approve ${t.name || 'teacher'}`}>
                          <CheckCircle size={12} /> Approve
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>;
              })}
              {!filtered.length && (
                <EmptyTableRow
                  colSpan={6}
                  icon={Users}
                  title={teachers.length ? 'No teachers match your search.' : 'No teachers yet.'}
                  subtitle={teachers.length ? 'Try another name or email.' : 'Register a teacher account to get started.'}
                />
              )}
            </tbody>
          </table>
        </div>
        <Pagination totalItems={sortedTeachers.length} currentPage={currentPage} pageSize={PAGE_SIZE} onPageChange={setCurrentPage} itemLabel="teachers" />
      </div>
    </div>
  );
}
