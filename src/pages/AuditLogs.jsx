import { useEffect, useMemo, useState } from 'react';
import { Search, ShieldCheck } from 'lucide-react';
import Alert from '../components/Alert';
import { EmptyTableRow } from '../components/EmptyState';
import Pagination from '../components/Pagination';
import PageCover from '../components/PageCover';
import SortableHeader, { sortRows } from '../components/SortableHeader';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { displayValue } from '../utils/display';

const ACTION_LABELS = {
  'attendance.recorded': 'Attendance recorded',
  'attendance.rescanned': 'Attendance rescanned',
  'qr.generated': 'QR credential issued',
  'qr.revoked': 'QR credential revoked',
  'sms.retry': 'SMS retried',
  'attendance.absences_finalized': 'Daily absences finalized',
  'settings.attendance_cutoff_updated': 'Attendance cutoff updated',
  'settings.attendance_schedule_updated': 'Attendance schedule updated',
};

function readDetails(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string' || !value.trim()) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : { message: String(parsed) };
  } catch {
    return { message: value };
  }
}

function formatTarget(log) {
  const targetType = String(log.targetType || '').trim();
  const targetId = String(log.targetId || '').trim();
  const details = readDetails(log.details);

  switch (targetType) {
    case 'qr_code':
      return 'QR credential';
    case 'attendance': {
      const studentId = String(details.studentId || '').trim();
      const suffix = studentId.slice(-6);
      return suffix ? `Attendance record · …${suffix}` : 'Attendance record';
    }
    case 'settings':
      return `${targetId || 'System'} settings`;
    case 'student':
      return 'Student';
    case 'teacher':
      return 'Teacher';
    case 'section':
      return 'Section';
    case 'parentcontacts':
    case 'parent_contact':
      return 'Parent contact';
    default:
      return targetType || '—';
  }
}

function readableDetails(log, students, sections) {
  const details = readDetails(log.details);
  const student = students.find((item) => item.id === details.studentId);
  const studentName = student?.name || student?.studentCode || student?.code || details.studentCode || details.studentId;
  const section = sections.find((item) => item.id === details.sectionId || item.name === details.sectionId);
  const sectionName = section?.name || details.sectionId;
  const status = details.status ? String(details.status).toUpperCase() : '';

  if (log.action === 'attendance.recorded' || log.action === 'attendance.rescanned') {
    const subject = studentName ? `${studentName}${status ? ` marked ${status}` : ''}` : (status ? `Status: ${status}` : 'Attendance updated');
    return [subject, sectionName ? `Section ${sectionName}` : '', details.smsStatus ? `SMS ${details.smsStatus}` : ''].filter(Boolean).join(' · ');
  }
  if (log.action === 'qr.generated') {
    return [`QR issued${studentName ? ` for ${studentName}` : ''}`, sectionName ? `Section ${sectionName}` : ''].filter(Boolean).join(' · ');
  }
  if (log.action === 'qr.revoked') return `QR credential ${log.targetId || ''} revoked`.trim();
  if (log.action === 'sms.retry') return `SMS retry completed with status ${details.status || 'unknown'}`;
  if (log.action === 'settings.attendance_cutoff_updated') return `Attendance cutoff changed to ${details.cutoff || 'a new value'}`;
  if (log.action === 'settings.attendance_schedule_updated') return `AM-1 cutoff ${details.cutoff}; PM-2 dismissal ${details.dismissalTime}`;
  if (log.action === 'attendance.absences_finalized') {
    const created = Number(details.created || 0);
    const skipped = Number(details.skipped || 0);
    return `${created} absence record${created === 1 ? '' : 's'} created; ${skipped} existing record${skipped === 1 ? '' : 's'} skipped`;
  }

  const entries = Object.entries(details)
    .filter(([, value]) => value !== null && value !== undefined && typeof value !== 'object')
    .slice(0, 4)
    .map(([key, value]) => `${key.replace(/([A-Z])/g, ' $1').replaceAll('_', ' ')}: ${value}`);
  return entries.join(' · ') || 'No additional details';
}

