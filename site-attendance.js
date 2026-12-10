/* ==========================================================
   SITE ATTENDANCE — Independent Module
   ========================================================== */

var SA_DB = { employees: [], projects: [], scopes: [], rates: [], sites: [] };
var saEmpCurrentPage = 1, saEmpPageSize = 10, saEmpFilteredData = [];
var SA_hoursPage = 0; var SA_hoursPageSize = 20;
var saRecordsSearchTimer = null;
var saRecordsRequestId = 0;
var saNavScrollListenerAdded = false;
var _saEditRecIds = null;
var _saEditDate = '';
var saPreviewMode = 'nohours';
var saRecTablePage = 1;
var saRecTableSize = 10;
var saRecTableData = [];
var saRecDetailPage = 1;
var saRecDetailSize = 10;
var saRecDetailRows = [];

function goSARecDetailPage(page) {
    var totalPages = Math.ceil(saRecDetailRows.length / saRecDetailSize) || 1;
    saRecDetailPage = Math.max(1, Math.min(page, totalPages));
    saRenderRecordDetailsTable();
}

function changeSARecDetailPageSize(size) {
    saRecDetailSize = parseInt(size);
    saRecDetailPage = 1;
    saRenderRecordDetailsTable();
}

function saRestoreNavScroll() {
    var nav = document.getElementById('sa-nav');
    if (!nav) return;
    var saved = parseInt(sessionStorage.getItem('multitrade_sa_nav_scroll'), 10);
    if (!isNaN(saved)) nav.scrollTop = saved;
    if (!saNavScrollListenerAdded) {
        nav.addEventListener('scroll', function () {
            sessionStorage.setItem('multitrade_sa_nav_scroll', String(nav.scrollTop));
        }, { passive: true });
        saNavScrollListenerAdded = true;
    }
}

saRestoreNavScroll();

async function saLoadDB() {
    try {
        var data = await api('/site-attendance/load');
        SA_DB.employees = (data.employees || []).map(function (e) {
            return {
                id: e.id, name: e.name, nric: e.nric, company: e.company,
                phone: e.phone, status: e.status, remark: e.remark,
                site_id: e.site_id || 0,
                worker_id: e.worker_id || '',
                rate: e.rate,
                createdAt: e.created_at
            };
        });
        SA_DB.projects = (data.projects || []).map(function (p) {
            return { id: p.id, name: p.name, categoryId: p.category_id };
        });
        SA_DB.scopes = (data.scopes || []).map(function (s) {
            return { id: s.id, name: s.name };
        });
        // ← 新增
        SA_DB.employeeSites = (data.employeeSites || []);
    } catch (e) {
        console.error('SA load failed:', e);
    }

    try {
        SA_DB.rates = await api('/site-attendance/rates');
    } catch (e) {
        console.error('SA rates load failed:', e);
    }
    if (!SA_DB.rates || !SA_DB.rates.length) {
        SA_DB.rates = [
            { name: 'normal', label: 'Normal Hours', multiplier: 1.00 },
            { name: 'ot', label: 'Overtime (OT)', multiplier: 1.50 },
            { name: 'sunday', label: 'Sunday', multiplier: 2.00 },
            { name: 'public_holiday', label: 'Public Holiday', multiplier: 3.00 }
        ];
    }

    try {
        SA_DB.sites = await api('/site-attendance/sites');
    } catch (e) {
        SA_DB.sites = [];
    }
}

// ── Navigation ──
function saNav(tab, el) {
    saRestoreNavScroll();
    localStorage.setItem('multitrade_sa_page', tab);
    document.querySelectorAll('#sa-layout .sa-view').forEach(function (v) { v.style.display = 'none'; });
    var target = document.getElementById('sa-' + tab);
    if (target) target.style.display = '';

    var nav = document.getElementById('sa-nav');
    if (nav) nav.querySelectorAll('.nav-item').forEach(function (n) {
        n.classList.toggle('active', n.dataset.page === tab);
    });

    saEmpFirstRender = true;
    saPrintRenderLock = false;

    switch (tab) {
        case 'sa-employees': renderSAEmployees(); break;
        case 'sa-print': renderSAPrint(); break;
        case 'sa-records': renderSARecords(); break;
        case 'sa-rates': renderSARates(); break;
        case 'sa-report': _saReportFirstLoad = true; renderSAReport(); break;
    }
    requestAnimationFrame(saRestoreNavScroll);
}

/* ==========================================================
   Helper
   ========================================================== */
function saGetSiteName(siteId) {
    if (!siteId) return '—';
    for (var i = 0; i < (SA_DB.sites || []).length; i++) {
        if (SA_DB.sites[i].id === siteId) return SA_DB.sites[i].name;
    }
    return 'Site ' + siteId;
}

function saMySiteIds() {
    if (!currentUser) return [];
    return (currentUser.siteIds && currentUser.siteIds.length ? currentUser.siteIds : [currentUser.siteId || 0]).map(Number).filter(Boolean);
}

function saIsMySite(siteId) {
    return saMySiteIds().indexOf(Number(siteId)) !== -1;
}

function saAccessibleSites() {
    var sites = (SA_DB.sites || []).filter(function(s) { return !s.archived; });
    return currentUser && currentUser.role === 'site_admin'
        ? sites.filter(function(s) { return saIsMySite(s.id); })
        : sites;
}

// ← 拿一个员工的所有 sites
function saGetEmpSites(empId) {
    return (SA_DB.employeeSites || []).filter(function(es) {
        return es.employeeId === empId;
    }).map(function(es) {
        return es.siteId;
    });
}

// ← 拿一个员工的所有 site names（逗号分开）
function saGetEmpSiteNames(empId) {
    var sites = saGetEmpSites(empId);
    var names = sites
        .filter(function(sid) {
            var s = (SA_DB.sites || []).find(function(x) { return x.id === sid; });
            return s && !s.archived;   // ← 只要没归档的
        })
        .map(function(sid) { return saGetSiteName(sid); });
    return names.join(', ');
}

// ← 多选 site 的 checkbox HTML
function saGetSiteCheckboxes(selectedIds) {
    return saAccessibleSites()
        .map(function(s) {
            var checked = (selectedIds || []).indexOf(s.id) !== -1 ? ' checked' : '';
            return '<label style="display:flex;align-items:center;gap:6px;padding:5px 8px;border:1px solid var(--main-border);border-radius:6px;cursor:pointer;font-size:.85rem;transition:background .15s" onmouseover="this.style.background=\'var(--main-bg)\'" onmouseout="this.style.background=\'\'">'
                + '<input type="checkbox" class="sa-emp-site-cb" value="' + s.id + '"' + checked + ' style="accent-color:var(--accent)">'
                + esc(s.name)
                + '</label>';
    }).join('');
}

function saGetSiteOptions(selectedId) {
    return saAccessibleSites()
        .map(function(s) {
            return '<option value="' + s.id + '"' + (s.id === selectedId ? ' selected' : '') + '>' + esc(s.name) + '</option>';
        }).join('');
}

function saGetSiteField(empSiteId) {
    if (currentUser && (currentUser.role === 'admin' || currentUser.role === 'site_admin')) {
        return '<div class="field"><label>Site</label><select class="input" id="sa-emp-site">'
            + '<option value="">Select Site...</option>'
            + saGetSiteOptions(empSiteId || 0)
            + '</select></div>';
    } else {
        var mySite = saMySiteIds()[0] || 0;
        return '<div class="field"><label>Site</label>'
            + '<div style="padding:10px 12px;background:var(--main-bg);border:1px solid var(--main-border);border-radius:var(--radius);font-size:.85rem;color:var(--main-text2)">'
            + esc(saGetSiteName(mySite)) + ' <span style="font-size:.72rem;color:var(--main-text3)">(locked)</span></div>'
            + '<input type="hidden" id="sa-emp-site" value="' + mySite + '">'
            + '</div>';
    }
}

function saMonthToRange(monthVal) {
    var match = /^(\d{4})-(\d{2})$/.exec(monthVal || '');
    if (!match) return { from: '', to: '' };
    var year = parseInt(match[1], 10);
    var monthIndex = parseInt(match[2], 10) - 1;
    var firstDay = match[1] + '-' + match[2] + '-01';
    var lastDayNum = new Date(year, monthIndex + 1, 0).getDate();
    var lastDay = match[1] + '-' + match[2] + '-' + String(lastDayNum).padStart(2, '0');
    return { from: firstDay, to: lastDay };
}

function saRptToggleMode() {
    var mode = document.getElementById('sa-rpt-mode').value;
    var monthWrap = document.getElementById('sa-rpt-month-wrap');
    var fromWrap = document.getElementById('sa-rpt-from-wrap');
    var toWrap = document.getElementById('sa-rpt-to-wrap');
    if (monthWrap) monthWrap.style.display = mode === 'month' ? '' : 'none';
    if (fromWrap) fromWrap.style.display = mode === 'range' ? '' : 'none';
    if (toWrap) toWrap.style.display = mode === 'range' ? '' : 'none';
    saLoadReport();
}

function saRecDetailToggleMode() {
    var mode = document.getElementById('sa-rec-detail-mode').value;
    var monthWrap = document.getElementById('sa-rec-detail-month-wrap');
    var fromWrap = document.getElementById('sa-rec-detail-from-wrap');
    var toWrap = document.getElementById('sa-rec-detail-to-wrap');
    if (monthWrap) monthWrap.style.display = mode === 'month' ? '' : 'none';
    if (fromWrap) fromWrap.style.display = mode === 'range' ? '' : 'none';
    if (toWrap) toWrap.style.display = mode === 'range' ? '' : 'none';
    saLoadRecordDetails();
}


/* ==========================================================
   PRINT SHEET (with Work Hours)
   ========================================================== */
var SA_RATE_COLORS = { normal: '#3b82f6', ot: '#f59e0b', sunday: '#ef4444', public_holiday: '#8b5cf6' };
var SHORT = { normal: 'NH', ot: 'OT', sunday: 'Sun', public_holiday: 'PH' };
var SITE_COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6', '#F97316'];
var _siteColorCache = {};
var _siteColorNext = 0;

function getSiteColorHex(siteId) {
    if (!siteId) return '';
    var sid = String(siteId).trim();
    if (!sid) return '';

    // ← 第一次见到这个 site → 分配一个颜色，之后永远用同一个
    if (!_siteColorCache[sid]) {
        _siteColorCache[sid] = SITE_COLORS[_siteColorNext % SITE_COLORS.length];
        _siteColorNext++;
        console.log('[SiteColor] NEW site=' + sid + ' → ' + _siteColorCache[sid]);
    }

    console.log('[SiteColor] site=' + sid + ' → ' + _siteColorCache[sid]);
    return _siteColorCache[sid];
}

function saFilterEmpChecklist() {
    var searchEl = document.getElementById('sa-emp-checklist-search');
    var siteEl = document.getElementById('sa-emp-checklist-site');
    var typed = searchEl ? searchEl.value.trim().toLowerCase() : '';
    var siteVal = siteEl ? parseInt(siteEl.value) || 0 : 0;

    document.querySelectorAll('#sa-emp-checklist .sa-emp-row').forEach(function (row) {
        var text = row.getAttribute('data-search') || '';
        var empId = parseInt(row.getAttribute('data-emp-id')) || 0;
        var matchText = !typed || text.indexOf(typed) !== -1;
        var matchSite = true;
        if (siteVal && empId) {
            var empSites = saGetEmpSites(empId);
            matchSite = empSites.indexOf(siteVal) !== -1;
        }
        row.style.display = (matchText && matchSite) ? 'flex' : 'none';
    });

    SA_hoursPage = 0;
    saUpdateHoursVisibility();
    saAutoPreview();
}

function saGetSelectedEmpIds() {
    var mode = 'all';
    var checked = document.querySelector('input[name="sa-print-mode"]:checked');
    if (checked) mode = checked.value;
    var ids = {};
    if (mode === 'all') {
        SA_DB.employees.filter(function (e) { return e.status === 'active'; })
            .forEach(function (e) { ids[e.id] = true; });
    } else {
        document.querySelectorAll('.sa-emp-cb:checked').forEach(function (cb) {
            ids[parseInt(cb.value)] = true;
        });
    }

    var siteFilter = document.getElementById('sa-print-site');
    var siteVal = siteFilter ? parseInt(siteFilter.value) || 0 : 0;
    if (siteVal) {
        var filtered = {};
        SA_DB.employees.forEach(function (e) {
            if (!ids[e.id]) return;
            var empSites = saGetEmpSites(e.id);
            if (empSites.indexOf(siteVal) !== -1) filtered[e.id] = true;
        });
        ids = filtered;
    }

    var clSiteFilter = document.getElementById('sa-emp-checklist-site');
    var clSiteVal = clSiteFilter ? parseInt(clSiteFilter.value) || 0 : 0;
    if (clSiteVal) {
        var clFiltered = {};
        SA_DB.employees.forEach(function (e) {
            if (!ids[e.id]) return;
            var empSites = saGetEmpSites(e.id);
            if (empSites.indexOf(clSiteVal) !== -1) clFiltered[e.id] = true;
        });
        ids = clFiltered;
    }

    return ids;
}

var saPrintRenderLock = false;
function renderSAPrint() {
    if (saPrintRenderLock) return;
    saPrintRenderLock = true;
    var el = document.getElementById('sa-sa-print');
    if (!el) { saPrintRenderLock = false; return; }

    var activeEmps = SA_DB.employees.filter(function (e) { return e.status === 'active'; });

    // ← site_admin 只看自己 site 的员工
    if (currentUser && currentUser.role === 'site_admin') {
        var mySids = saMySiteIds();
        activeEmps = activeEmps.filter(function (e) {
            var empSites = saGetEmpSites(e.id);
            return empSites.some(function(sid) { return mySids.indexOf(sid) !== -1; });
        });
    }

    activeEmps = activeEmps.sort(function (a, b) { return a.name.localeCompare(b.name); });

    // Employee checklist
    var checkboxes = activeEmps.map(function (e) {
        var empSiteNames = saGetEmpSiteNames(e.id);
        var searchText = (e.name + ' ' + (e.company || '') + ' ' + empSiteNames).toLowerCase();
        return '<label class="sa-emp-row" data-search="' + esc(searchText) + '" data-emp-id="' + e.id + '" style="display:flex;align-items:center;gap:8px;padding:6px 8px;margin-bottom:4px;border-radius:6px;cursor:pointer;transition:background .15s" onmouseover="this.style.background=\'var(--main-bg)\'" onmouseout="this.style.background=\'\'">'
            + '<input type="checkbox" class="sa-emp-cb" value="' + e.id + '" style="accent-color:var(--accent)" onchange="SA_hoursPage=0;saUpdateHoursVisibility();saAutoPreview()">'
            + '<span style="font-size:.85rem">' + esc(e.name) + '</span>'
            + '<span style="font-size:.72rem;color:var(--main-text3);margin-left:auto">' + esc(e.company || '') + ' · ' + esc(empSiteNames) + '</span>'
            + '</label>';
    }).join('');

    // Work Hours rows
    var hourInputRows = activeEmps.map(function (e, idx) {
        var searchText = (e.name + ' ' + (e.nric || '') + ' ' + (e.company || '')).toLowerCase();
        var hourInputs = SA_DB.rates.map(function (r) {
            var c = SA_RATE_COLORS[r.name] || '#6b7280';
            return '<td style="padding:4px 6px;text-align:center">'
                + '<input type="number" class="sa-hours-input" id="sa-hours-' + e.id + '-' + r.name + '" '
                + 'placeholder="—" min="0" max="24" step="0.5" value="" '
                + 'oninput="saCalcTotals()" '
                + 'style="width:65px;padding:4px 6px;font-size:.82rem;text-align:center;border-color:' + c + '88;font-family:var(--font-m)">'
                + '</td>';
        }).join('');
        return '<tr class="sa-emp-row-hr" data-search="' + esc(searchText) + '" data-emp-id="' + e.id + '">'
            + '<td style="padding:6px 8px;font-family:var(--font-m);color:var(--main-text3)">' + (idx + 1) + '</td>'
            + '<td style="padding:6px 8px;font-weight:600;font-size:.85rem">' + esc(e.name) + '</td>'
            + '<td style="padding:6px 8px;font-family:var(--font-m);font-size:.8rem;color:var(--main-text2)">' + esc(e.nric || '') + '</td>'
            + '<td style="padding:6px 8px;font-size:.82rem">' + esc(e.company || '') + '</td>'
            + '<td style="padding:4px 6px">'
            + saEmpSiteDropdownHtml(e.id, e.site_id || 0)
            + '</td>'
            + '<td style="padding:4px 6px;text-align:center">' + saTimeSelectsHtml(e.id, 'in') + '</td>'
            + '<td style="padding:4px 6px;text-align:center">' + saTimeSelectsHtml(e.id, 'out') + '</td>'
            + '<td style="padding:4px 6px;text-align:center">'
            + '<input type="number" class="sa-break-input" id="sa-break-' + e.id + '" '
            + 'placeholder="—" min="0" max="12" step="0.25" value="" '
            + 'oninput="saCalcDuration(' + e.id + ')" '
            + 'style="width:55px;padding:4px 6px;font-size:.82rem;text-align:center;font-family:var(--font-m);border:1px solid var(--main-border);border-radius:6px;background:var(--main-bg);color:var(--main-text);outline:none;cursor:pointer">'
            + '</td>'
            + '<td style="padding:6px 8px;text-align:center;font-family:var(--font-m);font-size:.82rem;font-weight:700;color:var(--main-text2)" id="sa-duration-' + e.id + '">—</td>'
            + hourInputs
            + '</tr>';
    }).join('');

    var rateHeadersHtml = SA_DB.rates.map(function (r) {
        var c = SA_RATE_COLORS[r.name] || '#6b7280';
        return '<th style="background:' + c + '22;color:' + c + ';text-align:center;font-size:.78rem;min-width:80px">'
            + esc(r.label) + '</th>';
    }).join('');

    var rateTotalsHtml = SA_DB.rates.map(function (r) {
        var c = SA_RATE_COLORS[r.name] || '#6b7280';
        return '<td style="padding:6px;text-align:center;font-family:var(--font-m);font-weight:700;color:' + c + '" id="sa-total-' + r.name + '">0.0</td>';
    }).join('');

    var todayDate = new Date().toISOString().slice(0, 10);

    el.innerHTML = ''
        + '<div class="app-header pt-anim-filter">'
        + '<h2>Print Attendance Sheet</h2>'
        + '<div class="header-sub">Select employees, enter work hours and generate A4 attendance sheet</div>'
        + '</div>'
        + '<div class="app-body">'

        // ── 1. Sheet Information ──
        + '<div class="pt-anim-head" style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:var(--radius);padding:20px;margin-bottom:20px">'
        + '<h3 style="margin:0 0 16px;font-size:.95rem;font-family:var(--font-d)">Sheet Information (Optional)</h3>'
        + '<div class="sa-form-grid">'
        + '<div class="field"><label>Title</label><input class="input" id="sa-print-title" placeholder="e.g. Safety Toolbox Meeting" oninput="saAutoPreview()"></div>'
        + '<div class="field sa-ios-date-field"><label>Date &amp; Time</label><input class="input" id="sa-print-datetime" type="date" value="' + todayDate + '" onchange="saLoadHoursForDate()"></div>'
        + '<div class="field"><label>Place</label><input class="input" id="sa-print-place" placeholder="e.g. Site Store Room" oninput="saAutoPreview()"></div>'
        + '<div class="field"><label>Conducted / Chaired by</label><input class="input" id="sa-print-conducted" placeholder="e.g. Ahmad bin Hassan" oninput="saAutoPreview()"></div>'
        + (currentUser && (currentUser.role === 'admin' || currentUser.role === 'site_admin')
            ? '<div class="field"><label>Filter by Site Project</label><select class="input" id="sa-print-site" onchange="saFilterBySite()">'
            + '<option value="">All Site Projects</option>' + saGetSiteOptions(0) + '</select></div>'
            : '')
        + '</div>'
        + '<h3 style="margin:24px 0 16px;padding-top:16px;border-top:1px solid var(--main-border);font-size:.95rem;font-family:var(--font-d)">Select Employees</h3>'
        + '<div style="display:flex;gap:20px;margin-bottom:16px">'
        + '<label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input type="radio" name="sa-print-mode" value="all" checked onchange="saTogglePrintMode();SA_hoursPage=0;saUpdateHoursVisibility();saAutoPreview()" style="accent-color:var(--accent)"><span style="font-size:.85rem;font-weight:600">All Employees</span></label>'
        + '<label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input type="radio" name="sa-print-mode" value="selected" onchange="saTogglePrintMode();SA_hoursPage=0;saUpdateHoursVisibility();saAutoPreview()" style="accent-color:var(--accent)"><span style="font-size:.85rem;font-weight:600">Selected</span></label>'
        + '</div>'
        + '<div style="display:flex;gap:16px;align-items:center;margin-bottom:16px;flex-wrap:wrap;padding:12px 16px;background:var(--main-bg);border:1px solid var(--main-border);border-radius:8px">'
        + '<span style="font-size:.82rem;font-weight:600;color:var(--main-text2);white-space:nowrap">Bulk Clock:</span>'
        + '<div style="display:flex;align-items:center;gap:4px"><span style="font-size:.75rem;color:var(--main-text3);font-weight:600">IN</span>' + saTimeSelectsHtml(0, 'in') + '</div>'
        + '<div style="display:flex;align-items:center;gap:4px"><span style="font-size:.75rem;color:var(--main-text3);font-weight:600">OUT</span>' + saTimeSelectsHtml(0, 'out') + '</div>'
        + '<button class="btn btn-blue" onclick="saApplyBulkTime()" style="font-size:.82rem;padding:6px 14px">⚡ Apply to Selected</button>'
        + '</div>'
        + '<div id="sa-emp-checklist" style="display:none">'
        + (currentUser && (currentUser.role === 'admin' || currentUser.role === 'site_admin')
            ? '<div style="display:flex;gap:8px;margin-bottom:8px">'
            + '<input type="text" class="input" id="sa-emp-checklist-search" placeholder="Search employee name or company..." oninput="saFilterEmpChecklist()" style="flex:1">'
            + '<select class="input" id="sa-emp-checklist-site" onchange="saFilterEmpChecklist()" style="width:160px">'
            + '<option value="">All Sites</option>' + saGetSiteOptions(0) + '</select>'
            + '</div>'
            : '<input type="text" class="input" id="sa-emp-checklist-search" placeholder="Search employee name or company..." oninput="saFilterEmpChecklist()" style="margin-bottom:8px;width:100%">')
        + '<div style="max-height:300px;overflow-y:auto;border:1px solid var(--main-border);border-radius:8px;padding:8px">'
        + '<label style="display:flex;align-items:center;gap:8px;padding:6px 8px;border-bottom:1px solid var(--main-border);margin-bottom:4px;cursor:pointer"><input type="checkbox" id="sa-select-all" onchange="saToggleSelectAll();SA_hoursPage=0;saUpdateHoursVisibility();saAutoPreview()" style="accent-color:var(--accent)"><span style="font-size:.85rem;font-weight:600">Select All</span></label>'
        + '<div id="sa-emp-checklist-items">' + checkboxes + '</div>'
        + '</div>'
        + '</div>'
        + '</div>'

        // ── 2. Work Hours（去掉 Project 列）──
        + '<div class="pt-anim-table" style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:var(--radius);padding:20px;margin-bottom:20px">'
        + '<h3 style="margin:0 0 16px;font-size:.95rem;font-family:var(--font-d)">Work Hours</h3>'
        + '<div style="display:flex;gap:12px;align-items:center;margin-bottom:12px;flex-wrap:wrap">'
        + '<input type="text" class="input" id="sa-hours-search" placeholder="Search employee..." oninput="saFilterHoursRows()" style="max-width:250px">'
        + '<span id="sa-hours-summary" style="font-size:.78rem;color:var(--main-text3)">0 hours (0 people)</span>'
        + '</div>'
        + '<div style="overflow-x:auto">'
        + '<table style="width:100%;border-collapse:collapse;font-size:.85rem">'
        + '<thead><tr style="border-bottom:2px solid var(--main-border)">'
        + '<th style="padding:8px;text-align:left;width:45px">No</th>'
        + '<th style="padding:8px;text-align:left">Name</th>'
        + '<th style="padding:8px;text-align:left">NRIC/Passport</th>'
        + '<th style="padding:8px;text-align:left">Company</th>'
        + '<th style="padding:8px;text-align:left">Site Project</th>'
        + '<th style="padding:8px;text-align:center">Clock In</th>'
        + '<th style="padding:8px;text-align:center">Clock Out</th>'
        + '<th style="padding:8px;text-align:center">Break</th>'
        + '<th style="padding:8px;text-align:center">Duration</th>'
        + rateHeadersHtml
        + '</tr></thead>'
        + '<tbody>' + hourInputRows + '</tbody>'
        + '<tfoot><tr style="border-top:2px solid var(--main-border);font-weight:700">'
        + '<td colspan="9" style="padding:8px;text-align:right;font-size:.85rem">Total Hours &rarr;</td>'
        + rateTotalsHtml
        + '</tr></tfoot>'
        + '</table></div>'
        + '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;flex-wrap:wrap;gap:10px">'
        + '<div id="sa-hours-pagination" class="sa-preview-pagination" style="display:none;flex:1;justify-content:center"></div>'
        + '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">'
        + '<label style="font-size:.82rem;color:var(--main-text2)">Rows per page:</label>'
        + '<select class="input" id="sa-hours-rows" onchange="saChangeHoursRows(this.value)" style="width:60px;padding:4px 8px;font-size:.82rem">'
        + '<option value="10">10</option><option value="20" selected>20</option><option value="50">50</option><option value="100">100</option><option value="all">All</option>'
        + '</select>'
        + '</div>'
        + '</div>'
        + '<div style="margin-top:16px;display:flex;gap:10px;flex-wrap:wrap">'
        + '<button class="btn btn-green" onclick="saSaveWorkRecords()">💾 Save Records</button>'
        + '</div></div>'

        // ── 3. Preview ──
        + '<div id="sa-print-area-wrapper" style="display:none">'
        + '<div style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:var(--radius);padding:20px">'
        + '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:10px" class="sa-no-print">'
        + '<h3 style="margin:0;font-size:.95rem;font-family:var(--font-d)">Preview</h3>'
        + '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">'
        + '<div style="display:flex;border:1px solid var(--main-border);border-radius:8px;overflow:hidden">'
        + '<button id="sa-tab-nohours" class="btn" onclick="saSwitchPreview(\'nohours\')" '
        + 'style="padding:6px 14px;font-size:.82rem;border-radius:0;border:none;cursor:pointer;font-weight:600">📋 Attendance List</button>'
        + '<button id="sa-tab-withhours" class="btn" onclick="saSwitchPreview(\'withhours\')" '
        + 'style="padding:6px 14px;font-size:.82rem;border-radius:0;border:none;cursor:pointer;font-weight:600">⏱ With Hours</button>'
        + '</div>'
        + '<button class="btn btn-blue" onclick="saDoPrint()">Print</button>'
        + '</div>'
        + '</div>'
        + '<div id="sa-print-scroll" class="sa-print-scroll">'
        + '<div id="sa-print-area"></div>'
        + '</div>'
        + '</div>'
        + '</div>'

        + '</div>';

    saCalcTotals();
    saUpdateHoursVisibility();
    saLoadHoursForDate();

    setTimeout(function () {
        el.querySelectorAll('.pt-anim-filter, .pt-anim-head, .pt-anim-table').forEach(function (a) {
            a.classList.remove('pt-anim-filter', 'pt-anim-head', 'pt-anim-table');
        });
    }, 550);
    setTimeout(function () { saPrintRenderLock = false; }, 550);
}
document.addEventListener('mousedown', function (e) {
    if (e.target.classList && e.target.classList.contains('sa-t3')) return;
    if (e.target.closest && e.target.closest('[id^="sa-t3-dd-"]')) return;
    saT3CloseAll();
});
function saApplyBulkTime() {
    var bInH = document.getElementById('sa-in-h-0');
    var bInM = document.getElementById('sa-in-m-0');
    var bInAP = document.getElementById('sa-in-ampm-0');
    var bOutH = document.getElementById('sa-out-h-0');
    var bOutM = document.getElementById('sa-out-m-0');
    var bOutAP = document.getElementById('sa-out-ampm-0');

    if (!bInH || !bInM || !bInAP || !bOutH || !bOutM || !bOutAP) return;

    if (!bInH.value || !bInM.value || !bInAP.value || !bOutH.value || !bOutM.value || !bOutAP.value) {
        alert('Please fill in both Clock In and Clock Out');
        return;
    }

    var visibleEmpIds = saGetSelectedEmpIds();
    var count = 0;

    document.querySelectorAll('.sa-emp-row-hr').forEach(function (row) {
        var empId = parseInt(row.getAttribute('data-emp-id'));
        if (!visibleEmpIds[empId]) return;

        var inH = document.getElementById('sa-in-h-' + empId);
        var inM = document.getElementById('sa-in-m-' + empId);
        var inAP = document.getElementById('sa-in-ampm-' + empId);
        var outH = document.getElementById('sa-out-h-' + empId);
        var outM = document.getElementById('sa-out-m-' + empId);
        var outAP = document.getElementById('sa-out-ampm-' + empId);

        if (inH) inH.value = bInH.value;
        if (inM) inM.value = bInM.value;
        if (inAP) inAP.value = bInAP.value;
        if (outH) outH.value = bOutH.value;
        if (outM) outM.value = bOutM.value;
        if (outAP) outAP.value = bOutAP.value;

        saCalcDuration(empId);
        count++;
    });

    saCalcTotals();
    saAutoPreview();

    if (count > 0) {
        var summaryEl = document.getElementById('sa-hours-summary');
        if (summaryEl) summaryEl.textContent = 'Applied to ' + count + ' employee(s)';
    }
}

