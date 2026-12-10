import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Pencil, Layers, Trash2 } from 'lucide-react';
import Button from '../components/Button';
import EmptyState from '../components/EmptyState';
import Modal from '../components/Modal';
import FormField from '../components/FormField';
import Alert from '../components/Alert';
import PageCover from '../components/PageCover';
import { useData } from '../context/DataContext';
import { displayValue } from '../utils/display';

const SECTION_TRACKS = {
  'Academic Track': ['HUMSS', 'STEM', 'ABM'],
  'Tech Pro Track': ['TVL', 'Electrical', 'Carpentry'],
};

function SectionModal({ onClose, onSave, existing, advisers }) {
  const existingTrack = existing?.track || (['TVL', 'Electrical', 'Carpentry'].includes(existing?.strand) ? 'Tech Pro Track' : 'Academic Track');
  const [form, setForm] = useState(existing ? { ...existing, track: existingTrack } : { name:'', grade:'12', room:'', track:'Academic Track', strand:'HUMSS', adviser:'' });
  const [errs, setErrs] = useState({});
  const [saving, setSaving] = useState(false);

  const set = (k, v) => setForm(f=>({...f,[k]:v}));
  const validate = () => {
    const e = {};
    if (!form.name.trim())    e.name    = 'Section name is required.';
    if (!form.room.trim())    e.room    = 'Room is required.';
    if (!form.adviser.trim()) e.adviser = 'Adviser is required.';
    return e;
  };

  const handleSave = async () => {
    const e = validate();
    if (Object.keys(e).length) { setErrs(e); return; }
    setSaving(true);
    await onSave({ ...form, id: existing?.id, active: existing?.active ?? true });
    setSaving(false);
    onClose();
  };

  return (
    <Modal title={existing ? 'Edit Section' : 'Add Section'} onClose={onClose} maxWidth="460px" portal
      footer={<>
        <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
        <Button variant="primary" size="sm" loading={saving} onClick={handleSave}>
          {existing ? 'Save Changes' : 'Create Section'}
        </Button>
      </>}>
      <div className="space-y-3">
        <FormField label="Section Name" required id="sec-name" error={errs.name}>
          <input id="sec-name" className={`field-input${errs.name?' error':''}`} placeholder="e.g. Grade 12 - STEM C"
            value={form.name} onChange={(e)=>set('name',e.target.value)} />
        </FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Grade Level" id="sec-grade">
            <select id="sec-grade" className="field-input" value={form.grade} onChange={(e)=>set('grade',e.target.value)}>
              {[7,8,9,10,11,12].map(g=><option key={g}>{g}</option>)}
            </select>
          </FormField>
          <FormField label="Room" required id="sec-room" error={errs.room}>
            <input id="sec-room" className={`field-input${errs.room?' error':''}`} placeholder="e.g. Room 305"
              value={form.room} onChange={(e)=>set('room',e.target.value)} />
          </FormField>
        </div>
        <FormField label="Track" id="sec-track">
          <select id="sec-track" className="field-input" value={form.track} onChange={(e)=>{
            const track = e.target.value;
            setForm((current) => ({ ...current, track, strand: SECTION_TRACKS[track][0] }));
          }}>
            {Object.keys(SECTION_TRACKS).map(track => <option key={track}>{track}</option>)}
          </select>
        </FormField>
        <FormField label="Strand / Course" id="sec-strand">
          <select id="sec-strand" className="field-input" value={form.strand} onChange={(e)=>set('strand',e.target.value)}>
            {SECTION_TRACKS[form.track].map(strand => <option key={strand}>{strand}</option>)}
          </select>
        </FormField>
        <FormField label="Adviser" required id="sec-adviser" error={errs.adviser}>
          <select id="sec-adviser" className={`field-input${errs.adviser?' error':''}`}
            value={form.adviser} onChange={(e)=>set('adviser',e.target.value)}>
            <option value="">Select adviser…</option>
            {advisers.map(a=><option key={a}>{a}</option>)}
          </select>
        </FormField>
      </div>
    </Modal>
  );
}

