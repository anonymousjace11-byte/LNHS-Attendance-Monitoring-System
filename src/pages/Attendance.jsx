import { useCallback, useEffect, useState, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, Download, MoreHorizontal, Trash2 } from 'lucide-react';
import Alert from '../components/Alert';
import Button from '../components/Button';
import FormField from '../components/FormField';
import Modal from '../components/Modal';
import Pagination from '../components/Pagination';
import PageCover from '../components/PageCover';
import SortableHeader, { sortRows } from '../components/SortableHeader';
import { useData } from '../context/DataContext';
import { downloadCsv } from '../utils/csvExport';

const STATUS_OPTS = ['All Status','Present','Late','Absent','Excused','Out'];
const PERIODS = ['AM-1', 'AM-2', 'PM-1', 'PM-2'];
const ORDER_OPTIONS = [
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['name-asc', 'Student name A-Z'],
  ['name-desc', 'Student name Z-A'],
  ['section-asc', 'Section A-Z'],
  ['section-desc', 'Section Z-A'],
];
const PAGE_SIZE = 10;

function getAttendanceDateKey(value) {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;

  let date;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value?.toDate === 'function') {
    date = value.toDate();
  } else if (typeof value === 'string') {
    date = new Date(value);
  } else if (typeof value === 'object') {
    const seconds = Number(value._seconds ?? value.seconds);
    const rawNanoseconds = Number(value._nanoseconds ?? value.nanoseconds ?? 0);
    if (Number.isFinite(seconds)) {
      date = new Date(seconds * 1000 + (Number.isFinite(rawNanoseconds) ? rawNanoseconds : 0) / 1e6);
    }
  }

  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

function formatAttendanceTime(value) {
  if (typeof value === 'string') return value;
  if (!value) return '—';

  let date;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value?.toDate === 'function') {
    date = value.toDate();
  } else if (typeof value === 'object') {
    const seconds = Number(value._seconds ?? value.seconds);
    const rawNanoseconds = Number(value._nanoseconds ?? value.nanoseconds ?? 0);
    if (Number.isFinite(seconds)) {
      date = new Date(seconds * 1000 + (Number.isFinite(rawNanoseconds) ? rawNanoseconds : 0) / 1e6);
    }
  }

  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(date);
}

function getPeriodScan(record, period) {
  if (record.scans?.[period]) return record.scans[period];
  const periodIndex = PERIODS.indexOf(period);
  const laterPeriodWasRecorded = PERIODS.slice(periodIndex + 1).some((item) => record.scans?.[item]);
  if (laterPeriodWasRecorded) return { time: '', status: 'absent', smsStatus: 'skipped' };
  if (period === 'AM-1' && record.status && (!record.scans || !Object.keys(record.scans).length)) {
    return { time: record.time || null, status: record.status, smsStatus: record.smsStatus };
  }
  return null;
}

function getArrivalStatus(record) {
  if ('arrivalStatus' in record) return record.arrivalStatus;
  if (record.scans) return record.scans['AM-1']?.status || '';
  return record.status;
}

function getAttendanceUpdatedAt(record) {
  const value = record.updatedAt || record.createdAt;
  if (value instanceof Date) return value.getTime();
  if (typeof value?.toDate === 'function') return value.toDate().getTime();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  const seconds = Number(value?._seconds ?? value?.seconds);
  if (Number.isFinite(seconds)) return seconds * 1000;
  return 0;
}