function saSwitchPreview(mode) {
    saPreviewMode = mode;
    saUpdatePreviewTabs();
    saRenderPreviewPage(window._saCurrentPage || 0);
}

// ── Work Hours helpers ──

function saChangeHoursRows(val) {
    SA_hoursPageSize = (val === 'all') ? 99999 : parseInt(val);
    SA_hoursPage = 0;
    saUpdateHoursVisibility();
}

function saFilterHoursRows() {
    SA_hoursPage = 0;
    saUpdateHoursVisibility();
}

function saUpdateHoursVisibility() {
    var visibleEmpIds = saGetSelectedEmpIds();

    var searchEl = document.getElementById('sa-hours-search');
    var typed = searchEl ? searchEl.value.trim().toLowerCase() : '';

    var allRows = Array.from(document.querySelectorAll('.sa-emp-row-hr'));

    var matchedRows = allRows.filter(function (row) {
        var empId = parseInt(row.getAttribute('data-emp-id'));
        if (!visibleEmpIds[empId]) return false;
        var text = row.getAttribute('data-search') || '';
        return !typed || text.indexOf(typed) !== -1;
    });

    var totalPages = Math.ceil(matchedRows.length / SA_hoursPageSize) || 1;
    if (SA_hoursPage >= totalPages) SA_hoursPage = totalPages - 1;
    if (SA_hoursPage < 0) SA_hoursPage = 0;

    var start = SA_hoursPage * SA_hoursPageSize;
    var end = start + SA_hoursPageSize;

    allRows.forEach(function (row) { row.style.display = 'none'; });

    matchedRows.forEach(function (row, i) {
        if (i >= start && i < end) row.style.display = '';
    });

    saRenderHoursPagination(SA_hoursPage, totalPages);
    saCalcTotals();
}

function saRenderHoursPagination(pageIndex, totalPages) {
    var pagEl = document.getElementById('sa-hours-pagination');
    if (!pagEl) return;

    if (totalPages <= 1) {
        pagEl.style.display = 'none';
        pagEl.innerHTML = '';
        return;
    }

    pagEl.style.display = 'flex';
    pagEl.style.alignItems = 'center';
    pagEl.style.justifyContent = 'center';
    pagEl.style.gap = '6px';

    var firstDisabled = pageIndex === 0;
    var prevDisabled = pageIndex === 0;
    var nextDisabled = pageIndex === totalPages - 1;
    var lastDisabled = pageIndex === totalPages - 1;

    var baseStyle = 'padding:6px 12px;white-space:nowrap;font-size:.82rem;border:1px solid #60a5fa;border-radius:6px;color:#fff;transition:letter-spacing .15s,background .15s;';

    function btnStyle(disabled) {
        return baseStyle + (disabled
            ? 'background:linear-gradient(135deg,#94a3b8,#cbd5e1);border-color:#cbd5e1;opacity:.6;cursor:not-allowed'
            : 'background:linear-gradient(135deg,#1d4ed8,#2563eb);cursor:pointer');
    }

    function btnHover(disabled) {
        return disabled ? ''
            : ' onmouseover="this.style.background=\'linear-gradient(135deg,#2563eb,#3b82f6)\';this.style.letterSpacing=\'.04em\'"'
            + ' onmouseout="this.style.background=\'linear-gradient(135deg,#1d4ed8,#2563eb)\';this.style.letterSpacing=\'normal\'"';
    }

    pagEl.innerHTML = ''
        + '<button style="' + btnStyle(firstDisabled) + '"' + btnHover(firstDisabled) + ' onclick="saGoToHoursPage(0)" ' + (firstDisabled ? 'disabled' : '') + '>«</button>'
        + '<button style="' + btnStyle(prevDisabled) + '"' + btnHover(prevDisabled) + ' onclick="saChangeHoursPage(-1)" ' + (prevDisabled ? 'disabled' : '') + '>← Prev</button>'
        + '<span style="font-size:.82rem;color:var(--main-text2);white-space:nowrap">Page ' + (pageIndex + 1) + ' / ' + totalPages + '</span>'
        + '<button style="' + btnStyle(nextDisabled) + '"' + btnHover(nextDisabled) + ' onclick="saChangeHoursPage(1)" ' + (nextDisabled ? 'disabled' : '') + '>Next →</button>'
        + '<button style="' + btnStyle(lastDisabled) + '"' + btnHover(lastDisabled) + ' onclick="saGoToHoursPage(' + (totalPages - 1) + ')" ' + (lastDisabled ? 'disabled' : '') + '>»</button>';
}

function saGoToHoursPage(pageIndex) {
    SA_hoursPage = pageIndex;
    saUpdateHoursVisibility();
}

function saChangeHoursPage(delta) {
    SA_hoursPage += delta;
    saUpdateHoursVisibility();
}

function saCalcTotals() {
    var visibleEmpIds = saGetSelectedEmpIds();
    var totals = {};
    var totalAll = 0, count = 0;
    SA_DB.rates.forEach(function (r) { totals[r.name] = 0; });

    document.querySelectorAll('.sa-emp-row-hr').forEach(function (row) {
        var empId = parseInt(row.getAttribute('data-emp-id'));
        if (!visibleEmpIds[empId]) return;
        var hasHours = false;
        SA_DB.rates.forEach(function (r) {
            var input = row.querySelector('#sa-hours-' + empId + '-' + r.name);
            var v = input ? (parseFloat(input.value) || 0) : 0;
            if (v > 0) { totals[r.name] += v; totalAll += v; hasHours = true; }
        });
        if (hasHours) count++;
    });

    SA_DB.rates.forEach(function (r) {
        var el = document.getElementById('sa-total-' + r.name);
        if (el) el.textContent = totals[r.name].toFixed(1);
    });

    var summaryEl = document.getElementById('sa-hours-summary');
    if (summaryEl) summaryEl.textContent = totalAll.toFixed(1) + ' hours (' + count + ' people)';
}

// ── NEW: Auto-calculate duration and distribute ──
function saCalcDuration(empId) {
    if (empId === 0) return;
    var inH = document.getElementById('sa-in-h-' + empId);
    var inM = document.getElementById('sa-in-m-' + empId);
    var inAP = document.getElementById('sa-in-ampm-' + empId);
    var outH = document.getElementById('sa-out-h-' + empId);
    var outM = document.getElementById('sa-out-m-' + empId);
    var outAP = document.getElementById('sa-out-ampm-' + empId);
    var durEl = document.getElementById('sa-duration-' + empId);

    SA_DB.rates.forEach(function (r) {
        var input = document.getElementById('sa-hours-' + empId + '-' + r.name);
        if (input) input.value = '';
    });

    if (!inH || !inM || !inAP || !outH || !outM || !outAP) return;

    if (!inH.value || !inM.value || !inAP.value || !outH.value || !outM.value || !outAP.value) {
        if (durEl) durEl.textContent = '—';
        saCalcTotals();
        return;
    }

    function toMin(h, m, ap) {
        h = parseInt(h);
        m = parseInt(m);
        if (ap.toUpperCase() === 'PM' && h !== 12) h += 12;
        if (ap.toUpperCase() === 'AM' && h === 12) h = 0;
        return h * 60 + m;
    }

    var inMin = toMin(inH.value, inM.value, inAP.value);
    var outMin = toMin(outH.value, outM.value, outAP.value);

    if (outMin <= inMin) outMin += 24 * 60;

    var dur = (outMin - inMin) / 60;

    var breakEl = document.getElementById('sa-break-' + empId);
    if (breakEl && !breakEl.value && dur > 8) {
        breakEl.value = '1';
    }
    var breakHrs = breakEl ? (parseFloat(breakEl.value) || 0) : 0;
    dur -= breakHrs;
    if (dur < 0) dur = 0;
    dur = Math.round(dur * 4) / 4;

    if (durEl) durEl.textContent = dur.toFixed(1) + 'h';

    var dateEl = document.getElementById('sa-print-datetime');
    var dateVal = dateEl ? dateEl.value : '';
    var dow = -1;
    if (dateVal) dow = new Date(dateVal + 'T00:00:00').getDay();

    if (dow === 0) {
        var sun = document.getElementById('sa-hours-' + empId + '-sunday');
        if (sun) sun.value = dur.toFixed(2);
    } else if (dow >= 1 && dow <= 6) {
        if (dur <= 8) {
            var nh = document.getElementById('sa-hours-' + empId + '-normal');
            if (nh) nh.value = dur.toFixed(2);
        } else {
            var nh = document.getElementById('sa-hours-' + empId + '-normal');
            if (nh) nh.value = '8.00';
            var ot = document.getElementById('sa-hours-' + empId + '-ot');
            if (ot) ot.value = (dur - 8).toFixed(2);
        }
    }

    saCalcTotals();
}

function saSaveWorkRecords() {
    var dateEl = document.getElementById('sa-print-datetime');
    var date = dateEl ? dateEl.value : '';
    if (!date) {
        showModal('<h3>No Date</h3><p style="color:var(--main-text2);line-height:1.6">Please select a date first.</p><div class="btns"><button class="btn btn-ghost" onclick="hideModal()">OK</button></div>');
        return;
    }

    var newRecords = [];
    var updatePromises = [];

    document.querySelectorAll('.sa-emp-row-hr').forEach(function (row) {
        var empId = parseInt(row.getAttribute('data-emp-id'));

        // ← 用每行选的 site
        var siteSel = row.querySelector('.sa-row-site');
        var rowSiteId = siteSel ? parseInt(siteSel.value) || 0 : 0;

        // fallback
        if (!rowSiteId) {
            for (var i = 0; i < SA_DB.employees.length; i++) {
                if (SA_DB.employees[i].id === empId) {
                    rowSiteId = SA_DB.employees[i].site_id || 0;
                    break;
                }
            }
        }

        var inH = document.getElementById('sa-in-h-' + empId);
        var inM = document.getElementById('sa-in-m-' + empId);
        var inAP = document.getElementById('sa-in-ampm-' + empId);
        var outH = document.getElementById('sa-out-h-' + empId);
        var outM = document.getElementById('sa-out-m-' + empId);
        var outAP = document.getElementById('sa-out-ampm-' + empId);

        var clockIn = '';
        if (inH && inH.value && inM && inM.value && inAP && inAP.value) {
            clockIn = inH.value + ':' + inM.value + ' ' + inAP.value;
        }
        var clockOut = '';
        if (outH && outH.value && outM && outM.value && outAP && outAP.value) {
            clockOut = outH.value + ':' + outM.value + ' ' + outAP.value;
        }

        var durEl = document.getElementById('sa-duration-' + empId);
        var durationText = durEl ? durEl.textContent : '';
        var duration = parseFloat(durationText) || 0;
        var breakEl = document.getElementById('sa-break-' + empId);
        var breakHrs = breakEl ? (parseFloat(breakEl.value) || 0) : 0;

        SA_DB.rates.forEach(function (r) {
            var input = row.querySelector('#sa-hours-' + empId + '-' + r.name);
            var hours = input ? (parseFloat(input.value) || 0) : 0;
            if (hours > 0) {
                var key = empId + '_' + r.name;
                var body = {
                    employeeId: empId,
                    siteId: rowSiteId,
                    date: date,
                    hours: hours,
                    rateType: r.name,
                    multiplier: r.multiplier,
                    clockIn: clockIn,
                    clockOut: clockOut,
                    duration: duration,
                    breakHours: breakHrs
                };

                if (_saExistingRecords[key]) {
                    // ← 已有记录 → UPDATE
                    var recId = _saExistingRecords[key].id;
                    updatePromises.push(
                        api('/site-attendance/work-records/' + recId, {
                            method: 'PUT', body: body
                        })
                    );
                } else {
                    // ← 没有记录 → 新增
                    newRecords.push(body);
                }
            }
        });
    });

    if (!newRecords.length && !updatePromises.length) {
        showModal('<h3>No Records</h3><p style="color:var(--main-text2);line-height:1.6">No hours entered to save.</p><div class="btns"><button class="btn btn-ghost" onclick="hideModal()">OK</button></div>');
        return;
    }

    var allPromises = [];

    // 新增
    if (newRecords.length) {
        allPromises.push(api('/site-attendance/work-records', {
            method: 'POST', body: { records: newRecords }
        }));
    }

    // 更新
    allPromises = allPromises.concat(updatePromises);

    Promise.all(allPromises).then(function () {
        var updateCount = updatePromises.length;
        var newCount = newRecords.length;
        var totalH = 0;
        newRecords.forEach(function (r) { totalH += r.hours; });

        showModal(
            '<h3>✅ Records Saved</h3>'
            + '<p style="color:var(--main-text2);line-height:1.6">'
            + (newCount ? newCount + ' new record(s) added<br>' : '')
            + (updateCount ? updateCount + ' record(s) updated<br>' : '')
            + 'Date: <strong>' + esc(date) + '</strong>'
            + '</p>'
            + '<div class="btns"><button class="btn btn-accent" onclick="hideModal()">OK</button></div>'
        );

        // ← 重新加载存最新 ID
        saLoadHoursForDate();
        saPreviewPrint();
    }).catch(function (e) {
        showModal('<h3>❌ Save Failed</h3><p style="color:var(--danger);line-height:1.6">' + esc(e.message) + '</p><div class="btns"><button class="btn btn-ghost" onclick="hideModal()">OK</button></div>');
    });
}

function saLoadHoursForDate() {
    var dateEl = document.getElementById('sa-print-datetime');
    var date = dateEl ? dateEl.value : '';
    if (!date) { saAutoPreview(); return; }

    _saExistingRecords = {};

    // ★ 全部清空，包括 ampm
    document.querySelectorAll('.sa-hours-input').forEach(function (input) { input.value = ''; });
    document.querySelectorAll('.sa-break-input').forEach(function (input) { input.value = ''; });
    document.querySelectorAll('[id^="sa-in-h-"]').forEach(function (s) { s.value = ''; });
    document.querySelectorAll('[id^="sa-in-m-"]').forEach(function (s) { s.value = ''; });
    document.querySelectorAll('[id^="sa-in-ampm-"]').forEach(function (s) { s.value = ''; });
    document.querySelectorAll('[id^="sa-out-h-"]').forEach(function (s) { s.value = ''; });
    document.querySelectorAll('[id^="sa-out-m-"]').forEach(function (s) { s.value = ''; });
    document.querySelectorAll('[id^="sa-out-ampm-"]').forEach(function (s) { s.value = ''; });
    document.querySelectorAll('[id^="sa-duration-"]').forEach(function (el) {
        if (el.tagName === 'TD') el.textContent = '—';
    });

    api('/site-attendance/work-records?from=' + date + '&to=' + date).then(function (data) {
        data = data || [];

        data.forEach(function (rec) {
            _saExistingRecords[rec.employeeId + '_' + rec.rateType] = rec;
        });

        var loadedEmps = {};
        data.forEach(function (rec) {
            var input = document.getElementById('sa-hours-' + rec.employeeId + '-' + rec.rateType);
            if (input) input.value = rec.hours;

            if (!loadedEmps[rec.employeeId]) {
                loadedEmps[rec.employeeId] = true;

                if (rec.clockIn) {
                    var p = rec.clockIn.trim().split(/\s+/);
                    if (p.length === 2) {
                        var hm = p[0].split(':');
                        var ih = document.getElementById('sa-in-h-' + rec.employeeId);
                        var im = document.getElementById('sa-in-m-' + rec.employeeId);
                        var ia = document.getElementById('sa-in-ampm-' + rec.employeeId);
                        if (ih) ih.value = hm[0] || '';
                        if (im) im.value = hm[1] || '';
                        if (ia) ia.value = p[1].toUpperCase();
                    }
                }
                if (rec.clockOut) {
                    var p = rec.clockOut.trim().split(/\s+/);
                    if (p.length === 2) {
                        var hm = p[0].split(':');
                        var oh = document.getElementById('sa-out-h-' + rec.employeeId);
                        var om = document.getElementById('sa-out-m-' + rec.employeeId);
                        var oa = document.getElementById('sa-out-ampm-' + rec.employeeId);
                        if (oh) oh.value = hm[0] || '';
                        if (om) om.value = hm[1] || '';
                        if (oa) oa.value = p[1].toUpperCase();
                    }
                }

                var siteSel = document.getElementById('sa-site-' + rec.employeeId);
                if (siteSel && rec.siteId) siteSel.value = rec.siteId;

                var breakEl = document.getElementById('sa-break-' + rec.employeeId);
                if (breakEl && rec.breakHours) breakEl.value = rec.breakHours;

                var durEl = document.getElementById('sa-duration-' + rec.employeeId);
                if (durEl && rec.duration) durEl.textContent = parseFloat(rec.duration).toFixed(1) + 'h';
            }
        });
        saCalcTotals();
        saAutoPreview();
    }).catch(function () {
        saCalcTotals();
        saAutoPreview();
    });
}

function saFilterBySite() {
    SA_hoursPage = 0;

    // ← 自动更新每行的 site 下拉
    var siteFilter = document.getElementById('sa-print-site');
    var siteVal = siteFilter ? parseInt(siteFilter.value) || 0 : 0;

    document.querySelectorAll('.sa-row-site').forEach(function (sel) {
        if (siteVal) {
            var opts = sel.options;
            for (var i = 0; i < opts.length; i++) {
                if (parseInt(opts[i].value) === siteVal) {
                    sel.value = String(siteVal);
                    break;
                }
            }
        } else {
            sel.selectedIndex = 0;
        }
    });

    // ← 过滤 Select Employees checklist
    document.querySelectorAll('#sa-emp-checklist .sa-emp-row').forEach(function (row) {
        var empId = parseInt(row.getAttribute('data-emp-id')) || 0;
        var matchSite = true;
        if (siteVal && empId) {
            var empSites = saGetEmpSites(empId);
            matchSite = empSites.indexOf(siteVal) !== -1;
        }
        row.style.display = matchSite ? 'flex' : 'none';
    });

    saUpdateHoursVisibility();
    saAutoPreview();
}


function saTogglePrintMode() {
    var mode = 'all';
    var checked = document.querySelector('input[name="sa-print-mode"]:checked');
    if (checked) mode = checked.value;
    var cl = document.getElementById('sa-emp-checklist');
    if (cl) cl.style.display = mode === 'selected' ? '' : 'none';
}

function saToggleSelectAll() {
    var allCb = document.getElementById('sa-select-all');
    if (!allCb) return;
    document.querySelectorAll('.sa-emp-cb').forEach(function (cb) { cb.checked = allCb.checked; });
}

var _saAutoPreviewTimer = null;
function saAutoPreview() {
    clearTimeout(_saAutoPreviewTimer);
    _saAutoPreviewTimer = setTimeout(function () { saPreviewPrint(); }, 200);
}


// ── 3-Part Time Input: Hour : Minute AM/PM (type + dropdown) ──
function saTimeSelectsHtml(empId, prefix) {
    var bs = 'appearance:none;-webkit-appearance:none;border:1px solid var(--main-border);border-radius:8px;'
        + 'background:var(--main-bg);color:var(--main-text);font-family:var(--font-m);font-size:.82rem;'
        + 'padding:4px 3px;text-align:center;outline:none;cursor:pointer;transition:border .15s;';

    var blur = 'this.style.borderColor=\'var(--main-border)\';saT3CheckCalc(' + empId + ')';

    return '<div style="display:inline-flex;align-items:center;gap:1px;position:relative">'
        + '<input id="sa-' + prefix + '-h-' + empId + '" class="sa-t3" '
        + 'placeholder="--" autocomplete="off" '
        + 'style="' + bs + 'width:36px;font-weight:700" '
        + 'onfocus="this.style.borderColor=\'var(--accent)\';saT3Open(this,\'h\',' + empId + ',\'' + prefix + '\')" '
        + 'oninput="saT3Filter(this,\'h\',' + empId + ',\'' + prefix + '\')" '
        + 'onblur="' + blur + '" '
        + 'onkeydown="if(event.key===\'Enter\'){this.blur()}">'
        + '<span style="font-size:1rem;font-weight:800;color:var(--main-text3);padding:0 1px">:</span>'
        + '<input id="sa-' + prefix + '-m-' + empId + '" class="sa-t3" '
        + 'placeholder="--" autocomplete="off" '
        + 'style="' + bs + 'width:36px;font-weight:700" '
        + 'onfocus="this.style.borderColor=\'var(--accent)\';saT3Open(this,\'m\',' + empId + ',\'' + prefix + '\')" '
        + 'oninput="saT3Filter(this,\'m\',' + empId + ',\'' + prefix + '\')" '
        + 'onblur="' + blur + '" '
        + 'onkeydown="if(event.key===\'Enter\'){this.blur()}">'
        + '<input id="sa-' + prefix + '-ampm-' + empId + '" class="sa-t3" '
        + 'placeholder="--" autocomplete="off" '
        + 'style="' + bs + 'width:38px;font-weight:700;font-size:.72rem;letter-spacing:.04em" '
        + 'onfocus="this.style.borderColor=\'var(--accent)\';saT3Open(this,\'ap\',' + empId + ',\'' + prefix + '\')" '
        + 'oninput="saT3Filter(this,\'ap\',' + empId + ',\'' + prefix + '\')" '
        + 'onblur="' + blur + '" '
        + 'onkeydown="if(event.key===\'Enter\'){this.blur()}">'
        + '<div id="sa-t3-dd-' + prefix + '-' + empId + '" style="display:none;position:absolute;top:100%;left:0;right:0;z-index:60;'
        + 'background:var(--main-surface);border:1px solid var(--main-border);border-radius:8px;'
        + 'max-height:160px;overflow-y:auto;margin-top:3px;box-shadow:0 4px 12px rgba(0,0,0,.15)"></div>'
        + '</div>';
}

function saEmpSiteDropdownHtml(empId, selectedSiteId) {
    var mySids = currentUser && currentUser.role === 'site_admin' ? saMySiteIds() : [];

    // ← site_admin：只显示自己的 site，不能改
    if (mySids.length) {
        var permitted = saGetEmpSites(empId).filter(function(sid) { return mySids.indexOf(sid) !== -1; });
        var optsForAdmin = permitted.map(function(sid) { return '<option value="' + sid + '"' + (sid === selectedSiteId ? ' selected' : '') + '>' + esc(saGetSiteName(sid)) + '</option>'; }).join('');
        return '<select class="sa-row-site" id="sa-site-' + empId + '" style="width:100px;padding:3px 4px;font-size:.78rem;border-radius:6px">' + optsForAdmin + '</select>';
    }

    // ← admin：正常显示下拉框（过滤归档）
    var empSites = saGetEmpSites(empId);
    var opts = '<option value="0">—</option>';
    empSites.forEach(function(sid) {
        var s = (SA_DB.sites || []).find(function(x) { return x.id === sid; });
        if (s && !s.archived) {
            opts += '<option value="' + sid + '"' + (sid === selectedSiteId ? ' selected' : '') + '>' + esc(s.name) + '</option>';
        }
    });
    return '<select class="sa-row-site" id="sa-site-' + empId + '" style="width:100px;padding:3px 4px;font-size:.78rem;border-radius:6px">' + opts + '</select>';
}