function SectionDeleteModal({ section, onClose, onConfirm, loading, error }) {
  return (
    <Modal title="Delete Section" onClose={onClose} maxWidth="420px" portal
      footer={<>
        <Button variant="ghost" size="sm" onClick={onClose} disabled={loading}>Cancel</Button>
        <Button variant="destructive" size="sm" loading={loading} onClick={onConfirm}>
          <Trash2 size={13} /> Delete
        </Button>
      </>}>
      <div className="space-y-3">
        <p>Delete {section.name}? This cannot be undone.</p>
        {error && <Alert type="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

export default function Sections() {
  const { sections: liveSections, teachers, students, saveSection, deleteSection } = useData();
  const navigate = useNavigate();
  const [sections, setSections]   = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing]     = useState(null);
  const [success, setSuccess]     = useState('');
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);

  useEffect(() => setSections(liveSections.map((section) => ({
    ...section,
    active: section.active !== false,
    adviser: section.adviser || section.teacherName || section.teacher || teachers.find((teacher) => teacher.uid === section.teacherId)?.name || '',
  }))), [liveSections, teachers]);
  const adviserOptions = teachers.map((teacher) => teacher.name).filter(Boolean);

  const handleSave = async (data) => {
    await saveSection({ ...data, teacherId: teachers.find((teacher) => teacher.name === data.adviser)?.uid || '' });
    setSuccess(editing ? `${data.name} updated successfully.` : `${data.name} created successfully.`);
    setTimeout(()=>setSuccess(''),4000);
  };

  const requestDelete = (section) => {
    const studentCount = students.filter((student) =>
      student.sectionId === section.id
      || student.section === section.id
      || student.sectionId === section.name
      || student.section === section.name
    ).length;
    if (studentCount > 0) {
      setDeleteError(`Cannot delete: section has ${studentCount} student(s).`);
      return;
    }
    setDeleteError('');
    setDeleting(section);
  };

  const confirmDelete = async () => {
    if (!deleting?.id) return;
    setDeleteLoading(true);
    setDeleteError('');
    try {
      await deleteSection(deleting.id);
      setSections((current) => current.filter((section) => section.id !== deleting.id));
      setSuccess(`${deleting.name} deleted successfully.`);
      setTimeout(() => setSuccess(''), 4000);
      setDeleting(null);
    } catch (error) {
      setDeleteError(error.message || 'Unable to delete section.');
    } finally {
      setDeleteLoading(false);
    }
  };

  const normalizeGrade = (value) => String(value || '').replace(/^grade\s*/i, '').trim();
  const grades = [...new Set(sections.map((section) => normalizeGrade(section.grade)).filter(Boolean))].sort((a,b)=>Number(b)-Number(a));

  return (
    <div className="animate-fade-in">
      {deleting && (
        <SectionDeleteModal
          section={deleting}
          onClose={() => { if (!deleteLoading) { setDeleting(null); setDeleteError(''); } }}
          onConfirm={confirmDelete}
          loading={deleteLoading}
          error={deleteError}
        />
      )}
      {(showModal || editing) && (
        <SectionModal
          key={editing?.id || 'new-section'}
          onClose={() => { setShowModal(false); setEditing(null); }}
          onSave={handleSave}
          existing={editing}
          advisers={adviserOptions}
        />
      )}

      <PageCover
        eyebrow="Administrator Panel"
        title="Sections"
        subtitle={`${sections.filter(s=>s.active).length} active sections · ${students.filter((student) => sections.some((section) => section.id === (student.sectionId || student.section) || section.name === (student.sectionId || student.section))).length} students enrolled`}
        actions={<Button variant="primary" size="sm" onClick={()=>{setEditing(null);setShowModal(true);}}><Plus size={13} /> Add Section</Button>}
      />

      {success && <Alert type="success" onClose={()=>setSuccess('')} className="mb-4">{success}</Alert>}
      {deleteError && !deleting && <Alert type="error" onClose={()=>setDeleteError('')} className="mb-4">{deleteError}</Alert>}

      {!sections.length ? (
        <EmptyState icon={Layers} title="No sections yet." subtitle="Add a section to organize students and advisers." />
      ) : grades.map(grade=>(
        <div key={grade} className="mb-4">
          <div className="flex items-center gap-3 mb-3">
            <span style={{ fontFamily:'Work Sans', fontWeight:800, fontSize:'.9rem', color:'var(--text-primary)' }}>
              Grade {grade}
            </span>
            <div style={{ flex:1, height:'1px', background:'var(--border)' }} />
          </div>
          <div className="grid gap-3" style={{ gridTemplateColumns:'repeat(auto-fill,minmax(min(100%,240px),1fr))' }}>
            {sections.filter((section) => normalizeGrade(section.grade) === grade).map(sec=>(
              <div key={sec.id} className="card p-3" style={{ opacity: sec.active ? 1 : .65 }}>
                <div className="flex flex-col items-start gap-2 mb-3">
                  <div className="w-full" style={{ minWidth: 0 }}>
                    <div style={{ fontFamily:'Work Sans', fontWeight:700, fontSize:'.95rem', color:'var(--text-primary)' }}>
                      {displayValue(sec.name)}
                    </div>
                    <div style={{ fontSize:'.8rem', color:'var(--text-muted)', marginTop:'1px' }}>{displayValue(sec.room)}</div>
                  </div>
                  <span className="badge badge-navy" style={{ maxWidth: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                    {displayValue(sec.track || (['TVL', 'Electrical', 'Carpentry'].includes(sec.strand) ? 'Tech Pro Track' : 'Academic Track'))} / {displayValue(sec.strand)}
                  </span>
                </div>
                <div className="space-y-1.5 mb-4 text-sm">
                  <div className="flex justify-between">
                    <span style={{ color:'var(--text-muted)' }}>Adviser</span>
                    <span style={{ fontWeight:600, color:'var(--text-main)' }}>{displayValue(sec.adviser)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span style={{ color:'var(--text-muted)' }}>Students</span>
                    <span style={{ fontFamily:'JetBrains Mono', fontWeight:500, color:'var(--text-secondary)' }}>{displayValue(students.filter((student) => (student.sectionId || student.section) === sec.id || (student.sectionId || student.section) === sec.name).length)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span style={{ color:'var(--text-muted)' }}>Status</span>
                    <span className={`badge ${sec.active ? 'badge-active' : 'badge-inactive'}`}>
                      {sec.active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                </div>
                <div className="section-actions flex gap-2 flex-wrap">
                  <Button variant="ghost" size="sm" className="flex-1" onClick={()=>setEditing(sec)}>
                    <Pencil size={12} /> Edit
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1"
                    style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}
                    onClick={() => requestDelete(sec)}
                  >
                    <Trash2 size={12} /> Delete
                  </Button>
                  <Button variant="ghost" size="sm" className="w-full" onClick={() => navigate(`/attendance?section=${encodeURIComponent(sec.name)}`)}>
                    View Attendance
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