function actorLabel(log, user, teachers) {
  if (!log.actorUid || log.actorUid === 'system') return 'System';
  if (user?.uid === log.actorUid) return user.displayName || user.email || 'Current user';
  const teacher = teachers.find((item) => item.uid === log.actorUid);
  if (teacher?.name) return teacher.name;
  return `User …${String(log.actorUid).slice(-6)}`;
}

function formatTimestamp(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Manila',
  });
}

export default function AuditLogs() {
  const [search, setSearch] = useState('');
  const [sortColumn, setSortColumn] = useState('createdAt');
  const [sortDirection, setSortDirection] = useState('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const { auditLogs: logs, students, sections, teachers } = useData();
  const { user } = useAuth();
  const pageSize = 10;

  const rows = useMemo(() => logs.map((log) => ({
    ...log,
    actor: actorLabel(log, user, teachers),
    summary: readableDetails(log, students, sections),
    targetLabel: formatTarget(log),
    actionLabel: ACTION_LABELS[log.action] || String(log.action || 'Other action').replaceAll('.', ' '),
  })), [logs, user, teachers, students, sections]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((log) => [
      log.action,
      log.actionLabel,
      log.actor,
      log.actorUid,
      log.targetLabel,
      log.targetType,
      log.targetId,
      log.summary,
    ].some((value) => String(value || '').toLowerCase().includes(query)));
  }, [rows, search]);
  useEffect(() => setCurrentPage(1), [search]);
  const sortedRows = sortRows(filtered, sortColumn, sortDirection, (log, column) => {
    if (column === 'createdAt') return new Date(log.createdAt || 0).getTime();
    if (column === 'target') return log.targetLabel || '';
    if (column === 'action') return log.actionLabel || log.action || '';
    return log[column] || '';
  });
  const pageRows = sortedRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const changeSort = (column) => {
    if (sortColumn === column) setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc');
    else {
      setSortColumn(column);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };

  return (
    <div className="animate-fade-in">
      <PageCover eyebrow="Administrator Panel" title="Audit Logs" subtitle="Append-only log of sensitive administrative actions." />

      <Alert type="info" className="mb-4">
        <ShieldCheck size={14} style={{ flexShrink: 0 }} />
        Audit records are written by trusted backend code, are append-only, and cannot be modified or deleted through the UI.
      </Alert>

      <div className="relative mb-4" style={{ maxWidth: '380px' }}>
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)', pointerEvents: 'none' }} />
        <input
          className="field-input pl-9"
          placeholder="Search action, actor, or record…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      <div className="card overflow-hidden paginated-data-table">
        <div className="overflow-x-auto mobile-card-table-wrap paginated-data-table__viewport">
          <table className="data-table audit-table mobile-card-table">
            <thead>
              <tr>
                <th>Log ID</th>
                <SortableHeader label="Actor" column="actor" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <SortableHeader label="Action" column="action" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <SortableHeader label="Target" column="target" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <th>Details</th>
                <SortableHeader label="Timestamp" column="createdAt" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
              </tr>
            </thead>
            <tbody>
              {pageRows.map((log) => (
                <tr key={log.id} className="mobile-card-row">
                  <td className="audit-id" data-label="Log ID" data-mobile-hidden="true">{displayValue(log.id)}</td>
                  <td className="audit-actor" data-label="Actor" title={log.actorUid || ''}>{displayValue(log.actor)}</td>
                  <td data-label="Action"><span className="audit-action">{log.actionLabel}</span></td>
                  <td className="audit-target" data-label="Target" title={log.targetId || ''}>{displayValue(log.targetLabel)}</td>
                  <td className="audit-details" data-label="Details">{displayValue(log.summary)}</td>
                  <td className="audit-time" data-label="Timestamp">{formatTimestamp(log.createdAt)}</td>
                </tr>
              ))}
              {!filtered.length && (
                <EmptyTableRow
                  colSpan={6}
                  icon={ShieldCheck}
                  title={logs.length ? 'No audit entries match your search.' : 'No audit entries yet.'}
                  subtitle={logs.length ? 'Try another action, actor, or record.' : 'Sensitive administrative actions will be logged here.'}
                />
              )}
            </tbody>
          </table>
        </div>
        <Pagination totalItems={sortedRows.length} currentPage={currentPage} pageSize={pageSize} onPageChange={setCurrentPage} itemLabel="audit logs" />
      </div>
    </div>
  );
}