// ── Check if all 6 fields filled → auto calculate ──
function saT3CheckCalc(empId) {
    // Bulk picker: auto-apply when all 6 filled
    if (empId === 0) {
        var bulkFields = ['sa-in-h-0', 'sa-in-m-0', 'sa-in-ampm-0', 'sa-out-h-0', 'sa-out-m-0', 'sa-out-ampm-0'];
        var bulkAll = true;
        bulkFields.forEach(function (f) {
            var el = document.getElementById(f);
            if (!el || !el.value.trim()) bulkAll = false;
        });
        if (bulkAll) {
            saT3CloseAll();
            saApplyBulkTime();
        }
        return;
    }

    var fields = ['sa-in-h-', 'sa-in-m-', 'sa-in-ampm-', 'sa-out-h-', 'sa-out-m-', 'sa-out-ampm-'];
    var allFilled = true;
    fields.forEach(function (f) {
        var el = document.getElementById(f + empId);
        if (!el || !el.value.trim()) allFilled = false;
    });
    if (allFilled) {
        saT3CloseAll();
        saCalcDuration(empId);
    }
}

function saT3Options(type) {
    var list = [];
    if (type === 'h') {
        for (var h = 1; h <= 12; h++) list.push(('0' + h).slice(-2));
    } else if (type === 'm') {
        for (var m = 0; m < 60; m++) list.push(('0' + m).slice(-2));
    } else {
        list.push('AM', 'PM');
    }
    return list;
}

