import { useEffect, useState } from 'react';
import { BookOpen, RefreshCw, Users } from 'lucide-react';
import Alert from '../components/Alert';
import Button from '../components/Button';
import FormField from '../components/FormField';
import { useAuth } from '../context/AuthContext';
import { staffApiGet, useData } from '../context/DataContext';

const EMPTY_DATA = { sections: [], students: [], todayBySection: {} };
const PERIODS = ['AM-1', 'AM-2', 'PM-1', 'PM-2'];
const ATTENDANCE_STATUSES = ['present', 'late', 'absent', 'excused', 'out'];

export default function TeacherPortal() {
  const { user } = useAuth();
  const { recordManualAttendance } = useData();
  const [data, setData] = useState(EMPTY_DATA);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [manualStudentId, setManualStudentId] = useState('');
  const [manualPeriod, setManualPeriod] = useState('AM-1');
  const [manualStatus, setManualStatus] = useState('present');
  const [manualReason, setManualReason] = useState('');
  const [manualSaving, setManualSaving] = useState(false);
  const [manualFeedback, setManualFeedback] = useState(null);

  useEffect(() => {
    let active = true;

    async function loadTeacherData() {
      setLoading(true);
      setError('');
      try {
        const [sectionResult, studentResult] = await Promise.all([
          staffApiGet('/teacher/sections'),
          staffApiGet('/students'),
        ]);
        const sections = sectionResult.sections || [];
        const dailyResults = await Promise.all(sections.map(async (section) => [
          section.id,
          await staffApiGet(`/attendance/section/${encodeURIComponent(section.id)}/today`),
        ]));

        if (!active) return;
        setData({
          sections,
          students: studentResult.students || [],
          todayBySection: Object.fromEntries(dailyResults),
        });
      } catch (requestError) {
        if (active) setError(requestError.message || 'Unable to load your classes.');
      } finally {
        if (active) setLoading(false);
      }
    }

    loadTeacherData();
    const refreshTimer = window.setInterval(loadTeacherData, 30000);
    return () => {
      active = false;
      window.clearInterval(refreshTimer);
    };
  }, [user?.uid, refreshKey]);

  const attendanceByStudent = new Map();
  Object.values(data.todayBySection).forEach((daily) => {
    (daily.attendance || []).forEach((record) => attendanceByStudent.set(record.studentId, record.status));
  });

  const presentToday = Object.values(data.todayBySection).reduce((total, daily) => total + (daily.present || 0), 0);
  const lateToday = Object.values(data.todayBySection).reduce((total, daily) => total + (daily.late || 0), 0);
  const todayRecords = Object.values(data.todayBySection).flatMap((daily) => daily.attendance || []);
  const selectedManualStudent = data.students.find((student) => student.id === manualStudentId);
  const selectedStudentRecord = todayRecords.find((record) => record.studentId === manualStudentId);
  const existingPeriod = selectedStudentRecord?.scans?.[manualPeriod]
    || (manualPeriod === 'AM-1' && !selectedStudentRecord?.scans && selectedStudentRecord?.status
      ? { status: selectedStudentRecord.status, time: selectedStudentRecord.time }
      : null);

  const handleManualAttendance = async (event) => {
    event.preventDefault();
    if (!selectedManualStudent || existingPeriod || manualSaving) return;
    setManualSaving(true);
    setManualFeedback(null);
    try {
      const result = await recordManualAttendance(manualStudentId, manualPeriod, manualStatus, manualReason, false);
      const smsStatus = result.scans?.[manualPeriod]?.smsStatus;
      setManualFeedback({
        type: 'success',
        text: `${selectedManualStudent.name || 'Student'} marked ${manualStatus} for ${manualPeriod}.${smsStatus ? ` SMS status: ${smsStatus}.` : ''}`,
      });
      setManualReason('');
      setRefreshKey((key) => key + 1);
    } catch (requestError) {
      setManualFeedback({ type: 'error', text: requestError.message || 'Unable to record attendance.' });
    } finally {
      setManualSaving(false);
    }
  };

  return (
    <div className="animate-fade-in">
      <div className="flex items-start justify-between gap-4 mb-5 flex-wrap">
        <div>
          <h1 className="page-title">My Classes</h1>
          <p className="page-sub">Assigned sections and today&apos;s attendance.</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setRefreshKey((key) => key + 1)} disabled={loading}>
          <RefreshCw size={13} /> Refresh
        </Button>
      </div>

      {error && <Alert type="error" className="mb-4">{error}</Alert>}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
        <div className="card p-3 flex items-center gap-3">
          <BookOpen size={18} aria-hidden="true" />
          <div><div className="text-sm text-muted">Assigned sections</div><strong>{loading ? '—' : data.sections.length}</strong></div>
        </div>
        <div className="card p-3 flex items-center gap-3">
          <Users size={18} aria-hidden="true" />
          <div><div className="text-sm text-muted">Students</div><strong>{loading ? '—' : data.students.length}</strong></div>
        </div>
        <div className="card p-3">
          <div className="text-sm text-muted">Present / late today</div>
          <strong>{loading ? '—' : `${presentToday} / ${lateToday}`}</strong>
        </div>
      </div>

      {loading ? (
        <div className="card p-4 text-muted">Loading your classes…</div>
      ) : data.sections.length === 0 ? (
        <div className="card p-4 text-muted">No sections are assigned to your teacher account.</div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 mb-4">
            {data.sections.map((section) => {
              const daily = data.todayBySection[section.id] || {};
              const grade = String(section.grade || '').trim();
              const room = String(section.room || '').trim();
              const gradeLabel = grade ? (/^grade\b/i.test(grade) ? grade : `Grade ${grade}`) : '';
              const roomLabel = room ? (/^room\b/i.test(room) ? room : `Room ${room}`) : '';
              const sectionDetails = [gradeLabel, section.strand, roomLabel].filter(Boolean).join(' · ');
              const studentsInSection = data.students.filter((student) => {
                const assignedSection = student.sectionId || student.section;
                return assignedSection === section.id || assignedSection === section.name;
              });
              return (
                <section key={section.id} className="card p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold">{section.name || 'Assigned section'}</h2>
                      <p className="text-sm text-muted">{sectionDetails}</p>
                    </div>
                    <span className="text-sm text-muted">{studentsInSection.length} students</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 mt-4 text-center">
                    <div><strong>{daily.present || 0}</strong><div className="text-xs text-muted">Present</div></div>
                    <div><strong>{daily.late || 0}</strong><div className="text-xs text-muted">Late</div></div>
                    <div><strong>{daily.absent || 0}</strong><div className="text-xs text-muted">Absent</div></div>
                  </div>
                </section>
              );
            })}
          </div>

          <section className="card p-4 mb-4" aria-labelledby="teacher-manage-attendance-title">
            <h2 id="teacher-manage-attendance-title" className="text-base font-semibold mb-1">Manage Attendance</h2>
            <p className="text-sm text-muted mb-4">Record today&apos;s attendance for students in your assigned sections. The server records the current time; existing period records are locked.</p>
            {manualFeedback && <Alert type={manualFeedback.type} className="mb-3">{manualFeedback.text}</Alert>}
            <form className="grid grid-cols-1 md:grid-cols-2 gap-3" onSubmit={handleManualAttendance}>
              <FormField label="Student" id="teacher-manual-student">
                <select id="teacher-manual-student" className="field-input" value={manualStudentId} disabled={loading || manualSaving} onChange={(event) => { setManualStudentId(event.target.value); setManualFeedback(null); }} required>
                  <option value="">Select a student</option>
                  {data.students.map((student) => (
                    <option key={student.id} value={student.id}>{student.name || 'Student'} · {student.studentCode || student.code || student.id}</option>
                  ))}
                </select>
              </FormField>
              <FormField label="Period" id="teacher-manual-period">
                <select id="teacher-manual-period" className="field-input" value={manualPeriod} disabled={manualSaving} onChange={(event) => { setManualPeriod(event.target.value); setManualFeedback(null); }}>
                  {PERIODS.map((period) => <option key={period} value={period}>{period}</option>)}
                </select>
              </FormField>
              <FormField label="Status" id="teacher-manual-status">
                <select id="teacher-manual-status" className="field-input" value={manualStatus} disabled={manualSaving} onChange={(event) => setManualStatus(event.target.value)}>
                  {ATTENDANCE_STATUSES.map((status) => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}
                </select>
              </FormField>
              <FormField label="Reason" id="teacher-manual-reason" hint="Optional · maximum 240 characters">
                <input id="teacher-manual-reason" className="field-input" value={manualReason} maxLength={240} disabled={manualSaving} onChange={(event) => setManualReason(event.target.value)} />
              </FormField>
              {existingPeriod && (
                <Alert type="warn" className="md:col-span-2">
                  {manualPeriod} already has a {existingPeriod.status || 'attendance'} record{existingPeriod.time ? ` at ${existingPeriod.time}` : ''}. Contact an administrator if it needs correction.
                </Alert>
              )}
              <div className="md:col-span-2">
                <Button type="submit" variant="primary" loading={manualSaving} disabled={loading || manualSaving || !manualStudentId || Boolean(existingPeriod)}>
                  Record Attendance
                </Button>
              </div>
            </form>
          </section>

          <section className="card overflow-hidden">
            <div className="card-header"><strong>Assigned students</strong></div>
            {data.students.length === 0 ? (
              <div className="p-4 text-muted">No students are currently enrolled in your assigned sections.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="data-table w-full">
                  <thead><tr><th>Student</th><th>Student No.</th><th>Section</th><th>Today</th></tr></thead>
                  <tbody>
                    {data.students.map((student) => (
                      <tr key={student.id}>
                        <td>{student.name || 'Student'}</td>
                        <td>{student.studentCode || student.code || student.id}</td>
                        <td>{student.section || data.sections.find((section) => section.id === student.sectionId)?.name || '—'}</td>
                        <td>{attendanceByStudent.get(student.id) || 'Not recorded'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}