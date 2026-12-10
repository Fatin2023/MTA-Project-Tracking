/* ==========================================================
   SECTION 4: AUTHENTICATION
   ========================================================== */

let currentUser = null;
let clockInterval = null;

/* ===== 权限表 ===== */
const ROLE_PERMISSIONS = {
    admin:    ['admin', 'manager', 'all'],
    manager:  ['manager', 'all'],
    employee: ['all'],
    viewer:   ['all'],
    site_admin: ['all']
};

const getCurrentRole = () => currentUser ? currentUser.role : 'viewer';

/* ===== 应用权限到 nav ===== */
const applyNavPermissions = () => {
    const role = getCurrentRole();
    const allowed = ROLE_PERMISSIONS[role] || ['all'];

    // ← admin only display Module Switcher
    document.querySelectorAll('.mod-switcher, .mod-title').forEach(el => {
        if (role === 'admin') {
            el.classList.add('show');
        } else {
            el.classList.remove('show');
        }
    });

    document.querySelectorAll('.sidebar-nav').forEach(nav => {
        nav.querySelectorAll('.nav-group').forEach(group => {
            let hasVisible = false;

            group.querySelectorAll('.nav-item').forEach(item => {
                const permAttr = item.dataset.permission;

                if (!permAttr) {
                    item.style.display = '';
                    hasVisible = true;
                    return;
                }

                const perms = permAttr.split(',').map(p => p.trim());
                const canSee = perms.some(p => allowed.includes(p));

                if (canSee) {
                    item.style.display = '';
                    hasVisible = true;
                } else {
                    item.style.display = 'none';
                }
            });

            const section = group.previousElementSibling;
            if (section && section.classList.contains('nav-section')) {
                if (hasVisible) {
                    section.style.display = '';
                    group.style.display = '';
                } else {
                    section.style.display = 'none';
                    group.style.display = 'none';
                }
            }
        });
    });

    // ★ employee: Report 只有 Department PIC 能看
    var reportNav = document.getElementById('emp-nav-report');
    if (reportNav) {
        reportNav.style.display = isDeptPIC() ? '' : 'none';
    }
};

const _setRoleLabel = (layoutId, label) => {
    const el = document.querySelector(`#${layoutId} .sidebar-user .user-role`);
    if (el) el.textContent = label;
};

function handleLogin(e) {
    e.preventDefault();
    const u = document.getElementById('login-user').value.trim();
    const pass = document.getElementById('login-pass').value;
    const err = document.getElementById('login-error');
    if (!u || !pass) { err.textContent = 'Please enter username and password'; return; }

    (async () => {
        try {
            currentUser = await api('/login', { method: 'POST', body: { username: u, password: pass } });
            err.textContent = '';
            localStorage.setItem('multitrade_session', JSON.stringify(currentUser));

            console.log('Login OK, role:', currentUser.role, 'module:', selectedModule);

            if (window.clearSessionExpiredTimer) window.clearSessionExpiredTimer();
            if (window.clearSessionOverlayHandler) window.clearSessionOverlayHandler();
            if (window.restartAutoLogout) window.restartAutoLogout();

            const isViewer = currentUser.role === 'viewer';
            const isSiteAdmin = currentUser.role === 'site_admin' || currentUser.role === 'admin';

            // ── SITE ATTENDANCE ──
            if (selectedModule === 'site') {
                if (!isSiteAdmin) {
                    err.textContent = 'Site Attendance access denied';
                    currentUser = null;
                    localStorage.removeItem('multitrade_session');
                    return;
                }
                console.log('Entering SA layout...');
                localStorage.setItem('multitrade_module', 'site');
                document.querySelectorAll('.auth-page,.app-layout').forEach(el => el.classList.remove('active'));
                var saLayout = document.getElementById('sa-layout');
                console.log('SA layout found:', !!saLayout);
                if (saLayout) saLayout.classList.add('active');
                var saAvatar = document.getElementById('sa-avatar');
                var saUserName = document.getElementById('sa-user-name');
                if (saAvatar) saAvatar.textContent = currentUser.username.charAt(0).toUpperCase();
                if (saUserName) saUserName.textContent = currentUser.username;
                _setRoleLabel('sa-layout', currentUser.role === 'admin' ? 'Administrator' : 'Site Admin');
                await saLoadDB();
                saNav('sa-print');
                applyNavPermissions();
                return;
            }

            // ── SITE ADMIN BLOCKED FROM PT/PANEL ──
            if (currentUser.role === 'site_admin') {
                err.textContent = 'Please use Site Attendance';
                currentUser = null;
                localStorage.removeItem('multitrade_session');
                return;
            }

            // ── PANEL TRACKING ──
            if (selectedModule === 'panel') {
                if (currentUser.role !== 'admin' && !isViewer) {
                    err.textContent = 'Panel Tracking is for admin only';
                    currentUser = null;
                    localStorage.removeItem('multitrade_session');
                    return;
                }
                localStorage.setItem('multitrade_module', 'panel');
                document.querySelectorAll('.auth-page,.app-layout').forEach(el => el.classList.remove('active'));
                document.getElementById('panel-layout').classList.add('active');
                document.getElementById('pt-avatar').textContent = currentUser.username.charAt(0).toUpperCase();
                document.getElementById('pt-user-name').textContent = currentUser.username;
                _setRoleLabel('panel-layout', isViewer ? 'Viewer' : 'Administrator');
                await ptLoadDB();
                ptNav('pt-dashboard');
                applyNavPermissions();
            } else {
                // ── PROJECT TRACKING ──
                localStorage.setItem('multitrade_module', 'attendance');
                await loadDB();
                document.querySelectorAll('.auth-page,.app-layout').forEach(el => el.classList.remove('active'));

                if (currentUser.role === 'admin' || isViewer) {
                    document.getElementById('admin-layout').classList.add('active');
                    _setRoleLabel('admin-layout', isViewer ? 'Viewer' : 'Administrator');
                    adminNav('dashboard');
                    updateAvatars();
                } else {
                    document.getElementById('employee-layout').classList.add('active');
                    _noticesDismissed = false;
                    empNav('attendance');
                    renderNoticeBanners();
                }
                applyNavPermissions();
                updateAvatars();
                updateFileBadge();
            }
        } catch (ex) {
            console.error('Login error:', ex);
            err.textContent = ex.message;
        }
    })();
}