function saT3Open(inputEl, type, empId, prefix) {
    saT3CloseAll();

    // ← 只给最后 3 行加 padding 腾出空间
    var row = inputEl.closest('tr');
    if (row) {
        var tbody = row.parentElement;
        if (tbody) {
            var allRows = Array.from(tbody.querySelectorAll('tr'));
            var last3 = allRows.slice(-3);
            if (last3.indexOf(row) !== -1) {
                var container = row.closest('div[style*="overflow"]');
                if (container) {
                    container.style.paddingBottom = '100px';
                    container._saTempPad = true;
                    // ← 腾出空间后自动滚到底部
                    setTimeout(function () {
                        container.scrollTop = container.scrollHeight;
                    }, 30);
                }
            }
        }
    }

    var dd = document.getElementById('sa-t3-dd-' + prefix + '-' + empId);
    if (!dd) return;

    var options = saT3Options(type);
    var html = options.map(function (o) {
        return '<div style="padding:5px 8px;font-size:.82rem;font-family:var(--font-m);font-weight:600;cursor:pointer;text-align:center" '
            + 'onmouseover="this.style.background=\'var(--main-bg)\'" '
            + 'onmouseout="this.style.background=\'\'" '
            + 'onmousedown="event.preventDefault();saT3Select(\'' + prefix + '\',' + empId + ',\'' + type + '\',\'' + o + '\')">'
            + o + '</div>';
    }).join('');

    dd.innerHTML = html;
    dd.style.display = '';

    // ← 确保 dropdown 可见
    setTimeout(function () {
        dd.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);
}

function saT3Filter(inputEl, type, empId, prefix) {
    var dd = document.getElementById('sa-t3-dd-' + prefix + '-' + empId);
    if (!dd) return;

    var typed = inputEl.value.trim().toLowerCase();
    var options = saT3Options(type);
    var matches = typed
        ? options.filter(function (o) { return o.toLowerCase().indexOf(typed) !== -1; })
        : options;

    var html = matches.map(function (o) {
        return '<div style="padding:5px 8px;font-size:.82rem;font-family:var(--font-m);font-weight:600;cursor:pointer;text-align:center" '
            + 'onmouseover="this.style.background=\'var(--main-bg)\'" '
            + 'onmouseout="this.style.background=\'\'" '
            + 'onmousedown="event.preventDefault();saT3Select(\'' + prefix + '\',' + empId + ',\'' + type + '\',\'' + o + '\')">'
            + o + '</div>';
    }).join('');

    dd.innerHTML = html || '<div style="padding:6px;font-size:.78rem;color:var(--main-text3);text-align:center">No match</div>';
    dd.style.display = '';
}

function saT3Select(prefix, empId, type, val) {
    var inputId = 'sa-' + prefix + '-' + (type === 'ap' ? 'ampm' : type) + '-' + empId;
    var input = document.getElementById(inputId);
    if (input) input.value = val;

    // Auto-advance: hour → minute → am/pm（保留）
    if (type === 'h') {
        var mInput = document.getElementById('sa-' + prefix + '-m-' + empId);
        if (mInput) {
            setTimeout(function () {
                mInput.focus();
                saT3Open(mInput, 'm', empId, prefix);
            }, 50);
        }
    } else if (type === 'm') {
        var apInput = document.getElementById('sa-' + prefix + '-ampm-' + empId);
        if (apInput) {
            setTimeout(function () {
                apInput.focus();
                saT3Open(apInput, 'ap', empId, prefix);
            }, 50);
        }
    }

    // ← 6 个全填好就算（新增）
    function allFilled() {
        return document.getElementById('sa-in-h-' + empId) && document.getElementById('sa-in-h-' + empId).value
            && document.getElementById('sa-in-m-' + empId) && document.getElementById('sa-in-m-' + empId).value
            && document.getElementById('sa-in-ampm-' + empId) && document.getElementById('sa-in-ampm-' + empId).value
            && document.getElementById('sa-out-h-' + empId) && document.getElementById('sa-out-h-' + empId).value
            && document.getElementById('sa-out-m-' + empId) && document.getElementById('sa-out-m-' + empId).value
            && document.getElementById('sa-out-ampm-' + empId) && document.getElementById('sa-out-ampm-' + empId).value;
    }

    if (allFilled()) {
        saT3CloseAll();
        saCalcDuration(empId);
    }
}

function saT3CloseAll() {
    document.querySelectorAll('[id^="sa-t3-dd-"]').forEach(function (dd) {
        dd.style.display = 'none';
    });
    document.querySelectorAll('div[style*="padding-bottom: 100px"]').forEach(function (el) {
        if (el._saTempPad) {
            el.style.paddingBottom = '';
            el._saTempPad = false;
        }
    });
}

// ── Generate all time options (every 15 min) ──
var _saTimeOptions = (function () {
    var list = [];
    for (var h = 0; h < 24; h++) {
        for (var m = 0; m < 60; m++) {
            var h12 = h % 12; if (h12 === 0) h12 = 12;
            var ap = h < 12 ? 'AM' : 'PM';
            list.push(h12 + ':' + ('0' + m).slice(-2) + ' ' + ap);
        }
    }
    return list;
})();

document.addEventListener('mousedown', function (e) {
    if (e.target.classList && e.target.classList.contains('sa-time-input')) return;
    if (e.target.closest && e.target.closest('[id^="sa-time-dd-"]')) return;
    document.querySelectorAll('[id^="sa-time-dd-"]').forEach(function (dd) { dd.style.display = 'none'; });
});

function saTimeDropdown(prefix, empId) {
    saTimeFilterDropdown(prefix, empId);
    var dd = document.getElementById('sa-time-dd-' + prefix + '-' + empId);
    if (dd) dd.style.display = '';
}

function saTimeFilterDropdown(prefix, empId) {
    var input = document.getElementById('sa-time-' + prefix + '-' + empId);
    var dd = document.getElementById('sa-time-dd-' + prefix + '-' + empId);
    if (!input || !dd) return;

    var typed = input.value.trim().toLowerCase();
    var matches = _saTimeOptions.filter(function (t) {
        return !typed || t.toLowerCase().indexOf(typed) !== -1;
    }).slice(0, 50);

    var html = matches.map(function (t) {
        return '<div style="padding:5px 12px;font-size:.82rem;font-family:var(--font-m);cursor:pointer;text-align:center" '
            + 'onmouseover="this.style.background=\'var(--main-bg)\'" '
            + 'onmouseout="this.style.background=\'\'" '
            + 'onmousedown="event.preventDefault();saTimeSelect(\'' + prefix + '\',' + empId + ',\'' + t + '\')">'
            + t + '</div>';
    }).join('');

    if (!matches.length) {
        html = '<div style="padding:8px 12px;font-size:.78rem;color:var(--main-text3);text-align:center">Press Enter to use typed time</div>';
    }

    dd.innerHTML = html;
    dd.style.display = '';
}

function saTimeSelect(prefix, empId, timeStr) {
    var input = document.getElementById('sa-time-' + prefix + '-' + empId);
    var dd = document.getElementById('sa-time-dd-' + prefix + '-' + empId);
    if (input) input.value = timeStr;
    if (dd) dd.style.display = 'none';
    saCalcDuration(empId);
}

// ── Smart time parser: "8", "8am", "8:30pm", "14:00" → "8:00 AM" ──
function saFormatTime(inputEl) {
    if (!inputEl) return;
    var raw = inputEl.value.trim();
    if (!raw) return;

    raw = raw.toLowerCase().replace(/\s+/g, '');

    var hours = 0, minutes = 0;
    var isPM = false;

    // Detect am/pm
    if (raw.indexOf('pm') !== -1) { isPM = true; raw = raw.replace('pm', ''); }
    else if (raw.indexOf('am') !== -1) { isPM = false; raw = raw.replace('am', ''); }
    else {
        // 24hr input like "14:00" or "14"
        // Determine from value later
    }

    // Split h:m
    var parts = raw.split(':');
    hours = parseInt(parts[0]) || 0;
    minutes = parts.length > 1 ? (parseInt(parts[1]) || 0) : 0;

    // Validate
    if (hours < 0 || hours > 24 || minutes < 0 || minutes > 59) {
        inputEl.value = '';
        return;
    }

    // If no am/pm suffix and hours >= 13 → treat as 24hr
    var hadAmPm = raw.indexOf('am') === -1 && raw.indexOf('pm') === -1
        && inputEl.value.toLowerCase().indexOf('am') === -1
        && inputEl.value.toLowerCase().indexOf('pm') === -1;

    if (hadAmPm && hours >= 13) {
        isPM = true;
        hours -= 12;
    } else if (hadAmPm && hours === 12) {
        isPM = true;
    } else if (hadAmPm && hours === 0) {
        hours = 12;
        isPM = false;
    } else if (!hadAmPm && isPM && hours !== 12) {
        // already PM from suffix
    } else if (!hadAmPm && !isPM && hours === 12) {
        hours = 12; // 12am = midnight
    }

    // Ensure hours 1-12 for display
    if (hours === 0) hours = 12;
    if (hours > 12) { hours -= 12; isPM = true; }

    inputEl.value = hours + ':' + ('0' + minutes).slice(-2) + (isPM ? ' PM' : ' AM');
}

// ── Parse formatted time string back to minutes ──
function saTimeToMinutes(val) {
    if (!val) return -1;
    var raw = val.trim().toUpperCase();
    var isPM = raw.indexOf('PM') !== -1;
    var isAM = raw.indexOf('AM') !== -1;
    raw = raw.replace(/AM|PM/gi, '').trim();

    var parts = raw.split(':');
    var h = parseInt(parts[0]) || 0;
    var m = parts.length > 1 ? (parseInt(parts[1]) || 0) : 0;

    if (isPM && h !== 12) h += 12;
    if (isAM && h === 12) h = 0;
    // No suffix + h >= 13 → already 24hr
    if (!isPM && !isAM && h >= 13) { /* already 24hr */ }

    return h * 60 + m;
}

// ── Preview ──
function saPreviewPrint() {
    var visibleEmpIds = saGetSelectedEmpIds();
    var selectedEmps = SA_DB.employees.filter(function (e) { return visibleEmpIds[e.id]; })
        .sort(function (a, b) { return a.name.localeCompare(b.name); });

    var title = '';
    var tEl = document.getElementById('sa-print-title');
    if (tEl) title = tEl.value;

    var dtRaw = '';
    var dtEl = document.getElementById('sa-print-datetime');
    if (dtEl) dtRaw = dtEl.value;
    var datetime = '';
    if (dtRaw) {
        var d = new Date(dtRaw + 'T00:00:00');
        datetime = ('0' + d.getDate()).slice(-2) + '/' + ('0' + (d.getMonth() + 1)).slice(-2) + '/' + d.getFullYear();
    }

    var place = '';
    var plEl = document.getElementById('sa-print-place');
    if (plEl) place = plEl.value;

    var conducted = '';
    var cEl = document.getElementById('sa-print-conducted');
    if (cEl) conducted = cEl.value;

    var empsWithHours = selectedEmps.map(function (emp) {
        var hours = {};
        SA_DB.rates.forEach(function (r) {
            var input = document.querySelector('#sa-hours-' + emp.id + '-' + r.name);
            var v = input ? (parseFloat(input.value) || 0) : 0;
            hours[r.name] = v;
        });
        return { emp: emp, hours: hours };
    });

    window._saAllEmps = empsWithHours;
    window._saPrintMeta = {
        title: title, datetime: datetime,
        place: place, conducted: conducted
    };
    window._saCurrentPage = 0;

    saBuildPreviewPages();
    saRenderPreviewPage(0);

    var wrapper = document.getElementById('sa-print-area-wrapper');
    if (wrapper) wrapper.style.display = '';
}

function saBuildPreviewPages() {
    var allEmps = window._saAllEmps || [];
    window._saPrintPages = [{ isFirst: true, emps: allEmps }];
}

function saChangeRowsPerPage() {
    saBuildPreviewPages();
    saRenderPreviewPage(0);
}

function saChangePreviewPage(delta) {
    saRenderPreviewPage((window._saCurrentPage || 0) + delta);
}

function saRenderPreviewPage(pageIndex) {
    var pages = window._saPrintPages || [];
    var meta = window._saPrintMeta || {};
    if (!pages.length) return;

    pageIndex = Math.max(0, Math.min(pageIndex, pages.length - 1));
    window._saCurrentPage = pageIndex;

    var page = pages[pageIndex];
    var rates = SA_DB.rates;
    var showRates = (saPreviewMode === 'withhours');
    var tableHtml = '';

    // Info table
    if (page.isFirst) {
        tableHtml += '<table class="sa-print-info">';
        tableHtml += '<tr><th colspan="2" class="sa-pt-title">ATTENDANCE NAME LIST</th></tr>';
        tableHtml += '<tr><td class="sa-pt-label">Title</td><td class="sa-pt-value">' + esc(meta.title || '') + '</td></tr>';
        tableHtml += '<tr><td class="sa-pt-label">Date &amp; Time</td><td class="sa-pt-value">' + esc(meta.datetime || '') + '</td></tr>';
        tableHtml += '<tr><td class="sa-pt-label">Place</td><td class="sa-pt-value">' + esc(meta.place || '') + '</td></tr>';
        tableHtml += '<tr><td class="sa-pt-label">Conducted/Chaired by</td><td class="sa-pt-value">' + esc(meta.conducted || '') + '</td></tr>';
        tableHtml += '</table>';
    }

    // Table
    tableHtml += '<table class="sa-print-table"' + (page.isFirst ? ' style="margin-top:-1px"' : '') + '>';

    // Column widths
    tableHtml += '<colgroup>';
    if (showRates) {
        // With hours: No + Name + NRIC + Company + rates + Sign
        tableHtml += '<col style="width:9%">';
        tableHtml += '<col style="width:25%">';
        tableHtml += '<col style="width:17%">';
        tableHtml += '<col style="width:12%">';
        var rateColW = (100 - 9 - 25 - 17 - 12) / (rates.length + 1);
        rates.forEach(function () { tableHtml += '<col style="width:' + rateColW + '%">'; });
        tableHtml += '<col style="width:' + rateColW + '%">';
    } else {
        // No hours: No + Name + NRIC + Company + Sign
        tableHtml += '<col style="width:8%">';
        tableHtml += '<col style="width:28%">';
        tableHtml += '<col style="width:22%">';
        tableHtml += '<col style="width:22%">';
        tableHtml += '<col style="width:20%">';
    }
    tableHtml += '</colgroup>';

    // Headers
    tableHtml += '<thead><tr>';
    tableHtml += '<th class="sa-pt-no">S/No</th>';
    tableHtml += '<th class="sa-pt-name">Name</th>';
    tableHtml += '<th class="sa-pt-nric">NRIC/<br>Passport</th>';
    tableHtml += '<th class="sa-pt-company">Company</th>';
    if (showRates) {
        rates.forEach(function (r) {
            var short = SHORT[r.name] || r.label;
            tableHtml += '<th class="sa-pt-hours">' + esc(short) + '</th>';
        });
    }
    tableHtml += '<th class="sa-pt-sig">Sign</th>';
    tableHtml += '</tr></thead><tbody>';

    // Rows
    var startNo = 1;
    for (var p = 0; p < pageIndex; p++) {
        startNo += pages[p].emps.length;
    }

    var displayRows = page.emps.length;
    for (var i = 0; i < displayRows; i++) {
        var item = page.emps[i];
        tableHtml += '<tr>';
        tableHtml += '<td class="sa-pt-no">' + (startNo + i) + '</td>';
        tableHtml += '<td class="sa-pt-name">' + (item ? esc(item.emp.name) : '&nbsp;') + '</td>';
        tableHtml += '<td class="sa-pt-nric">' + (item ? esc(item.emp.nric || '') : '&nbsp;') + '</td>';
        tableHtml += '<td class="sa-pt-company">' + (item ? esc(item.emp.company || '') : '&nbsp;') + '</td>';
        if (showRates) {
            rates.forEach(function (r) {
                var v = (item && item.hours && item.hours[r.name]) ? item.hours[r.name].toFixed(1) : '';
                tableHtml += '<td class="sa-pt-hours">' + (v ? v : '&nbsp;') + '</td>';
            });
        }
        tableHtml += '<td class="sa-pt-sig">&nbsp;</td>';
        tableHtml += '</tr>';
    }

    tableHtml += '</tbody></table>';

    document.getElementById('sa-print-area').innerHTML = tableHtml;

    // 更新 tab 样式
    saUpdatePreviewTabs();
}

function saUpdatePreviewTabs() {
    var tabNo = document.getElementById('sa-tab-nohours');
    var tabWith = document.getElementById('sa-tab-withhours');
    if (!tabNo || !tabWith) return;
    if (saPreviewMode === 'nohours') {
        tabNo.style.background = 'var(--accent)';
        tabNo.style.color = '#fff';
        tabWith.style.background = 'var(--main-bg)';
        tabWith.style.color = 'var(--main-text2)';
    } else {
        tabNo.style.background = 'var(--main-bg)';
        tabNo.style.color = 'var(--main-text2)';
        tabWith.style.background = 'var(--accent)';
        tabWith.style.color = '#fff';
    }
}

// ── Print ──
function saDoPrint() {
    clearTimeout(_saAutoPreviewTimer);
    saPreviewPrint();

    var allEmps = window._saAllEmps || [];
    var meta = window._saPrintMeta || {};
    var rates = SA_DB.rates;
    var showRates = (saPreviewMode === 'withhours');

    if (!allEmps.length && !window._saPrintPages) {
        window.print();
        return;
    }

    var printPages = [{ isFirst: true, emps: allEmps }];
    var tableHtml = '';

    printPages.forEach(function (page, pageIndex) {
        tableHtml += '<div class="sa-print-page">';

        // Info table
        if (page.isFirst) {
            tableHtml += '<table class="sa-print-info">';
            tableHtml += '<tr><th colspan="2" class="sa-pt-title">ATTENDANCE NAME LIST</th></tr>';
            tableHtml += '<tr><td class="sa-pt-label">Title</td><td class="sa-pt-value">' + esc(meta.title || '') + '</td></tr>';
            tableHtml += '<tr><td class="sa-pt-label">For Project</td><td class="sa-pt-value">' + esc(meta.project || '') + '</td></tr>';
            tableHtml += '<tr><td class="sa-pt-label">Date &amp; Time</td><td class="sa-pt-value">' + esc(meta.datetime || '') + '</td></tr>';
            tableHtml += '<tr><td class="sa-pt-label">Place</td><td class="sa-pt-value">' + esc(meta.place || '') + '</td></tr>';
            tableHtml += '<tr><td class="sa-pt-label">Conducted/Chaired by</td><td class="sa-pt-value">' + esc(meta.conducted || '') + '</td></tr>';
            tableHtml += '</table>';
        }

        tableHtml += '<table class="sa-print-table"' + (page.isFirst ? ' style="margin-top:-1px"' : '') + '>';

        // Columns
        tableHtml += '<colgroup>';
        if (showRates) {
            tableHtml += '<col style="width:9%"><col style="width:25%"><col style="width:17%"><col style="width:12%">';
            var rateColW = (100 - 9 - 25 - 17 - 12) / (rates.length + 1);
            rates.forEach(function () { tableHtml += '<col style="width:' + rateColW + '%">'; });
            tableHtml += '<col style="width:' + rateColW + '%">';
        } else {
            tableHtml += '<col style="width:8%"><col style="width:28%"><col style="width:22%"><col style="width:22%"><col style="width:20%">';
        }
        tableHtml += '</colgroup>';

        // Headers
        tableHtml += '<thead><tr><th class="sa-pt-no">S/No</th><th class="sa-pt-name">Name</th><th class="sa-pt-nric">NRIC/<br>Passport</th><th class="sa-pt-company">Company</th>';
        if (showRates) {
            rates.forEach(function (r) {
                tableHtml += '<th class="sa-pt-hours">' + esc(SHORT[r.name] || r.label) + '</th>';
            });
        }
        tableHtml += '<th class="sa-pt-sig">Sign</th></tr></thead><tbody>';

        // Rows
        var startNo = 1;
        for (var p = 0; p < pageIndex; p++) {
            startNo += printPages[p].emps.length;
        }
        for (var i = 0; i < page.emps.length; i++) {
            var item = page.emps[i];
            tableHtml += '<tr>';
            tableHtml += '<td class="sa-pt-no">' + (startNo + i) + '</td>';
            tableHtml += '<td class="sa-pt-name">' + (item ? esc(item.emp.name) : '&nbsp;') + '</td>';
            tableHtml += '<td class="sa-pt-nric">' + (item ? esc(item.emp.nric || '') : '&nbsp;') + '</td>';
            tableHtml += '<td class="sa-pt-company">' + (item ? esc(item.emp.company || '') : '&nbsp;') + '</td>';
            if (showRates) {
                rates.forEach(function (r) {
                    var v = (item && item.hours && item.hours[r.name]) ? item.hours[r.name].toFixed(1) : '';
                    tableHtml += '<td class="sa-pt-hours">' + (v ? v : '&nbsp;') + '</td>';
                });
            }
            tableHtml += '<td class="sa-pt-sig">&nbsp;</td>';
            tableHtml += '</tr>';
        }

        tableHtml += '</tbody></table></div>';
    });

    document.getElementById('sa-print-area').innerHTML = tableHtml;

    setTimeout(function () {
        window.print();
        saRenderPreviewPage(window._saCurrentPage || 0);
    }, 100);
}

/* ==========================================================
   WORK RECORDS PAGE (Multi-Select Searchable Dropdowns)
   ========================================================== */

var saRecFilteredData = [];
var saRecDetailData = [];
var saRecDetailRequestId = 0;
var saRecCurrentPage = 1;
var saRecPageSize = 25;
var saRecDisplayData = [];
var saRecDropdownState = {
    emp: { data: [], selected: [], open: false },
    rate: { data: [], selected: [], open: false },
    site: { data: [], selected: [], open: false }
};


// ── Multi-Select Searchable Dropdown ──

function saRecDropdownHtml(type, label) {
    return '<div class="sa-rec-filter-item" style="position:relative">'
        + '<label>' + label + '</label>'
        + '<input class="input" id="sa-rec-' + type + '-search" placeholder="All" autocomplete="off" '
        + 'oninput="saRecDropdownState[\'' + type + '\'].typing=true;saRecFilterDropdown(\'' + type + '\')" '
        + 'onfocus="saRecOpenDropdown(\'' + type + '\')" '
        + 'onkeydown="if(event.key===\'Escape\'){saRecCloseAllDropdowns()}" '
        + 'style="cursor:pointer">'
        + '<div id="sa-rec-' + type + '-dropdown" style="display:none;position:absolute;top:100%;left:0;right:0;z-index:50;'
        + 'background:var(--main-surface);border:1px solid var(--main-border);border-radius:8px;'
        + 'max-height:240px;overflow-y:auto;margin-top:4px;box-shadow:0 4px 12px rgba(0,0,0,.15)"></div>'
        + '</div>';
}

function saRecBuildMultiDropdown(type, options) {
    saRecDropdownState[type].data = options;
    saRecDropdownState[type].selected = [];
    saRecUpdateDisplay(type);
}

function saRecOpenDropdown(type) {
    // Close others first
    ['emp', 'rate', 'site'].forEach(function (t) {
        if (t !== type) {
            var el = document.getElementById('sa-rec-' + t + '-dropdown');
            if (el) el.style.display = 'none';
            saRecDropdownState[t].open = false;
        }
    });

    saRecDropdownState[type].typing = false;
    var sEl = document.getElementById('sa-rec-' + type + '-search');
    if (sEl) sEl.select();   // 点进去就全选，直接打字会替换
    saRecFilterDropdown(type);
    saRecDropdownState[type].open = true;
}

function saRecFilterDropdown(type) {
    var searchEl = document.getElementById('sa-rec-' + type + '-search');
    var dropdownEl = document.getElementById('sa-rec-' + type + '-dropdown');
    if (!searchEl || !dropdownEl) return;

    var state = saRecDropdownState[type];
    var typed = state.typing ? searchEl.value.trim().toLowerCase() : '';
    var matches = typed
        ? state.data.filter(function (o) { return o.label.toLowerCase().indexOf(typed) !== -1; })
        : state.data;

    var allChecked = state.selected.length === 0;

    var html = '';

    // Clear / All row
    html += '<div style="display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--main-border);cursor:pointer" '
        + 'onmouseover="this.style.background=\'var(--main-bg)\'" onmouseout="this.style.background=\'\'" '
        + 'onclick="event.stopPropagation();saRecClearAll(\'' + type + '\')">'
        + '<input type="checkbox" ' + (allChecked ? 'checked' : '') + ' style="accent-color:var(--accent);pointer-events:none">'
        + '<span style="font-size:.85rem;font-weight:600">All</span>'
        + '</div>';

    if (!matches.length) {
        html += '<div style="padding:10px 12px;font-size:.82rem;color:var(--main-text3)">No matches</div>';
    } else {
        matches.forEach(function (o) {
            var checked = state.selected.indexOf(String(o.value)) !== -1;
            html += '<div style="display:flex;align-items:center;gap:8px;padding:8px 12px;cursor:pointer" '
                + 'onmouseover="this.style.background=\'var(--main-bg)\'" onmouseout="this.style.background=\'\'" '
                + 'onclick="event.stopPropagation();saRecToggleOption(\'' + type + '\',\'' + esc(String(o.value)) + '\')">'
                + '<input type="checkbox" ' + (checked ? 'checked' : '') + ' style="accent-color:var(--accent);pointer-events:none">'
                + '<span style="font-size:.85rem">' + esc(o.label) + '</span>'
                + '</div>';
        });
    }

    dropdownEl.innerHTML = html;
    dropdownEl.style.display = '';
}

function saRecToggleOption(type, value) {
    var state = saRecDropdownState[type];
    var idx = state.selected.indexOf(value);
    if (idx !== -1) state.selected.splice(idx, 1);
    else state.selected.push(value);
    saRecUpdateDisplay(type);
    saRecFilterDropdown(type);
    saRecOnDropdownChange(type);
}

function saRecClearAll(type) {
    saRecDropdownState[type].selected = [];
    saRecUpdateDisplay(type);
    saRecFilterDropdown(type);
    saRecOnDropdownChange(type);
}

function saRecCloseAllDropdowns() {
    ['emp', 'rate', 'site'].forEach(function (type) {
        var el = document.getElementById('sa-rec-' + type + '-dropdown');
        if (el) el.style.display = 'none';
        saRecDropdownState[type].open = false;
        // ← 关掉时才更新 display 文字
        saRecUpdateDisplay(type);
    });
}

function saRecCloseDropdownsOutside(e) {
    ['emp', 'rate', 'site'].forEach(function (type) {
        var dropdownEl = document.getElementById('sa-rec-' + type + '-dropdown');
        var searchEl = document.getElementById('sa-rec-' + type + '-search');
        if (!dropdownEl || !searchEl) return;
        if (e.target === searchEl || dropdownEl.contains(e.target)) return;
        dropdownEl.style.display = 'none';
        saRecDropdownState[type].open = false;
        // ← 关掉时才更新 display 文字
        saRecUpdateDisplay(type);
    });
}

// saRecUpdateDisplay 不变，但只在 dropdown 关闭时被调用
function saRecUpdateDisplay(type) {
    var state = saRecDropdownState[type];
    var searchEl = document.getElementById('sa-rec-' + type + '-search');
    if (!searchEl) return;

    state.typing = false;
    var labels = state.selected.map(function (v) {
        var f = state.data.find(function (o) { return String(o.value) === v; });
        return f ? f.label : v;
    });

    if (!labels.length) {
        searchEl.value = '';
        searchEl.placeholder = 'All';
        searchEl.title = '';
    } else {
        searchEl.value = labels.join(', ');
        searchEl.title = labels.join(', ');
    }
}

function saRecOnDropdownChange(type) {
    if (type === 'emp' || type === 'rate') {
        saLoadRecords();
    } else {
        saRenderRecordsTable();
    }
    saLoadRecordDetails();
}

// ── Page Render ──

function renderSARecords() {
    var el = document.getElementById('sa-sa-records');
    if (!el) return;

    var todayDate = new Date();
    var currentMonth = todayDate.getFullYear() + '-' + String(todayDate.getMonth() + 1).padStart(2, '0');
    var isAdmin = currentUser && currentUser.role === 'admin';

    // site-admin 的 site 信息
    var mySiteIds = saMySiteIds();
    var mySiteName = isAdmin ? '' : mySiteIds.map(saGetSiteName).join(', ');

    el.innerHTML = ''
        + '<div class="app-header"><h2>Work Records</h2><div class="header-sub">'
        + (isAdmin ? 'Monthly employee work hours' : 'Monthly work hours — ' + esc(mySiteName))
        + '</div></div>'
        + '<div class="app-body">'
        + '<div class="pt-anim-filter" style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:var(--radius);padding:16px 20px;margin-bottom:16px">'
        + '<h3 style="margin:0 0 14px;font-size:.9rem;font-family:var(--font-d)">Filter</h3>'
        + '<div class="sa-rec-filter-grid">'
        + '<div class="sa-rec-filter-item"><label>Month</label><input class="input" id="sa-rec-month" type="month" value="' + currentMonth + '" onchange="saLoadRecords()"></div>'
        + '<div class="sa-rec-filter-item" style="flex:0 1 300px"><label>Search</label><input class="input" id="sa-rec-search" placeholder="Search name, company, site..." oninput="saQueueRecordsTable()"></div>'
        + saRecDropdownHtml('emp', 'Employee')
        // admin → dropdown，site_admin → 锁定 label
        + (isAdmin
            ? saRecDropdownHtml('site', 'Site Project')
            : '')
        + '<div class="sa-rec-filter-item sa-rec-filter-item--btns">'
        + '<button class="btn btn-ghost" onclick="saResetRecordsFilter()">Reset</button>'
        + '<button class="btn btn-blue" onclick="saExportRecords()">Export Monthly</button>'
        + '</div>'
        + '</div>'
        + '</div>'
        + '<div class="pt-anim-head section-head" style="display:flex;justify-content:space-between;align-items:center;margin:0 0 12px">'
        + '<h2 style="margin:0;font-size:1.1rem;font-family:var(--font-d)">Work Records</h2>'
        + '</div>'
        + '<div class="pt-anim-table">'
        + '<div id="sa-records-table-area"><div style="padding:30px;text-align:center;color:var(--main-text3)">Loading records…</div></div>'
        + '</div>'
        + '<div id="sa-record-details-section" style="margin-top:24px"></div>'
        + '</div>';

    // Fill dropdown data
    var empOpts = SA_DB.employees.slice().sort(function (a, b) { return a.name.localeCompare(b.name); })
        .map(function (e) { return { value: e.id, label: e.name }; });
    var rateOpts = SA_DB.rates.map(function (r) { return { value: r.name, label: r.label }; });
    var siteOpts = saAccessibleSites().map(function (s) { return { value: s.id, label: s.name }; });

    saRecBuildMultiDropdown('emp', empOpts);
    saRecBuildMultiDropdown('rate', rateOpts);
    saRecBuildMultiDropdown('site', siteOpts);

    document.addEventListener('click', saRecCloseDropdownsOutside);
    saLoadRecords();
    saRenderRecordDetailsSection(currentMonth + '-01', saRecMonthInfo(currentMonth).lastDate);

    setTimeout(function () {
        el.querySelectorAll('.pt-anim-filter, .pt-anim-head, .pt-anim-table').forEach(function (a) {
            a.classList.remove('pt-anim-filter', 'pt-anim-head', 'pt-anim-table');
        });
    }, 550);
}


// ── Load & Filter ──

function saRecMonthInfo(value) {
    var match = /^(\d{4})-(\d{2})$/.exec(value || '');
    var now = new Date();
    var year = match ? parseInt(match[1], 10) : now.getFullYear();
    var monthIndex = match ? parseInt(match[2], 10) - 1 : now.getMonth();
    var dayCount = new Date(year, monthIndex + 1, 0).getDate();
    var weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var days = [];
    for (var day = 1; day <= dayCount; day++) {
        var date = new Date(year, monthIndex, day);
        days.push({
            number: day,
            date: year + '-' + String(monthIndex + 1).padStart(2, '0') + '-' + String(day).padStart(2, '0'),
            dayOfWeek: date.getDay(),
            weekday: weekdays[date.getDay()]
        });
    }
    return { year: year, monthIndex: monthIndex, firstDate: days[0].date, lastDate: days[days.length - 1].date, days: days, label: monthNames[monthIndex] + ' ' + year };
}

function saLoadRecords() {
    var month = document.getElementById('sa-rec-month') ? document.getElementById('sa-rec-month').value : '';
    var monthInfo = saRecMonthInfo(month);
    var from = monthInfo.firstDate;
    var to = monthInfo.lastDate;

    var selEmp = saRecDropdownState.emp.selected;

    var params = [];
    if (from) params.push('from=' + from);
    if (to) params.push('to=' + to);
    if (selEmp.length === 1) params.push('employeeId=' + encodeURIComponent(selEmp[0]));
    var qs = params.length ? '?' + params.join('&') : '';

    var requestId = ++saRecordsRequestId;
    api('/site-attendance/work-records' + qs).then(function (data) {
        if (requestId !== saRecordsRequestId) return;
        saRecFilteredData = data || [];
        saRenderRecordsTable();
    }).catch(function (e) {
        if (requestId !== saRecordsRequestId) return;
        var container = document.getElementById('sa-records-table-area');
        if (container) container.innerHTML = '<div style="color:var(--danger);padding:20px;text-align:center">Load failed: ' + esc(e.message) + '</div>';
    });
}

function saRenderRecordDetailsSection(from, to) {
    var section = document.getElementById('sa-record-details-section');
    if (!section) return;

    var now = new Date();
    var currentMonth = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');

    section.innerHTML = '<div class="pt-anim-head pt-anim-table" style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:var(--radius);padding:16px 20px">'
        + '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px">'
        + '<div><h3 style="margin:0;font-size:.95rem;font-family:var(--font-d)">Detailed Records</h3><div style="font-size:.78rem;color:var(--main-text3);margin-top:3px">Daily projects, time entries, hours, and remarks</div></div>'
        + '<button class="btn btn-blue" onclick="saExportRecordDetails()">Export Detail</button>'
        + '</div>'
        + '<div style="display:flex;gap:12px;align-items:end;flex-wrap:wrap">'
        + '<div class="sa-rec-filter-item"><label>Filter By</label><select class="input" id="sa-rec-detail-mode" onchange="saRecDetailToggleMode()">'
            + '<option value="month">Month</option>'
            + '<option value="range">Date Range</option>'
            + '</select></div>'
        + '<div class="sa-rec-filter-item" id="sa-rec-detail-month-wrap"><label>Month</label><input class="input" id="sa-rec-detail-month" type="month" value="' + currentMonth + '" onchange="saLoadRecordDetails()"></div>'
        + '<div class="sa-rec-filter-item sa-ios-date-field" id="sa-rec-detail-from-wrap" style="display:none"><label>From</label><input class="input" id="sa-rec-detail-from" type="date" value="' + from + '" onchange="saLoadRecordDetails()"></div>'
        + '<div class="sa-rec-filter-item sa-ios-date-field" id="sa-rec-detail-to-wrap" style="display:none"><label>To</label><input class="input" id="sa-rec-detail-to" type="date" value="' + to + '" onchange="saLoadRecordDetails()"></div>'
        + '</div>'
        + '<div id="sa-record-details-table" style="margin-top:16px"><div style="padding:20px;text-align:center;color:var(--main-text3)">Loading detailed records…</div></div></div>';
    saLoadRecordDetails();
}

function saLoadRecordDetails() {
    var mode = document.getElementById('sa-rec-detail-mode') ? document.getElementById('sa-rec-detail-mode').value : 'month';
    var from = '', to = '';

    if (mode === 'month') {
        var monthVal = document.getElementById('sa-rec-detail-month') ? document.getElementById('sa-rec-detail-month').value : '';
        var range = saMonthToRange(monthVal);
        from = range.from;
        to = range.to;
    } else {
        var fromEl = document.getElementById('sa-rec-detail-from');
        var toEl = document.getElementById('sa-rec-detail-to');
        from = fromEl ? fromEl.value : '';
        to = toEl ? toEl.value : '';
    }

    var table = document.getElementById('sa-record-details-table');
    if (!table) return;

    if (!from || !to || from > to) {
        table.innerHTML = '<div style="padding:20px;text-align:center;color:var(--danger)">Choose a valid date range.</div>';
        return;
    }

    var params = ['from=' + encodeURIComponent(from), 'to=' + encodeURIComponent(to)];
    var selectedEmployees = saRecDropdownState.emp.selected;
    if (selectedEmployees.length === 1) params.push('employeeId=' + encodeURIComponent(selectedEmployees[0]));

    var requestId = ++saRecDetailRequestId;
    table.innerHTML = '<div style="padding:20px;text-align:center;color:var(--main-text3)">Loading detailed records…</div>';
    api('/site-attendance/work-records?' + params.join('&')).then(function (data) {
        if (requestId !== saRecDetailRequestId) return;
        saRecDetailData = data || [];
        saRenderRecordDetailsTable();
    }).catch(function (e) {
        if (requestId !== saRecDetailRequestId) return;
        table.innerHTML = '<div style="padding:20px;text-align:center;color:var(--danger)">Load failed: ' + esc(e.message) + '</div>';
    });
}

function saRenderRecordDetailsTable() {
    var table = document.getElementById('sa-record-details-table');
    if (!table) return;

    var search = (document.getElementById('sa-rec-search') ? document.getElementById('sa-rec-search').value || '' : '').trim().toLowerCase();
    var selectedEmployees = saRecDropdownState.emp.selected;
    var isAdmin = currentUser && currentUser.role === 'admin';
    var selectedSites = saRecDropdownState.site.selected.map(function (v) { return parseInt(v); });
    if (!selectedSites.length && !isAdmin) selectedSites = saMySiteIds();

    var groups = {};
    saRecDetailData.forEach(function (record) {
        var matchesEmployee = selectedEmployees.length === 0 || selectedEmployees.indexOf(String(record.employeeId)) !== -1;
        var matchesSite = selectedSites.length === 0 || selectedSites.indexOf(record.siteId || 0) !== -1;
        var text = ((record.employeeName || '') + ' ' + saGetSiteName(record.siteId || 0) + ' ' + (record.date || '') + ' ' + (record.remark || '')).toLowerCase();
        if (!matchesEmployee || !matchesSite || (search && text.indexOf(search) === -1)) return;
        var key = record.employeeId + '_' + record.date;
        if (!groups[key]) groups[key] = { employeeId: record.employeeId, employeeName: record.employeeName, siteId: record.siteId, date: record.date, clockIn: record.clockIn || '', clockOut: record.clockOut || '', breakHours: record.breakHours || 0, remark: record.remark || '', hours: {}, recordIds: {} };
        groups[key].hours[record.rateType] = parseFloat(record.hours) || 0;
        groups[key].recordIds[record.rateType] = record.id;
    });

    var detailRows = Object.keys(groups).map(function (key) { return groups[key]; });
    detailRows.sort(function (a, b) { return a.date === b.date ? a.employeeName.localeCompare(b.employeeName) : (a.date < b.date ? 1 : -1); });

    if (!detailRows.length) {
        table.innerHTML = '<div class="crud-anim" style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:var(--radius);padding:30px;text-align:center;color:var(--main-text3)">No detailed records found for this range.</div>';
        return;
    }

    saRecDetailRows = detailRows;

    // ── 全部数据的 Grand Totals（不只是当前页）──
    var grandRateHrs = {};
    SA_DB.rates.forEach(function (r) { grandRateHrs[r.name] = 0; });
    var grandTotal = 0, grandAmount = 0, grandCost = 0;
    detailRows.forEach(function (g) {
        SA_DB.rates.forEach(function (r) {
            grandRateHrs[r.name] += (g.hours[r.name] || 0);
        });
        grandTotal += SA_DB.rates.reduce(function (s, r) { return s + (g.hours[r.name] || 0); }, 0);
        grandAmount += saCalcTotalAmount(g.hours);
        grandCost += saGetEmpRate(g.employeeId) * saCalcTotalAmount(g.hours);
    });

    var totalPages = Math.ceil(detailRows.length / saRecDetailSize) || 1;
    if (saRecDetailPage > totalPages) saRecDetailPage = totalPages;
    if (saRecDetailPage < 1) saRecDetailPage = 1;
    var start = (saRecDetailPage - 1) * saRecDetailSize;
    var pageRows = detailRows.slice(start, start + saRecDetailSize);

    var rows = pageRows.map(function (group, index) {
        var total = 0;
        var rateCells = SA_DB.rates.map(function (rate) {
            var value = group.hours[rate.name] || 0;
            total += value;
            return '<td style="text-align:right;font-family:var(--font-m);color:' + (value ? (SA_RATE_COLORS[rate.name] || 'var(--main-text)') : 'var(--main-text3)') + '">' + (value ? value.toFixed(1) : '—') + '</td>';
        }).join('');

        var totalAmount = saCalcTotalAmount(group.hours);
        var empRate = saGetEmpRate(group.employeeId);
        var totalCost = empRate * totalAmount;

        var recordIds = JSON.stringify(group.recordIds).replace(/"/g, '&quot;');
        return '<tr>'
            + '<td style="font-family:var(--font-m);color:var(--main-text3)">' + (start + index + 1) + '</td>'
            + '<td style="font-family:var(--font-m)">' + esc(group.date) + '</td>'
            + '<td style="font-weight:600">' + esc(group.employeeName) + '</td>'
            + '<td>' + esc(saGetSiteName(group.siteId || 0)) + '</td>'
            + '<td style="text-align:center">' + esc(group.clockIn || '—') + '</td>'
            + '<td style="text-align:center">' + esc(group.clockOut || '—') + '</td>'
            + '<td style="text-align:center;font-family:var(--font-m)">' + (group.breakHours ? group.breakHours.toFixed(1) : '—') + '</td>'
            + rateCells
            + '<td style="text-align:right;font-family:var(--font-m);font-weight:700">' + total.toFixed(1) + '</td>'
            + '<td style="text-align:right;font-family:var(--font-m);font-weight:600">' + totalAmount.toFixed(2) + '</td>'
            + '<td style="text-align:right;font-family:var(--font-m)">' + empRate.toFixed(2) + '</td>'
            + '<td style="text-align:right;font-family:var(--font-m);font-weight:700">' + totalCost.toFixed(2) + '</td>'
            + '<td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(group.remark) + '">' + esc(group.remark || '—') + '</td>'
            + '<td><div class="actions-cell">'
            + '<button class="btn-icon" onclick="saEditRecordGroup(\'' + recordIds + '\')" title="Edit">&#9998;</button>'
            + '<button class="btn-icon danger" onclick="saDeleteRecordGroup(\'' + recordIds + '\')" title="Delete">&#10005;</button>'
            + '</div></td></tr>';
    }).join('');

    var headers = SA_DB.rates.map(function (rate) { return '<th style="text-align:right">' + esc(SHORT[rate.name] || rate.label) + '</th>'; }).join('');

    // ── Total Row（tfoot）──
    var grandRateCells = SA_DB.rates.map(function (r) {
        var c = SA_RATE_COLORS[r.name] || '#6b7280';
        var v = grandRateHrs[r.name];
        return '<td style="text-align:right;font-family:var(--font-m);font-weight:700;color:' + (v > 0 ? c : 'var(--main-text3)') + '">' + (v > 0 ? v.toFixed(1) : '—') + '</td>';
    }).join('');

    var totalRow = '<tfoot><tr style="border-top:2px solid var(--main-border);background:var(--main-bg);font-weight:700">'
        + '<td colspan="7" style="text-align:right;padding:8px;font-size:.85rem">Total &rarr;</td>'
        + grandRateCells
        + '<td style="text-align:right;font-family:var(--font-m);font-weight:700">' + grandTotal.toFixed(1) + '</td>'
        + '<td style="text-align:right;font-family:var(--font-m);font-weight:700">' + grandAmount.toFixed(2) + '</td>'
        + '<td style="text-align:right;font-family:var(--font-m)">\u2014</td>'
        + '<td style="text-align:right;font-family:var(--font-m);font-weight:700">' + grandCost.toFixed(2) + '</td>'
        + '<td colspan="2"></td>'
        + '</tr></tfoot>';

    var pagHtml = '';
    if (typeof buildPagination === 'function' && detailRows.length > 0) {
        pagHtml = buildPagination(detailRows.length, saRecDetailPage, saRecDetailSize,
            'goSARecDetailPage', 'changeSARecDetailPageSize', { label: 'records', sizes: [5, 10, 25, 50] });
    }

    table.innerHTML = '<div class="crud-anim" style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:var(--radius);padding:20px">'
        + '<div style="font-size:.8rem;color:var(--main-text3);margin-bottom:10px">' + detailRows.length + ' daily record' + (detailRows.length === 1 ? '' : 's') + '</div>'
        + '<div class="table-wrap"><table><thead><tr><th>No</th><th>Date</th><th>Employee</th><th>Site Project</th><th>Clock In</th><th>Clock Out</th><th>Break</th>' + headers +  '<th>Total Hrs</th><th>Total Amount</th><th>Rate</th><th>Total Cost</th><th>Remark</th><th>Actions</th></tr></thead><tbody>' + rows + '</tbody>' + totalRow + '</table></div>'
        + pagHtml
        + '</div>';
}

function saQueueRecordsTable() {
    clearTimeout(saRecordsSearchTimer);
    saRecordsSearchTimer = setTimeout(function () { saRenderRecordsTable(); saRenderRecordDetailsTable(); }, 120);
}

function saResetRecordsFilter() {
    var now = new Date();
    document.getElementById('sa-rec-month').value = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
    document.getElementById('sa-rec-search').value = '';
    ['emp', 'rate', 'site'].forEach(function (type) {
        saRecDropdownState[type].selected = [];
        saRecUpdateDisplay(type);
    });
    saRecCurrentPage = 1;
    saLoadRecords();
    saLoadRecordDetails();
}

function saGetEmpRate(empId) {
    for (var i = 0; i < SA_DB.employees.length; i++) {
        if (SA_DB.employees[i].id === empId) return parseFloat(SA_DB.employees[i].rate) || 0;
    }
    return 0;
}

function saCalcTotalAmount(hours) {
    var total = 0;
    SA_DB.rates.forEach(function (r) {
        total += (parseFloat(hours[r.name]) || 0) * (parseFloat(r.multiplier) || 1);
    });
    return total;
}

function saRenderRecordsTable() {
    var container = document.getElementById('sa-records-table-area');
    if (!container) return;

    if (!document.getElementById('sa-matrix-style')) {
        var styleEl = document.createElement('style');
        styleEl.id = 'sa-matrix-style';
        styleEl.textContent = '@keyframes ptAnimPopIn {\n'
            + '  from { opacity: 0; transform: translateY(10px) scale(.95); }\n'
            + '  to   { opacity: 1; transform: translateY(0) scale(1); }\n'
            + '}\n'
            + '.pt-anim-table { animation: ptAnimPopIn .4s cubic-bezier(.34, 1.56, .64, 1) .35s both !important; }\n'
            + '.table-wrap table.sa-matrix-table tbody td { padding: 2px 4px !important; font-size: .78rem; line-height: 1.3; height: 22px; border-bottom: none !important; border-top: none !important; }\n'
            + '.table-wrap table.sa-matrix-table tbody tr.sa-emp-row { border-top: 2px solid var(--main-border) !important; }\n'
            + '.table-wrap table.sa-matrix-table tbody tr.sa-subrow td { border-top: none !important; border-bottom: none !important; padding: 2px 4px !important; }\n'
            + '.table-wrap table.sa-matrix-table tbody td:last-child { position: static !important; box-shadow: none !important; background: transparent; }\n'
            + '.table-wrap table.sa-matrix-table tbody tr:hover td:last-child { background: var(--tr-hover); }\n'
            + '.table-wrap table.sa-matrix-table tbody td.sa-day-sunday { background: #fef3c7 !important; }\n';
        document.head.appendChild(styleEl);
    }

    var searchEl = document.getElementById('sa-rec-search');
    var typed = searchEl ? searchEl.value.trim().toLowerCase() : '';

    var isAdmin = currentUser && currentUser.role === 'admin';

    var selectedSites = [];
    selectedSites = saRecDropdownState.site.selected.map(function (v) { return parseInt(v); });
    if (!selectedSites.length && !isAdmin) selectedSites = saMySiteIds();

    var selEmp = saRecDropdownState.emp.selected;
    var sourceData = saRecFilteredData.filter(function (r) {
        var okEmp = selEmp.length === 0 || selEmp.indexOf(String(r.employeeId)) !== -1;
        var okSite = selectedSites.length === 0 || selectedSites.indexOf(r.siteId || 0) !== -1;
        return okEmp && okSite;
    });

    var groups = {};
    sourceData.forEach(function (r) {
        var key = r.employeeId + '_' + r.date;
        if (!groups[key]) {
            groups[key] = {
                employeeId: r.employeeId, employeeName: r.employeeName,
                siteId: r.siteId, date: r.date,
                clockIn: r.clockIn || '', clockOut: r.clockOut || '',
                hours: {}, totalHours: 0, totalAmount: 0,
                recordIds: {}, remark: r.remark || ''
            };
        }

        if (r.siteId) groups[key].siteId = r.siteId;
        if (r.clockIn) groups[key].clockIn = r.clockIn;
        if (r.clockOut) groups[key].clockOut = r.clockOut;
        if (r.remark) groups[key].remark = r.remark;
        groups[key].hours[r.rateType] = parseFloat(r.hours) || 0;
        groups[key].totalHours += parseFloat(r.hours) || 0;
        groups[key].totalAmount += (parseFloat(r.hours) || 0) * (parseFloat(r.multiplier) || 1);
        groups[key].recordIds[r.rateType] = r.id;
    });

    var allGroups = Object.keys(groups).map(function (k) { return groups[k]; });
    var monthInfo = saRecMonthInfo(document.getElementById('sa-rec-month') ? document.getElementById('sa-rec-month').value : '');

    var employeeMap = {};
    SA_DB.employees.forEach(function (e) {
        var matchesEmployee = selEmp.length === 0 || selEmp.indexOf(String(e.id)) !== -1;
        // ← 用 employeeSites 过滤
        var empSites = saGetEmpSites(e.id);
        var matchesSite = selectedSites.length === 0 || selectedSites.some(function (sid) {
            return empSites.indexOf(sid) !== -1;
        });
        if (e.status === 'active' && matchesEmployee && matchesSite) {
            employeeMap[e.id] = { employeeId: e.id, employeeName: e.name, siteId: e.site_id || 0, company: e.company || '' };
        }
    });

    var data = Object.keys(employeeMap).map(function (key) { return employeeMap[key]; }).filter(function (g) {
        var searchText = ((g.employeeName || '') + ' ' + saGetEmpSiteNames(g.employeeId) + ' ' + (g.company || '')).toLowerCase();
        var matchText = !typed || searchText.indexOf(typed) !== -1;
        var empSites = saGetEmpSites(g.employeeId);
        var matchSite = selectedSites.length === 0 || selectedSites.some(function (sid) {
            return empSites.indexOf(sid) !== -1;
        });
        return matchText && matchSite;
    });

    data.sort(function (a, b) { return a.employeeName.localeCompare(b.employeeName); });

    saRecTableData = data;
    saRecDisplayData = { employees: data, groups: allGroups, monthInfo: monthInfo };

    if (!data.length) {
        container.innerHTML = '';
        void container.offsetWidth;
        container.innerHTML = '<div class="pt-anim-table" style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:var(--radius);padding:30px;text-align:center;color:var(--main-text3)">No records found</div>';
        return;
    }

    // ── Pagination ──
    var totalPages = Math.ceil(data.length / saRecTableSize) || 1;
    if (saRecTablePage > totalPages) saRecTablePage = totalPages;
    if (saRecTablePage < 1) saRecTablePage = 1;
    var start = (saRecTablePage - 1) * saRecTableSize;
    var pageEmps = data.slice(start, start + saRecTableSize);

    var groupMap = {};
    allGroups.forEach(function (g) { groupMap[g.employeeId + '_' + g.date] = g; });

    var dayHeaders = monthInfo.days.map(function (day) {
        var sunday = day.dayOfWeek === 0;
        return '<th style="min-width:42px;text-align:center;' + (sunday ? 'background:#fef3c7;color:#92400e;' : '') + '"><div style="font-size:.68rem">' + day.weekday + '</div><div>' + day.number + '</div></th>';
    }).join('');

    var rateTotalHeaders = SA_DB.rates.map(function (r) {
        var c = SA_RATE_COLORS[r.name] || '#6b7280';
        return '<th style="text-align:right;background:' + c + '15;min-width:50px;position:static">' + esc(SHORT[r.name] || r.label) + '</th>';
    }).join('');

    // ← Site legend（只显示 record 里出现的 site）
    var usedSites = {};
    allGroups.forEach(function (g) {
        if (g.siteId) usedSites[g.siteId] = true;
    });
    var siteLegend = Object.keys(usedSites).map(function (sid) {
        var c = getSiteColorHex(parseInt(sid));
        return '<span style="display:inline-flex;align-items:center;gap:4px;font-size:.72rem;color:var(--main-text2)">'
            + '<span style="width:10px;height:10px;border-radius:3px;background:' + c + ';display:inline-block"></span>'
            + esc(saGetSiteName(parseInt(sid)))
            + '</span>';
    }).join(' ');

    var rows = pageEmps.map(function (employee, index) {
        var rateTotals = {};
        var grandTotal = 0;
        SA_DB.rates.forEach(function (rate) {
            rateTotals[rate.name] = 0;
            monthInfo.days.forEach(function (day) {
                var group = groupMap[employee.employeeId + '_' + day.date];
                if (group && group.hours[rate.name]) rateTotals[rate.name] += group.hours[rate.name];
            });
            grandTotal += rateTotals[rate.name];
        });

        var totalAmount = saCalcTotalAmount(rateTotals);
        var empRate = saGetEmpRate(employee.employeeId);
        var totalCost = empRate * totalAmount;

        var rateTotalCells = SA_DB.rates.map(function (r) {
            var c = SA_RATE_COLORS[r.name] || '#6b7280';
            var v = rateTotals[r.name];
            return '<td rowspan="' + SA_DB.rates.length + '" class="sa-cell-total" style="text-align:right;font-family:var(--font-m);font-weight:700;position:static;vertical-align:middle;color:' + (v > 0 ? c : 'var(--main-text3)') + '">' + (v > 0 ? v.toFixed(1) : '—') + '</td>';
        }).join('');
        rateTotalCells += '<td rowspan="' + SA_DB.rates.length + '" class="sa-cell-total" style="text-align:right;font-family:var(--font-m);font-weight:700;font-size:.9rem;position:static;vertical-align:middle">' + grandTotal.toFixed(1) + '</td>';
        rateTotalCells += '<td rowspan="' + SA_DB.rates.length + '" class="sa-cell-total" style="text-align:right;font-family:var(--font-m);font-weight:600;position:static;vertical-align:middle">' + totalAmount.toFixed(2) + '</td>';
        rateTotalCells += '<td rowspan="' + SA_DB.rates.length + '" class="sa-cell-total" style="text-align:right;font-family:var(--font-m);position:static;vertical-align:middle">' + empRate.toFixed(2) + '</td>';
        rateTotalCells += '<td rowspan="' + SA_DB.rates.length + '" class="sa-cell-total" style="text-align:right;font-family:var(--font-m);font-weight:700;font-size:.9rem;position:static;vertical-align:middle;padding-right:16px">' + totalCost.toFixed(2) + '</td>';
        return SA_DB.rates.map(function (rate, rateIndex) {
            var dayCells = monthInfo.days.map(function (day) {
                var group = groupMap[employee.employeeId + '_' + day.date];
                var value = group && group.hours[rate.name] ? group.hours[rate.name] : 0;
                var sunday = day.dayOfWeek === 0;

                // ← site 颜色 + tooltip
                var siteBg = '';
                var tip = '';
                if (group && group.siteId && value) {
                    var cHex = getSiteColorHex(group.siteId);
                    siteBg = 'background:' + cHex + '80;';
                    tip = ' title="' + esc(saGetSiteName(group.siteId)) + '"';
                    console.log('[TableCell] ' + employee.employeeName + ' ' + day.date + ' siteId=' + group.siteId + ' color=' + cHex);
                }

                return '<td class="sa-day-cell' + (sunday ? ' sa-day-sunday' : '') + '"' + tip
                    + ' style="text-align:center;font-family:var(--font-m);'
                    + (sunday ? 'background:#fef3c7;' : siteBg)
                    + (value ? 'font-weight:600;' : 'color:var(--main-text3);') + '">'
                    + (value ? value.toFixed(1) : '')
                    + '</td>';
            }).join('');

            return '<tr class="' + (rateIndex === 0 ? 'sa-emp-row' : 'sa-subrow') + '"' + (rateIndex === 0 ? ' style="border-top:2px solid var(--main-border)"' : ' style="border-top:none;border-bottom:none"') + '>'
                + (rateIndex === 0
                    ? '<td rowspan="' + SA_DB.rates.length + '" class="sa-cell-no" style="font-family:var(--font-m);color:var(--main-text3);text-align:center;vertical-align:middle">' + (start + index + 1) + '</td>'
                    + '<td rowspan="' + SA_DB.rates.length + '" class="sa-cell-emp" style="font-weight:700;min-width:150px;vertical-align:middle">' + esc(employee.employeeName) + '<div style="font-size:.72rem;font-weight:400;color:var(--main-text3)">' + esc(saGetEmpSiteNames(employee.employeeId)) + '</div></td>'
                    : '')
                + '<td style="font-size:.75rem;font-weight:600;color:' + (SA_RATE_COLORS[rate.name] || 'var(--main-text2)') + '">' + esc(SHORT[rate.name] || rate.label) + '</td>'
                + dayCells
                + (rateIndex === 0 ? rateTotalCells : '')
                + '</tr>';
        }).join('');
    }).join('');

    // ── Pagination bar ──
    var pagHtml = '';
    if (typeof buildPagination === 'function' && data.length > 0) {
        pagHtml = buildPagination(data.length, saRecTablePage, saRecTableSize,
            'goSARecPage', 'changeSARecPageSize', { label: 'employees', sizes: [5, 10, 25, 50] });
    }

    container.innerHTML = '';
    void container.offsetWidth;

    container.innerHTML = '<div class="pt-anim-table" style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:var(--radius);padding:20px">'
        + '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px">'
        + '<span style="font-size:.82rem;color:var(--main-text3)">' + data.length + ' employee' + (data.length === 1 ? '' : 's') + ' · ' + esc(monthInfo.label) + '</span>'
        + '<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">'
        + '<span style="font-size:.78rem;color:#92400e;background:#fef3c7;padding:4px 8px;border-radius:4px">Sunday</span>'
        + siteLegend
        + '</div>'
        + '</div>'
        + '<div class="table-wrap"><table class="sa-matrix-table"><thead><tr><th style="width:45px">No</th><th>Employee</th><th style="min-width:42px">Hours</th>'
        + dayHeaders
        + rateTotalHeaders
        + '<th style="text-align:right;min-width:65px;position:static">Total</th>'
        + '<th style="text-align:right;min-width:80px;position:static">Total Amount</th>'
        + '<th style="text-align:right;min-width:55px;position:static">Rate</th>'
        + '<th style="text-align:right;min-width:80px;position:static;padding-right:16px">Total Cost</th>'
        + '</tr></thead><tbody>'
        + rows + '</tbody></table></div>'
        + pagHtml
        + '</div>';
}
function goSARecPage(page) {
    var totalPages = Math.ceil(saRecTableData.length / saRecTableSize) || 1;
    saRecTablePage = Math.max(1, Math.min(page, totalPages));
    saRenderRecordsTable();
}

function changeSARecPageSize(size) {
    saRecTableSize = parseInt(size);
    saRecTablePage = 1;
    saRenderRecordsTable();
}

// ── Edit / Delete / Export (unchanged) ──
function saEditRecordGroup(recIdsJson) {
    var recIds = JSON.parse(recIdsJson.replace(/&quot;/g, '"'));
    _saEditRecIds = recIds;

    var g = null;
    saRecAllData().forEach(function (r) {
        if (!g && recIds[r.rateType] === r.id) {
            g = {
                employeeId: r.employeeId, employeeName: r.employeeName,
                date: r.date, siteId: r.siteId || 0,
                clockIn: r.clockIn || '', clockOut: r.clockOut || '',
                breakHours: r.breakHours || 0,
                remark: r.remark || ''
            };
        }
    });
    if (!g) return;

    _saEditDate = g.date;
    _saEditSiteId = g.siteId || 0;

    // ← Site 下拉框
    var siteOptions = saAccessibleSites().map(function (s) {
        return '<option value="' + s.id + '"' + (s.id === g.siteId ? ' selected' : '') + '>' + esc(s.name) + '</option>';
    }).join('');
    var siteHtml = '<div class="field" style="margin-bottom:16px"><label>Site Project</label>'
        + '<select class="input" id="sa-edit-site-id">'
        + '<option value="0">— Select Site —</option>'
        + siteOptions
        + '</select></div>';

    var rateInputs = SA_DB.rates.map(function (r) {
        var recId = recIds[r.name];
        var rec = null;
        saRecAllData().forEach(function (x) {
            if (x.id === recId) rec = x;
        });
        var val = rec ? rec.hours : '';
        var c = SA_RATE_COLORS[r.name] || '#6b7280';
        return '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">'
            + '<span style="width:80px;font-size:.82rem;font-weight:600;color:' + c + '">' + esc(SHORT[r.name] || r.label) + '</span>'
            + '<input class="input" id="sa-edit-h-' + r.name + '" type="number" step="0.25" min="0" value="' + val + '" style="width:80px;text-align:center;font-family:var(--font-m)" oninput="saEditAdjustNH(\'' + r.name + '\')">'
            + '</div>';
    }).join('');

    function parse12(str) {
        if (!str) return { h: '', m: '', ap: '' };
        var p = str.trim().split(/\s+/);
        if (p.length === 2) {
            var hm = p[0].split(':');
            return { h: hm[0] || '', m: hm[1] || '', ap: p[1].toUpperCase() };
        }
        return { h: '', m: '', ap: '' };
    }

    var ci = parse12(g.clockIn);
    var co = parse12(g.clockOut);

    function timeHtml(prefix, h, m, ap) {
        var hours = '<option value=""></option>';
        for (var i = 1; i <= 12; i++) {
            var v = ('0' + i).slice(-2);
            hours += '<option value="' + v + '"' + (h === v ? ' selected' : '') + '>' + v + '</option>';
        }
        var minutes = '<option value=""></option>';
        for (var i = 0; i < 60; i++) {
            var v = ('0' + i).slice(-2);
            minutes += '<option value="' + v + '"' + (m === v ? ' selected' : '') + '>' + v + '</option>';
        }
        var apmp = '<option value=""></option><option value="AM"' + (ap === 'AM' ? ' selected' : '') + '>AM</option><option value="PM"' + (ap === 'PM' ? ' selected' : '') + '>PM</option>';
        var s = 'appearance:none;-webkit-appearance:none;border:1px solid var(--main-border);border-radius:6px;background:var(--main-bg);color:var(--main-text);font-family:var(--font-m);font-size:.82rem;padding:3px;text-align:center;outline:none;cursor:pointer;';
        return '<div style="display:inline-flex;align-items:center;gap:2px">'
            + '<select id="sa-edit-' + prefix + '-h" style="' + s + 'width:44px" oninput="saEditCalcDuration()">' + hours + '</select>'
            + '<span style="font-weight:700">:</span>'
            + '<select id="sa-edit-' + prefix + '-m" style="' + s + 'width:44px" oninput="saEditCalcDuration()">' + minutes + '</select>'
            + '<select id="sa-edit-' + prefix + '-ap" style="' + s + 'width:50px" oninput="saEditCalcDuration()">' + apmp + '</select>'
            + '</div>';
    }

    showModal(
        '<h3>Edit Record</h3>'
        + '<p style="font-size:.85rem;color:var(--main-text2);margin-bottom:16px">' + esc(g.employeeName) + ' — ' + esc(g.date) + '</p>'
        + '<div class="field" style="margin-bottom:16px"><label>Date</label><input class="input" id="sa-edit-date" type="date" value="' + esc(g.date) + '"></div>'
        + '<div style="display:flex;gap:16px;margin-bottom:16px;flex-wrap:wrap">'
        + '<div><label style="font-size:.75rem;color:var(--main-text3);display:block;margin-bottom:4px">Clock In</label>' + timeHtml('in', ci.h, ci.m, ci.ap) + '</div>'
        + '<div><label style="font-size:.75rem;color:var(--main-text3);display:block;margin-bottom:4px">Clock Out</label>' + timeHtml('out', co.h, co.m, co.ap) + '</div>'
        + '</div>'
        + siteHtml
        + '<div class="field" style="margin-bottom:16px"><label>Break (hrs)</label><input class="input" id="sa-edit-break" type="number" step="0.25" min="0" value="' + (g.breakHours || '') + '" oninput="saEditCalcDuration()" style="width:100px"></div>'
        + '<h4 style="margin:0 0 10px;font-size:.85rem;font-family:var(--font-d)">Hours</h4>'
        + rateInputs
        + '<div class="field"><label>Remark</label><textarea class="input" id="sa-rec-edit-remark" rows="2">' + esc(g.remark || '') + '</textarea></div>'
        + '<p class="auth-error" id="sa-rec-edit-error"></p>'
        + '<div class="btns">'
        + '<button class="btn btn-ghost" onclick="hideModal()">Cancel</button>'
        + '<button class="btn btn-accent" onclick="saSaveRecordGroup()">Save</button></div>'
    );
}

function saRecAllData() {
    var byId = {};
    (saRecFilteredData || []).concat(saRecDetailData || []).forEach(function (record) { byId[record.id] = record; });
    return Object.keys(byId).map(function (id) { return byId[id]; });
}

function saEditCalcDuration() {
    var inH = document.getElementById('sa-edit-in-h');
    var inM = document.getElementById('sa-edit-in-m');
    var inAP = document.getElementById('sa-edit-in-ap');
    var outH = document.getElementById('sa-edit-out-h');
    var outM = document.getElementById('sa-edit-out-m');
    var outAP = document.getElementById('sa-edit-out-ap');

    if (!inH || !inM || !inAP || !outH || !outM || !outAP) return;

    // ← 不清空，等算好再填
    if (!inH.value || !inM.value || !inAP.value || !outH.value || !outM.value || !outAP.value) return;

    function toMin(h, m, ap) {
        h = parseInt(h);
        m = parseInt(m);
        if (ap.toUpperCase() === 'PM' && h !== 12) h += 12;
        if (ap.toUpperCase() === 'AM' && h === 12) h = 0;
        return h * 60 + m;
    }

    var inMin = toMin(inH.value, inM.value, inAP.value);
    var outMin = toMin(outH.value, outM.value, outAP.value);
    if (outMin <= inMin) outMin += 24 * 60;

    var dur = (outMin - inMin) / 60;

    var breakEl = document.getElementById('sa-edit-break');
    if (breakEl && !breakEl.value && dur > 8) {
        breakEl.value = '1';
    }
    var breakHrs = breakEl ? (parseFloat(breakEl.value) || 0) : 0;
    dur -= breakHrs;
    if (dur < 0) dur = 0;
    dur = Math.round(dur * 4) / 4;

    // ← 拿日期判断星期，fallback 用 recIds 里的日期
    var dateStr = _saEditDate || '';
    if (!dateStr && _saEditRecIds) {
        // Try to find date from saRecFilteredData
        var someId = Object.keys(_saEditRecIds).map(function (k) { return _saEditRecIds[k]; })[0];
        saRecAllData().forEach(function (r) {
            if (r.id === someId) dateStr = r.date;
        });
    }

    var dow = -1;
    if (dateStr) {
        dow = new Date(dateStr + 'T00:00:00').getDay();
    }

    // 先清空所有 rate inputs
    SA_DB.rates.forEach(function (r) {
        var input = document.getElementById('sa-edit-h-' + r.name);
        if (input) input.value = '';
    });

    if (dow === 0) {
        // Sunday → 全部填 Sun
        var sun = document.getElementById('sa-edit-h-sunday');
        if (sun) sun.value = dur.toFixed(2);
    } else if (dow >= 1 && dow <= 6) {
        if (dur <= 8) {
            var nh = document.getElementById('sa-edit-h-normal');
            if (nh) nh.value = dur.toFixed(2);
        } else {
            var nh = document.getElementById('sa-edit-h-normal');
            if (nh) nh.value = '8.00';
            var ot = document.getElementById('sa-edit-h-ot');
            if (ot) ot.value = (dur - 8).toFixed(2);
        }
    }
    // PH → 不自动，手动
}

function saEditAdjustNH(changedRate) {
    // ← 不是 OT 的改动，不处理
    if (changedRate !== 'ot') return;

    // 算出总净工时（从 clock 算）
    var inH = document.getElementById('sa-edit-in-h');
    var inM = document.getElementById('sa-edit-in-m');
    var inAP = document.getElementById('sa-edit-in-ap');
    var outH = document.getElementById('sa-edit-out-h');
    var outM = document.getElementById('sa-edit-out-m');
    var outAP = document.getElementById('sa-edit-out-ap');
    if (!inH || !inM || !inAP || !outH || !outM || !outAP) return;
    if (!inH.value || !inM.value || !inAP.value || !outH.value || !outM.value || !outAP.value) return;

    function toMin(h, m, ap) {
        h = parseInt(h); m = parseInt(m);
        if (ap.toUpperCase() === 'PM' && h !== 12) h += 12;
        if (ap.toUpperCase() === 'AM' && h === 12) h = 0;
        return h * 60 + m;
    }

    var inMin = toMin(inH.value, inM.value, inAP.value);
    var outMin = toMin(outH.value, outM.value, outAP.value);
    if (outMin <= inMin) outMin += 24 * 60;
    var dur = (outMin - inMin) / 60;

    var breakEl = document.getElementById('sa-edit-break');
    var breakHrs = breakEl ? (parseFloat(breakEl.value) || 0) : 0;
    dur -= breakHrs;
    if (dur < 0) dur = 0;

    // ← OT 手动填了多少，NH = 净工时 - OT
    var otInput = document.getElementById('sa-edit-h-ot');
    var otVal = otInput ? (parseFloat(otInput.value) || 0) : 0;
    var nhVal = dur - otVal;
    if (nhVal < 0) nhVal = 0;

    var nhInput = document.getElementById('sa-edit-h-normal');
    if (nhInput) nhInput.value = nhVal.toFixed(2);
}

function saSaveRecordGroup() {
    var recIds = _saEditRecIds;
    if (!recIds) return;
    var errEl = document.getElementById('sa-rec-edit-error');
    var remark = document.getElementById('sa-rec-edit-remark').value.trim();
    var siteSelect = document.getElementById('sa-edit-site-id');
    var editSiteId = siteSelect ? parseInt(siteSelect.value) || 0 : (_saEditSiteId || 0);
    var dateInput = document.getElementById('sa-edit-date');
    var editDate = dateInput && dateInput.value ? dateInput.value : _saEditDate;
    var breakEl = document.getElementById('sa-edit-break');

    var inH = document.getElementById('sa-edit-in-h');
    var inM = document.getElementById('sa-edit-in-m');
    var inAP = document.getElementById('sa-edit-in-ap');
    var outH = document.getElementById('sa-edit-out-h');
    var outM = document.getElementById('sa-edit-out-m');
    var outAP = document.getElementById('sa-edit-out-ap');

    var clockIn = '';
    if (inH && inH.value && inM && inM.value && inAP && inAP.value) {
        clockIn = inH.value + ':' + inM.value + ' ' + inAP.value;
    }
    var clockOut = '';
    if (outH && outH.value && outM && outM.value && outAP && outAP.value) {
        clockOut = outH.value + ':' + outM.value + ' ' + outAP.value;
    }

    var promises = [];
    SA_DB.rates.forEach(function (r) {
        var input = document.getElementById('sa-edit-h-' + r.name);
        if (!input) return;
        var hours = parseFloat(input.value) || 0;
        var recId = recIds[r.name];
        if (!recId) return;

        promises.push(
            api('/site-attendance/work-records/' + recId, {
                method: 'PUT',
                body: {
                    hours: hours, multiplier: r.multiplier,
                    remark: remark,
                    clockIn: clockIn, clockOut: clockOut,
                    siteId: editSiteId,
                    date: editDate,
                    breakHours: breakEl ? (parseFloat(breakEl.value) || 0) : 0
                }
            })
        );
    });

    Promise.all(promises).then(function () {
        hideModal();
        setTimeout(function() {
            saLoadRecords();
            saLoadRecordDetails();
        }, 300);
    }).catch(function (e) {
        if (errEl) errEl.textContent = 'Failed: ' + e.message;
    });
}

function saDeleteRecordGroup(recIdsJson) {
    var recIds = JSON.parse(recIdsJson.replace(/&quot;/g, '"'));
    _saEditRecIds = recIds;

    var count = Object.keys(recIds).filter(function (k) { return recIds[k]; }).length;
    showModal(
        '<h3>Delete Record</h3>'
        + '<p style="color:var(--main-text2);line-height:1.6">Delete ' + count + ' record(s) for this employee on this date?</p>'
        + '<div class="btns"><button class="btn btn-ghost" onclick="hideModal()">Cancel</button>'
        + '<button class="btn btn-danger" onclick="saDoDeleteRecordGroup()">Delete</button></div>'
    );
}

function saDoDeleteRecordGroup() {
    var recIds = _saEditRecIds;
    if (!recIds) { hideModal(); return; }

    var ids = Object.keys(recIds).map(function (k) { return recIds[k]; }).filter(function (id) { return id; });

    if (!ids.length) { hideModal(); return; }

    var deleted = 0, failed = 0;
    var total = ids.length;

    ids.forEach(function (id) {
        api('/site-attendance/work-records/' + id, { method: 'DELETE' })
            .then(function () { deleted++; })
            .catch(function (e) { console.error('Delete fail:', e); failed++; })
            .then(function () {
                if (deleted + failed === total) {
                    hideModal();
                    if (failed) alert(failed + ' delete(s) failed');
                    saLoadRecords();
                    saLoadRecordDetails();
                }
            });
    });
}

function saDoDeleteRecord(id) {
    api('/site-attendance/work-records/' + id, { method: 'DELETE' })
        .then(function () { hideModal(); saLoadRecords(); saLoadRecordDetails(); })
        .catch(function (e) { alert('Delete failed: ' + e.message); });
}

function saExportRecords() {
    if (!saRecDisplayData || !saRecDisplayData.employees || !saRecDisplayData.employees.length) { alert('No employees to export'); return; }
    if (typeof XLSX === 'undefined') { alert('Excel library not loaded'); return; }

    var info = saRecDisplayData.monthInfo;
    var employees = saRecDisplayData.employees;
    var groupMap = {};
    saRecDisplayData.groups.forEach(function (g) { groupMap[g.employeeId + '_' + g.date] = g; });

    // ← 收集 record 里出现的 site
    var usedSites = {};
    saRecDisplayData.groups.forEach(function(g) {
        if (g.siteId) usedSites[g.siteId] = true;
    });

    var headerWeekdays = ['No', 'Employee', 'Hours'].concat(info.days.map(function (day) { return day.weekday; }), ['Normal', 'OT', 'Sunday', 'Public Holiday', 'Total', 'Total Amount', 'Rate', 'Total Cost']);
    var headerDays = ['', '', ''].concat(info.days.map(function (day) { return day.number; }), ['', '', '', '', '', '', '', '']);

    // ← 标题 + legend + 空行 + header（legend 放上面）
    var rows = [
        ['Worker Attendance Record'],
        ['Month', info.label],
        ['Site Legend'],  // ← legend 标题
        [],               // ← legend 色块这行（下面填）
        [],
        headerWeekdays,
        headerDays
    ];

    employees.forEach(function (employee, employeeIndex) {
        var empRateTotals = {};
        SA_DB.rates.forEach(function(r) { empRateTotals[r.name] = 0; });
        info.days.forEach(function (day) {
            var g = groupMap[employee.employeeId + '_' + day.date];
            if (g) {
                SA_DB.rates.forEach(function(r) {
                    empRateTotals[r.name] += (g.hours[r.name] || 0);
                });
            }
        });
        var empTotalAmount = saCalcTotalAmount(empRateTotals);
        var empRateVal = saGetEmpRate(employee.employeeId);
        var empTotalCost = empRateVal * empTotalAmount;

        SA_DB.rates.forEach(function (rate, rateIndex) {
            var row = [rateIndex === 0 ? employeeIndex + 1 : '', rateIndex === 0 ? employee.employeeName : '', SHORT[rate.name] || rate.label];
            var totals = {};
            SA_DB.rates.forEach(function (summaryRate) { totals[summaryRate.name] = 0; });
            info.days.forEach(function (day) {
                var group = groupMap[employee.employeeId + '_' + day.date];
                var value = group && group.hours[rate.name] ? group.hours[rate.name] : 0;
                row.push(value || '');
                totals[rate.name] += value;
            });
            SA_DB.rates.forEach(function (summaryRate) { row.push(totals[summaryRate.name] || ''); });
            row.push(totals[rate.name] || '');
            if (rateIndex === 0) {
                row.push(empTotalAmount.toFixed(2));
                row.push(empRateVal.toFixed(2));
                row.push(empTotalCost.toFixed(2));
            } else {
                row.push('', '', '');
            }
            rows.push(row);
        });
    });

    var wb = XLSX.utils.book_new();
    var ws = XLSX.utils.aoa_to_sheet(rows);
    var lastColumn = 2 + info.days.length + SA_DB.rates.length + 1 + 3;

    // ← Legend 色块放 row 3
    var legendRow = 3;
    var legCol = 1;
    Object.keys(usedSites).forEach(function(sid) {
        var siteName = saGetSiteName(parseInt(sid));
        var colorHex = getSiteColorHex(parseInt(sid));
        var colorRgb = colorHex.replace('#', '');
        console.log('[ExcelLegend] sid=' + sid + ' name=' + siteName + ' color=' + colorRgb);

        var colorRef = XLSX.utils.encode_cell({ r: legendRow, c: legCol });
        if (!ws[colorRef]) ws[colorRef] = { t: 's', v: '' };
        ws[colorRef].v = '';
        ws[colorRef].s = {
            fill: { fgColor: { rgb: '30' + colorRgb } },
            border: { top: { style: 'thin', color: { rgb: 'D1D5DB' } }, bottom: { style: 'thin', color: { rgb: 'D1D5DB' } }, left: { style: 'thin', color: { rgb: 'D1D5DB' } }, right: { style: 'thin', color: { rgb: 'D1D5DB' } } }
        };

        var nameRef = XLSX.utils.encode_cell({ r: legendRow, c: legCol + 1 });
        if (!ws[nameRef]) ws[nameRef] = { t: 's', v: '' };
        ws[nameRef].v = siteName;
        ws[nameRef].s = {
            font: { bold: true, sz: 11, color: { rgb: '374151' } },
            border: { top: { style: 'thin', color: { rgb: 'D1D5DB' } }, bottom: { style: 'thin', color: { rgb: 'D1D5DB' } }, left: { style: 'thin', color: { rgb: 'D1D5DB' } }, right: { style: 'thin', color: { rgb: 'D1D5DB' } } }
        };

        legCol += 2;
    });

    // ← "Site Legend" 标题样式（row 2）
    var legTitleRef = XLSX.utils.encode_cell({ r: 2, c: 0 });
    if (ws[legTitleRef]) {
        ws[legTitleRef].s = { font: { bold: true, sz: 11, color: { rgb: '374151' } } };
    }

    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: lastColumn } }];
    ws['!cols'] = [{ wch: 5 }, { wch: 24 }, { wch: 14 }].concat(info.days.map(function () { return { wch: 6 }; }), SA_DB.rates.map(function () { return { wch: 14 }; }), [{ wch: 11 }, { wch: 13 }, { wch: 8 }, { wch: 13 }]);
    ws['!rows'] = [{ hpt: 24 }, { hpt: 18 }, { hpt: 18 }, { hpt: 18 }, { hpt: 8 }, { hpt: 18 }, { hpt: 18 }];
    ws['!freeze'] = { xSplit: 3, ySplit: 7 };

    ws['A1'].s = { font: { bold: true, sz: 16, color: { rgb: '111827' } }, alignment: { horizontal: 'left', vertical: 'center' } };
    ws['A2'].s = { font: { bold: true }, fill: { fgColor: { rgb: 'E5E7EB' } } };

    // ← Header 样式（row 5 和 6，之前是 3 和 4）
    for (var col = 0; col <= lastColumn; col++) {
        var weekdayCell = XLSX.utils.encode_cell({ r: 5, c: col });
        var dayCell = XLSX.utils.encode_cell({ r: 6, c: col });
        var isSunday = col >= 3 && col < 3 + info.days.length && info.days[col - 3].dayOfWeek === 0;
        var headerStyle = { font: { bold: true, color: { rgb: isSunday ? '92400E' : 'FFFFFF' } }, fill: { fgColor: { rgb: isSunday ? 'FEF3C7' : '374151' } }, alignment: { horizontal: 'center', vertical: 'center' }, border: { top: { style: 'thin', color: { rgb: '111827' } }, bottom: { style: 'thin', color: { rgb: '111827' } }, left: { style: 'thin', color: { rgb: '111827' } }, right: { style: 'thin', color: { rgb: '111827' } } } };
        if (ws[weekdayCell]) ws[weekdayCell].s = headerStyle;
        if (ws[dayCell]) ws[dayCell].s = headerStyle;
    }

    // ← Data rows（从 row 7 开始）
    var dataStartRow = 7;
    for (var rowIndex = dataStartRow; rowIndex < rows.length; rowIndex++) {
        var rateIndex = (rowIndex - dataStartRow) % SA_DB.rates.length;
        var empIndex = Math.floor((rowIndex - dataStartRow) / SA_DB.rates.length);
        var emp = employees[empIndex];

        for (var cellCol = 0; cellCol <= lastColumn; cellCol++) {
            var cellRef = XLSX.utils.encode_cell({ r: rowIndex, c: cellCol });
            if (!ws[cellRef]) ws[cellRef] = { t: 's', v: '' };
            var isSunday = cellCol >= 3 && cellCol < 3 + info.days.length && info.days[cellCol - 3].dayOfWeek === 0;

            var cellBg = 'FFFFFF';
            if (cellCol >= 3 && cellCol < 3 + info.days.length && emp) {
                var day = info.days[cellCol - 3];
                var group = groupMap[emp.employeeId + '_' + day.date];
                // ← 只有有数据的格子才上色
                var cellValue = rows[rowIndex] ? rows[rowIndex][cellCol] : 0;
                if (group && group.siteId && cellValue) {
                    cellBg = '80' + getSiteColorHex(group.siteId).replace('#', '');
                }
            }
            if (isSunday && cellBg === 'FFFFFF') cellBg = 'FEF3C7';

            ws[cellRef].s = {
                fill: { fgColor: { rgb: cellBg } },
                alignment: { horizontal: cellCol >= 3 ? 'center' : 'left', vertical: 'center' },
                border: { bottom: { style: rateIndex === SA_DB.rates.length - 1 ? 'medium' : 'thin', color: { rgb: 'D1D5DB' } } }
            };
        }
    }

    XLSX.utils.book_append_sheet(wb, ws, 'Monthly Work Records');
    XLSX.writeFile(wb, 'work_records_' + info.year + '-' + String(info.monthIndex + 1).padStart(2, '0') + '.xlsx');
}