export default function Attendance() {
  const [searchParams] = useSearchParams();
  const [search, setSearch]     = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo]     = useState('');
  const [section, setSection]   = useState(() => searchParams.get('section') || 'All Sections');
  const [status, setStatus]     = useState('All Status');
  const [period, setPeriod] = useState('All Periods');
  const [sortColumn, setSortColumn] = useState('date');
  const [sortDirection, setSortDirection] = useState('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupScope, setCleanupScope] = useState('period');
  const [cleanupPeriod, setCleanupPeriod] = useState('day');
  const [cleanupDate, setCleanupDate] = useState(() => getAttendanceDateKey(new Date()));
  const [cleanupPreview, setCleanupPreview] = useState(null);
  const [cleanupLoading, setCleanupLoading] = useState(false);
  const [cleanupDeleting, setCleanupDeleting] = useState(false);
  const [cleanupFeedback, setCleanupFeedback] = useState(null);
  const { students, attendance, sections, offlineAttendance, previewAttendanceCleanup, deleteAttendanceCleanup } = useData();
  const savedRecords = attendance.map((record) => {
    const student = students.find((item) => item.id === record.studentId);
    return { ...record, date: getAttendanceDateKey(record.date), studentId: student?.studentCode || student?.code || record.studentId, name: student?.name || record.studentId, section: student?.section || record.sectionId || 'Unassigned', sms: record.smsStatus || 'skipped' };
  });
  const queuedRecords = offlineAttendance.map((event) => {
    const student = students.find((item) => item.id === event.studentId);
    return {
      id: `offline-${event.eventId}`,
      date: event.date,
      studentId: student?.studentCode || student?.code || event.studentId,
      name: student?.name || event.studentId,
      section: student?.sectionName || student?.section || student?.sectionId || 'Unassigned',
      scans: { [event.period]: { time: event.time, status: 'pending-sync' } },
      sms: 'pending',
      pendingSync: true,
    };
  });
  const records = [...savedRecords, ...queuedRecords];
  const sectionOptions = ['All Sections', ...sections.map((item) => item.name)];
  const filtered = useMemo(() => records.filter((r) => {
    const q = search.toLowerCase();
    const periodScan = period === 'All Periods' ? null : getPeriodScan(r, period);
    const effectiveStatus = period === 'All Periods'
      ? getArrivalStatus(r)
      : periodScan?.status;
    return (!q || r.name.toLowerCase().includes(q) || r.studentId.includes(q))
      && (section === 'All Sections' || r.section === section)
      && (status === 'All Status' || effectiveStatus === status.toLowerCase())
      && (period === 'All Periods' || !!periodScan)
        && (!dateFrom || r.date >= dateFrom) && (!dateTo || r.date <= dateTo);
  }), [records, search, section, status, period, dateFrom, dateTo]);
  useEffect(() => setCurrentPage(1), [search, section, status, period, dateFrom, dateTo]);
  const sortedRecords = sortRows(filtered, sortColumn, sortDirection, (record, column) => {
    if (column === 'date') return `${record.date || ''}:${String(getAttendanceUpdatedAt(record)).padStart(16, '0')}`;
    if (column === 'student') return record.name || '';
    return record.section || '';
  });
  const pageRecords = sortedRecords.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const changeSort = (column) => {
    if (sortColumn === column) setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc');
    else {
      setSortColumn(column);
      setSortDirection(column === 'date' ? 'desc' : 'asc');
    }
    setCurrentPage(1);
  };
  const selectedOrder = sortColumn === 'date'
    ? (sortDirection === 'desc' ? 'newest' : 'oldest')
    : `${sortColumn === 'student' ? 'name' : 'section'}-${sortDirection}`;
  const applyOrder = (order) => {
    const [column, direction] = {
      newest: ['date', 'desc'],
      oldest: ['date', 'asc'],
      'name-asc': ['student', 'asc'],
      'name-desc': ['student', 'desc'],
      'section-asc': ['section', 'asc'],
      'section-desc': ['section', 'desc'],
    }[order];
    setSortColumn(column);
    setSortDirection(direction);
    setCurrentPage(1);
  };
  const exportFilteredCsv = () => {
    const headers = ['Date', 'Student ID', 'Student Name', 'Section', ...PERIODS.flatMap((item) => [`${item} Time`, `${item} Status`]), 'SMS Status'];

    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
    const startDate = dateFrom || '';
    const endDate = dateTo || startDate;
    const reportDates = [];
    if (startDate && endDate) {
      const startTime = Date.parse(`${startDate}T00:00:00Z`);
      const endTime = Date.parse(`${endDate}T00:00:00Z`);
      if (Number.isFinite(startTime) && Number.isFinite(endTime) && startTime <= endTime) {
        for (let time = startTime; time <= endTime; time += 86400000) {
          reportDates.push(new Date(time).toISOString().slice(0, 10));
        }
      }
    }

    const recordsByStudentDate = new Map();
    records.forEach((record) => {
      const key = `${record.studentId}:${record.date}`;
      const combined = recordsByStudentDate.get(key) || { ...record, scans: {} };
      PERIODS.forEach((item) => {
        const scan = getPeriodScan(record, item);
        if (scan) combined.scans[item] = scan;
      });
      if (record.sms) combined.sms = record.sms;
      recordsByStudentDate.set(key, combined);
    });

    const activeRoster = students.filter((student) => student.active !== false);
    const exportRoster = (activeRoster.length ? activeRoster : students).filter((student) => {
      const studentCode = student.studentCode || student.code || student.id;
      const name = student.name || '';
      const studentSection = student.sectionName || student.section || student.sectionId || 'Unassigned';
      const matchesSearch = !search
        || name.toLowerCase().includes(search.toLowerCase())
        || String(studentCode).toLowerCase().includes(search.toLowerCase());
      const matchesSection = section === 'All Sections' || studentSection === section;
      return matchesSearch && matchesSection;
    });

    let rows;
    if (reportDates.length) {
      const exportItems = [];
      exportRoster.forEach((student) => {
        reportDates.forEach((date) => {
          const studentCode = student.studentCode || student.code || student.id;
          const studentSection = student.sectionName || student.section || sections.find((item) => item.id === student.sectionId)?.name || 'Unassigned';
          const record = recordsByStudentDate.get(`${studentCode}:${date}`)
            || recordsByStudentDate.get(`${student.id}:${date}`);
          const isFuture = date > today;

          if (isFuture) {
            // Future dates list every enrolled student without inventing attendance statuses.
          } else {
            if (status !== 'All Status') {
              const periodStatus = period === 'All Periods'
                ? getArrivalStatus(record || {})
                : getPeriodScan(record || {}, period)?.status;
              if (periodStatus !== status.toLowerCase()) return;
            }
            if (period !== 'All Periods' && !getPeriodScan(record || {}, period)) return;
          }

          exportItems.push({
            date,
            name: student.name || '',
            section: studentSection,
            updatedAt: record ? getAttendanceUpdatedAt(record) : 0,
            values: [
              date,
              studentCode,
              student.name || '',
              studentSection,
              ...PERIODS.flatMap((item) => {
                const scan = getPeriodScan(record || {}, item);
                if (isFuture) return ['', ''];
                return [formatAttendanceTime(scan?.time), scan?.status || ''];
              }),
              record?.sms || '',
            ],
          });
        });
      });
      rows = sortRows(exportItems, sortColumn, sortDirection, (item, column) => {
        if (column === 'date') return `${item.date}:${String(item.updatedAt).padStart(16, '0')}`;
        if (column === 'student') return item.name;
        return item.section;
      }).map((item) => item.values);
    } else {
      rows = sortedRecords.map((record) => [
        record.date,
        record.studentId,
        record.name,
        record.section,
        ...PERIODS.flatMap((item) => {
          const scan = getPeriodScan(record, item);
          return [formatAttendanceTime(scan?.time), scan?.status || ''];
        }),
        record.sms,
      ]);
    }

    downloadCsv([headers, ...rows], `attendance-${dateFrom || 'all'}-to-${dateTo || 'all'}.csv`);
  };

  const closeCleanup = useCallback(() => {
    if (cleanupDeleting) return;
    setCleanupOpen(false);
    setCleanupPreview(null);
    setCleanupFeedback(null);
  }, [cleanupDeleting]);

  const handlePreviewCleanup = async () => {
    if ((cleanupScope === 'period' && !cleanupDate) || cleanupLoading || cleanupDeleting) return;
    setCleanupLoading(true);
    setCleanupFeedback(null);
    setCleanupPreview(null);
    try {
      const preview = await previewAttendanceCleanup({ scope: cleanupScope, period: cleanupPeriod, date: cleanupDate });
      setCleanupPreview(preview);
    } catch (error) {
      setCleanupFeedback({ type: 'error', text: error?.message || 'Unable to preview attendance records.' });
    } finally {
      setCleanupLoading(false);
    }
  };

  const handleDeleteCleanup = async () => {
    if (!cleanupPreview || cleanupPreview.count < 1 || cleanupDeleting) return;
    setCleanupDeleting(true);
    setCleanupFeedback(null);
    try {
      const result = await deleteAttendanceCleanup({
        scope: cleanupScope,
        period: cleanupPeriod,
        date: cleanupDate,
        fingerprint: cleanupPreview.fingerprint,
        confirmation: 'DELETE',
      });
      setCleanupOpen(false);
      setCleanupPreview(null);
      setCleanupFeedback({ type: 'success', text: `Deleted ${result.deletedCount} attendance record${result.deletedCount === 1 ? '' : 's'}${cleanupScope === 'all' ? ' across all dates' : ''}. SMS logs and audit history were retained.` });
    } catch (error) {
      setCleanupPreview(null);
      setCleanupFeedback({ type: 'error', text: error?.message || 'Attendance data changed. Preview the range again before retrying.' });
    } finally {
      setCleanupDeleting(false);
    }
  };

  return (
    <div className="animate-fade-in">
      <PageCover
        eyebrow="Administrator Panel"
        title="Attendance Records"
        subtitle="Daily attendance register · four scan periods · server time is authoritative."
        actions={(
          <div className="attendance-header-actions">
            <Button variant="ghost" size="sm" onClick={exportFilteredCsv}><Download size={13} /> Export CSV</Button>
            <div className="attendance-options">
              <Button variant="ghost" size="sm" aria-haspopup="menu" aria-expanded={optionsOpen} onClick={() => setOptionsOpen((open) => !open)}>
                <MoreHorizontal size={14} /> Options
              </Button>
              {optionsOpen && (
                <div className="attendance-options__menu" role="menu">
                  <button type="button" role="menuitem" onClick={() => { setOptionsOpen(false); setCleanupScope('period'); setCleanupFeedback(null); setCleanupPreview(null); setCleanupOpen(true); }}>
                    <Trash2 size={14} /> Delete attendance data
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      />
      {cleanupFeedback && !cleanupOpen && <Alert type={cleanupFeedback.type} className="mb-3">{cleanupFeedback.text}</Alert>}

      {/* Filters */}
      <div className="card p-4 mb-4 flex flex-wrap gap-3">
        <div className="relative flex-1" style={{ minWidth:'220px' }}>
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color:'var(--text-muted)', pointerEvents:'none' }} />
          <input className="field-input pl-9" placeholder="Search by name or student ID…" value={search} onChange={(e)=>setSearch(e.target.value)} />
        </div>
        <div className="flex items-center gap-2">
          <label className="field-label mb-0" style={{ whiteSpace:'nowrap' }}>From</label>
          <input type="date" className="field-input" value={dateFrom} onChange={(e)=>setDateFrom(e.target.value)} style={{ width:'auto' }} />
        </div>
        <div className="flex items-center gap-2">
          <label className="field-label mb-0" style={{ whiteSpace:'nowrap' }}>To</label>
          <input type="date" className="field-input" value={dateTo} onChange={(e)=>setDateTo(e.target.value)} style={{ width:'auto' }} />
        </div>
        <div className="relative">
          <select className="field-input" value={section} onChange={(e)=>setSection(e.target.value)}>
            {sectionOptions.map(s=><option key={s}>{s}</option>)}
          </select>
        </div>
        <div className="relative">
          <select className="field-input" value={period} onChange={(e)=>setPeriod(e.target.value)}>
            {['All Periods', ...PERIODS].map((item)=><option key={item}>{item}</option>)}
          </select>
        </div>
        <div className="relative">
          <select className="field-input" value={status} onChange={(e)=>setStatus(e.target.value)}>
            {STATUS_OPTS.map(s=><option key={s}>{s}</option>)}
          </select>
        </div>
        <div className="relative">
          <select className="field-input" value={selectedOrder} onChange={(event) => applyOrder(event.target.value)} aria-label="Order attendance records">
            {ORDER_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      </div>

      <div className="card overflow-hidden paginated-data-table">
        <div className="overflow-x-auto paginated-data-table__viewport">
          <table className="data-table w-full period-register">
            <thead>
              <tr>
                <SortableHeader label="Date" column="date" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <SortableHeader label="Student" column="student" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <SortableHeader label="Section" column="section" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                {PERIODS.map((item)=><th key={item}>{item}</th>)}<th>SMS</th>
              </tr>
            </thead>
            <tbody>
              {pageRecords.map((r) => (
                <tr key={r.id}>
                  <td data-label="Date"><span className="mono">{r.date}</span></td>
                  <td data-label="Student">
                    <div style={{ fontWeight:600, fontSize:'.875rem' }}>{r.name}</div>
                    <div style={{ fontFamily:'JetBrains Mono', fontSize:'.7rem', color:'var(--text-muted)' }}>{r.studentId}</div>
                  </td>
                  <td data-label="Section" style={{ fontSize:'.85rem', color:'var(--text-sub)' }}>{r.section}</td>
                  {PERIODS.map((item) => {
                    const scan = getPeriodScan(r, item);
                    return <td data-label={item} key={item}>{scan ? <div className="period-cell"><span className="period-cell__time">{formatAttendanceTime(scan.time)}</span><span className={`badge badge-${scan.status}`}>{scan.status === 'present' ? (item === 'AM-1' ? 'ON-TIME' : 'PRESENT') : String(scan.status).toUpperCase()}</span></div> : <span className="period-cell__empty">—</span>}</td>;
                  })}
                  <td data-label="SMS"><span className={`badge badge-${r.sms}`}>{r.sms.toUpperCase()}</span></td>
                </tr>
              ))}
              {filtered.length === 0 && <tr><td colSpan="8" className="empty-row">No records match your filters.</td></tr>}
            </tbody>
          </table>
        </div>
        <Pagination totalItems={sortedRecords.length} currentPage={currentPage} pageSize={PAGE_SIZE} onPageChange={setCurrentPage} itemLabel="attendance records" />
      </div>

      {cleanupOpen && (
        <Modal title={cleanupScope === 'all' ? 'Delete all attendance records' : 'Delete attendance by date'} onClose={closeCleanup} maxWidth="520px">
          <div className="attendance-cleanup-form">
            <p className="settings-section__hint">
              {cleanupScope === 'all'
                ? 'This removes every attendance record across all dates. Student, guardian, staff, SMS log, audit, and settings data are preserved.'
                : 'Delete attendance records for a selected day, week, or month. SMS logs and audit history stay intact.'}
            </p>
            {cleanupFeedback && <Alert type={cleanupFeedback.type}>{cleanupFeedback.text}</Alert>}
            <FormField label="Delete scope" id="attendance-cleanup-scope">
              <select
                id="attendance-cleanup-scope"
                className="field-input"
                value={cleanupScope}
                disabled={cleanupLoading || cleanupDeleting}
                onChange={(event) => { setCleanupScope(event.target.value); setCleanupPreview(null); setCleanupFeedback(null); }}
              >
                <option value="period">Selected day, week, or month</option>
                <option value="all">All attendance records</option>
              </select>
            </FormField>
            {cleanupScope === 'period' && (
              <div className="settings-form-grid">
                <FormField label="Period" id="attendance-cleanup-period">
                  <select
                    id="attendance-cleanup-period"
                    className="field-input"
                    value={cleanupPeriod}
                    disabled={cleanupLoading || cleanupDeleting}
                    onChange={(event) => { setCleanupPeriod(event.target.value); setCleanupPreview(null); setCleanupFeedback(null); }}
                  >
                    <option value="day">Day</option>
                    <option value="week">Week</option>
                    <option value="month">Month</option>
                  </select>
                </FormField>
                <FormField label="Reference date" id="attendance-cleanup-date">
                  <input
                    id="attendance-cleanup-date"
                    type="date"
                    className="field-input"
                    value={cleanupDate}
                    disabled={cleanupLoading || cleanupDeleting}
                    onChange={(event) => { setCleanupDate(event.target.value); setCleanupPreview(null); setCleanupFeedback(null); }}
                  />
                </FormField>
              </div>
            )}
            <Button variant="outline" onClick={handlePreviewCleanup} loading={cleanupLoading} disabled={cleanupLoading || cleanupDeleting || (cleanupScope === 'period' && !cleanupDate)}>
              {cleanupLoading ? 'Checking records...' : cleanupScope === 'all' ? 'Preview all records' : 'Preview records'}
            </Button>
            {cleanupPreview && (
              <div className="settings-cleanup-preview" role="status">
                <strong>{cleanupPreview.count} attendance record{cleanupPreview.count === 1 ? '' : 's'} found</strong>
                <span>{cleanupScope === 'all' ? 'All dates' : `${cleanupPreview.startDate} through ${cleanupPreview.endDate}`}</span>
                {cleanupPreview.count > 0 && (
                  <Button variant="destructive" onClick={handleDeleteCleanup} loading={cleanupDeleting} disabled={cleanupDeleting}>
                    {cleanupScope === 'all' ? `Delete all ${cleanupPreview.count} records` : `Delete ${cleanupPreview.count} records`}
                  </Button>
                )}
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