function handleRegister(e) {
    e.preventDefault();
    const name = document.getElementById('reg-name').value.trim();
    const username = document.getElementById('reg-user').value.trim();
    const pass = document.getElementById('reg-pass').value;
    const pass2 = document.getElementById('reg-pass2').value;
    const errEl = document.getElementById('reg-error');
    const sucEl = document.getElementById('reg-success');
    errEl.textContent = '';
    sucEl.textContent = '';

    if (!name) { errEl.textContent = 'Please enter your name'; return; }
    if (!username) { errEl.textContent = 'Please enter a username'; return; }
    if (username.length < 2) { errEl.textContent = 'Username min 2 characters'; return; }
    if (pass.length < 6) { errEl.textContent = 'Password min 6 characters'; return; }
    if (pass !== pass2) { errEl.textContent = 'Passwords do not match'; return; }

    (async () => {
        try {
            await api('/register', { method: 'POST', body: { username, password: pass, name } });
            const loginResult = await api('/login', { method: 'POST', body: { username, password: pass } });
            localStorage.setItem('multitrade_session', JSON.stringify(loginResult));
            sucEl.textContent = 'Registration successful! Redirecting\u2026';
            errEl.textContent = '';
            ['reg-name', 'reg-user', 'reg-pass', 'reg-pass2'].forEach(id => { document.getElementById(id).value = ''; });
            setTimeout(() => showPage('login-page'), 1200);
        } catch (ex) { errEl.textContent = ex.message; }
    })();
}

function confirmLogout() {
    showModal(`<h3>Sign Out</h3>
        <p style="color:var(--main-text2);line-height:1.6">Are you sure you want to sign out?</p>
        <div class="btns"><button class="btn btn-ghost" onclick="hideModal()">Cancel</button><button class="btn btn-danger" onclick="doLogout()">Sign Out</button></div>`);
}

function doLogout() {
    ['multitrade_session', 'multitrade_admin_page', 'multitrade_emp_page', 'multitrade_pt_page', 'multitrade_module', 'multitrade_sa_page']
        .forEach(k => localStorage.removeItem(k));
    currentUser = null;
    document.querySelectorAll('.auth-page,.app-layout').forEach(p => p.classList.remove('active'));
    document.getElementById('login-page').classList.add('active');
    selectedModule = 'attendance';

    // 重置 login tab
    document.querySelectorAll('.login-tab').forEach(t => t.classList.remove('active'));
    var firstTab = document.querySelector('.login-tab');
    if (firstTab) firstTab.classList.add('active');
    var subtitle = document.getElementById('login-subtitle');
    if (subtitle) subtitle.textContent = 'Project Tracking Management';

    window.location.href = window.location.pathname;
    hideModal();
}

/* ===== Module switch（no need login again） ===== */
function switchModule(module) {
    if (!currentUser) return;
    if (currentUser.role !== 'admin') return;

    localStorage.setItem('multitrade_module', module);
    document.querySelectorAll('.auth-page,.app-layout').forEach(function(el) { el.classList.remove('active'); });

    // ← 失败时的 fallback
    function showError(msg) {
        alert(msg);
        // 回到 Project Tracking
        localStorage.setItem('multitrade_module', 'attendance');
        document.querySelectorAll('.auth-page,.app-layout').forEach(function(el) { el.classList.remove('active'); });
        document.getElementById('admin-layout').classList.add('active');
    }

    if (module === 'site') {
        document.getElementById('sa-layout').classList.add('active');
        saLoadDB().then(function() {
            saNav('sa-print');
        }).catch(function(e) {
            showError('Site Attendance load failed: ' + (e.message || e));
        });
    } else if (module === 'panel') {
        document.getElementById('panel-layout').classList.add('active');
        ptLoadDB().then(function() {
            ptNav('pt-dashboard');
        }).catch(function(e) {
            showError('Panel Tracking load failed: ' + (e.message || e));
        });
    } else {
        document.getElementById('admin-layout').classList.add('active');
        loadDB().then(function() {
            adminNav('dashboard');
        }).catch(function(e) {
            document.getElementById('admin-layout').querySelector('.app-main').innerHTML =
                '<div style="padding:40px;text-align:center;color:var(--danger)">Load failed: ' + esc(e.message || e) + '</div>';
        });
    }
    applyNavPermissions();
    updateAvatars();
    closeMobileMenu();
}