function saExportRecordDetails() {
    if (!saRecDetailRows || !saRecDetailRows.length) { alert('No detailed records to export'); return; }
    if (typeof XLSX === 'undefined') { alert('Excel library not loaded'); return; }

    var detailMode = document.getElementById('sa-rec-detail-mode') ? document.getElementById('sa-rec-detail-mode').value : 'month';
    var fromVal = '', toVal = '', monthLabel = '';
    if (detailMode === 'month') {
        var monthVal = document.getElementById('sa-rec-detail-month') ? document.getElementById('sa-rec-detail-month').value : '';
        var range = saMonthToRange(monthVal);
        fromVal = range.from;
        toVal = range.to;
        if (monthVal) {
            var mp = monthVal.split('-');
            var monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
            monthLabel = monthNames[parseInt(mp[1], 10) - 1] + ' ' + mp[0];
        }
    } else {
        fromVal = document.getElementById('sa-rec-detail-from') ? document.getElementById('sa-rec-detail-from').value : '';
        toVal = document.getElementById('sa-rec-detail-to') ? document.getElementById('sa-rec-detail-to').value : '';
    }

    // Header
    var header = ['No', 'Date', 'Employee', 'Site Project', 'Clock In', 'Clock Out', 'Break'];
    SA_DB.rates.forEach(function (r) { header.push(SHORT[r.name] || r.label); });
    header.push('Total Hrs', 'Total Amount', 'Rate', 'Total Cost', 'Remark');

    var dateInfo = detailMode === 'month'
        ? ['Month', monthLabel || fromVal + ' ~ ' + toVal]
        : ['From', fromVal, 'To', toVal];
    var rows = [['Detailed Work Records'], dateInfo, [], header];

    saRecDetailRows.forEach(function (group, index) {
        var total = 0;
        var row = [
            index + 1,
            group.date,
            group.employeeName,
            saGetSiteName(group.siteId || 0),
            group.clockIn || '—',
            group.clockOut || '—',
            group.breakHours ? group.breakHours.toFixed(1) : ''
        ];
        SA_DB.rates.forEach(function (rate) {
            var value = group.hours[rate.name] || 0;
            total += value;
            row.push(value || '');
        });
        row.push(total);
        var totalAmount = saCalcTotalAmount(group.hours);
        var empRate = saGetEmpRate(group.employeeId);
        row.push(totalAmount.toFixed(2));
        row.push(empRate.toFixed(2));
        row.push((empRate * totalAmount).toFixed(2));
        row.push(group.remark || '');
        rows.push(row);
    });

    // ← Grand Total 行
    var grandTotal = 0, grandAmount = 0, grandCost = 0;
    saRecDetailRows.forEach(function (g) {
        SA_DB.rates.forEach(function (r) { grandTotal += (g.hours[r.name] || 0); });
        grandAmount += saCalcTotalAmount(g.hours);
        grandCost += saGetEmpRate(g.employeeId) * saCalcTotalAmount(g.hours);
    });

    var totalRow = ['', '', 'GRAND TOTAL', '', '', '', ''];
    SA_DB.rates.forEach(function () { totalRow.push(''); });
    totalRow.push(grandTotal.toFixed(1));
    totalRow.push(grandAmount.toFixed(2));
    totalRow.push('');
    totalRow.push(grandCost.toFixed(2));
    totalRow.push('');
    rows.push(totalRow);

    var wb = XLSX.utils.book_new();
    var ws = XLSX.utils.aoa_to_sheet(rows);
    var lastCol = header.length - 1;

    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } }];
    ws['!cols'] = [
        { wch: 5 }, { wch: 12 }, { wch: 20 }, { wch: 14 },
        { wch: 10 }, { wch: 10 }, { wch: 8 }
    ];
    SA_DB.rates.forEach(function () { ws['!cols'].push({ wch: 10 }); });
    ws['!cols'].push({ wch: 10 }, { wch: 13 }, { wch: 8 }, { wch: 13 }, { wch: 25 });

    // Title style
    ws['A1'].s = { font: { bold: true, sz: 16, color: { rgb: '111827' } }, alignment: { horizontal: 'left', vertical: 'center' } };
    ws['!rows'] = [{ hpt: 24 }, { hpt: 18 }, { hpt: 8 }];

    // Header style (row 3)
    for (var c = 0; c <= lastCol; c++) {
        var ref = XLSX.utils.encode_cell({ r: 3, c: c });
        if (ws[ref]) {
            ws[ref].s = {
                font: { bold: true, color: { rgb: 'FFFFFF' } },
                fill: { fgColor: { rgb: '374151' } },
                alignment: { horizontal: 'center', vertical: 'center' },
                border: {
                    top: { style: 'thin', color: { rgb: '111827' } },
                    bottom: { style: 'thin', color: { rgb: '111827' } },
                    left: { style: 'thin', color: { rgb: '111827' } },
                    right: { style: 'thin', color: { rgb: '111827' } }
                }
            };
        }
    }

    // Data rows + Grand Total style
    for (var r = 4; r < rows.length; r++) {
        var isTotalRow = (r === rows.length - 1);
        for (var c = 0; c <= lastCol; c++) {
            var ref = XLSX.utils.encode_cell({ r: r, c: c });
            if (!ws[ref]) ws[ref] = { t: 's', v: '' };
            ws[ref].s = {
                font: isTotalRow ? { bold: true, sz: 11 } : {},
                fill: isTotalRow ? { fgColor: { rgb: 'E5E7EB' } } : undefined,
                alignment: { horizontal: c >= 4 && c < 7 ? 'center' : 'left', vertical: 'center' },
                border: { bottom: { style: isTotalRow ? 'medium' : 'thin', color: { rgb: 'D1D5DB' } } }
            };
        }
    }

    XLSX.utils.book_append_sheet(wb, ws, 'Detailed Records');

    var fname = 'detail_records';
    if (fromVal) fname += '_' + fromVal;
    if (toVal) fname += '_to_' + toVal;
    XLSX.writeFile(wb, fname + '.xlsx');
}

/* ==========================================================
   RATE SETTINGS PAGE
   ========================================================== */

function renderSARates() {
    var el = document.getElementById('sa-sa-rates');
    if (!el) return;
    var isAdmin = currentUser && currentUser.role === 'admin';

    var rateRows = SA_DB.rates.map(function (r, i) {
        return '<tr>'
            + '<td style="font-family:var(--font-m);color:var(--main-text3)">' + (i + 1) + '</td>'
            + '<td style="font-weight:600">' + esc(r.label) + '</td>'
            + '<td><input class="input" id="sa-rate-' + r.name + '" type="number" step="0.05" min="0" value="' + r.multiplier + '" '
            + (isAdmin ? '' : 'disabled') + ' style="width:80px;text-align:center;font-family:var(--font-m);padding:4px 8px"></td>'
            + '<td style="font-family:var(--font-m);font-size:.8rem;color:var(--main-text3)">1 hour = ' + r.multiplier.toFixed(2) + ' units</td>'
            + '</tr>';
    }).join('');

    el.innerHTML = ''
        + '<div class="app-header pt-anim-filter"><h2>Rate Settings</h2><div class="header-sub">' + (isAdmin ? 'Configure work hour rate multipliers' : 'View only (read only)') + '</div></div>'
        + '<div class="app-body">'
        + '<div class="pt-anim-head" style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:var(--radius);padding:20px">'
        + '<h3 style="margin:0 0 16px;font-size:.95rem;font-family:var(--font-d)">Rate Multipliers</h3>'
        + '<div class="pt-anim-table"><div class="table-wrap"><table><thead><tr>'
        + '<th style="width:50px">No</th><th>Rate Type</th><th style="width:120px">Multiplier</th><th>Description</th>'
        + '</tr></thead><tbody>' + rateRows + '</tbody></table></div></div>'
        + (isAdmin ? '<div style="margin-top:16px"><button class="btn btn-accent" onclick="saSaveRates()">Save Rates</button></div>'
            : '<div style="margin-top:12px;font-size:.8rem;color:var(--main-text3)">&#9888; Only Admin can edit rates.</div>')
        + '</div></div>';

    setTimeout(function () {
        el.querySelectorAll('.pt-anim-filter, .pt-anim-head, .pt-anim-table').forEach(function (a) {
            a.classList.remove('pt-anim-filter', 'pt-anim-head', 'pt-anim-table');
        });
    }, 550);
}

function saSaveRates() {
    if (!currentUser || currentUser.role !== 'admin') {
        showModal(
            '<h3>⛔ Access Denied</h3>'
            + '<p style="color:var(--main-text2);line-height:1.6">Only Admin can edit rates.</p>'
            + '<div class="btns"><button class="btn btn-ghost" onclick="hideModal()">OK</button></div>'
        );
        return;
    }
    var rates = [];
    SA_DB.rates.forEach(function (r) {
        var input = document.getElementById('sa-rate-' + r.name);
        var val = input ? (parseFloat(input.value) || r.multiplier) : r.multiplier;
        rates.push({ name: r.name, multiplier: val });
        // ← 只更新本地数据，不重新渲染
        r.multiplier = val;
    });
    api('/site-attendance/rates', { method: 'PUT', body: { rates: rates } })
        .then(function () {
            showModal(
                '<h3>✅ Rates Saved</h3>'
                + '<p style="color:var(--main-text2);line-height:1.6">All rate multipliers have been updated.</p>'
                + '<div class="btns"><button class="btn btn-accent" onclick="hideModal()">OK</button></div>'
            );
        })
        .catch(function (e) {
            showModal(
                '<h3>❌ Save Failed</h3>'
                + '<p style="color:var(--danger);line-height:1.6">' + esc(e.message) + '</p>'
                + '<div class="btns"><button class="btn btn-ghost" onclick="hideModal()">OK</button></div>'
            );
        });
}

/* ==========================================================
   EMPLOYEE LIST (CRUD) — 保持原有不变
   ========================================================== */

var saEmpFirstRender = true;
function renderSAEmployees() {
    var el = document.getElementById('sa-sa-employees');
    if (!el) return;

    var focusedId = document.activeElement ? document.activeElement.id : null;
    var selStart = null, selEnd = null;
    if (focusedId === 'sa-emp-search') {
        selStart = document.activeElement.selectionStart;
        selEnd = document.activeElement.selectionEnd;
    }

    var searchVal = '';
    var searchEl = document.getElementById('sa-emp-search');
    if (searchEl) searchVal = searchEl.value.toLowerCase();

    var statusVal = 'all';
    var statusEl = document.getElementById('sa-emp-status-filter');
    if (statusEl) statusVal = statusEl.value;

    var siteVal = '';
    var siteFilterEl = document.getElementById('sa-emp-site-filter');
    if (siteFilterEl) siteVal = siteFilterEl.value;

    var list = SA_DB.employees;

    if (currentUser && currentUser.role === 'site_admin') {
        var mySids = saMySiteIds();
        list = list.filter(function (e) {
            var empSites = saGetEmpSites(e.id);
            return empSites.some(function(sid) { return mySids.indexOf(sid) !== -1; });
        });
    }

    if (searchVal) {
        list = list.filter(function (e) {
            var siteName = (saGetSiteName(e.site_id || 0) || '').toLowerCase();
            return (e.name || '').toLowerCase().indexOf(searchVal) !== -1
                || (e.nric || '').toLowerCase().indexOf(searchVal) !== -1
                || (e.company || '').toLowerCase().indexOf(searchVal) !== -1
                || (e.phone || '').toLowerCase().indexOf(searchVal) !== -1
                || (e.remark || '').toLowerCase().indexOf(searchVal) !== -1
                || (e.worker_id || '').toLowerCase().indexOf(searchVal) !== -1
                || siteName.indexOf(searchVal) !== -1;
        });
    }

    if (statusVal !== 'all') {
        list = list.filter(function (e) { return e.status === statusVal; });
    }

    if (siteVal && siteVal !== '0') {
        var sid = parseInt(siteVal) || 0;
        list = list.filter(function (e) {
            var empSites = saGetEmpSites(e.id);
            return empSites.indexOf(sid) !== -1;
        });
    }

    saEmpFilteredData = list;
    var totalPages = Math.ceil(list.length / saEmpPageSize) || 1;
    if (saEmpCurrentPage > totalPages) saEmpCurrentPage = totalPages;
    if (saEmpCurrentPage < 1) saEmpCurrentPage = 1;
    var start = (saEmpCurrentPage - 1) * saEmpPageSize;
    var page = list.slice(start, start + saEmpPageSize);

    var rows = '';
    if (list.length === 0) {
        rows = '<tr><td colspan="11" style="text-align:center;color:var(--main-text3);padding:30px">No employees found</td></tr>';
    } else {
        rows = page.map(function (e, i) {
            var statusHtml = e.status === 'active'
                ? '<span style="color:var(--ok);font-weight:600">Active</span>'
                : '<span style="color:var(--main-text3)">Inactive</span>';
            return '<tr>'
                + '<td style="font-family:var(--font-m);color:var(--main-text3)">' + (start + i + 1) + '</td>'
                + '<td style="font-family:var(--font-m)">' + esc(e.worker_id || '\u2014') + '</td>'
                + '<td style="font-weight:600">' + esc(e.name) + '</td>'
                + '<td style="font-family:var(--font-m)">' + esc(e.nric || '\u2014') + '</td>'
                + '<td>' + esc(e.company || '\u2014') + '</td>'
                + '<td style="font-size:.78rem">' + esc(saGetEmpSiteNames(e.id)) + '</td>'
                + '<td style="font-family:var(--font-m)">' + esc(e.phone || '\u2014') + '</td>'
                + '<td style="font-family:var(--font-m)">' + (e.rate != null && e.rate !== '' ? parseFloat(e.rate).toFixed(2) : '\u2014') + '</td>'
                + '<td style="font-size:.82rem;color:var(--main-text2)">' + esc(e.remark || '\u2014') + '</td>'
                + '<td>' + statusHtml + '</td>'
                + '<td><div class="actions-cell">'
                + '<button class="btn-icon" onclick="showSAEditEmployee(' + e.id + ')" title="Edit">&#9998;</button> '
                + '<button class="btn-icon danger" onclick="confirmDeleteSAEmployee(' + e.id + ')" title="Delete">&#10005;</button>'
                + '</div></td></tr>';
        }).join('');
    }

    var pagHtml = '';
    if (typeof buildPagination === 'function' && list.length > 0) {
        pagHtml = buildPagination(list.length, saEmpCurrentPage, saEmpPageSize,
            'goSAEmpPage', 'changeSAEmpPageSize', { label: 'employees', sizes: [10, 25, 50] });
    }

    var animF = saEmpFirstRender ? ' pt-anim-filter' : '';
    var animH = saEmpFirstRender ? ' pt-anim-head' : '';
    var animT = saEmpFirstRender ? ' pt-anim-table' : '';

    el.innerHTML = ''
        + '<div class="app-header' + animF + '">'
        + '<h2 style="margin:0">Employees</h2><div class="header-sub">Manage site attendance employees</div>'
        + '</div>'
        + '<div class="app-body">'
        + '<div class="' + animH.trim() + '" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:16px">'
        + '<input type="text" class="input" id="sa-emp-search" placeholder="Search name, worker ID, NRIC, company, phone, remark..." value="' + esc(searchVal) + '" oninput="saEmpCurrentPage=1;renderSAEmployees()" style="max-width:280px">'
        + '<select class="input" id="sa-emp-site-filter" onchange="saEmpCurrentPage=1;renderSAEmployees()" style="width:150px">'
           + '<option value=""' + (siteVal ? '' : ' selected') + '>All Sites</option>'
           + saGetSiteOptions(0)
           + '</select>'
        + '<select class="input" id="sa-emp-status-filter" onchange="saEmpCurrentPage=1;renderSAEmployees()" style="width:130px">'
        + '<option value="all"' + (statusVal === 'all' ? ' selected' : '') + '>All Status</option>'
        + '<option value="active"' + (statusVal === 'active' ? ' selected' : '') + '>Active</option>'
        + '<option value="inactive"' + (statusVal === 'inactive' ? ' selected' : '') + '>Inactive</option>'
        + '</select>'
        + '<span style="font-size:.78rem;color:var(--main-text3)">' + list.length + ' employees</span>'
        + '<div style="margin-left:auto;display:flex;gap:8px;flex-shrink:0">'
        + (currentUser && (currentUser.role === 'admin' || (currentUser.role === 'site_admin' && saMySiteIds().length > 1))
            ? '<button class="btn btn-blue" onclick="showBulkAssignSite()">Bulk Assign Site</button>'
            : '')
        + '<button class="btn btn-green" onclick="showSAAddEmployee()">+ Add Employee</button>'
        + '</div>'
        + '</div>'
        + '<div class="' + animT.trim() + '"><div class="table-wrap"><table><thead><tr>'
        + '<th style="width:50px">No</th><th>Worker ID</th><th>Name</th><th>NRIC/Passport</th><th>Company</th>'
        + '<th>Site Project</th>'
        + '<th>Phone</th><th>Rate</th><th>Remark</th><th style="width:80px">Status</th><th style="width:90px">Actions</th>'
        + '</tr></thead><tbody>' + rows + '</tbody></table></div>'
        + pagHtml
        + '</div>'
        + '</div>';

    var newSiteEl = document.getElementById('sa-emp-site-filter');
    if (newSiteEl) newSiteEl.value = siteVal;

    if (focusedId === 'sa-emp-search') {
        var input = document.getElementById('sa-emp-search');
        if (input) {
            input.focus();
            input.setSelectionRange(selStart, selEnd);
        }
    }

    if (saEmpFirstRender) {
        setTimeout(function () {
            el.querySelectorAll('.pt-anim-filter, .pt-anim-head, .pt-anim-table').forEach(function (a) {
                a.classList.remove('pt-anim-filter', 'pt-anim-head', 'pt-anim-table');
            });
            saEmpFirstRender = false;
        }, 550);
    }
}

function saGenerateWorkerId() {
    var now = new Date();
    var yy = String(now.getFullYear()).slice(2);
    var mm = String(now.getMonth() + 1).padStart(2, '0');
    var dd = String(now.getDate()).padStart(2, '0');
    var prefix = yy + mm + dd + '_';

    // 数一下今天已经有多少个员工用了这个前缀
    var maxSeq = 0;
    for (var i = 0; i < SA_DB.employees.length; i++) {
        var wid = (SA_DB.employees[i].worker_id || '').trim();
        if (wid.indexOf(prefix) === 0) {
            var seq = parseInt(wid.slice(prefix.length));
            if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
        }
    }

    var next = maxSeq + 1;
    return prefix + String(next).padStart(3, '0');
}

async function showSAAddEmployee() {
    if (typeof showModal !== 'function') return;

    // ← 从后端拿下一个 Worker ID
    var autoWid = '';
    try {
        var resp = await api('/site-attendance/next-worker-id');
        autoWid = resp.workerId || '';
    } catch (e) {
        autoWid = saGenerateWorkerId(); // fallback
    }

    showModal(
        '<h3>Add Employee</h3>'
        + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">'
        + '<div class="field" style="grid-column:1/-1"><label>Name *</label><input class="input" id="sa-emp-name"></div>'
        + '<div class="field"><label>Worker ID</label><input class="input" id="sa-emp-worker-id" value="' + esc(autoWid) + '"></div>'
        + '<div class="field"><label>Rate</label><input class="input" id="sa-emp-rate"></div>'
        + '<div class="field"><label>NRIC / Passport</label><input class="input" id="sa-emp-nric"></div>'
        + '<div class="field"><label>Company</label><input class="input" id="sa-emp-company"></div>'
        + '<div class="field" style="grid-column:1/-1"><label>Sites Project * (can select multiple)</label>'
        + '<div style="display:flex;flex-wrap:wrap;gap:8px;padding:10px;border:1px solid var(--main-border);border-radius:8px">'
        + saGetSiteCheckboxes([]) + '</div></div>'
        + '<div class="field"><label>Phone</label><input class="input" id="sa-emp-phone"></div>'
        + '<div class="field"><label>Status</label><select class="input" id="sa-emp-status">'
        + '<option value="active">Active</option><option value="inactive">Inactive</option>'
        + '</select></div>'
        + '<div class="field" style="grid-column:1/-1"><label>Remark</label><textarea class="input" id="sa-emp-remark" rows="2"></textarea></div>'
        + '</div>'
        + '<p class="auth-error" id="sa-emp-error"></p>'
        + '<div class="btns" style="margin-top:16px">'
        + '<button class="btn btn-ghost" onclick="hideModal()">Cancel</button> '
        + '<button class="btn btn-accent" onclick="doSAAddEmployee()">Save</button>'
        + '</div>'
    );
}

async function doSAAddEmployee() {
    var errEl = document.getElementById('sa-emp-error');
    var name = document.getElementById('sa-emp-name').value.trim();
    var nric = document.getElementById('sa-emp-nric').value.trim();
    var phone = document.getElementById('sa-emp-phone').value.trim();
    var workerId = document.getElementById('sa-emp-worker-id').value.trim();
    var rate = document.getElementById('sa-emp-rate').value.trim();
    if (!name) { errEl.textContent = 'Name required'; return; }

    var siteIds = [];
    document.querySelectorAll('.sa-emp-site-cb:checked').forEach(function(cb) { siteIds.push(parseInt(cb.value)); });
    if (!siteIds.length) { errEl.textContent = 'Please select at least one Site'; return; }

    var dup = saCheckDuplicate(name, nric, phone, null);
    if (dup) { errEl.textContent = dup; return; }
    try {
        await api('/site-attendance/employees', {
            method: 'POST',
            body: {
                name: name, nric: nric,
                company: document.getElementById('sa-emp-company').value.trim(),
                phone: phone,
                status: document.getElementById('sa-emp-status').value,
                remark: document.getElementById('sa-emp-remark').value.trim(),
                site_id: siteIds[0], site_ids: siteIds,
                worker_id: workerId,
                rate: rate !== '' ? parseFloat(rate) : 0
            }
        });
        hideModal();
        await saLoadDB();
        renderSAEmployees();
    } catch (e) {
        errEl.textContent = 'Failed: ' + e.message;
    }
}

function showSAEditEmployee(id) {
    var emp = null;
    for (var i = 0; i < SA_DB.employees.length; i++) {
        if (SA_DB.employees[i].id === id) { emp = SA_DB.employees[i]; break; }
    }
    if (!emp) return;
    if (typeof showModal !== 'function') return;
    var empSiteIds = saGetEmpSites(id);
    var wid = (emp.worker_id !== undefined && emp.worker_id !== null) ? String(emp.worker_id) : '';
    var rt = (emp.rate !== undefined && emp.rate !== null && emp.rate !== '') ? String(emp.rate) : '';

    showModal(
        '<h3>Edit Employee</h3>'
        + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">'
        + '<div class="field" style="grid-column:1/-1"><label>Name *</label><input class="input" id="sa-emp-name" value="' + esc(emp.name) + '"></div>'
        + '<div class="field"><label>Worker ID</label><input class="input" id="sa-emp-worker-id" value="' + esc(wid) + '"></div>'
        + '<div class="field"><label>Rate</label><input class="input" id="sa-emp-rate" value="' + esc(rt) + '"></div>'
        + '<div class="field"><label>NRIC / Passport</label><input class="input" id="sa-emp-nric" value="' + esc(emp.nric || '') + '"></div>'
        + '<div class="field"><label>Company</label><input class="input" id="sa-emp-company" value="' + esc(emp.company || '') + '"></div>'
        + '<div class="field" style="grid-column:1/-1"><label>Sites Project * (can select multiple)</label>'
        + '<div style="display:flex;flex-wrap:wrap;gap:8px;padding:10px;border:1px solid var(--main-border);border-radius:8px">'
        + saGetSiteCheckboxes(empSiteIds) + '</div></div>'
        + '<div class="field"><label>Phone</label><input class="input" id="sa-emp-phone" value="' + esc(emp.phone || '') + '"></div>'
        + '<div class="field"><label>Status</label><select class="input" id="sa-emp-status">'
        + '<option value="active"' + (emp.status === 'active' ? ' selected' : '') + '>Active</option>'
        + '<option value="inactive"' + (emp.status === 'inactive' ? ' selected' : '') + '>Inactive</option>'
        + '</select></div>'
        + '<div class="field" style="grid-column:1/-1"><label>Remark</label><textarea class="input" id="sa-emp-remark" rows="2">' + esc(emp.remark || '') + '</textarea></div>'
        + '</div>'
        + '<p class="auth-error" id="sa-emp-error"></p>'
        + '<div class="btns" style="margin-top:16px">'
        + '<button class="btn btn-ghost" onclick="hideModal()">Cancel</button> '
        + '<button class="btn btn-accent" onclick="doSAEditEmployee(' + id + ')">Save</button>'
        + '</div>'
    );
}

async function doSAEditEmployee(id) {
    var errEl = document.getElementById('sa-emp-error');
    var name = document.getElementById('sa-emp-name').value.trim();
    var nric = document.getElementById('sa-emp-nric').value.trim();
    var phone = document.getElementById('sa-emp-phone').value.trim();
    var workerId = document.getElementById('sa-emp-worker-id').value.trim();
    var rate = document.getElementById('sa-emp-rate').value.trim();
    if (!name) { errEl.textContent = 'Name required'; return; }

    var siteIds = [];
    document.querySelectorAll('.sa-emp-site-cb:checked').forEach(function(cb) { siteIds.push(parseInt(cb.value)); });
    if (!siteIds.length) { errEl.textContent = 'Please select at least one Site'; return; }

    var dup = saCheckDuplicate(name, nric, phone, id);
    if (dup) { errEl.textContent = dup; return; }
    try {
        await api('/site-attendance/employees/' + id, {
            method: 'PUT',
            body: {
                name: name, nric: nric,
                company: document.getElementById('sa-emp-company').value.trim(),
                phone: phone,
                status: document.getElementById('sa-emp-status').value,
                remark: document.getElementById('sa-emp-remark').value.trim(),
                site_id: siteIds[0], site_ids: siteIds,
                worker_id: workerId,
                rate: rate !== '' ? parseFloat(rate) : 0
            }
        });
        hideModal();
        await saLoadDB();
        renderSAEmployees();
    } catch (e) {
        errEl.textContent = 'Failed: ' + e.message;
    }
}

function saCheckDuplicate(name, nric, phone, excludeId) {
    var n = name.trim().toLowerCase();
    var ic = nric.trim().toLowerCase();
    var ph = phone.trim().toLowerCase();
    for (var i = 0; i < SA_DB.employees.length; i++) {
        var e = SA_DB.employees[i];
        if (excludeId && e.id === excludeId) continue;
        if (e.name.trim().toLowerCase() === n) return 'This employee already exist on other site. Please contact admin.';
        if (ic && (e.nric || '').trim().toLowerCase() === ic) return 'This employee already exist on other site. Please contact admin.';
        if (ph && (e.phone || '').trim().toLowerCase() === ph) return 'This employee already exist on other site. Please contact admin.';
    }
    return null;
}

function confirmDeleteSAEmployee(id) {
    var emp = null;
    for (var i = 0; i < SA_DB.employees.length; i++) {
        if (SA_DB.employees[i].id === id) { emp = SA_DB.employees[i]; break; }
    }
    if (!emp) return;
    if (typeof showModal !== 'function') return;
    showModal(
        '<h3>Delete Employee</h3>'
        + '<p style="color:var(--main-text2);line-height:1.6">Delete <strong>' + esc(emp.name) + '</strong>?</p>'
        + '<div class="btns">'
        + '<button class="btn btn-ghost" onclick="hideModal()">Cancel</button> '
        + '<button class="btn btn-danger" onclick="doDeleteSAEmployee(' + id + ')">Delete</button>'
        + '</div>'
    );
}

async function doDeleteSAEmployee(id) {
    try {
        await api('/site-attendance/employees/' + id, { method: 'DELETE' });
        hideModal();
        await saLoadDB();
        renderSAEmployees();
    } catch (e) {
        alert('Failed: ' + e.message);
    }
}

function showBulkAssignSite() {
    var allowedIds = saMySiteIds();
    var emps = (SA_DB.employees || []).filter(function(e) { return e.status === 'active' && (!allowedIds.length || currentUser.role === 'admin' || saGetEmpSites(e.id).some(function(sid) { return allowedIds.indexOf(sid) !== -1; })); });
    var empsHtml = emps.map(function(e, i) {
        var searchText = (e.name + ' ' + (e.company || '') + ' ' + (e.nric || '') + ' ' + (e.worker_id || '')).toLowerCase();
        return '<label class="bulk-emp-row" data-search="' + esc(searchText) + '" style="display:flex;align-items:center;gap:6px;padding:4px 6px;cursor:pointer;font-size:.82rem">'
            + '<input type="checkbox" class="bulk-emp-cb" value="' + e.id + '">'
            + '<span style="font-family:var(--font-m);color:var(--main-text3);font-size:.72rem;min-width:18px">' + (i + 1) + '</span>'
            + '<div style="display:flex;flex-direction:column;line-height:1.3">'
            + '<span>' + esc(e.name) + '</span>'
            + '<span style="font-size:.72rem;color:var(--main-text3);font-family:var(--font-m)">' + esc(e.nric || '') + ' · ' + esc(e.company || '') + '</span>'
            + '</div>'
            + '</label>';
    }).join('');

    var sitesHtml = saAccessibleSites()
        .map(function(s, i) {
            var searchText = s.name.toLowerCase();
            return '<label class="bulk-site-row" data-search="' + esc(searchText) + '" style="display:flex;align-items:center;gap:6px;padding:4px 6px;cursor:pointer;font-size:.82rem">'
                + '<input type="checkbox" class="bulk-site-cb" value="' + s.id + '">'
                + '<span style="font-family:var(--font-m);color:var(--main-text3);font-size:.72rem;min-width:18px">' + (i + 1) + '</span>'
                + esc(s.name)
                + '</label>';
        }).join('');
    showModal(
        '<h3>Bulk Assign Site</h3>'
        + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">'
        // ── 左边：员工 ──
        + '<div>'
        + '<input type="text" class="input" placeholder="Search name, worker ID, company, NRIC..." oninput="bulkFilterRows(\'.bulk-emp-row\', this.value)" style="margin-bottom:8px;width:100%;padding:6px 10px;font-size:.82rem">'
        + '<label style="font-size:.82rem;font-weight:600;margin-bottom:8px;display:flex;align-items:center;gap:6px">'
        + '<input type="checkbox" onchange="document.querySelectorAll(\'.bulk-emp-cb\').forEach(function(c){c.checked=this.checked}.bind(this))"> Select All Employees</label>'
        + '<div style="max-height:250px;overflow-y:auto;border:1px solid var(--main-border);border-radius:8px;padding:8px">' + empsHtml + '</div>'
        + '</div>'
        // ── 右边：Site ──
        + '<div>'
        + '<input type="text" class="input" placeholder="Search site..." oninput="bulkFilterRows(\'.bulk-site-row\', this.value)" style="margin-bottom:8px;width:100%;padding:6px 10px;font-size:.82rem">'
        + '<label style="font-size:.82rem;font-weight:600;margin-bottom:8px;display:flex;align-items:center;gap:6px">'
        + '<input type="checkbox" onchange="document.querySelectorAll(\'.bulk-site-cb\').forEach(function(c){c.checked=this.checked}.bind(this))"> Select All Sites</label>'
        + '<div style="max-height:250px;overflow-y:auto;border:1px solid var(--main-border);border-radius:8px;padding:8px">' + sitesHtml + '</div>'
        + '</div>'
        + '</div>'
        + '<p class="auth-error" id="bulk-error"></p>'
        + '<div class="btns" style="margin-top:16px">'
        + '<button class="btn btn-ghost" onclick="hideModal()">Cancel</button> '
        + '<button class="btn btn-accent" onclick="doBulkAssignSite()">Assign</button>'
        + '</div>'
    );
}

function bulkFilterRows(selector, text) {
    var typed = text.trim().toLowerCase();
    document.querySelectorAll(selector).forEach(function(row) {
        var data = row.getAttribute('data-search') || '';
        row.style.display = (!typed || data.indexOf(typed) !== -1) ? 'flex' : 'none';
    });
}

async function doBulkAssignSite() {
    var errEl = document.getElementById('bulk-error');
    var empIds = [];
    document.querySelectorAll('.bulk-emp-cb:checked').forEach(function(c) {
        empIds.push(parseInt(c.value));
    });
    var siteIds = [];
    document.querySelectorAll('.bulk-site-cb:checked').forEach(function(c) {
        siteIds.push(parseInt(c.value));
    });

    if (!empIds.length) { errEl.textContent = 'Select at least one employee'; return; }
    if (!siteIds.length) { errEl.textContent = 'Select at least one site'; return; }

    try {
        for (var i = 0; i < empIds.length; i++) {
            await api('/site-attendance/employees/' + empIds[i] + '/sites', {
                method: 'PUT',
                body: { siteIds: siteIds }
            });
        }
        hideModal();
        await saLoadDB();
        renderSAEmployees();
        alert('Done! ' + empIds.length + ' employees assigned to ' + siteIds.length + ' sites.');
    } catch (e) {
        errEl.textContent = 'Failed: ' + e.message;
    }
}

function goSAEmpPage(page) {
    var totalPages = Math.ceil(saEmpFilteredData.length / saEmpPageSize) || 1;
    saEmpCurrentPage = Math.max(1, Math.min(page, totalPages));
    renderSAEmployees();
}

function changeSAEmpPageSize(size) {
    saEmpPageSize = parseInt(size);
    saEmpCurrentPage = 1;
    renderSAEmployees();
}


/* ==========================================================
   REPORT PAGE
   ========================================================== */

var saReportData = [];
var saReportTimer = null;
var _saReportFirstLoad = true;

// 加一个工具函数
function saLocalDate(d) {
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
}

// ← Pagination state — 每个 table 独立（和 Employee List 一样 pattern）
var saRptEmpPage = 1, saRptEmpSize = 10;
var saRptSitePage = 1, saRptSiteSize = 10;
var saRptDayPage = 1, saRptDaySize = 10;

// ← 被过滤后的数据（给 pagination 用）
var saRptEmpData = [], saRptSiteData = [], saRptDayData = [];

function renderSAReport() {
    var el = document.getElementById('sa-sa-report');
    if (!el) return;

    var isAdmin = currentUser && currentUser.role === 'admin';
    var mySiteName = isAdmin ? '' : saMySiteIds().map(saGetSiteName).join(', ');

    var now = new Date();
    var defaultFrom = saLocalDate(new Date(now.getFullYear(), now.getMonth(), 1));
    var defaultTo = saLocalDate(now);
    var currentMonth = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');

    // ← 动画 class 只在首次
    var animF = _saReportFirstLoad ? ' pt-anim-filter' : '';
    var animH = _saReportFirstLoad ? ' pt-anim-head' : '';
    var animT = _saReportFirstLoad ? ' pt-anim-table' : '';

    el.innerHTML = ''
        + '<div class="app-header' + animF + '">'
        + '<h2>Report</h2>'
        + '<div class="header-sub">'
        + (isAdmin ? 'Work hours and cost summary' : 'Work hours summary — ' + esc(mySiteName))
        + '</div>'
        + '</div>'
        + '<div class="app-body">'
        + '<div class="' + animH.trim() + '" style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:var(--radius);padding:16px 20px;margin-bottom:16px">'
        + '<h3 style="margin:0 0 14px;font-size:.9rem;font-family:var(--font-d)">Filter</h3>'
        + '<div class="sa-rec-filter-grid">'
        + '<div class="sa-rec-filter-item"><label>Filter By</label><select class="input" id="sa-rpt-mode" onchange="saRptToggleMode()">'
            + '<option value="month">Month</option>'
            + '<option value="range">Date Range</option>'
            + '</select></div>'
        + '<div class="sa-rec-filter-item" id="sa-rpt-month-wrap"><label>Month</label><input class="input" id="sa-rpt-month" type="month" value="' + currentMonth + '" onchange="saLoadReport()"></div>'
        + '<div class="sa-rec-filter-item sa-ios-date-field" id="sa-rpt-from-wrap" style="display:none"><label>From</label><input class="input" id="sa-rpt-from" type="date" value="' + defaultFrom + '" onchange="saLoadReport()"></div>'
        + '<div class="sa-rec-filter-item sa-ios-date-field" id="sa-rpt-to-wrap" style="display:none"><label>To</label><input class="input" id="sa-rpt-to" type="date" value="' + defaultTo + '" onchange="saLoadReport()"></div>'
        + '<div class="sa-rec-filter-item"><label>Site Project</label><select class="input" id="sa-rpt-site" onchange="saLoadReport()">'
            + '<option value="">All Sites</option>'
            + saGetSiteOptionsAll(0)
            + '</select></div>'
        + '<div class="sa-rec-filter-item sa-rec-filter-item--btns">'
        + '<button class="btn btn-ghost" onclick="saResetReportFilter()">Reset</button>'
        + '<button class="btn btn-blue" onclick="saExportReport()">Export</button>'
        + '</div>'
        + '</div>'
        + '</div>'
        + '<div id="sa-report-content" class="' + animT.trim() + '">'
        + '<div style="padding:30px;text-align:center;color:var(--main-text3)">Loading report…</div>'
        + '</div>'
        + '</div>';

    saLoadReport();

    setTimeout(function () {
        el.querySelectorAll('.pt-anim-filter, .pt-anim-head, .pt-anim-table').forEach(function (a) {
            a.classList.remove('pt-anim-filter', 'pt-anim-head', 'pt-anim-table');
        });
        _saReportFirstLoad = false;
    }, 550);
}

function saGetSiteOptionsAll(selectedId) {
    return saAccessibleSites()
        .map(function(s) {
            return '<option value="' + s.id + '"' + (s.id === selectedId ? ' selected' : '') + '>' + esc(s.name) + '</option>';
        }).join('');
}

function saResetReportFilter() {
    var now = new Date();
    var currentMonth = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
    document.getElementById('sa-rpt-mode').value = 'month';
    document.getElementById('sa-rpt-month').value = currentMonth;
    document.getElementById('sa-rpt-from').value = saLocalDate(new Date(now.getFullYear(), now.getMonth(), 1));
    document.getElementById('sa-rpt-to').value = saLocalDate(now);
    var siteEl = document.getElementById('sa-rpt-site');
    if (siteEl) siteEl.value = '';
    saRptToggleMode();
}

function saLoadReport() {
    var mode = document.getElementById('sa-rpt-mode') ? document.getElementById('sa-rpt-mode').value : 'month';
    var from = '', to = '';

    if (mode === 'month') {
        var monthVal = document.getElementById('sa-rpt-month') ? document.getElementById('sa-rpt-month').value : '';
        var range = saMonthToRange(monthVal);
        from = range.from;
        to = range.to;
    } else {
        from = document.getElementById('sa-rpt-from') ? document.getElementById('sa-rpt-from').value : '';
        to = document.getElementById('sa-rpt-to') ? document.getElementById('sa-rpt-to').value : '';
    }

    var siteEl = document.getElementById('sa-rpt-site');
    var siteId = siteEl ? siteEl.value : '';

    var params = [];
    if (from) params.push('from=' + from);
    if (to) params.push('to=' + to);
    if (siteId) params.push('siteId=' + siteId);
    var qs = params.length ? '?' + params.join('&') : '';

    clearTimeout(saReportTimer);
    saReportTimer = setTimeout(function () {
        api('/site-attendance/work-records' + qs).then(function (data) {
            saReportData = data || [];
            saRenderReport();
        }).catch(function (e) {
            var container = document.getElementById('sa-report-content');
            if (container) container.innerHTML = '<div style="color:var(--danger);padding:20px;text-align:center">Load failed: ' + esc(e.message) + '</div>';
        });
    }, 150);
}

function saRenderReport() {
    var container = document.getElementById('sa-report-content');
    if (!container) return;

    var isAdmin = currentUser && currentUser.role === 'admin';

    // ── Filter by site ──
    var records = saReportData;
    if (!isAdmin) records = records.filter(function (r) { return saIsMySite(r.siteId); });
    var siteEl = document.getElementById('sa-rpt-site');
    var selectedSite = siteEl ? parseInt(siteEl.value) || 0 : 0;
    if (selectedSite) records = records.filter(function (r) { return r.siteId === selectedSite; });

    // ← 去重：同 employee + date + rateType 只保留一条
    var seen = {};
    var uniqueRecords = [];
    records.forEach(function(r) {
        var key = r.employeeId + '_' + r.date + '_' + r.rateType;
        if (seen[key] !== undefined) {
            uniqueRecords[seen[key]] = r;  // ← 覆盖旧的
        } else {
            seen[key] = uniqueRecords.length;
            uniqueRecords.push(r);
        }
    });
    records = uniqueRecords;

    if (!records.length) {
        container.innerHTML = '<div style="text-align:center;color:var(--main-text3);padding:40px">No records found for the selected period</div>';
        return;
    }

    // ── Aggregate helpers ──
    function makeAgg() {
        var agg = {};
        SA_DB.rates.forEach(function (r) { agg[r.name] = 0; });
        agg._total = 0;
        agg._amount = 0;
        agg._cost = 0;
        agg._rate = 0;
        agg._count = 0;
        return agg;
    }

    function addRec(agg, r) {
        agg[r.rateType] = (agg[r.rateType] || 0) + (parseFloat(r.hours) || 0);
        agg._total += parseFloat(r.hours) || 0;
        agg._amount += (parseFloat(r.hours) || 0) * (parseFloat(r.multiplier) || 1);
        agg._cost += (parseFloat(r.hours) || 0) * (parseFloat(r.multiplier) || 1) * saGetEmpRate(r.employeeId);
    }

    // ═══ 1. Summary Cards ═══
    var summary = makeAgg();
    var empSet = {};
    records.forEach(function (r) {
        addRec(summary, r);
        empSet[r.employeeId] = true;
    });
    var empCount = Object.keys(empSet).length;
    var otHours = summary['ot'] || 0;
    var workDays = {};
    records.forEach(function (r) { workDays[r.date] = true; });
    var dayCount = Object.keys(workDays).length;

    var cardsHtml = '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:20px;width:100%">'
        + saReportCard('Total Hours', summary._total.toFixed(1) + 'h', '#3b82f6')
        + saReportCard('Total Amount', summary._amount.toFixed(2), '#10b981')
        + saReportCard('OT Hours', otHours.toFixed(1) + 'h', '#f59e0b')
        + saReportCard('Employees', String(empCount), '#8b5cf6')
        + saReportCard('Work Days', String(dayCount), '#ef4444')
        + '</div>';

    // ═══ 2. Charts ═══
    var barChart = saReportEmployeeBar(records);
    var donutChart = saReportDonut(records);
    var chartsHtml = '';
    if (barChart && donutChart) {
        chartsHtml = '<div style="display:flex;gap:20px;margin-bottom:20px;flex-wrap:wrap">'
            + '<div style="flex:1 1 300px;min-width:300px">' + donutChart + '</div>'
            + '<div style="flex:1 1 300px;min-width:300px">' + barChart + '</div>'
            + '</div>';
    } else {
        chartsHtml = donutChart + barChart;
    }

        // ═══ 3. By Employee (Payroll) ═══
    var empInfoMap = {};
    SA_DB.employees.forEach(function (e) {
        empInfoMap[e.id] = { workerId: e.worker_id || '', company: e.company || '' };
    });

    var empAggs = {};
    records.forEach(function (r) {
        var key = r.employeeId;
        if (!empAggs[key]) {
            empAggs[key] = makeAgg();
            empAggs[key]._name = r.employeeName;
            empAggs[key]._rate = saGetEmpRate(r.employeeId);
            empAggs[key]._workerId = (empInfoMap[r.employeeId] || {}).workerId || '';
            empAggs[key]._company = (empInfoMap[r.employeeId] || {}).company || '';
            empAggs[key]._days = {};
        }
        empAggs[key]._days[r.date] = true;
        addRec(empAggs[key], r);
    });

    var empRows = Object.keys(empAggs).map(function (k) {
        empAggs[k]._totalDays = Object.keys(empAggs[k]._days).length;
        return empAggs[k];
    }).sort(function (a, b) { return b._total - a._total; });

    var empTable = saReportTable('By Employee', [
        { key: '_workerId', label: 'Worker ID', align: 'left' },
        { key: '_name', label: 'Employee', align: 'left' },
        { key: '_company', label: 'Company', align: 'left' },
        { key: '_totalDays', label: 'Total Days', align: 'right' }
    ], empRows, true, function (agg) {
        return {
            _workerId: agg._workerId,
            _name: agg._name,
            _company: agg._company,
            _totalDays: agg._totalDays
        };
    }, 'emp');

    // ═══ 5. By Site (admin only) ═══
    var siteTable = '';
    if (isAdmin) {
        var siteAggs = {};
        records.forEach(function (r) {
            var key = r.siteId || 0;
            if (!siteAggs[key]) {
                siteAggs[key] = makeAgg();
                siteAggs[key]._name = saGetSiteName(key);
            }
            addRec(siteAggs[key], r);
        });

        var siteRows = Object.keys(siteAggs).map(function (k) { return siteAggs[k]; })
            .sort(function (a, b) { return b._total - a._total; });

        siteTable = saReportTable('By Site', [
            { key: '_name', label: 'Site Project', align: 'left' }
        ], siteRows, true, function (agg) {
            return { _name: agg._name };
        }, 'site');
    }

    // ═══ 6. Daily Summary ═══
    var dayAggs = {};
    records.forEach(function (r) {
        var key = r.date;
        if (!dayAggs[key]) {
            dayAggs[key] = makeAgg();
            dayAggs[key]._name = r.date;
        }
        addRec(dayAggs[key], r);
    });

    var dayRows = Object.keys(dayAggs).map(function (k) { return dayAggs[k]; })
        .sort(function (a, b) { return a._name.localeCompare(b._name); });

    var dayTable = saReportTable('Daily Summary', [
        { key: '_name', label: 'Date', align: 'left' }
    ], dayRows, true, function (agg) {
        return { _name: agg._name };
    }, 'day');

    // ═══ Assemble ═══
    container.innerHTML = cardsHtml + chartsHtml + empTable + siteTable + dayTable;

    // ← 首次才有动画，更新数据不播
    if (_saReportFirstLoad) {
        setTimeout(function () {
            container.querySelectorAll('.bar-grow').forEach(function (bar, i) {
                setTimeout(function () {
                    bar.style.height = bar.getAttribute('data-h') + '%';
                }, i * 30);
            });
        }, 300);
    } else {
        container.querySelectorAll('.bar-grow').forEach(function (bar) {
            bar.style.height = bar.getAttribute('data-h') + '%';
        });
        container.querySelectorAll('.stat-anim').forEach(function (el) {
            el.classList.remove('stat-anim');
            el.style.opacity = '1';
        });
        container.querySelectorAll('.crud-anim').forEach(function (el) {
            el.classList.remove('crud-anim');
        });
    }
}

function saReportCard(label, value, color, index) {
    return '<div class="stat-anim" style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:12px;padding:18px;text-align:center">'
        + '<div style="font-size:.72rem;color:var(--main-text3);margin-bottom:8px;text-transform:uppercase;letter-spacing:.05em;font-weight:600">' + esc(label) + '</div>'
        + '<div class="stat-value" style="font-size:1.5rem;font-weight:700;font-family:var(--font-m);color:' + color + '">' + esc(value) + '</div>'
        + '</div>';
}

/* ── Tooltip ── */
var _saTip = null;

function saShowTip(e, text) {
    if (!_saTip) {
        _saTip = document.createElement('div');
        _saTip.className = 'sa-chart-tip';
        document.body.appendChild(_saTip);
    }
    _saTip.textContent = text;
    _saTip.style.left = (e.clientX + 12) + 'px';
    _saTip.style.top = (e.clientY - 30) + 'px';
    _saTip.classList.add('show');
}

function saHideTip() {
    if (_saTip) _saTip.classList.remove('show');
}

function saMoveTip(e) {
    if (_saTip && _saTip.classList.contains('show')) {
        _saTip.style.left = (e.clientX + 12) + 'px';
        _saTip.style.top = (e.clientY - 30) + 'px';
    }
}

/* ═══ Employee Hours Bar (Horizontal) ═══ */
function saReportEmployeeBar(records) {
    var empAggs = {};
    records.forEach(function (r) {
        if (!empAggs[r.employeeId]) {
            empAggs[r.employeeId] = {};
            SA_DB.rates.forEach(function (rt) { empAggs[r.employeeId][rt.name] = 0; });
            empAggs[r.employeeId]._name = r.employeeName;
            empAggs[r.employeeId]._total = 0;
        }
        empAggs[r.employeeId][r.rateType] = (empAggs[r.employeeId][r.rateType] || 0) + (parseFloat(r.hours) || 0);
        empAggs[r.employeeId]._total += parseFloat(r.hours) || 0;
    });

    var emps = Object.keys(empAggs).map(function (k) { return empAggs[k]; })
        .sort(function (a, b) { return b._total - a._total; })
        .slice(0, 10);

    if (!emps.length) return '';

    var maxVal = 0;
    emps.forEach(function (e) { if (e._total > maxVal) maxVal = e._total; });
    if (maxVal === 0) maxVal = 1;

    var rows = emps.map(function (e, i) {
        var segments = SA_DB.rates.map(function (r) {
            var v = e[r.name] || 0;
            if (v <= 0) return '';
            var pct = (v / e._total) * 100;
            var c = SA_RATE_COLORS[r.name] || '#6b7280';
            var tipText = (SHORT[r.name] || r.label) + ': ' + v.toFixed(1) + 'h';
            return '<div style="width:' + pct + '%;height:100%;background:' + c + ';cursor:pointer" '
                + 'data-tip="' + esc(tipText) + '" '
                + 'onmouseover="this.style.opacity=.75;saShowTip(event,this.getAttribute(\'data-tip\'))" '
                + 'onmousemove="saMoveTip(event)" '
                + 'onmouseout="this.style.opacity=1;saHideTip()">'
                + '</div>';
        }).join('');

        var barPct = (e._total / maxVal) * 100;
        var name = e._name.length > 12 ? e._name.slice(0, 11) + '…' : e._name;

        return '<div class="stat-anim" style="display:flex;align-items:center;gap:10px;padding:4px 0;animation-delay:' + (0.1 + i * 0.06) + 's">'
            + '<div style="width:20px;font-size:.68rem;font-family:var(--font-m);color:var(--main-text3);text-align:right;flex-shrink:0">' + (i + 1) + '</div>'
            + '<div style="width:90px;font-size:.78rem;color:var(--main-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex-shrink:0" title="' + esc(e._name) + '">' + esc(name) + '</div>'
            + '<div style="flex:1;height:22px;background:var(--main-bg);border-radius:6px;overflow:hidden;position:relative">'
            + '<div style="display:flex;width:' + barPct + '%;height:100%;border-radius:6px;overflow:hidden;transition:width .6s cubic-bezier(.34,1.56,.64,1)">'
            + segments
            + '</div>'
            + '</div>'
            + '<div style="width:50px;text-align:right;font-family:var(--font-m);font-size:.78rem;font-weight:700;color:var(--main-text);flex-shrink:0">' + e._total.toFixed(1) + 'h</div>'
            + '</div>';
    }).join('');

    var legend = SA_DB.rates.map(function (r) {
        var c = SA_RATE_COLORS[r.name] || '#6b7280';
        return '<div style="display:flex;align-items:center;gap:5px">'
            + '<div style="width:12px;height:12px;border-radius:4px;background:' + c + '"></div>'
            + '<span style="font-size:.72rem;color:var(--main-text2);font-weight:500">' + esc(SHORT[r.name] || r.label) + '</span>'
            + '</div>';
    }).join('');

    return '<div class="crud-anim" style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:var(--radius);padding:20px;margin-bottom:0;height:320px;display:flex;flex-direction:column;overflow:hidden">'
        + '<h3 style="margin:0 0 16px;font-size:.95rem;font-family:var(--font-d);color:var(--main-text);flex-shrink:0">Top Employees</h3>'
        + '<div style="flex:1;overflow-y:auto;min-height:0;padding-right:4px">' + rows + '</div>'
        + '<div style="display:flex;gap:16px;margin-top:10px;flex-wrap:wrap;flex-shrink:0;justify-content:center">' + legend + '</div>'
        + '</div>';
}

/* ═══ Rate Distribution Donut ═══ */
function saReportDonut(records) {
    var totals = {};
    var grand = 0;
    SA_DB.rates.forEach(function (r) { totals[r.name] = 0; });

    records.forEach(function (r) {
        totals[r.rateType] = (totals[r.rateType] || 0) + (parseFloat(r.hours) || 0);
        grand += parseFloat(r.hours) || 0;
    });

    if (grand === 0) return '';

    var visible = SA_DB.rates.filter(function (r) { return (totals[r.name] || 0) > 0; });

    var cx = 70, cy = 70, r = 70, ri = 44;
    var circumference = 2 * Math.PI * ((r + ri) / 2);
    var strokeW = r - ri;
    var offset = 0;

    var svgPaths = visible.map(function (rate) {
        var v = totals[rate.name];
        var pct = (v / grand) * 100;
        var c = SA_RATE_COLORS[rate.name] || '#6b7280';
        var dashLen = (pct / 100) * circumference;
        var dashGap = circumference - dashLen;
        var tipText = (SHORT[rate.name] || rate.label) + ': ' + v.toFixed(1) + 'h (' + pct.toFixed(1) + '%)';

        var path = '<circle cx="' + cx + '" cy="' + cy + '" r="' + ((r + ri) / 2) + '" '
            + 'fill="none" stroke="' + c + '" stroke-width="' + strokeW + '" '
            + 'stroke-dasharray="' + dashLen + ' ' + dashGap + '" '
            + 'stroke-dashoffset="' + (-offset + (circumference / 4)) + '" '
            + 'stroke-linecap="butt" '
            + 'style="cursor:pointer;transition:stroke-width .15s,opacity .15s" '
            + 'data-tip="' + esc(tipText) + '" '
            + 'onmouseover="this.setAttribute(\'stroke-width\',\'' + (strokeW + 8) + '\');saShowTip(event,this.getAttribute(\'data-tip\'))" '
            + 'onmousemove="saMoveTip(event)" '
            + 'onmouseout="this.setAttribute(\'stroke-width\',\'' + strokeW + '\');saHideTip()"'
            + '/>';

        offset += dashLen;
        return path;
    }).join('');

    var legendRows = SA_DB.rates.map(function (r, i) {
        var v = totals[r.name] || 0;
        var pct = grand > 0 ? ((v / grand) * 100).toFixed(1) : '0.0';
        var c = SA_RATE_COLORS[r.name] || '#6b7280';
        return '<div class="stat-anim" style="display:flex;align-items:center;gap:10px;padding:6px 0;animation-delay:' + (0.3 + i * 0.08) + 's">'
            + '<div style="width:14px;height:14px;border-radius:4px;background:' + c + ';flex-shrink:0"></div>'
            + '<div style="flex:1;font-size:.82rem;color:var(--main-text)">' + esc(SHORT[r.name] || r.label) + '</div>'
            + '<div class="stat-value" style="font-family:var(--font-m);font-size:.82rem;font-weight:700;color:' + c + '">' + v.toFixed(1) + 'h</div>'
            + '<div style="font-family:var(--font-m);font-size:.75rem;color:var(--main-text3);width:45px;text-align:right">' + pct + '%</div>'
            + '</div>';
    }).join('');

    return '<div class="crud-anim" style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:var(--radius);padding:20px;margin-bottom:0;height:320px;display:flex;flex-direction:column;overflow:hidden">'
        + '<h3 style="margin:0 0 16px;font-size:.95rem;font-family:var(--font-d);color:var(--main-text);flex-shrink:0">Rate Distribution</h3>'
        + '<div style="flex:1;display:flex;gap:20px;align-items:center;justify-content:center;flex-wrap:wrap;overflow:hidden">'
        + '<div style="position:relative;width:140px;height:140px;flex-shrink:0;'
        + (_saReportFirstLoad ? 'animation:donutSpinIn .8s cubic-bezier(.34,1.56,.64,1) .2s both;' : '')
        + '">'
        + '<svg width="140" height="140" viewBox="0 0 140 140">' + svgPaths + '</svg>'
        + '<div style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none">'
        + '<div style="font-size:.62rem;color:var(--main-text3)">Total</div>'
        + '<div class="stat-value" style="font-size:1rem;font-weight:700;font-family:var(--font-m);color:var(--main-text)">' + grand.toFixed(1) + 'h</div>'
        + '</div>'
        + '</div>'
        + '<div style="flex:1;min-width:160px;max-width:220px">' + legendRows + '</div>'
        + '</div>'
        + '</div>';
}

/* ═══ Report Table with Pagination ═══ */
function saReportTable(title, extraCols, data, showTotal, transform, tableKey) {
    // Rate headers
    var rateHeaders = SA_DB.rates.map(function (r) {
        var c = SA_RATE_COLORS[r.name] || '#6b7280';
        return '<th style="text-align:right;background:' + c + '15">'
            + esc(SHORT[r.name] || r.label) + '</th>';
    }).join('');

    // Extra headers
    var extraHeaders = extraCols.map(function (c) {
        return '<th style="text-align:' + (c.align || 'left') + '">' + esc(c.label) + '</th>';
    }).join('');

    // ── Get pagination state by tableKey ──
    var curPage, curSize, goFn, chgFn;
    switch (tableKey) {
        case 'emp':
            saRptEmpData = data;
            curPage = saRptEmpPage; curSize = saRptEmpSize;
            goFn = 'goSAReportEmpPage'; chgFn = 'changeSAReportEmpPageSize';
            break;
        case 'site':
            saRptSiteData = data;
            curPage = saRptSitePage; curSize = saRptSiteSize;
            goFn = 'goSAReportSitePage'; chgFn = 'changeSAReportSitePageSize';
            break;
        case 'day':
            saRptDayData = data;
            curPage = saRptDayPage; curSize = saRptDaySize;
            goFn = 'goSAReportDayPage'; chgFn = 'changeSAReportDayPageSize';
            break;
        default:
            curPage = 1; curSize = 10;
            goFn = 'goSAReportDayPage'; chgFn = 'changeSAReportDayPageSize';
    }

    var totalPages = Math.ceil(data.length / curSize) || 1;
    if (curPage > totalPages) curPage = totalPages;
    if (curPage < 1) curPage = 1;

    // Write back
    switch (tableKey) {
        case 'emp': saRptEmpPage = curPage; break;
        case 'site': saRptSitePage = curPage; break;
        case 'day': saRptDayPage = curPage; break;
    }

    var start = (curPage - 1) * curSize;
    var pageData = data.slice(start, start + curSize);

    // Grand totals for ALL data (not just current page)
    var grand = SA_DB.rates.map(function (r) { return 0; });
    var grandTotal = 0, grandAmount = 0, grandCost = 0;
    data.forEach(function (agg) {
        grandTotal += agg._total;
        grandAmount += agg._amount;
        grandCost += agg._cost || 0;
        SA_DB.rates.forEach(function (r, ri) {
            grand[ri] += agg[r.name] || 0;
        });
    });

    // ── Rows ──
    var rows = pageData.map(function (agg, i) {
        var extra = transform ? transform(agg) : {};
        var extraCells = extraCols.map(function (c) {
            return '<td style="text-align:' + (c.align || 'left') + '">' + esc(extra[c.key] || '—') + '</td>';
        }).join('');

        var rateCells = SA_DB.rates.map(function (r) {
            var c = SA_RATE_COLORS[r.name] || '#6b7280';
            var v = agg[r.name] || 0;
            return '<td style="text-align:right;font-family:var(--font-m);color:' + (v > 0 ? c : 'var(--main-text3)') + '">' + (v > 0 ? v.toFixed(1) : '—') + '</td>';
        }).join('');

        return '<tr>'
            + '<td style="font-family:var(--font-m);color:var(--main-text3)">' + (start + i + 1) + '</td>'
            + extraCells
            + rateCells
            + '<td style="text-align:right;font-family:var(--font-m);font-weight:700">' + agg._total.toFixed(1) + '</td>'
            + '<td style="text-align:right;font-family:var(--font-m);font-weight:700">' + agg._amount.toFixed(2) + '</td>'
            + '<td style="text-align:right;font-family:var(--font-m)">' + (agg._rate ? agg._rate.toFixed(2) : '\u2014') + '</td>'
            + '<td style="text-align:right;font-family:var(--font-m);font-weight:700">' + (agg._cost || 0).toFixed(2) + '</td>'
            + '</tr>';
    }).join('');

    // ── Total row ──
    var totalRow = '';
    if (showTotal && data.length) {
        var rateTotals = SA_DB.rates.map(function (r, ri) {
            var c = SA_RATE_COLORS[r.name] || '#6b7280';
            return '<td style="text-align:right;font-family:var(--font-m);font-weight:700;color:' + c + '">' + grand[ri].toFixed(1) + '</td>';
        }).join('');
        totalRow = '<tfoot><tr style="border-top:2px solid var(--main-border);font-weight:700">'
            + '<td colspan="' + (1 + extraCols.length) + '" style="padding:8px;text-align:right;font-size:.85rem">Total &rarr;</td>'
            + rateTotals
            + '<td style="text-align:right;font-family:var(--font-m);font-weight:700">' + grandTotal.toFixed(1) + '</td>'
            + '<td style="text-align:right;font-family:var(--font-m);font-weight:700">' + grandAmount.toFixed(2) + '</td>'
            + '<td style="text-align:right;font-family:var(--font-m)">\u2014</td>'
            + '<td style="text-align:right;font-family:var(--font-m);font-weight:700">' + grandCost.toFixed(2) + '</td>'
            + '</tr></tfoot>';
    }

    // ── Pagination — 和 Employee List 一样用 buildPagination ──
    var pagHtml = '';
    if (typeof buildPagination === 'function' && data.length > 0) {
        pagHtml = buildPagination(data.length, curPage, curSize,
            goFn, chgFn, { label: 'entries', sizes: [5, 10, 25, 50] });
    }

    return '<div class="crud-anim" style="background:var(--main-surface);border:1px solid var(--main-border);border-radius:var(--radius);padding:20px;margin-bottom:20px">'
        + '<h3 style="margin:0 0 14px;font-size:.95rem;font-family:var(--font-d)">' + esc(title) + '</h3>'
        + '<div class="table-wrap"><table><thead><tr>'
        + '<th style="width:45px">No</th>'
        + extraHeaders
        + rateHeaders
        + '<th style="text-align:right">Total Hrs</th><th style="text-align:right">Amount</th><th style="text-align:right">Rate</th><th style="text-align:right">Total Cost</th>'
        + '</tr></thead>'
        + totalRow
        + '<tbody>' + rows + '</tbody></table></div>'
        + pagHtml
        + '</div>';
}

/* ═══ Pagination Handlers — 每个 table 独立（和 Employee List 一样 pattern） ═══ */

function goSAReportEmpPage(page) {
    var totalPages = Math.ceil(saRptEmpData.length / saRptEmpSize) || 1;
    saRptEmpPage = Math.max(1, Math.min(page, totalPages));
    saRenderReport();
}
function changeSAReportEmpPageSize(size) {
    saRptEmpSize = parseInt(size);
    saRptEmpPage = 1;
    saRenderReport();
}

function goSAReportSitePage(page) {
    var totalPages = Math.ceil(saRptSiteData.length / saRptSiteSize) || 1;
    saRptSitePage = Math.max(1, Math.min(page, totalPages));
    saRenderReport();
}
function changeSAReportSitePageSize(size) {
    saRptSiteSize = parseInt(size);
    saRptSitePage = 1;
    saRenderReport();
}

function goSAReportDayPage(page) {
    var totalPages = Math.ceil(saRptDayData.length / saRptDaySize) || 1;
    saRptDayPage = Math.max(1, Math.min(page, totalPages));
    saRenderReport();
}
function changeSAReportDayPageSize(size) {
    saRptDaySize = parseInt(size);
    saRptDayPage = 1;
    saRenderReport();
}

/* ═══ Export Excel ═══ */
function saExportReport() {
    if (!saReportData || !saReportData.length) { alert('No data to export'); return; }
    if (typeof XLSX === 'undefined') { alert('Excel library not loaded'); return; }

    var isAdmin = currentUser && currentUser.role === 'admin';
    var records = saReportData;
    if (!isAdmin) {
        var mySiteIds = saMySiteIds();
        records = records.filter(function (r) { return mySiteIds.indexOf(r.siteId) !== -1; });
    }

    // ← 读取筛选条件
    var rptMode = document.getElementById('sa-rpt-mode') ? document.getElementById('sa-rpt-mode').value : 'month';
    var fromVal = '', toVal = '', monthLabel = '';
    if (rptMode === 'month') {
        var monthVal = document.getElementById('sa-rpt-month') ? document.getElementById('sa-rpt-month').value : '';
        var range = saMonthToRange(monthVal);
        fromVal = range.from;
        toVal = range.to;
        if (monthVal) {
            var mp = monthVal.split('-');
            var monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
            monthLabel = monthNames[parseInt(mp[1], 10) - 1] + ' ' + mp[0];
        }
    } else {
        fromVal = document.getElementById('sa-rpt-from') ? document.getElementById('sa-rpt-from').value : '';
        toVal = document.getElementById('sa-rpt-to') ? document.getElementById('sa-rpt-to').value : '';
    }
    var reportSiteEl = document.getElementById('sa-rpt-site');
    var reportSiteId = reportSiteEl ? parseInt(reportSiteEl.value) || 0 : 0;
    if (reportSiteId) records = records.filter(function (r) { return r.siteId === reportSiteId; });
    var siteLabel = reportSiteId ? saGetSiteName(reportSiteId) : 'All Sites';

    // ← 通用：把 json rows 转成带标题的 aoa sheet
    function buildSheet(sheetData, title) {
        var headers = sheetData.length ? Object.keys(sheetData[0]) : [];
        var dateInfo = rptMode === 'month'
            ? ['Month', monthLabel || fromVal + ' ~ ' + toVal, '', '', '', 'Site', siteLabel]
            : ['From', fromVal, 'To', toVal, '', 'Site', siteLabel];

        var aoa = [
            dateInfo,
            [],
            headers
        ];
        sheetData.forEach(function (row) {
            aoa.push(headers.map(function (h) { return row[h]; }));
        });
        var ws = XLSX.utils.aoa_to_sheet(aoa);

        // ← 标题行样式
        for (var c = 0; c < 7; c++) {
            var ref = XLSX.utils.encode_cell({ r: 0, c: c });
            if (ws[ref]) ws[ref].s = { font: { bold: true, sz: 11 } };
        }

        // ← Header 行样式（row 2 = index 2）
        for (var c = 0; c < headers.length; c++) {
            var ref = XLSX.utils.encode_cell({ r: 2, c: c });
            if (ws[ref]) {
                ws[ref].s = {
                    font: { bold: true, color: { rgb: 'FFFFFF' } },
                    fill: { fgColor: { rgb: '374151' } },
                    alignment: { horizontal: 'center', vertical: 'center' },
                    border: {
                        top: { style: 'thin', color: { rgb: '111827' } },
                        bottom: { style: 'thin', color: { rgb: '111827' } },
                        left: { style: 'thin', color: { rgb: '111827' } },
                        right: { style: 'thin', color: { rgb: '111827' } }
                    }
                };
            }
        }

        ws['!cols'] = headers.map(function (h) {
            if (h === 'Worker ID') return { wch: 14 };
            if (h === 'Employee') return { wch: 22 };
            if (h === 'Company') return { wch: 16 };
            if (h === 'Total Cost') return { wch: 13 };
            if (h === 'Total Amount') return { wch: 13 };
            if (h === 'Total Hours') return { wch: 11 };
            return { wch: 12 };
        });
        ws['!rows'] = [{ hpt: 20 }, { hpt: 6 }, { hpt: 18 }];
        return ws;
    }

    // ── Sheet 1: Payroll by Employee ──
    var empInfoMap = {};
    SA_DB.employees.forEach(function (e) {
        empInfoMap[e.id] = { workerId: e.worker_id || '', company: e.company || '' };
    });

    var empAggs = {};
    records.forEach(function (r) {
        var key = r.employeeId;
        if (!empAggs[key]) {
            empAggs[key] = {};
            SA_DB.rates.forEach(function (rt) { empAggs[key][rt.name] = 0; });
            empAggs[key]._name = r.employeeName;
            empAggs[key]._workerId = (empInfoMap[r.employeeId] || {}).workerId || '';
            empAggs[key]._company = (empInfoMap[r.employeeId] || {}).company || '';
            empAggs[key]._rate = saGetEmpRate(r.employeeId);
            empAggs[key]._total = 0;
            empAggs[key]._amount = 0;
            empAggs[key]._cost = 0;
            empAggs[key]._days = {};
        }
        empAggs[key][r.rateType] += parseFloat(r.hours) || 0;
        empAggs[key]._total += parseFloat(r.hours) || 0;
        empAggs[key]._amount += (parseFloat(r.hours) || 0) * (parseFloat(r.multiplier) || 1);
        empAggs[key]._cost += (parseFloat(r.hours) || 0) * (parseFloat(r.multiplier) || 1) * saGetEmpRate(r.employeeId);
        empAggs[key]._days[r.date] = true;
    });

    var empSheetData = Object.keys(empAggs).map(function (k) {
        var a = empAggs[k];
        var row = {
            'Worker ID': a._workerId,
            'Employee': a._name,
            'Company': a._company,
            'Total Days': Object.keys(a._days).length
        };
        SA_DB.rates.forEach(function (r) {
            row[SHORT[r.name] || r.label] = a[r.name] || 0;
        });
        row['Total Hours'] = a._total.toFixed(1);
        row['Total Amount'] = a._amount.toFixed(2);
        row['Rate'] = a._rate ? a._rate.toFixed(2) : '';
        row['Total Cost'] = (a._cost || 0).toFixed(2);
        return row;
    });

    // ── Sheet 2: By Site (admin only) ──
    var siteSheetData = [];
    if (isAdmin) {
        var siteAggs = {};
        records.forEach(function (r) {
            var key = r.siteId || 0;
            if (!siteAggs[key]) {
                siteAggs[key] = {};
                SA_DB.rates.forEach(function (rt) { siteAggs[key][rt.name] = 0; });
                siteAggs[key]._name = saGetSiteName(key);
                siteAggs[key]._total = 0;
                siteAggs[key]._amount = 0;
                siteAggs[key]._cost = 0;
            }
            siteAggs[key][r.rateType] += parseFloat(r.hours) || 0;
            siteAggs[key]._total += parseFloat(r.hours) || 0;
            siteAggs[key]._amount += (parseFloat(r.hours) || 0) * (parseFloat(r.multiplier) || 1);
            siteAggs[key]._cost += (parseFloat(r.hours) || 0) * (parseFloat(r.multiplier) || 1) * saGetEmpRate(r.employeeId);
        });

        siteSheetData = Object.keys(siteAggs).map(function (k) {
            var a = siteAggs[k];
            var row = { 'Site Project': a._name };
            SA_DB.rates.forEach(function (r) {
                row[SHORT[r.name] || r.label] = a[r.name] || 0;
            });
            row['Total Hours'] = a._total.toFixed(1);
            row['Total Amount'] = a._amount.toFixed(2);
            row['Total Cost'] = (a._cost || 0).toFixed(2);
            return row;
        });
    }

    // ── Sheet 3: Daily Summary ──
    var dayAggs = {};
    records.forEach(function (r) {
        var key = r.date;
        if (!dayAggs[key]) {
            dayAggs[key] = {};
            SA_DB.rates.forEach(function (rt) { dayAggs[key][rt.name] = 0; });
            dayAggs[key]._total = 0;
            dayAggs[key]._amount = 0;
            dayAggs[key]._cost = 0;
        }
        dayAggs[key][r.rateType] += parseFloat(r.hours) || 0;
        dayAggs[key]._total += parseFloat(r.hours) || 0;
        dayAggs[key]._amount += (parseFloat(r.hours) || 0) * (parseFloat(r.multiplier) || 1);
        dayAggs[key]._cost += (parseFloat(r.hours) || 0) * (parseFloat(r.multiplier) || 1) * saGetEmpRate(r.employeeId);
    });

    var daySheetData = Object.keys(dayAggs).sort().map(function (k) {
        var a = dayAggs[k];
        var row = { 'Date': k };
        SA_DB.rates.forEach(function (r) {
            row[SHORT[r.name] || r.label] = a[r.name] || 0;
        });
        row['Total Hours'] = a._total.toFixed(1);
        row['Total Amount'] = a._amount.toFixed(2);
        row['Total Cost'] = (a._cost || 0).toFixed(2);
        return row;
    });

    // ── Build Excel ──
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, buildSheet(empSheetData), 'Payroll by Employee');
    if (isAdmin && siteSheetData.length) {
        XLSX.utils.book_append_sheet(wb, buildSheet(siteSheetData), 'By Site');
    }
    XLSX.utils.book_append_sheet(wb, buildSheet(daySheetData), 'Daily Summary');
    XLSX.writeFile(wb, 'sa_report_' + saLocalDate(new Date()) + '.xlsx');
}