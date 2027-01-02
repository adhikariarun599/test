/**
 * ePalika.com - बाणगंगा नगरपालिका, कपिलवस्तु
 * आन्तरिक नियन्त्रण प्रणाली (Official UI Controller)
 * Full Super Admin Exclusive Role Assignment, Password Management & System Operations
 *
 * CANDIDATE (server-backed): all business data is read from / written to the Cloudflare Worker
 * API. UI, layout and Nepali text are preserved. Every dynamic value is HTML-escaped (esc()).
 */

document.addEventListener('DOMContentLoaded', function() {
    let activeTab = 'employees';
    let currentUser = null;
    let filterState = {};
    let selectedEmployeeId = null;
    let selectedEmployeeVersion = null;   // C-08: updated_at of the record shown in the form
    let performPortalLogin = null;
    let isApiAuthenticated = false;
    let pageToken = null;          // the login token this page was drawn with

    function getCurrentUserSafe() {
        // Never create a local/demo user when no server session exists.
        return isApiAuthenticated ? currentUser : null;
    }

    // -------------------------------------------------------------------------
    // Security helpers (candidate): every value that came from the server, a file
    // or a user must pass through esc() before it is placed into innerHTML.
    // -------------------------------------------------------------------------
    function esc(value) {
        if (value === null || value === undefined) return '';
        return String(value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/`/g, '&#96;');
    }

    const ROLE_DISPLAY = {
        super_admin: 'Super Admin', admin: 'Admin', ward_user: 'Ward User',
        employee: 'Employee', institution_user: 'Institution User'
    };
    const ROLE_CODE_FROM_DISPLAY = {
        'Super Admin': 'super_admin', 'Admin': 'admin', 'Ward User': 'ward_user',
        'Employee': 'employee', 'Institution User': 'institution_user'
    };

    /** UI convenience only – the Worker enforces every permission again. */
    function can(permission) {
        const u = getCurrentUserSafe();
        return !!(u && Array.isArray(u.permissions) && u.permissions.includes(permission));
    }

    /** V-5: adds a name to a list. A name that is there but inactive is switched on again only after a separate yes. Returns the message, or '' when nothing was done. */
    async function addMasterName(type, name, added) {
        try { await ePalikaDB.addMasterItem(type, name); return added; }
        catch (err) {
            if (!(err.status === 409 && err.code === 'MASTER_INACTIVE' && err.data.existing_id && can('masters.write') && can('masters.delete'))) throw err;
            if (!confirm(`${err.message}\n\n'${err.data.existing_name}' लाई पुनः सक्रिय गर्ने?`)) return '';
            await ePalikaDB.reactivateMasterItem(type, err.data.existing_id);
            return `'${err.data.existing_name}' पुनः सक्रिय गरियो।`;
        }
    }

    function setBusy(button, busy, busyHtml) {
        if (!button) return;
        if (busy) {
            if (!button.dataset.idleHtml) button.dataset.idleHtml = button.innerHTML;
            button.disabled = true;
            button.innerHTML = busyHtml || '<i class="fa-solid fa-spinner fa-spin me-1"></i> कृपया पर्खनुहोस्...';
        } else {
            button.disabled = false;
            if (button.dataset.idleHtml) { button.innerHTML = button.dataset.idleHtml; delete button.dataset.idleHtml; }
        }
    }

    // PROPOSAL: only fields the user really changed are sent. The value shown when the form opens is remembered on the element.
    function rememberLoaded(root) { if (root) root.querySelectorAll('input, select, textarea').forEach(el => { el.dataset.loaded = el.value; }); }
    function untouched(el) { return !!el && el.dataset.loaded !== undefined && el.value === el.dataset.loaded; }
    /** Keeps a stored word visible that is not in the fixed list (e.g. gender "M"); without it the form would show "--". */
    function missingWord(value, list) { return value && !list.includes(value) ? `<option value="${esc(value)}" selected>${esc(value)} (सूचीमा छैन)</option>` : ''; }

    // PROTOTYPE round 2: an old value the form cannot hold is shown as it is, with an explanation; it is never guessed or hidden.
    const isBlank = x => x === null || x === undefined || String(x).trim() === '';
    /** True when a number field can hold the stored value (digits only, within min/max, at most `decimals` decimals). */
    function fitsNumberField(x, o) {
        const t = String(x), n = Number(t);
        return (o.decimals ? new RegExp('^\\d+(\\.\\d{1,' + o.decimals + '})?$') : /^\d+$/).test(t) && n >= (o.min || 0) && n <= (o.max === undefined ? Infinity : o.max);
    }
    /** Number input; an old value that is not a plain number gets a text input and a note (a number input would show an empty box). */
    function numberInput(name, stored, o) {
        const legacy = !isBlank(stored) && !fitsNumberField(stored, o), common = `name="${name}" class="form-control form-control-sm${legacy ? ' border-warning' : ''}" value="${isBlank(stored) ? '' : esc(stored)}" ${o.attrs || ''}`;
        if (!legacy) return `<input type="number" ${common} min="${o.min || 0}" ${o.max === undefined ? '' : `max="${o.max}"`} ${o.decimals ? 'step="0.01"' : ''}>`;
        return `<input type="text" inputmode="decimal" ${common}>${legacyNote(name, 'पुरानो मान सङ्ख्याको ढाँचामा छैन। नछोए जस्ताको तस्तै रहन्छ। सच्याउन अङ्क मात्र लेख्नुहोस्, अल्पविराम नराख्नुहोस्।')}`;
    }
    function legacyNote(name, text) { return `<div class="form-text text-danger small font-devanagari" data-legacy-note="${name}"><i class="fa-solid fa-triangle-exclamation me-1"></i>${esc(text)}</div>`; }
    /** What the user typed as a number; anything else goes to the server as typed, which refuses it (Number() would make it NaN, sent as null = deleted). */
    function typedNumber(t) { const n = Number(t); return t === '' ? null : Number.isFinite(n) ? n : t; }
    function showNumber(x, plain) {
        if (isBlank(x)) return '-';
        return /^\d+(\.\d+)?$/.test(String(x)) ? esc(plain ? x : Number(x).toLocaleString('ne-NP')) : `${esc(x)} <span class="badge bg-warning-subtle text-dark">पुरानो ढाँचा</span>`;
    }
    const GENDERS = ['पुरुष', 'महिला', 'अन्य'], QUOTAS = ['हो', 'होइन'];
    /**
     * Round 3: saves the changed fields of one record together with the version (updated_at) the form was opened with.
     * Someone saved in between (409 STALE_RECORD): if they changed OTHER fields, the save is repeated once on the new version, so both changes stay.
     * If they changed the SAME field, nothing is written: the form stays open with the user's text and shows the other value; saving again is then a deliberate choice.
     * `rec` is the record behind the form, `send(body)` saves, `reload()` returns the record as it is now (null = removed).
     */
    const isStale = err => err.status === 409 && err.code === 'STALE_RECORD';   // round 4.3: after a refused removal the page shows the record as it is now; nothing is repeated by itself
    async function saveVersioned(form, rec, data, send, reload) {
        const same = (a, b) => String(a ?? '') === String(b ?? '');
        for (let attempt = 0; ; attempt++) {
            try { return await send({ ...data, expected_updated_at: rec.updated_at ?? '' }); }
            catch (err) {
                if (!(err.status === 409 && err.code === 'STALE_RECORD')) throw err;
                const now = await reload();
                if (!now) throw new Error('यो अभिलेख अर्को प्रयोगकर्ताले हटाइसक्नुभएको छ।');
                const clash = Object.keys(data).filter(k => k !== 'id' && !same(now[k], rec[k]) && !same(now[k], data[k]));
                Object.assign(rec, now);
                if (!clash.length && attempt < 2) continue;
                form.querySelectorAll('[data-clash]').forEach(n => n.remove());
                clash.forEach(k => {
                    const el = form.elements[k]; if (!el) return;
                    const n = document.createElement('div'); n.className = 'form-text text-danger small fw-bold font-devanagari'; n.dataset.clash = k;
                    const opt = el.tagName === 'SELECT' ? Array.from(el.options).find(o => o.value === String(now[k] ?? '')) : null;
                    n.textContent = `अर्को प्रयोगकर्ताले यसबीच यहाँ "${isBlank(now[k]) ? 'खाली' : opt ? opt.text : now[k]}" राख्नुभयो।`; el.insertAdjacentElement('afterend', n);
                });
                throw new Error('अर्को प्रयोगकर्ताले यही विवरण परिवर्तन गर्नुभयो; केही सुरक्षित भएको छैन। रातो टिप्पणी हेर्नुहोस्। तपाईंकै विवरण राख्न फेरि सुरक्षित गर्नुहोस्।');
            }
        }
    }
    function showWord(x, list) { return isBlank(x) ? '-' : esc(x) + (list.includes(x) ? '' : ' (सूचीमा छैन)'); }
    function institutionStatusText(x) { return x === 'active' ? 'सक्रिय' : x === 'inactive' ? 'निष्क्रिय' : isBlank(x) ? 'तोकिएको छैन' : `अपरिचित: ${x}`; }

    /** Keeps a stored reference visible (and unchanged on save) even if its master item was deactivated. */
    function missingOpt(id, name, list) {
        if (!id || (list || []).some(x => Number(x.id) === Number(id))) return '';
        return `<option value="${esc(id)}" selected>${esc(name || ('#' + id))} (निष्क्रिय)</option>`;
    }

    function loadingHtml(text) {
        return `<div class="p-5 text-center text-muted font-devanagari"><i class="fa-solid fa-spinner fa-spin fa-2x mb-3 d-block"></i>${esc(text || 'विवरण सर्भरबाट लोड हुँदैछ...')}</div>`;
    }

    function errorPanelHtml(title, err) {
        return `<div class="alert alert-danger m-4 p-4 font-devanagari shadow-sm">
                    <h5 class="fw-bold mb-2"><i class="fa-solid fa-triangle-exclamation me-2"></i>${esc(title)}</h5>
                    <p class="mb-2">${esc((err && err.message) || 'अज्ञात त्रुटि')}</p>
                    <button type="button" class="btn btn-sm btn-outline-danger" data-retry-tab="1"><i class="fa-solid fa-rotate-right me-1"></i> पुनः प्रयास गर्नुहोस्</button>
                </div>`;
    }

    function firstFieldError(err) {
        if (err && err.errors && typeof err.errors === 'object') {
            const k = Object.keys(err.errors)[0];
            if (k && typeof err.errors[k] === 'string' && err.errors[k].length > 8) return err.errors[k];
        }
        return (err && err.message) || 'त्रुटि भयो।';
    }

    async function restoreServerSession() {
        let result = null;
        try {
            result = await ePalikaDB.verifyServerSession();
        } catch (error) {
            // Network/server failure: keep the token (it may still be valid) and tell the user.
            console.warn('Session verification could not be completed.');
            showToast(error.message || 'सर्भरसँग सम्पर्क हुन सकेन।', 'error');
        }

        if (result && result.success && result.user) {
            currentUser = mapApiUser(result.user);
            isApiAuthenticated = true;
            if (!currentUser.mustChangePassword) {   // C-03
                try {
                    await ePalikaDB.loadReferenceData();
                } catch (error) {
                    showToast(error.message || 'सन्दर्भ विवरण लोड हुन सकेन।', 'error');
                }
            }
            showInternalSystem();
            return true;
        }

        if (result && result.sessionInvalid) {
            ePalikaDB.clearServerSession();
        }
        currentUser = null;
        isApiAuthenticated = false;
        showLandingPortal();
        return false;
    }

    function mapApiUser(user) {
        return {
            id: user.id,
            name: user.fullName || user.username,
            user_code: user.username,
            // Roles are displayed exactly as the server assigns them (no silent 'admin' → 'Super Admin').
            role: ROLE_DISPLAY[user.role] || 'Employee',
            roleCode: user.role,
            permissions: Array.isArray(user.permissions) ? user.permissions : [],
            wardId: user.wardId || null,
            employeeId: user.employeeId || null,
            institution: user.institution || null,
            mustChangePassword: !!user.mustChangePassword,
            office: 'बाणगंगा नगर कार्यपालिकाको कार्यालय'
        };
    }

    // Removes every record of the ended session from the page (the hidden screens kept the last employee list).
    function clearInternalScreens() {
        employeeRenderSeq++;                         // an employee list still loading is not drawn any more
        pageToken = null;
        filterState = {}; selectedEmployeeId = null; employeePage = 1; lastEmployeeList = [];
        if (mainContainer) mainContainer.innerHTML = '';
        ['master-quick-modal-mount', 'multifilter-modal-mount', 'ward-modal-mount', 'delete-modal-mount', 'role-assignment-modal-mount', 'excel-import-modal-mount']
            .forEach(id => { const m = document.getElementById(id); if (m) m.innerHTML = ''; });
    }

    // Back/Forward can bring this page back from browser memory exactly as it was, with the old records on the screen.
    // Same login: ask the server again. Logged out or another login since then: empty the page and load it fresh.
    window.addEventListener('pageshow', function(ev) {
        if (!ev.persisted || !isApiAuthenticated) return;
        const token = ePalikaDB.getToken();
        if (token && token === pageToken) { ePalikaDB.verifyServerSession().then(r => { if (r && r.sessionInvalid) location.reload(); }).catch(() => {}); return; }
        currentUser = null;
        isApiAuthenticated = false;
        const internal = document.getElementById('app-internal-system');
        if (internal) internal.classList.add('d-none');
        clearInternalScreens();
        location.reload();
    });

    // Any 401 from the API (expired/revoked token, disabled account, role change) lands here.
    window.addEventListener('epalika:session-expired', function(ev) {
        const wasLoggedIn = isApiAuthenticated;
        currentUser = null;
        isApiAuthenticated = false;
        clearInternalScreens();
        showLandingPortal();
        if (wasLoggedIn) {
            showToast((ev && ev.detail && ev.detail.message) || 'सत्र समाप्त भयो। कृपया पुनः लगईन गर्नुहोस्।', 'error');
            openLoginModal();
        }
    });

    // "पुनः प्रयास" buttons inside error panels re-render the active tab.
    document.addEventListener('click', function(ev) {
        const t = ev.target && ev.target.closest ? ev.target.closest('[data-retry-tab]') : null;
        if (t) { ev.preventDefault(); renderTab(activeTab || 'employees'); }
    });

    const mainContainer = document.getElementById('main-content-display');
    const toastMount = document.getElementById('toast-mount');
    const loginModalMount = document.getElementById('login-modal-mount');
    const userRoleBadge = document.getElementById('current-user-role-badge');
    const userDisplayName = document.getElementById('current-user-display-name');
    const userCodeDisplay = document.getElementById('current-user-code-display');

    // 7 Core Portal Modules matching shared Gemini design
    const PORTAL_MODULES = [
        {
            id: 'setting',
            title: 'आफ्नै सेटिङ गर्न मिल्ने',
            icon: 'fa-sliders',
            iconColor: '#2563eb',
            bg: '#eff6ff',
            demoTitle: 'आफ्नै सेटिङ गर्न मिल्ने (Customizable Settings)',
            demoDesc: 'प्रणालीको सम्पूर्ण अधिकार सुपर एडमिनमा सुरक्षित रहने, कर्मचारीहरूलाई आवश्यकता अनुसार भूमिका (Super Admin, Admin, Ward User, Employee) तोक्न सकिने, पासवर्ड वितरण तथा १० वटै मास्टर ड्रपडाउनहरू (पद, तह, शाखा, कार्यालय) तत्काल थप र सम्पादन गर्ने सुविधा।',
            badges: ['भूमिका व्यवस्थापन', 'पासवर्ड वितरण', '१० मास्टर ड्रपडाउन']
        },
        {
            id: 'palika_profile',
            title: 'पालिका प्रोफाइल',
            icon: 'fa-landmark',
            iconColor: '#16a34a',
            bg: '#f0fdf4',
            demoTitle: 'पालिका प्रोफाइल (Palika Profile)',
            demoDesc: 'नगर प्रमुख, उपप्रमुख, प्रमुख प्रशासकीय अधिकृतको आधिकारिक विवरण, वडा कार्यालयहरूको जनसंख्या तथा कर्मचारी तथ्याङ्क, र पालिकाको वस्तुगत पार्श्वचित्र (Profile Document) एक क्लिकमा डाउनलोड गर्ने सुविधा।',
            badges: ['जनप्रतिनिधि विवरण', 'वडा नक्साङ्कन', 'वस्तुगत पार्श्वचित्र']
        },
        {
            id: 'employees',
            title: 'कर्मचारी व्यवस्थापन रिपोर्टिङ',
            icon: 'fa-users-gear',
            iconColor: '#0284c7',
            bg: '#f0f9ff',
            demoTitle: 'कर्मचारी व्यवस्थापन रिपोर्टिङ (Employee Management)',
            demoDesc: 'नेपाल सरकारको आधिकारिक ३२ वटै स्तम्भहरू भएको विस्तृत कर्मचारी अभिलेख फारम, बिक्रम संवत् ५७+ वर्ष पुगेका कर्मचारीलाई रातो पङ्क्ति अलर्ट, स्मार्ट नेपाली युनिकोड ट्रान्सलिटरेसन, वि.सं. पात्रो र एक्सेल/CSV बल्क इम्पोर्ट तथा एक्सपोर्ट।',
            badges: ['३२ स्तम्भ अभिलेख', '५७+ रातो अलर्ट', 'Excel Import/Export']
        },
        {
            id: 'organization',
            title: 'संघसंस्था रिपोर्टिङ',
            icon: 'fa-sitemap',
            iconColor: '#d97706',
            bg: '#fffbeb',
            demoTitle: 'संघसंस्था अभिलेख तथा रिपोर्टिङ (NGO / CBO)',
            demoDesc: 'बाणगंगा नगरपालिकाभित्र दर्ता तथा नवीकरण भएका सम्पूर्ण गैरसरकारी संस्थाहरू, क्लबहरू, दर्ता मिति, कार्यक्षेत्र र सम्पर्क व्यक्तिको एकीकृत सूची तथा व्यवस्थापन।',
            badges: ['दर्ता तथा नवीकरण', 'कार्यक्षेत्र ट्र्याकिङ', 'आधिकारिक अभिलेख']
        },
        {
            id: 'cooperative',
            title: 'सहकारी व्यवस्थापन',
            icon: 'fa-handshake-angle',
            iconColor: '#0d9488',
            bg: '#f0fdfa',
            demoTitle: 'सहकारी संस्था व्यवस्थापन (Cooperative Management)',
            demoDesc: 'नगरपालिका मातहतका बचत तथा ऋण, कृषि र बहुउद्देश्यीय सहकारी संस्थाहरूको दर्ता, कुल सेयर पुँजी, सदस्य संख्या र सञ्चालक विवरणको डिजिटल नियमन।',
            badges: ['सेयर पुँजी विश्लेषण', 'सदस्य संख्या', 'नियमन प्रणाली']
        },
        {
            id: 'sifaris',
            title: 'सिफारिस (English / Nepali)',
            icon: 'fa-file-signature',
            iconColor: '#dc2626',
            bg: '#fef2f2',
            demoTitle: 'सिफारिस (English / Nepali)',
            demoDesc: 'नेपाली तथा अङ्ग्रेजी दुवै भाषामा एकै क्लिकमा आधिकारिक सिफारिस पत्र तयार हुने, डिजिटल हस्ताक्षर र QR कोड प्रमाणिकरण सुविधा।',
            badges: ['नेपाली युनिकोड', 'English Format', 'QR Code Verification']
        },
        {
            id: 'misc',
            title: 'विविध (खानेपानी, वन, योजना)',
            icon: 'fa-cubes',
            iconColor: '#7c3aed',
            bg: '#faf5ff',
            demoTitle: 'विविध प्रशासनिक सेवा (Miscellaneous Services)',
            demoDesc: 'खानेपानी तथा सरसफाइ उपभोक्ता समिति, सामुदायिक वन उपभोक्ता समूह, वडास्तरीय योजना अनुगमन तथा आन्तरिक नियन्त्रण प्रणाली।',
            badges: ['खानेपानी समिति', 'सामुदायिक वन', 'योजना अनुगमन']
        }
    ];

    // Dependent Palikas per Province
    const PROVINCE_PALIKAS = {
        lumbini: [
            { name: 'बाणगंगा नगरपालिका, कपिलवस्तु', selected: true },
            { name: 'कपिलवस्तु नगरपालिका, कपिलवस्तु' },
            { name: 'शिवराज नगरपालिका, कपिलवस्तु' },
            { name: 'बुद्धभूमि नगरपालिका, कपिलवस्तु' },
            { name: 'बुटवल उपमहानगरपालिका, रुपन्देही' },
            { name: 'सिद्धार्थनगर नगरपालिका, रुपन्देही' },
            { name: 'तिलोत्तमा नगरपालिका, रुपन्देही' },
            { name: 'नेपालगञ्ज उपमहानगरपालिका, बाँके' },
            { name: 'घोराही उपमहानगरपालिका, दाङ' },
            { name: 'तुलसीपुर उपमहानगरपालिका, दाङ' }
        ],
        koshi: [
            { name: 'विराटनगर महानगरपालिका, मोरङ', selected: true },
            { name: 'धरान उपमहानगरपालिका, सुनसरी' },
            { name: 'इटहरी उपमहानगरपालिका, सुनसरी' },
            { name: 'भद्रपुर नगरपालिका, झापा' },
            { name: 'दमक नगरपालिका, झापा' }
        ],
        madhesh: [
            { name: 'जनकपुरधाम उपमहानगरपालिका, धनुषा', selected: true },
            { name: 'वीरगञ्ज महानगरपालिका, पर्सा' },
            { name: 'कलैया उपमहानगरपालिका, बारा' },
            { name: 'राजविराज नगरपालिका, सप्तरी' },
            { name: 'गौर नगरपालिका, रौतहट' }
        ],
        bagmati: [
            { name: 'काठमाडौं महानगरपालिका, काठमाडौं', selected: true },
            { name: 'ललितपुर महानगरपालिका, ललितपुर' },
            { name: 'भरतपुर महानगरपालिका, चितवन' },
            { name: 'हेटौंडा उपमहानगरपालिका, मकवानपुर' },
            { name: 'भक्तपुर नगरपालिका, भक्तपुर' }
        ],
        gandaki: [
            { name: 'पोखरा महानगरपालिका, कास्की', selected: true },
            { name: 'व्यास नगरपालिका, तनहुँ' },
            { name: 'बागलुङ नगरपालिका, बागलुङ' },
            { name: 'गोरखा नगरपालिका, गोरखा' }
        ],
        karnali: [
            { name: 'वीरेन्द्रनगर नगरपालिका, सुर्खेत', selected: true },
            { name: 'नारायण नगरपालिका, दैलेख' },
            { name: 'चन्दननाथ नगरपालिका, जुम्ला' }
        ],
        sudurpashchim: [
            { name: 'धनगढी उपमहानगरपालिका, कैलाली', selected: true },
            { name: 'भीमदत्त नगरपालिका, कञ्चनपुर' },
            { name: 'गोदावरी नगरपालिका, कैलाली' },
            { name: 'अमरगढी नगरपालिका, डडेल्धुरा' }
        ]
    };

    init();

    function init() {
        setupTabs();
        setupLoginBtn();
        setupLandingPortal();

        // The internal system is opened only after the server validates a JWT.
        showLandingPortal();
        restoreServerSession();
    }

    function showLandingPortal() {
        activeTab = 'employees';   // P9 UI-1: the next session starts on the default tab, not the previous user's last tab
        const portal = document.getElementById('app-landing-portal');
        const internal = document.getElementById('app-internal-system');
        if (portal) portal.classList.remove('d-none');
        if (internal) internal.classList.add('d-none');

        // Check if a user is currently remembered
        const user = isApiAuthenticated ? currentUser : null;
        const alertBox = document.getElementById('portal-session-alert');
        const alertUser = document.getElementById('portal-logged-user-name');
        if (user && alertBox && alertUser) {
            alertUser.textContent = `${user.name} (${user.role})`;
            alertBox.classList.remove('d-none');
            alertBox.classList.add('d-flex');
        } else if (alertBox) {
            alertBox.classList.add('d-none');
            alertBox.classList.remove('d-flex');
        }
        window.scrollTo(0, 0);
    }

    function syncDynamicPalikaIdentity() {
        const otherPalika = !(localStorage.getItem('selected_palika_name') || 'बाणगंगा').includes('बाणगंगा');
        if (otherPalika) ['selected_palika_name', 'selected_district_name', 'selected_province_name', 'selected_province_id'].forEach(k => localStorage.removeItem(k));
        const selPalika = localStorage.getItem('selected_palika_name');
        const selDist = localStorage.getItem('selected_district_name');
        const selProv = localStorage.getItem('selected_province_name');
        if (selPalika) {
            document.querySelectorAll('.mun-name-text').forEach(el => el.textContent = selPalika);
        }
        if (selProv) {
            document.querySelectorAll('.mun-sub-text').forEach(el => {
                el.textContent = (selDist ? ('जिल्ला: ' + selDist + ' • ') : '') + selProv + ' नेपाल';
            });
        }
    }
    function showInternalSystem() {
        if (!isApiAuthenticated || !currentUser) {
            showLandingPortal();
            return;
        }
        syncDynamicPalikaIdentity();
        currentUser = getCurrentUserSafe();
        sessionStorage.setItem('active_session', 'true');
        pageToken = ePalikaDB.getToken();
        const portal = document.getElementById('app-landing-portal');
        const internal = document.getElementById('app-internal-system');
        if (portal) portal.classList.add('d-none');
        if (internal) internal.classList.remove('d-none');

        updateHeaderUserDisplay();
        if (window.ePalikaAdmin) window.ePalikaAdmin.injectTabs({ can });          // Phase 4: notices / site settings tabs
        // P9 UI-1: hide a static tab the role cannot read and open the first allowed tab (the server still enforces).
        const TAB_PERM = { employees: 'employees.read', cooperative: 'institutions.read', drinking_water: 'institutions.read', forest: 'institutions.read', organization: 'institutions.read' };   // UAT-9
        const tabItem = b => b.closest('li') || b;
        document.querySelectorAll('.official-tab-btn').forEach(b => {
            const p = TAB_PERM[b.getAttribute('data-tab')];
            if (p) tabItem(b).classList.toggle('d-none', !can(p));
        });
        const allowedTabs = Array.from(document.querySelectorAll('.official-tab-btn'))
            .filter(b => !tabItem(b).classList.contains('d-none')).map(b => b.getAttribute('data-tab'));
        if (!allowedTabs.includes(activeTab || 'employees')) {
            activeTab = allowedTabs.includes('palika_profile') ? 'palika_profile' : (allowedTabs[0] || 'settings');
        }
        document.querySelectorAll('.official-tab-btn').forEach(b => {
            if (b.getAttribute('data-tab') === (activeTab || 'employees')) b.classList.add('active');
            else b.classList.remove('active');
        });
        window.scrollTo(0, 0);
        if (currentUser.mustChangePassword) { if (!document.getElementById('own-pass-form')) openChangeOwnPasswordModal(); return; }   // C-03
        renderTab(activeTab || 'employees');
    }

    function setupLandingPortal() {
        // 1. Render 7 Modules List
        const modulesListEl = document.getElementById('portal-modules-list');
        if (modulesListEl) {
            modulesListEl.innerHTML = PORTAL_MODULES.map((m, idx) => `
                <div class="portal-module-row ${idx === 2 ? 'active' : ''}" data-mod-id="${m.id}">
                    <div class="d-flex align-items-center">
                        <span class="portal-module-icon" style="background:${m.bg}; color:${m.iconColor};">
                            <i class="fa-solid ${m.icon}"></i>
                        </span>
                        <span class="fw-bold text-dark font-devanagari">${m.title}</span>
                    </div>
                    <i class="fa-solid fa-chevron-right text-muted small"></i>
                </div>
            `).join('');

            // Module click handler to update preview
            modulesListEl.querySelectorAll('.portal-module-row').forEach(row => {
                row.addEventListener('click', function() {
                    modulesListEl.querySelectorAll('.portal-module-row').forEach(r => r.classList.remove('active'));
                    this.classList.add('active');
                    const modId = this.getAttribute('data-mod-id');
                    const mod = PORTAL_MODULES.find(x => x.id === modId) || PORTAL_MODULES[0];
                    renderDemoPreview(mod);
                });
            });
        }

        // Render initial demo preview (Employee Management by default)
        renderDemoPreview(PORTAL_MODULES[2]);

        function renderDemoPreview(mod) {
            const previewBox = document.getElementById('portal-demo-preview-box');
            if (!previewBox) return;

            previewBox.innerHTML = `
                <div class="d-flex justify-content-between align-items-center border-bottom border-secondary pb-2 mb-2 font-devanagari">
                    <span class="small text-light">
                        <i class="fa-solid fa-eye text-primary me-1"></i> छानिएको सुविधा झलक:
                    </span>
                    <a href="#portal-login-card-anchor" class="text-primary text-decoration-none small fw-bold font-devanagari">
                        पूरा डेमो खोल्नुहोस् →
                    </a>
                </div>
                <h6 class="fw-bold font-devanagari text-white mb-2 d-flex align-items-center gap-2">
                    <span class="badge" style="background:${mod.bg}; color:${mod.iconColor};"><i class="fa-solid ${mod.icon}"></i></span>
                    ${mod.demoTitle}
                </h6>
                <p class="small text-light font-devanagari mb-3" style="line-height:1.6; opacity:0.9;">
                    ${mod.demoDesc}
                </p>
                <div class="d-flex flex-wrap gap-2 mb-3">
                    ${mod.badges.map(b => `<span class="badge bg-secondary-subtle text-light border border-secondary font-devanagari">${b}</span>`).join('')}
                </div>
                <button type="button" class="btn btn-sm btn-primary w-100 font-devanagari fw-bold" id="btn-preview-login-now">
                    <i class="fa-solid fa-right-to-bracket me-1"></i> कार्यकक्ष प्रवेश गरी पूर्ण प्रणाली हेर्नुहोस्
                </button>
            `;

            const btnPreviewNow = previewBox.querySelector("#btn-preview-login-now");
            if (btnPreviewNow) {
                btnPreviewNow.addEventListener("click", function(e) {
                    e.preventDefault();
                    openLoginModal();
                });
            }
        }

        // 2. Province Selector & Dependent Palika Dropdown
        const provinceSelect = document.getElementById('portal-select-province');
        const palikaSelect = document.getElementById('portal-select-palika');
        const mapHoverInfo = document.getElementById('map-hover-info');

        function updatePalikas(provKey) {
            let palikaList = [];
            if (window.NEPAL_PALIKAS_DATA && window.NEPAL_PALIKAS_DATA.palikas && window.NEPAL_PALIKAS_DATA.palikas[provKey]) {
                palikaList = window.NEPAL_PALIKAS_DATA.palikas[provKey];
            } else if (PROVINCE_PALIKAS[provKey]) {
                palikaList = PROVINCE_PALIKAS[provKey].map(p => (typeof p === 'string' ? p : p.name));
            }

            if (palikaSelect) {
                if (!provKey) {
                    palikaSelect.innerHTML = `<option value="">-- पहिले प्रदेश छान्नुहोस् --</option>`;
                    palikaSelect.classList.remove('active-selection');
                } else {
                    palikaSelect.classList.add('active-selection');
                    let html = `<option value="">-- स्थानीय तह छान्नुहोस् (${palikaList.length} स्थानीय तह) --</option>`;
                    html += palikaList.map(p => {
                        const name = typeof p === 'string' ? p : p.name;
                        const isSelected = (provKey === 'lumbini' && name.includes('बाणगंगा')) ? 'selected' : '';
                        return `<option value="${esc(name)}" ${isSelected}>${esc(name)}</option>`;
                    }).join('');
                    palikaSelect.innerHTML = html;
                }
            }

            // Highlight Province path on map
            document.querySelectorAll('.nepal-province-path').forEach(p => {
                if (p.getAttribute('data-prov') === provKey) {
                    p.classList.add('active');
                } else {
                    p.classList.remove('active');
                }
            });

            // Update Province pills
            document.querySelectorAll('.province-pill-btn').forEach(btn => {
                if (btn.getAttribute('data-prov') === provKey) {
                    btn.classList.add('active');
                } else {
                    btn.classList.remove('active');
                }
            });

            if (mapHoverInfo) {
                const provPath = document.querySelector(`.nepal-province-path[data-prov="${provKey}"]`);
                const provName = provPath ? provPath.getAttribute('data-name') : 'लुम्बिनी प्रदेश';
                const palikasCount = provPath ? provPath.getAttribute('data-palikas') : (palikaList.length + ' पालिका');
                mapHoverInfo.innerHTML = `<span class="badge bg-danger">${provName}</span> ${provKey === 'lumbini' ? 'बाणगंगा नगरपालिका ' : ''}(${palikasCount})`;
            }
        }
        window.updatePalikas = updatePalikas;

        if (provinceSelect) {
            provinceSelect.addEventListener('change', function() {
                updatePalikas(this.value);
            });
            updatePalikas(provinceSelect.value || 'lumbini');
        }

        // 3. SVG Nepal Map Click & Hover
        document.querySelectorAll('.nepal-province-path').forEach(path => {
            path.addEventListener('click', function() {
                const provKey = this.getAttribute('data-prov');
                if (provinceSelect) {
                    provinceSelect.value = provKey;
                    updatePalikas(provKey);
                }
            });
        });

        // 4. Province Quick Pills Bar
        document.querySelectorAll('.province-pill-btn').forEach(btn => {
            btn.addEventListener('click', function() {
                const provKey = this.getAttribute('data-prov');
                if (provinceSelect) {
                    provinceSelect.value = provKey;
                    updatePalikas(provKey);
                }
            });
        });

        // Secure server-backed login. No demo credentials or local fallback.
        performPortalLogin = async function(code, pass, targetTab) {
            const inputCodeEl = document.getElementById('portal-input-code');
            const inputPassEl = document.getElementById('portal-input-pass');
            const userCode = String(code ?? (inputCodeEl ? inputCodeEl.value : '')).trim();
            const password = String(pass ?? (inputPassEl ? inputPassEl.value : ''));

            if (!userCode || !password) {
                showToast('Username र Password दुवै प्रविष्ट गर्नुहोस्।', 'error');
                return false;
            }
            if (inputCodeEl) inputCodeEl.value = userCode;
            if (inputPassEl) inputPassEl.value = '';

            try {
                const result = await ePalikaDB.loginToServer(userCode, password);
                if (!result || !result.success || !result.user || !result.token) {
                    showToast((result && result.message) || 'लगईन असफल भयो।', 'error');
                    return false;
                }
                currentUser = mapApiUser(result.user);
                isApiAuthenticated = true;
                if (targetTab) activeTab = targetTab;
                if (!currentUser.mustChangePassword) {
                    try {
                        await ePalikaDB.loadReferenceData();
                    } catch (refErr) {
                        showToast(refErr.message || 'सन्दर्भ विवरण लोड हुन सकेन।', 'error');
                    }
                }
                showInternalSystem();
                showToast(`स्वागत छ! ${currentUser.name} को रूपमा प्रवेश हुनुभयो।`, 'success');
                if (currentUser.mustChangePassword) {
                    setTimeout(() => showToast('सुरक्षाका लागि आफ्नो पासवर्ड तुरुन्त परिवर्तन गर्नुहोस् (सेटिङ → मेरो पासवर्ड परिवर्तन)।', 'error'), 600);
                }
                return true;
            } catch (error) {
                console.error('Server login failed:', error);
                showToast('सर्भरसँग सम्पर्क हुन सकेन। कृपया पुनः प्रयास गर्नुहोस्।', 'error');
                return false;
            }
        };

        window.performPortalLogin = performPortalLogin;
        window.performDirectLogin = performPortalLogin;
        window.submitPortalLogin = function() { return performPortalLogin(); };

        // Top Hero Admin Direct Button
        const btnHeroAdmin = document.getElementById('btn-hero-admin-direct');
        if (btnHeroAdmin) {
            btnHeroAdmin.addEventListener('click', (e) => {
                e.preventDefault();
                openLoginModal();
            });
        }

        // Login Card Direct Super Admin Button
        const btnPortalAdmin = document.getElementById('btn-portal-direct-admin');
        if (btnPortalAdmin) {
            btnPortalAdmin.addEventListener('click', (e) => {
                e.preventDefault();
                openLoginModal();
            });
        }

        // Quick-login demo buttons intentionally have no authentication action.

        // 6. Password Toggle Eye in Portal Login
        const btnTogglePass = document.getElementById('btn-toggle-portal-pass');
        if (btnTogglePass) {
            btnTogglePass.addEventListener('click', function() {
                const input = document.getElementById('portal-input-pass');
                if (input) {
                    if (input.type === 'password') {
                        input.type = 'text';
                        this.innerHTML = '<i class="fa-solid fa-eye-slash"></i>';
                    } else {
                        input.type = 'password';
                        this.innerHTML = '<i class="fa-solid fa-eye"></i>';
                    }
                }
            });
        }

        // 7. Portal Login Form Submission
        const portalLoginForm = document.getElementById('portal-login-form');
        if (portalLoginForm) {
            portalLoginForm.addEventListener('submit', function(e) {
                e.preventDefault();
                performPortalLogin();
            });
        }

        const btnPortalSubmit = document.getElementById('btn-portal-submit');
        if (btnPortalSubmit) {
            btnPortalSubmit.addEventListener('click', function(e) {
                e.preventDefault();
                performPortalLogin();
            });
        }

        // Municipality selection navigates onward only after server authentication.
        window.submitNewPortalLogin = function() {
            if (!isApiAuthenticated || !currentUser) {
                showToast('पहिले Admin Login गर्नुहोस्।', 'error');
                openLoginModal();
                return;
            }
            const provSel = document.getElementById('portal-select-province');
            const palikaSel = document.getElementById('portal-select-palika');

            let provKey = provSel ? provSel.value : 'lumbini';
            let palikaName = palikaSel ? palikaSel.value : '';

            if (!provKey) {
                provKey = 'lumbini';
                if (provSel) provSel.value = 'lumbini';
                if (typeof updatePalikas === 'function') updatePalikas('lumbini');
            }

            if (!palikaName || palikaName.includes('छान्नुहोस्')) {
                if (palikaSel && palikaSel.options.length > 1) {
                    palikaName = palikaSel.options[1].value;
                    palikaSel.selectedIndex = 1;
                } else {
                    palikaName = 'बाणगंगा नगरपालिका, कपिलवस्तु';
                }
            }

            let provName = 'लुम्बिनी प्रदेश';
            if (window.NEPAL_PALIKAS_DATA && window.NEPAL_PALIKAS_DATA.provinces) {
                const pObj = window.NEPAL_PALIKAS_DATA.provinces.find(p => p.id === provKey);
                if (pObj) provName = pObj.name;
            }

            if (!palikaName.includes('बाणगंगा')) {   // C-29
                showToast('यो प्रणालीमा हाल बाणगंगा नगरपालिकाको मात्र विवरण छ।', 'info');
                return;
            }

            localStorage.setItem('selected_province_id', provKey);
            localStorage.setItem('selected_province_name', provName);
            localStorage.setItem('selected_palika_name', palikaName);

            // Navigate only after server-authenticated session
            window.location.href = 'dashboard.html';
        };

        const btnNewLogin = document.getElementById('btn-portal-login');
        if (btnNewLogin) {
            btnNewLogin.addEventListener('click', function(e) {
                e.preventDefault();
                window.submitNewPortalLogin();
            });
        }

        // URL parameters can no longer grant access to the internal system.

        // 8. Direct Enter Button (if already logged in)
        const btnEnterDirect = document.getElementById('btn-portal-enter-direct');
        if (btnEnterDirect) {
            btnEnterDirect.addEventListener('click', () => {
                if (!isApiAuthenticated) openLoginModal();
                else showInternalSystem();
            });
        }
    }

    function updateHeaderUserDisplay() {
        currentUser = getCurrentUserSafe();
        const role = currentUser.role || 'Super Admin';
        const avatarSymbol = document.getElementById('current-user-avatar-symbol');
        if (avatarSymbol) {
            if (role === 'Super Admin') {
                avatarSymbol.innerHTML = '<i class="fa-solid fa-user-shield text-danger fs-5" title="Super Admin"></i>';
            } else if (role === 'Admin') {
                avatarSymbol.innerHTML = '<i class="fa-solid fa-user-tie text-primary fs-5" title="Admin"></i>';
            } else if (role === 'Ward User') {
                avatarSymbol.innerHTML = '<i class="fa-solid fa-landmark text-warning fs-5" title="वडा प्रयोगकर्ता"></i>';
            } else if (role === 'Institution User') {
                avatarSymbol.innerHTML = '<i class="fa-solid fa-building-columns text-info fs-5" title="संस्था"></i>';
            } else {
                avatarSymbol.innerHTML = '<i class="fa-solid fa-circle-user text-success fs-5" title="कर्मचारी"></i>';
            }
        }
        if (userRoleBadge) {
            userRoleBadge.textContent = role;
            userRoleBadge.className = role === 'Super Admin' ? 'badge bg-danger font-devanagari' : 'badge bg-primary font-devanagari';
        }
        const loginBtn = document.getElementById('btn-open-login-modal');
        if (loginBtn) {
            loginBtn.title = `${currentUser.name || 'प्रणाली प्रशासक'} (${currentUser.user_code || 'ADMIN001'}) - खाता परिवर्तन वा लगईन गर्न थिच्नुहोस्`;
        }
        if (userDisplayName) userDisplayName.textContent = currentUser.name || 'प्रणाली प्रशासक';
        if (userCodeDisplay) userCodeDisplay.textContent = `(${currentUser.user_code || 'ADMIN001'})`;
    }

    function setupTabs() {
        document.querySelectorAll('.official-tab-btn').forEach(btn => {
            btn.addEventListener('click', function() {
                const tab = this.getAttribute('data-tab');
                window.switchTab(tab);
            });
        });
    }

    function switchTab(tab) {
        if (!isApiAuthenticated || !currentUser) {
            openLoginModal();
            return;
        }
        activeTab = tab;
        currentUser = getCurrentUserSafe();
        const portal = document.getElementById('app-landing-portal');
        const internal = document.getElementById('app-internal-system');
        if (portal) portal.classList.add('d-none');
        if (internal) internal.classList.remove('d-none');

        updateHeaderUserDisplay();
        document.querySelectorAll('.official-tab-btn').forEach(b => {
            if (b.getAttribute('data-tab') === tab) b.classList.add('active');
            else b.classList.remove('active');
        });
        renderTab(tab);
        window.scrollTo(0, 0);
    }
    window.switchTab = switchTab;

    async function completePortalLogout() {
        await ePalikaDB.logout();          // revokes the token on the server, then clears the tab session
        sessionStorage.removeItem('active_session');
        currentUser = null;
        isApiAuthenticated = false;
        clearInternalScreens();
        showLandingPortal();
        showToast('सफलतापूर्वक लगआउट भयो।', 'info');
    }

    function requestPortalLogout() {
        if (confirm('के तपाईं बाणगंगा नगरपालिका कार्यकक्षबाट लगआउट गर्न चाहनुहुन्छ?')) {
            completePortalLogout();
        }
    }

    window.performPortalLogout = requestPortalLogout;

    function setupLoginBtn() {
        const btnLogin = document.getElementById('btn-open-login-modal');
        if (btnLogin) {
            btnLogin.addEventListener('click', openLoginModal);
        }

        const btnLogout = document.getElementById('btn-header-logout');
        if (btnLogout) {
            btnLogout.addEventListener('click', requestPortalLogout);
        }

        const btnHomePortal = document.getElementById('btn-header-home-portal');
        if (btnHomePortal) {
            btnHomePortal.addEventListener('click', (e) => {
                e.preventDefault();
                window.location.href = 'index.html';
            });
        }
    }

    // =========================================================================
    // LOGIN & ACCOUNT SWITCHING MODAL
    // =========================================================================
    function openLoginModal() {
        const activeUser = getCurrentUserSafe();
        loginModalMount.innerHTML = `
            <div class="modal fade show d-block" style="background: rgba(0,0,0,0.6);" tabindex="-1">
                <div class="modal-dialog modal-dialog-centered">
                    <div class="modal-content border-0 shadow-lg">
                        <div class="modal-header bg-navy text-white" style="background: #0f3460;">
                            <h5 class="modal-title font-devanagari text-white">
                                <i class="fa-solid fa-lock me-2"></i> सुरक्षित Admin Login
                            </h5>
                            <button type="button" class="btn-close btn-close-white" onclick="document.getElementById('login-modal-mount').innerHTML='';"></button>
                        </div>
                        <div class="modal-body p-4 bg-light">
                            <form id="login-form" autocomplete="on">
                                <div class="mb-3">
                                    <label class="form-label fw-bold small text-dark">प्रयोगकर्ता संकेत (Username):</label>
                                    <div class="input-group">
                                        <span class="input-group-text bg-white"><i class="fa-solid fa-user text-muted"></i></span>
                                        <input type="text" id="login-user-code" class="form-control" placeholder="Admin Username" value="${esc(activeUser ? activeUser.user_code : '')}" autocomplete="username" required>
                                    </div>
                                </div>
                                <div class="mb-4">
                                    <label class="form-label fw-bold small text-dark">पासवर्ड (Password):</label>
                                    <div class="input-group">
                                        <span class="input-group-text bg-white"><i class="fa-solid fa-key text-muted"></i></span>
                                        <input type="password" id="login-password" class="form-control" placeholder="आफ्नो Password प्रविष्ट गर्नुहोस्" autocomplete="current-password" required>
                                        <button class="btn btn-outline-secondary" type="button" id="btn-toggle-login-pass"><i class="fa-solid fa-eye"></i></button>
                                    </div>
                                </div>
                                <button type="submit" id="btn-secure-login-submit" class="btn btn-primary w-100 py-2 fw-bold font-devanagari">
                                    <i class="fa-solid fa-arrow-right-to-bracket me-1"></i> प्रणालीमा लगईन गर्नुहोस्
                                </button>
                            </form>
                            <p class="small text-muted mt-3 mb-0">Login विवरण Cloudflare Worker API मार्फत प्रमाणित हुन्छ।</p>
                        </div>
                    </div>
                </div>
            </div>`;

        const toggle = document.getElementById('btn-toggle-login-pass');
        toggle.addEventListener('click', function() {
            const input = document.getElementById('login-password');
            input.type = input.type === 'password' ? 'text' : 'password';
            this.innerHTML = input.type === 'password' ? '<i class="fa-solid fa-eye"></i>' : '<i class="fa-solid fa-eye-slash"></i>';
        });

        document.getElementById('login-form').addEventListener('submit', async function(e) {
            e.preventDefault();
            const code = document.getElementById('login-user-code').value.trim();
            const passInput = document.getElementById('login-password');
            const pass = passInput.value;
            const submit = document.getElementById('btn-secure-login-submit');
            submit.disabled = true;
            submit.innerHTML = '<i class="fa-solid fa-spinner fa-spin me-1"></i> जाँच हुँदैछ...';
            const ok = await performPortalLogin(code, pass);
            passInput.value = '';
            if (ok) loginModalMount.innerHTML = '';
            else {
                submit.disabled = false;
                submit.innerHTML = '<i class="fa-solid fa-arrow-right-to-bracket me-1"></i> प्रणालीमा लगईन गर्नुहोस्';
            }
        });
    }

    function renderTab(tab) {
        if (!isApiAuthenticated || !currentUser) {
            showLandingPortal();
            return;
        }
        currentUser = getCurrentUserSafe();
        switch(tab) {
            case 'employees':
                renderEmployeesTab();
                break;
            case 'settings':
                renderSettingsTab();
                break;
            case 'palika_profile':
                renderPalikaProfileTab();
                if (ePalikaDB.getMunicipality()) ePalikaDB.refreshMunicipality().then(() => { if (activeTab === 'palika_profile') renderPalikaProfileTab(); }).catch(() => {});
                break;
            case 'wards':
                renderWardsTab();
                ePalikaDB.refreshWards().then(() => { if (activeTab === 'wards') renderWardsTab(); }).catch(() => {});
                break;
            case 'cooperative':
                renderInstitutionTab('cooperative', 'सहकारी');
                break;
            case 'drinking_water':
                renderInstitutionTab('drinking_water', 'खानेपानी');
                break;
            case 'forest':
                renderInstitutionTab('forest', 'सामुदायिक वन');
                break;
            case 'organization':
                renderInstitutionTab('organization', 'संघसंस्था');
                break;
            case 'notices':
            case 'site_settings':
                // Phase 4: admin screens live in epalika-admin.candidate.js (permission-checked there and on the server).
                if (window.ePalikaAdmin) {
                    window.ePalikaAdmin.renderTab(tab, document.getElementById('main-content-display') || mainContainer, { can, showToast });
                    break;
                }
                renderEmployeesTab();
                break;
            default:
                renderEmployeesTab();
        }
    }

    // =========================================================================
    // 1. कर्मचारी (EMPLOYEE MANAGEMENT)
    // =========================================================================
    let employeeRenderSeq = 0;
    let employeePage = 1;
    const EMPLOYEE_PAGE_SIZE = 500;
    let lastEmployeeList = [];

    // Ward choices of the employee form. An old record can hold only the ward number; a removed ward stays visible so that Save does not lose it.
    function wardOptions(emp) {
        const wards = ePalikaDB.getWards();
        const own = emp.ward_id ? wards.find(w => Number(w.id) === Number(emp.ward_id)) : wards.find(w => emp.ward_number && Number(w.ward_number) === Number(emp.ward_number));
        const label = w => `वडा नं. ${esc(w.ward_number)}${w.office_name_ne ? ' - ' + esc(w.office_name_ne) : ''}`;
        return '<option value="">-- छैन --</option>' + wards.map(w => `<option value="${esc(w.id)}" ${own && own.id === w.id ? 'selected' : ''}>${label(w)}</option>`).join('')
            + (emp.ward_id && !own ? `<option value="${esc(emp.ward_id)}" selected>वडा नं. ${esc(emp.ward_number || emp.ward_id)} (सूचीमा छैन)</option>` : '');
    }

    async function renderEmployeesTab() {
        const targetContainer = document.getElementById('main-content-display') || mainContainer;
        if (!targetContainer) return;
        const seq = ++employeeRenderSeq;
        if (!targetContainer.querySelector('#ref-employee-form')) targetContainer.innerHTML = loadingHtml();
        try {
            const user = getCurrentUserSafe();
            const masters = ePalikaDB.getMasters();
            const [list, selected] = await Promise.all([
                ePalikaDB.fetchEmployees(filterState, employeePage, EMPLOYEE_PAGE_SIZE),
                selectedEmployeeId ? ePalikaDB.getEmployeeById(selectedEmployeeId).catch(() => null) : Promise.resolve(null)
            ]);
            if (seq !== employeeRenderSeq || activeTab !== 'employees') return;   // a newer render won
            const employees = list.items;
            lastEmployeeList = employees;
            const totalCount = list.total;
            const totalPages = Math.max(1, Math.ceil(totalCount / EMPLOYEE_PAGE_SIZE));
            const activeFilterCount = Object.keys(filterState).filter(k => k !== 'search' && filterState[k] && (!Array.isArray(filterState[k]) || filterState[k].length > 0)).length;

            const emp = selected ? { ...selected } : {};
            if (!selected) selectedEmployeeId = null;
            selectedEmployeeVersion = selected ? (selected.updated_at ?? '') : null;   // C-08
            // Display age: from BS date of birth when determinable, else the stored value (never invented).
            if (emp.id) emp.age = emp.computed_age ?? ePalikaDB.calculateBsAge(emp.dob) ?? emp.age ?? null;
            const isPublic = (user && user.role === 'Public');
            const canWriteEmp = can('employees.write');

            targetContainer.innerHTML = `
                <div class="emp-ref-form-container ${isPublic ? 'd-none' : ''}">
                <form id="ref-employee-form">
                    <table class="form-grid-table">
                        <!-- Row 1 -->
                        <tr>
                            <td class="form-field-label">कर्मचारीको कोड:</td>
                            <td style="width: 25%;">
                                <div class="d-flex gap-1">
                                    <input type="text" id="f-emp-code" class="form-field-input fw-bold" value="${esc(emp.employee_code || '')}" placeholder="EMP-...">
                                    <button type="button" class="btn btn-sm btn-outline-secondary" id="btn-show-all-records" title="Show All Records" style="white-space:nowrap; font-size:0.75rem;">
                                        Show All Records
                                    </button>
                                </div>
                            </td>
                            <td class="form-field-label">कार्यालय:</td>
                            <td style="width: 25%;">
                                <div class="select-with-icon">
                                    <select id="f-office" class="form-field-select">
                                        <option value="">-- छान्नुहोस् --</option>
                                        ${(masters.offices || []).map(o => `<option value="${esc(o.id)}" ${emp.office_id == o.id ? 'selected':''}>${esc(o.name_ne)}</option>`).join('')}${missingOpt(emp.office_id, emp.office_name, masters.offices)}
                                    </select>
                                    <button type="button" class="btn-dropdown-master" onclick="window.openQuickMasterModal('offices', 'कार्यालय')" title="मास्टर थप/सम्पादन">🏢</button>
                                </div>
                            </td>
                            <td class="form-field-label">हालको पदमा नियुक्ति:</td>
                            <td style="width: 25%;">
                                <div class="nepali-date-wrapper">
                                    <input type="text" id="f-curr-app-date" class="form-field-input nepali-date-input" value="${esc(emp.current_position_appointment_date || '')}">
                                    <span class="nepali-date-btn" title="पात्रो खोल्नुहोस्"><i class="fa-solid fa-calendar-days"></i></span>
                                </div>
                            </td>
                        </tr>

                        <!-- Row 2 -->
                        <tr>
                            <td class="form-field-label">क्र.सं.:</td>
                            <td>
                                <div class="d-flex align-items-center gap-2">
                                    <input type="text" id="f-serial-no" class="form-field-input" style="width:70px;" value="${esc(emp.serial_number || '')}">
                                    <span class="form-field-label">लिङ्ग:</span>
                                    <select id="f-gender" class="form-field-select">
                                        <option value="" ${!emp.gender ? 'selected' : ''}>--</option>
                                        <option value="पुरुष" ${emp.gender==='पुरुष'?'selected':''}>पुरुष</option>
                                        <option value="महिला" ${emp.gender==='महिला'?'selected':''}>महिला</option>
                                        <option value="अन्य" ${emp.gender==='अन्य'?'selected':''}>अन्य</option>
                                        ${missingWord(emp.gender, GENDERS)}
                                    </select>
                                </div>
                            </td>
                            <td class="form-field-label">स्थायी/करार:</td>
                            <td>
                                <div class="select-with-icon">
                                    <select id="f-employment-type" class="form-field-select">
                                        <option value="">-- छान्नुहोस् --</option>
                                        ${(masters.employmentTypes || []).map(et => `<option value="${esc(et.id)}" ${emp.employment_type_id == et.id ? 'selected':''}>${esc(et.name_ne)}</option>`).join('')}${missingOpt(emp.employment_type_id, emp.employment_type_name, masters.employmentTypes)}
                                    </select>
                                    <button type="button" class="btn-dropdown-master" onclick="window.openQuickMasterModal('employmentTypes', 'स्थायी/करार')" title="मास्टर थप">🏢</button>
                                </div>
                            </td>
                            <td class="form-field-label">हालको पदमा हाजिर:</td>
                            <td>
                                <div class="nepali-date-wrapper">
                                    <input type="text" id="f-curr-join-date" class="form-field-input nepali-date-input" value="${esc(emp.current_position_joining_date || '')}">
                                    <span class="nepali-date-btn" title="पात्रो खोल्नुहोस्"><i class="fa-solid fa-calendar-days"></i></span>
                                </div>
                            </td>
                        </tr>

                        <!-- Row 3 -->
                        <tr>
                            <td class="form-field-label">कर्मचारीको नाम:</td>
                            <td>
                                <div class="position-relative d-flex align-items-center">
                                    <input type="text" id="f-name-ne" class="form-field-input fw-bold text-primary pe-5" value="${esc(emp.full_name_ne || '')}" placeholder="अंग्रेजीमा नाम टाइप गरी Space थिच्नुहोस् (उदा: bhaktaraj joshi)..." autocomplete="off">
                                    <span class="unicode-badge-indicator active" id="badge-toggle-unicode" title="रोमनाइज्ड युनिकोड चालू छ (नाम टाइप गरी Space थिच्नुहोस्, वा Ctrl+G थिचेर En/क टगल गर्नुहोस्)">
                                        <i class="fa-solid fa-keyboard me-1"></i>क
                                    </span>
                                </div>
                            </td>
                            <td class="form-field-label">सेवाको किसिम:</td>
                            <td>
                                <div class="select-with-icon">
                                    <select id="f-service-type" class="form-field-select">
                                        <option value="">-- छान्नुहोस् --</option>
                                        ${(masters.serviceTypes || []).map(st => `<option value="${esc(st.id)}" ${emp.service_type_id == st.id ? 'selected':''}>${esc(st.name_ne)}</option>`).join('')}${missingOpt(emp.service_type_id, emp.service_type_name, masters.serviceTypes)}
                                    </select>
                                    <button type="button" class="btn-dropdown-master" onclick="window.openQuickMasterModal('serviceTypes', 'सेवाको किसिम')" title="मास्टर थप">🏢</button>
                                </div>
                            </td>
                            <td class="form-field-label">यस कार्यालयमा हाजिर:</td>
                            <td>
                                <div class="nepali-date-wrapper">
                                    <input type="text" id="f-office-join-date" class="form-field-input nepali-date-input" value="${esc(emp.current_office_joining_date || '')}">
                                    <span class="nepali-date-btn" title="पात्रो खोल्नुहोस्"><i class="fa-solid fa-calendar-days"></i></span>
                                </div>
                            </td>
                        </tr>

                        <!-- Row 4 -->
                        <tr>
                            <td class="form-field-label">पदको कोड:</td>
                            <td>
                                <div class="select-with-icon">
                                    <div class="position-relative w-100">
                                        <input type="text" id="f-pos-code" list="pos-codes-list" class="form-field-input fw-bold font-monospace" value="${esc(emp.position_code || '')}" placeholder="उदा: POS-001 (म्यानुअल टाइप वा छनोट)..." autocomplete="off">
                                        <datalist id="pos-codes-list">
                                            ${(masters.positionCodes || []).map(pc => `<option value="${esc(pc.name_ne)}">`).join('')}
                                        </datalist>
                                    </div>
                                    <button type="button" class="btn-dropdown-master" onclick="window.openQuickMasterModal('positionCodes', 'पदको कोड')" title="मास्टर थप/हटाउने">🏢</button>
                                </div>
                            </td>
                            <td class="form-field-label">दरबन्दी:</td>
                            <td>
                                <select id="f-staff-quota" class="form-field-select">
                                    <option value="" ${emp.id && !emp.staff_quota ? 'selected' : ''}>--</option>
                                    <option value="हो" ${emp.staff_quota === 'हो' || (!emp.id && !emp.staff_quota) ? 'selected' : ''}>हो</option>
                                    <option value="होइन" ${emp.staff_quota === 'होइन' ? 'selected' : ''}>होइन</option>
                                    ${missingWord(emp.staff_quota, QUOTAS)}
                                </select>
                            </td>
                            <td class="form-field-label">रमानाभई आएको मिति:</td>
                            <td>
                                <div class="nepali-date-wrapper">
                                    <input type="text" id="f-transfer-date" class="form-field-input nepali-date-input" value="${esc(emp.transfer_release_date || '')}">
                                    <span class="nepali-date-btn" title="पात्रो खोल्नुहोस्"><i class="fa-solid fa-calendar-days"></i></span>
                                </div>
                            </td>
                        </tr>

                        <!-- Row 5 -->
                        <tr>
                            <td class="form-field-label">पद:</td>
                            <td>
                                <div class="select-with-icon">
                                    <select id="f-designation" class="form-field-select">
                                        <option value="">-- छान्नुहोस् --</option>
                                        ${(masters.designations || []).map(d => `<option value="${esc(d.id)}" ${emp.designation_id == d.id ? 'selected':''}>${esc(d.name_ne)}</option>`).join('')}${missingOpt(emp.designation_id, emp.designation_name, masters.designations)}
                                    </select>
                                    <button type="button" class="btn-dropdown-master" onclick="window.openQuickMasterModal('designations', 'पद')">🏢</button>
                                </div>
                            </td>
                            <td class="form-field-label">बहाल विदा वा अन्य:</td>
                            <td>
                                <select id="f-duty-status" class="form-field-select">
                                    <option value="" ${emp.id && !emp.duty_status ? 'selected' : ''}>--</option>
                                    <option value="कार्यरत" ${emp.duty_status==='कार्यरत'?'selected':''}>कार्यरत</option>
                                    <option value="विदा" ${emp.duty_status==='विदा'?'selected':''}>विदा</option>
                                    <option value="काज" ${emp.duty_status==='काज'?'selected':''}>काज</option>
                                    <option value="सरुवा" ${emp.duty_status==='सरुवा'?'selected':''}>सरुवा</option>
                                    ${emp.duty_status && !['कार्यरत','विदा','काज','सरुवा'].includes(emp.duty_status) ? `<option value="${esc(emp.duty_status)}" selected>${esc(emp.duty_status)}</option>` : ''}
                                </select>
                            </td>
                            <td class="form-field-label">कर्मचारी संकेत नं:</td>
                            <td>
                                <input type="text" id="f-sheet-roll" class="form-field-input" value="${esc(emp.personnel_sheet_roll_no || '')}">
                            </td>
                        </tr>

                        <!-- Row 6 -->
                        <tr>
                            <td class="form-field-label">तह:</td>
                            <td>
                                <div class="select-with-icon">
                                    <select id="f-level" class="form-field-select">
                                        <option value="">-- छान्नुहोस् --</option>
                                        ${(masters.levels || []).map(l => `<option value="${esc(l.id)}" ${emp.level_id == l.id ? 'selected':''}>${esc(l.name_ne)}</option>`).join('')}${missingOpt(emp.level_id, emp.level_name, masters.levels)}
                                    </select>
                                    <button type="button" class="btn-dropdown-master" onclick="window.openQuickMasterModal('levels', 'तह')">🏢</button>
                                </div>
                            </td>
                            <td class="form-field-label">ई-मेल:</td>
                            <td>
                                <input type="text" id="f-email" class="form-field-input font-monospace" value="${esc(emp.email || '')}" placeholder="example@bangangamun.gov.np" autocomplete="email" lang="en" dir="ltr" inputmode="email" pattern="[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}" title="कृपया सही Email Address राख्नुहोस्।">
                            </td>
                            <td class="form-field-label">संचयकोष नं:</td>
                            <td>
                                <input type="text" id="f-pf-no" class="form-field-input" value="${esc(emp.provident_fund_no || '')}">
                            </td>
                        </tr>

                        <!-- Row 7 -->
                        <tr>
                            <td class="form-field-label">सेवा:</td>
                            <td>
                                <div class="select-with-icon">
                                    <select id="f-service" class="form-field-select">
                                        <option value="">-- छान्नुहोस् --</option>
                                        ${(masters.services || []).map(s => `<option value="${esc(s.id)}" ${emp.service_id == s.id ? 'selected':''}>${esc(s.name_ne)}</option>`).join('')}${missingOpt(emp.service_id, emp.service_name, masters.services)}
                                    </select>
                                    <button type="button" class="btn-dropdown-master" onclick="window.openQuickMasterModal('services', 'सेवा')">🏢</button>
                                </div>
                            </td>
                            <td class="form-field-label">मोबाईल नं:</td>
                            <td>
                                <input type="text" id="f-mobile" class="form-field-input font-monospace" value="${esc(emp.mobile_number || '')}" placeholder="98XXXXXXXX" maxlength="10" autocomplete="off" lang="en" dir="ltr" inputmode="numeric">
                            </td>
                            <td class="form-field-label">ना.जि.वि.ना नं:</td>
                            <td>
                                <input type="text" id="f-cit-no" class="form-field-input" value="${esc(emp.cit_insurance_no || '')}">
                            </td>
                        </tr>

                        <!-- Row 8 -->
                        <tr>
                            <td class="form-field-label">समूह:</td>
                            <td>
                                <div class="select-with-icon">
                                    <select id="f-group" class="form-field-select">
                                        <option value="">-- छान्नुहोस् --</option>
                                        ${(masters.groups || []).map(g => `<option value="${esc(g.id)}" ${emp.group_id == g.id ? 'selected':''}>${esc(g.name_ne)}</option>`).join('')}${missingOpt(emp.group_id, emp.group_name, masters.groups)}
                                    </select>
                                    <button type="button" class="btn-dropdown-master" onclick="window.openQuickMasterModal('groups', 'समूह')">🏢</button>
                                </div>
                            </td>
                            <td class="form-field-label">यस कार्यालयमा आएको कार्यालय:</td>
                            <td>
                                <input type="text" id="f-transferred-from" class="form-field-input" value="${esc(emp.transferred_from_office || '')}">
                            </td>
                            <td class="form-field-label">लगानीकोष नं:</td>
                            <td>
                                <input type="text" id="f-inv-no" class="form-field-input" value="${esc(emp.investment_fund_no || '')}">
                            </td>
                        </tr>

                        <!-- Row 9 -->
                        <tr>
                            <td class="form-field-label">शैक्षिक योग्यता:</td>
                            <td>
                                <div class="select-with-icon">
                                    <select id="f-qualification" class="form-field-select">
                                        <option value="">-- छान्नुहोस् --</option>
                                        ${(masters.qualifications || []).map(q => `<option value="${esc(q.id)}" ${emp.qualification_id == q.id ? 'selected':''}>${esc(q.name_ne)}</option>`).join('')}${missingOpt(emp.qualification_id, emp.qualification_name, masters.qualifications)}
                                    </select>
                                    <button type="button" class="btn-dropdown-master" onclick="window.openQuickMasterModal('qualifications', 'शैक्षिक योग्यता')">🏢</button>
                                </div>
                            </td>
                            <td class="form-field-label">परिवारको सम्पर्क नं:</td>
                            <td>
                                <input type="text" id="f-family-contact" class="form-field-input font-monospace" value="${esc(emp.family_contact_number || '')}" placeholder="98XXXXXXXX" maxlength="10" autocomplete="off" lang="en" dir="ltr" inputmode="numeric">
                            </td>
                            <td class="form-field-label">सुरु नियुक्ती:</td>
                            <td>
                                <div class="nepali-date-wrapper">
                                    <input type="text" id="f-initial-app" class="form-field-input nepali-date-input" value="${esc(emp.initial_appointment_date || '')}">
                                    <span class="nepali-date-btn" title="पात्रो खोल्नुहोस्"><i class="fa-solid fa-calendar-days"></i></span>
                                </div>
                            </td>
                        </tr>

                        <!-- Row 10 -->
                        <tr>
                            <td class="form-field-label">शाखा:</td>
                            <td>
                                <div class="select-with-icon">
                                    <select id="f-department" class="form-field-select">
                                        <option value="">-- छान्नुहोस् --</option>
                                        ${(masters.departments || []).map(dp => `<option value="${esc(dp.id)}" ${emp.department_id == dp.id ? 'selected':''}>${esc(dp.name_ne)}</option>`).join('')}${missingOpt(emp.department_id, emp.department_name, masters.departments)}
                                    </select>
                                    <button type="button" class="btn-dropdown-master" onclick="window.openQuickMasterModal('departments', 'शाखा')">🏢</button>
                                </div>
                            </td>
                            <td class="form-field-label">जन्म मिति:</td>
                            <td>
                                <div class="nepali-date-wrapper">
                                    <input type="text" id="f-dob" class="form-field-input nepali-date-input" value="${esc(emp.dob || '')}">
                                    <span class="nepali-date-btn" title="पात्रो खोल्नुहोस्"><i class="fa-solid fa-calendar-days"></i></span>
                                </div>
                            </td>
                            <td class="form-field-label">उमेर:</td>
                            <td>
                                <span id="f-age-text" class="fw-bold ${emp.age >= 57 ? 'text-danger' : 'text-dark'} font-devanagari ps-2">
                                    ${emp.age ? esc(emp.age) + ' वर्ष' : '........'}
                                    ${emp.age >= 57 ? `<span class="badge bg-danger ms-1 font-devanagari" style="font-size:0.7rem;"><i class="fa-solid fa-triangle-exclamation me-1"></i>५७+ पुगेको</span>` : ''}
                                </span>
                            </td>
                        </tr>

                        <!-- Row 11: a ward_user sees only the employees of the own ward -->
                        <tr>
                            <td class="form-field-label">वडा:</td>
                            <td>
                                <select id="f-ward" class="form-field-select" title="वडा कार्यालयमा कार्यरत भए वडा छान्नुहोस्। त्यही वडाको Ward User ले यो कर्मचारी देख्छ।">
                                    ${wardOptions(emp)}
                                </select>
                            </td>
                            <td colspan="4" class="small text-muted font-devanagari ps-2">वडा कार्यालयको कर्मचारी भए मात्र छान्नुहोस्।</td>
                        </tr>
                    </table>

                    <div class="emp-action-bar">
                        <div class="emp-count-text">
                            कर्मचारी संख्या: <span class="badge bg-primary px-2 py-1 fs-6 font-devanagari">${totalCount}</span>
                        </div>

                        <div class="action-buttons-group">
                            <div class="input-group input-group-sm" style="width: 170px;">
                                <input type="text" id="quick-search-box" class="form-control form-control-sm" placeholder="नाम/कोड..." value="${esc(filterState.search || '')}">
                                <button type="button" class="btn btn-ref-search" id="btn-ref-search">Search</button>
                            </div>

                            <button type="button" class="btn-ref btn-ref-multi ${activeFilterCount > 0 ? 'border border-warning' : ''}" id="btn-ref-multifilter">
                                Filter ${activeFilterCount > 0 ? `<span class="badge bg-warning text-dark ms-1">${activeFilterCount}</span>` : ''}
                            </button>
                            <button type="button" class="btn-ref btn-ref-excel ${can('employees.export') ? '' : 'd-none'}" id="btn-ref-excel" title="एक्सेल/CSV डाउनलोड (Export) गर्नुहोस्">Excel</button>
                            <button type="button" class="btn-ref btn-ref-import ${can('employees.import') ? '' : 'd-none'}" id="btn-ref-import" title="एक्सेल/CSV बाट कर्मचारीहरू इम्पोर्ट गर्नुहोस्"><i class="fa-solid fa-file-import me-1"></i>Import</button>
                            <button type="button" class="btn-ref btn-ref-new ${canWriteEmp ? '' : 'd-none'}" id="btn-ref-new">New</button>
                            <button type="button" class="btn-ref btn-ref-save ${canWriteEmp ? '' : 'd-none'}" id="btn-ref-save">Save</button>
                            <button type="button" class="btn-ref btn-ref-update ${canWriteEmp ? '' : 'd-none'}" id="btn-ref-update">Update</button>
                            <button type="button" class="btn-ref btn-ref-delete ${can('employees.delete') ? '' : 'd-none'}" id="btn-ref-delete">Delete</button>
                            <button type="button" class="btn-ref btn-ref-exit" onclick="window.print()">Exit</button>
                        </div>
                    </div>
                </form>
            </div>

            <!-- Employee List Table Below -->
            <div class="gov-panel mt-4">
                <div class="gov-panel-header d-flex justify-content-between align-items-center flex-wrap gap-2">
                    <div>
                        <span class="gov-panel-title">
                            <i class="fa-solid fa-list me-1"></i> कर्मचारी अभिलेख सूची (तलको कुनै पनि कर्मचारीमा क्लिक गरी माथिको फारममा सम्पादन गर्न सकिन्छ)
                        </span>
                        <span class="badge bg-danger-subtle text-danger border border-danger-subtle ms-2 font-devanagari" style="font-size:0.75rem;">
                            <i class="fa-solid fa-circle text-danger me-1"></i>रातो पङ्क्ति (Red Signal): ५७ वर्ष पुगिसकेका कर्मचारी
                        </span>
                    </div>
                    <button class="btn btn-sm btn-outline-secondary" onclick="window.print()">
                        <i class="fa-solid fa-print"></i> प्रिन्ट
                    </button>
                </div>
                <div class="table-responsive">
                    <table class="table-gov table-gov-wide">
                        <thead>
                            <tr>
                                <th class="sticky-col-sn">क्र.सं.</th>
                                <th class="sticky-col-code">कर्मचारी कोड</th>
                                <th class="sticky-col-name">कर्मचारीको नाम</th>
                                <th>उमेर</th>
                                <th>लिङ्ग</th>
                                <th>पदको कोड</th>
                                <th>पद</th>
                                <th>तह</th>
                                <th>सेवा</th>
                                <th>समूह</th>
                                <th>शैक्षिक योग्यता</th>
                                <th>शाखा</th>
                                <th>कार्यालय</th>
                                <th>स्थायी/करार</th>
                                <th>सेवाको किसिम</th>
                                <th>दरबन्दी</th>
                                <th>बहाल विदा वा अन्य</th>
                                <th>ई-मेल</th>
                                <th>मोबाईल नं</th>
                                <th>यस कार्यालयमा आएको कार्यालय</th>
                                <th>परिवारको सम्पर्क नं</th>
                                <th>सुरु नियुक्ती</th>
                                <th>हालको पदमा नियुक्ति</th>
                                <th>हालको पदमा हाजिर</th>
                                <th>यस कार्यालयमा हाजिर</th>
                                <th>रमानाभई आएको मिति</th>
                                <th>कर्मचारी संकेत नं</th>
                                <th>संचयकोष नं</th>
                                <th>सा.जि.विमा नं</th>
                                <th>लगानीकोष नं</th>
                                <th>जन्म मिति</th>
                                <th>स्थिति</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${employees.map((e, idx) => {
                                const empAge = Number(e.computed_age) || ePalikaDB.calculateBsAge(e.dob) || Number(e.age) || 0;
                                const is57Plus = empAge >= 57;
                                const rowClass = is57Plus ? 'table-row-57-alert' : (emp.id == e.id ? 'table-primary':'');

                                return `
                                    <tr style="cursor:pointer;" class="emp-row-select ${rowClass}" data-id="${Number(e.id)}" title="${is57Plus ? 'चेतावनी: ५७ वर्ष पुगिसकेको (अनिवार्य अवकाश निकट)' : 'विवरण सम्पादन गर्न क्लिक गर्नुहोस्'}">
                                        <td class="sticky-col-sn">${esc(e.serial_number || ((employeePage - 1) * EMPLOYEE_PAGE_SIZE + idx + 1))}</td>
                                        <td class="sticky-col-code"><span class="badge bg-light text-dark border">${esc(e.employee_code)}</span></td>
                                        <td class="sticky-col-name emp-name-cell">
                                            <span class="fw-bold ${is57Plus ? 'text-danger' : 'text-primary'}">${esc(e.full_name_ne)}</span>
                                            ${is57Plus ? `<span class="badge bg-danger text-white ms-1 font-devanagari" style="font-size:0.68rem;"><i class="fa-solid fa-triangle-exclamation me-1"></i>५७+ वर्ष</span>` : ''}
                                        </td>
                                        <td>${empAge > 0 ? `<span class="${is57Plus ? 'fw-bold text-danger' : 'text-dark'}">${esc(empAge)} वर्ष</span>` : '-'}</td>
                                        <td>${showWord(e.gender, GENDERS)}</td>
                                        <td><span class="badge bg-secondary-subtle text-dark">${esc(e.position_code || '-')}</span></td>
                                        <td>${esc(e.designation_name || '-')}</td>
                                        <td>${esc(e.level_name || '-')}</td>
                                        <td>${esc(e.service_name || '-')}</td>
                                        <td>${esc(e.group_name || '-')}</td>
                                        <td>${esc(e.qualification_name || '-')}</td>
                                        <td>${esc(e.department_name || '-')}</td>
                                        <td>${esc(e.office_name || '-')}</td>
                                        <td><span class="badge bg-info-subtle text-dark">${esc(e.employment_type_name || '-')}</span></td>
                                        <td>${esc(e.service_type_name || '-')}</td>
                                        <td><span class="badge ${e.staff_quota === 'हो' ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-dark'}">${showWord(e.staff_quota, QUOTAS)}</span></td>
                                        <td><span class="badge bg-primary-subtle text-primary">${esc(e.duty_status || '-')}</span></td>
                                        <td>${e.email ? `<a href="mailto:${esc(encodeURIComponent(e.email).replace(/%40/g, '@'))}" class="text-decoration-none text-muted">${esc(e.email)}</a>` : '-'}</td>
                                        <td><span class="font-monospace">${esc(e.mobile_number || '-')}</span></td>
                                        <td>${esc(e.transferred_from_office || '-')}</td>
                                        <td><span class="font-monospace">${esc(e.family_contact_number || '-')}</span></td>
                                        <td><span class="badge bg-light text-dark border font-monospace">${esc(e.initial_appointment_date || '-')}</span></td>
                                        <td><span class="badge bg-light text-dark border font-monospace">${esc(e.current_position_appointment_date || '-')}</span></td>
                                        <td><span class="badge bg-light text-dark border font-monospace">${esc(e.current_position_joining_date || '-')}</span></td>
                                        <td><span class="badge bg-light text-dark border font-monospace">${esc(e.current_office_joining_date || '-')}</span></td>
                                        <td><span class="badge bg-light text-dark border font-monospace">${esc(e.transfer_release_date || '-')}</span></td>
                                        <td><span class="font-monospace">${esc(e.personnel_sheet_roll_no || '-')}</span></td>
                                        <td><span class="font-monospace">${esc(e.provident_fund_no || '-')}</span></td>
                                        <td><span class="font-monospace">${esc(e.cit_insurance_no || '-')}</span></td>
                                        <td><span class="font-monospace">${esc(e.investment_fund_no || '-')}</span></td>
                                        <td><span class="badge bg-light text-dark border font-monospace">${esc(e.dob || '-')}</span></td>
                                        <td>
                                            ${is57Plus 
                                                ? `<span class="badge bg-danger font-devanagari"><i class="fa-solid fa-bell me-1"></i>५७+ (अवकाश निकट)</span>` 
                                                : `<span class="badge bg-success-subtle text-success">कार्यरत</span>`
                                            }
                                        </td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
                ${totalPages > 1 ? `
                <div class="d-flex justify-content-between align-items-center p-2 small font-devanagari">
                    <span>पृष्ठ ${employeePage} / ${totalPages} (कुल ${totalCount} जना)</span>
                    <div class="btn-group btn-group-sm">
                        <button type="button" class="btn btn-outline-secondary" id="btn-emp-prev" ${employeePage <= 1 ? 'disabled' : ''}>« अघिल्लो</button>
                        <button type="button" class="btn btn-outline-secondary" id="btn-emp-next" ${employeePage >= totalPages ? 'disabled' : ''}>अर्को »</button>
                    </div>
                </div>` : ''}
            </div>
        `;

        attachEmployeeRefEvents();
        // Phase 4: photo widget for the selected employee (read for employees.read, change for employees.write)
        if (window.ePalikaAdmin && selectedEmployeeId && can('employees.read')) {
            window.ePalikaAdmin.mountPhotoWidget(document.getElementById('ref-employee-form'), selectedEmployeeId, { canEdit: can('employees.write'), showToast });
        }
        const prev = document.getElementById('btn-emp-prev');
        const next = document.getElementById('btn-emp-next');
        if (prev) prev.addEventListener('click', () => { employeePage = Math.max(1, employeePage - 1); renderEmployeesTab(); });
        if (next) next.addEventListener('click', () => { employeePage += 1; renderEmployeesTab(); });
        } catch (err) {
            console.error('Fatal renderEmployeesTab error:', err);
            if (seq !== employeeRenderSeq) return;
            targetContainer.innerHTML = errorPanelHtml('कर्मचारी विवरण लोड गर्दा प्राविधिक त्रुटि भयो', err);
        }
    }

    // =========================================================================
    // Universal English Enforcers for Phone & Email (Physical Key Interception)
    // Guarantees English numbers and letters regardless of OS/virtual keyboard layout
    // =========================================================================
    const NEP_DIGITS_TO_ENG = {
        '०':'0','१':'1','२':'2','३':'3','४':'4','५':'5','६':'6','७':'7','८':'8','९':'9',
        '０':'0','１':'1','２':'2','३':'3','४':'4','５':'5','６':'6','７':'7','८':'8','९':'9'
    };

    const DEVANAGARI_TO_ENG_EMAIL = {
        '०':'0','१':'1','२':'2','३':'3','४':'4','५':'5','६':'6','७':'7','८':'8','९':'9',
        'क':'k','ख':'kh','ग':'g','घ':'gh','ङ':'ng',
        'च':'c','छ':'ch','ज':'j','झ':'jh','ञ':'n',
        'ट':'t','ठ':'th','ड':'d','ढ':'dh','ण':'n',
        'त':'t','थ':'th','द':'d','ध':'dh','न':'n',
        'प':'p','फ':'f','ब':'b','भ':'bh','म':'m',
        'य':'y','र':'r','ल':'l','व':'w','श':'sh','ष':'sh','स':'s','ह':'h',
        'ा':'a','ि':'i','ी':'i','ु':'u','ू':'u','ृ':'ri','े':'e','ै':'ai','ो':'o','ौ':'au',
        'अ':'a','आ':'a','इ':'i','ई':'i','उ':'u','ऊ':'u','ए':'e','ऐ':'ai','ओ':'o','औ':'au',
        '्':'','ं':'','ँ':'','ः':'','।':'.','॥':'.'
    };

    function enforceEnglishPhone(id) {
        const inp = document.getElementById(id);
        if (!inp || inp.__englishPhoneEnforced) return;
        inp.__englishPhoneEnforced = true;

        // Physical key interception: guarantees English numbers regardless of OS keyboard layout!
        inp.addEventListener('keydown', function(e) {
            // Allow control shortcuts (Ctrl+A, Ctrl+C, Ctrl+V, etc.)
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            // Allow navigation keys
            if (['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter', 'Home', 'End'].includes(e.key)) return;

            let digit = null;
            // Physical top-row digits
            if (e.code && e.code.startsWith('Digit') && !e.shiftKey) {
                digit = e.code.replace('Digit', '');
            }
            // Physical numpad digits
            else if (e.code && e.code.startsWith('Numpad') && !isNaN(e.code.replace('Numpad', ''))) {
                digit = e.code.replace('Numpad', '');
            }
            // Fallback to key
            else if (/^[0-9]$/.test(e.key)) {
                digit = e.key;
            }
            // Fallback to Nepali digit
            else if (NEP_DIGITS_TO_ENG[e.key]) {
                digit = NEP_DIGITS_TO_ENG[e.key];
            }

            if (digit !== null && digit.length === 1 && digit >= '0' && digit <= '9') {
                e.preventDefault();
                const start = this.selectionStart;
                const end = this.selectionEnd;
                const cur = this.value;
                const nextVal = cur.slice(0, start) + digit + cur.slice(end);
                if (nextVal.length <= 10) {
                    this.value = nextVal;
                    this.setSelectionRange(start + 1, start + 1);
                    this.dispatchEvent(new Event('input', { bubbles: true }));
                }
                return;
            }

            // Block any other key (e.g. Nepali letters or symbols)
            e.preventDefault();
        });

        // Fallback sanitizer on input, paste, and blur
        const sanitize = function() {
            if (untouched(inp)) return;
            let val = inp.value;
            val = val.replace(/[०-९]/g, ch => NEP_DIGITS_TO_ENG[ch] || ch);
            val = val.replace(/[^0-9]/g, '');
            if (val.length > 10) val = val.slice(0, 10);
            if (inp.value !== val) {
                inp.value = val;
            }
        };
        inp.addEventListener('input', sanitize);
        inp.addEventListener('keyup', sanitize);
        inp.addEventListener('paste', () => setTimeout(sanitize, 10));
        inp.addEventListener('blur', sanitize);
    }

    function enforceEnglishEmail(id) {
        const inp = document.getElementById(id);
        if (!inp) return;

        // Selection APIs are not supported by input[type="email"] in all browsers.
        // Keep this field as text so the custom keyboard can safely use selectionStart
        // and setSelectionRange, while inputMode and pattern preserve email guidance.
        inp.type = 'text';
        inp.inputMode = 'email';
        inp.autocomplete = 'email';
        inp.pattern = '[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}';
        inp.title = 'कृपया सही Email Address राख्नुहोस्।';

        if (inp.__englishEmailEnforced) return;
        inp.__englishEmailEnforced = true;

        // Physical key interception: guarantees English email regardless of OS keyboard layout!
        inp.addEventListener('keydown', function(e) {
            // Allow control shortcuts (Ctrl+A, Ctrl+C, Ctrl+V, etc.)
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            // Allow navigation keys
            if (['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter', 'Home', 'End'].includes(e.key)) return;

            let charToInsert = null;

            // Physical letters KeyA - KeyZ
            if (e.code && e.code.startsWith('Key')) {
                charToInsert = e.code.replace('Key', '').toLowerCase();
            }
            // Physical top-row digits and @ symbol
            else if (e.code && e.code.startsWith('Digit')) {
                const digitNum = e.code.replace('Digit', '');
                if (e.shiftKey) {
                    if (digitNum === '2') charToInsert = '@';
                } else {
                    charToInsert = digitNum;
                }
            }
            // Physical numpad digits
            else if (e.code && e.code.startsWith('Numpad') && !isNaN(e.code.replace('Numpad', ''))) {
                charToInsert = e.code.replace('Numpad', '');
            }
            // Period / Dot
            else if (e.code === 'Period' || e.code === 'NumpadDecimal') {
                charToInsert = '.';
            }
            // Hyphen / Underscore
            else if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
                charToInsert = e.shiftKey ? '_' : '-';
            }
            // Plus
            else if (e.code === 'Equal' && e.shiftKey) {
                charToInsert = '+';
            }
            // Fallbacks from key string
            else if (['@', '.', '_', '-', '+'].includes(e.key)) {
                charToInsert = e.key;
            } else if (/^[a-zA-Z0-9]$/.test(e.key)) {
                charToInsert = e.key.toLowerCase();
            }

            if (charToInsert !== null) {
                e.preventDefault();
                const start = this.selectionStart;
                const end = this.selectionEnd;
                const cur = this.value;
                this.value = cur.slice(0, start) + charToInsert + cur.slice(end);
                this.setSelectionRange(start + 1, start + 1);
                this.dispatchEvent(new Event('input', { bubbles: true }));
                return;
            }

            // Block spaces or invalid characters
            if (e.key === ' ' || e.code === 'Space') {
                e.preventDefault();
            }
        });

        // Fallback sanitizer for paste, mobile input, and blur
        const sanitize = function() {
            if (untouched(inp)) return;
            let val = inp.value;
            let result = '';
            for (let i = 0; i < val.length; i++) {
                const ch = val[i];
                if (DEVANAGARI_TO_ENG_EMAIL[ch] !== undefined) {
                    result += DEVANAGARI_TO_ENG_EMAIL[ch];
                } else if (NEP_DIGITS_TO_ENG[ch] !== undefined) {
                    result += NEP_DIGITS_TO_ENG[ch];
                } else {
                    result += ch;
                }
            }
            result = result.toLowerCase().replace(/[^a-z0-9@._+-]/g, '');
            if (inp.value !== result) {
                inp.value = result;
            }
        };
        inp.addEventListener('input', sanitize);
        inp.addEventListener('keyup', sanitize);
        inp.addEventListener('paste', () => setTimeout(sanitize, 10));
        inp.addEventListener('blur', sanitize);
    }

    function attachEmployeeRefEvents() {
        rememberLoaded(document.getElementById('ref-employee-form'));
        // Live Smart Nepali Unicode Transliteration for Employee Name
        const nameInput = document.getElementById('f-name-ne');
        const badgeToggle = document.getElementById('badge-toggle-unicode');
        if (nameInput && window.NepaliUnicode) {
            const unicodeCtrl = NepaliUnicode.attach(nameInput, {
                showToggle: false,
                enabled: true
            });
            if (badgeToggle && unicodeCtrl) {
                badgeToggle.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const isEn = unicodeCtrl.toggle();
                    badgeToggle.className = `unicode-badge-indicator ${isEn ? 'active' : 'inactive'}`;
                    badgeToggle.innerHTML = isEn ? '<i class="fa-solid fa-keyboard me-1"></i>क' : '<i class="fa-solid fa-font me-1"></i>En';
                    badgeToggle.title = isEn ? 'नेपाली युनिकोड चालू छ (क्लिक गर्दा English हुन्छ)' : 'English चालू छ (क्लिक गर्दा नेपाली युनिकोड हुन्छ)';
                    nameInput.focus();
                });
            }
        }

        // Live Smart Nepali Unicode for Transferred-from Office
        const prevOfficeInput = document.getElementById('f-transferred-from');
        if (prevOfficeInput && window.NepaliUnicode) {
            NepaliUnicode.attach(prevOfficeInput, { showToggle: false, enabled: true });
        }

        // Attach Nepali Bikram Sambat Date Pickers
        const dateInputIds = ['f-curr-app-date', 'f-curr-join-date', 'f-office-join-date', 'f-transfer-date', 'f-initial-app', 'f-dob'];
        dateInputIds.forEach(id => {
            const inp = document.getElementById(id);
            if (inp && window.NepaliDatePicker) {
                NepaliDatePicker.attach(inp);
            }
        });

        // Age auto-calculation from BS birthdate
        const dobInput = document.getElementById('f-dob');
        const ageText = document.getElementById('f-age-text');
        if (dobInput && ageText) {
            const calcAge = () => {
                if (dobInput.value) {
                    const nepToEng = {'०':'0','१':'1','२':'2','३':'3','४':'4','५':'5','६':'6','७':'7','८':'8','९':'9'};
                    const clean = dobInput.value.replace(/[०-९]/g, ch => nepToEng[ch] || ch);
                    const parts = clean.split(/[-/]/);
                    const yr = parseInt(parts[0], 10);
                    if (yr >= 1990 && yr <= 2095) {
                        const currentBsYear = ePalikaDB.currentBsYear();   // W-2: was fixed to 2083
                        const age = currentBsYear - yr;
                        if (age >= 57) {
                            ageText.className = 'fw-bold text-danger font-devanagari ps-2';
                            ageText.innerHTML = `${age} वर्ष <span class="badge bg-danger ms-1 font-devanagari" style="font-size:0.7rem;"><i class="fa-solid fa-triangle-exclamation me-1"></i>५७+ पुगेको</span>`;
                        } else {
                            ageText.className = 'fw-bold text-dark font-devanagari ps-2';
                            ageText.textContent = (age > 0 ? age : 0) + ' वर्ष';
                        }
                    }
                }
            };
            dobInput.addEventListener('input', calcAge);
            dobInput.addEventListener('change', calcAge);
        }
        // Enforce English Numbers & Email
        enforceEnglishPhone('f-mobile');
        enforceEnglishPhone('f-family-contact');
        enforceEnglishEmail('f-email');

        // Uppercase and direct manual typing for Position Code (पदको कोड)
        const posCodeInp = document.getElementById('f-pos-code');
        if (posCodeInp) {
            posCodeInp.addEventListener('input', function() {
                this.value = this.value.toUpperCase();
            });
        }

        const btnShowAll = document.getElementById('btn-show-all-records');
        if (btnShowAll) {
            btnShowAll.addEventListener('click', () => {
                filterState = {};
                employeePage = 1;
                renderEmployeesTab();
                showToast('सबै रेकर्डहरू देखाइयो।', 'info');
            });
        }

        document.querySelectorAll('.emp-row-select').forEach(row => {
            row.addEventListener('click', function() {
                selectedEmployeeId = Number(this.getAttribute('data-id'));
                renderEmployeesTab();
            });
        });

        const btnSearch = document.getElementById('btn-ref-search');
        const quickSearch = document.getElementById('quick-search-box');
        if (btnSearch && quickSearch) {
            const doSearch = () => {
                filterState.search = quickSearch.value.trim();
                employeePage = 1;
                renderEmployeesTab();
            };
            btnSearch.addEventListener('click', doSearch);
            quickSearch.addEventListener('keypress', (e) => { if (e.key === 'Enter') doSearch(); });
        }

        const btnMulti = document.getElementById('btn-ref-multifilter');
        if (btnMulti) btnMulti.addEventListener('click', openMultiFilterModal);

        const btnExcel = document.getElementById('btn-ref-excel');
        if (btnExcel) btnExcel.addEventListener('click', exportEmployeesToCSV);

        const btnImport = document.getElementById('btn-ref-import');
        if (btnImport) btnImport.addEventListener('click', openExcelImportModal);

        const btnNew = document.getElementById('btn-ref-new');
        if (btnNew) {
            btnNew.addEventListener('click', () => {
                selectedEmployeeId = null;
                const form = document.getElementById('ref-employee-form');
                if (form) {
                    // Blank out all text, date, and email input fields completely (Point 8)
                    form.querySelectorAll('input').forEach(inp => {
                        inp.value = '';
                    });

                    // Reset all dropdown selects to their initial option
                    form.querySelectorAll('select').forEach(sel => {
                        sel.selectedIndex = 0;
                    });
                    rememberLoaded(form);

                    // Reset age text display
                    const ageText = document.getElementById('f-age-text');
                    if (ageText) ageText.textContent = '........';

                    // Remove active highlight from any selected row in table
                    document.querySelectorAll('.emp-row-select').forEach(r => r.classList.remove('table-primary', 'table-active'));

                    // Focus on Employee Name input for instant typing
                    const nameInput = document.getElementById('f-name-ne');
                    if (nameInput) nameInput.focus();

                    showToast('नयाँ कर्मचारी फारम तयार भयो। सबै फिल्डहरू खाली गरिएको छ।', 'info');
                }
            });
        }

        const btnSave = document.getElementById('btn-ref-save');
        if (btnSave) btnSave.addEventListener('click', () => saveOrUpdateEmployee(false));

        const btnUpdate = document.getElementById('btn-ref-update');
        if (btnUpdate) btnUpdate.addEventListener('click', () => saveOrUpdateEmployee(true));

        const btnDelete = document.getElementById('btn-ref-delete');
        if (btnDelete) {
            btnDelete.addEventListener('click', async () => {
                let emp = null;
                try {
                    if (selectedEmployeeId) {
                        emp = lastEmployeeList.find(e => Number(e.id) === Number(selectedEmployeeId)) || await ePalikaDB.getEmployeeById(selectedEmployeeId);
                    } else {
                        const currentCode = document.getElementById('f-emp-code')?.value.trim();
                        if (currentCode) {
                            const found = await ePalikaDB.fetchEmployees({ search: currentCode }, 1, 50);
                            emp = found.items.find(e => String(e.employee_code || '').toLowerCase() === currentCode.toLowerCase()) || null;
                        }
                    }
                } catch (err) {
                    showToast(err.message, 'error');
                    return;
                }
                if (!emp) {
                    showToast('कृपया हटाउनको लागि पहिले तलको सूचीबाट कर्मचारी छनोट गर्नुहोस् वा कोड राख्नुहोस्।', 'error');
                    return;
                }
                openDeleteEmployeeModal(emp);
            });
        }
    }

    function openDeleteEmployeeModal(emp) {
        const mount = document.getElementById('delete-modal-mount');
        if (!mount) return;

        mount.innerHTML = `
            <div class="modal fade show d-block" style="background: rgba(0,0,0,0.6);" tabindex="-1">
                <div class="modal-dialog modal-dialog-centered">
                    <div class="modal-content border-0 shadow-lg">
                        <div class="modal-header bg-danger text-white py-2">
                            <h6 class="modal-title font-devanagari text-white mb-0">
                                <i class="fa-solid fa-triangle-exclamation me-2"></i> कर्मचारी रेकर्ड मेटाउने निश्चितता
                            </h6>
                            <button type="button" class="btn-close btn-close-white" onclick="document.getElementById('delete-modal-mount').innerHTML='';"></button>
                        </div>
                        <div class="modal-body p-4 bg-light">
                            <div class="p-3 bg-white border border-danger-subtle rounded mb-3">
                                <div class="d-flex justify-content-between align-items-center mb-1">
                                    <span class="fw-bold text-dark font-devanagari fs-6">${esc(emp.full_name_ne)}</span>
                                    <span class="badge bg-danger">${esc(emp.employee_code)}</span>
                                </div>
                                <div class="small text-muted">
                                    पद: <strong>${esc(emp.designation_name || '-')}</strong> | शाखा: <strong>${esc(emp.department_name || '-')}</strong>
                                </div>
                            </div>

                            <form id="employee-delete-confirm-form">
                                <div class="mb-3">
                                    <label class="form-label fw-bold small text-dark font-devanagari">
                                        मेटाउने रेकर्डको कोड नं. राख्नुहोस्:
                                    </label>
                                    <input type="text" id="modal-delete-confirm-code" class="form-control fw-bold font-monospace" placeholder="उदा: ${esc(emp.employee_code)}" required autocomplete="off">
                                    <div class="form-text small text-muted">रेकर्ड मेटाउन निश्चित गर्न माथिको कर्मचारी कोड (<code>${esc(emp.employee_code)}</code>) टाइप गर्नुहोस्।</div>
                                </div>

                                <div class="mb-4">
                                    <label class="form-label fw-bold small text-dark font-devanagari">
                                        रेकर्ड मेट्नुपर्ने कारण:
                                    </label>
                                    <select id="modal-delete-reason" class="form-select fw-bold" required>
                                        <option value="">-- कारण छान्नुहोस् --</option>
                                        <option value="सरुवा">सरुवा (Transfer)</option>
                                        <option value="अवकाश">अवकाश (Retirement)</option>
                                        <option value="सेवा समाप्त">सेवा समाप्त (Service Terminated / Resignation)</option>
                                        <option value="गल्तीले प्रविष्टि">गल्तीले प्रविष्टि (Entry Error)</option>
                                        <option value="अन्य">अन्य (Other)</option>
                                    </select>
                                </div>

                                <div class="d-flex justify-content-end gap-2">
                                    <button type="button" class="btn btn-secondary btn-sm px-3" onclick="document.getElementById('delete-modal-mount').innerHTML='';">
                                        Cancel (रद्द)
                                    </button>
                                    <button type="submit" class="btn btn-danger btn-sm fw-bold px-4" id="btn-confirm-emp-delete">
                                        <i class="fa-solid fa-trash me-1"></i> Delete (मेटाउनुहोस्)
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            </div>
        `;

        document.getElementById('modal-delete-confirm-code').focus();

        document.getElementById('employee-delete-confirm-form').addEventListener('submit', async function(e) {
            e.preventDefault();
            const enteredCode = document.getElementById('modal-delete-confirm-code').value.trim();
            const reason = document.getElementById('modal-delete-reason').value;

            if (enteredCode.toUpperCase() !== emp.employee_code.trim().toUpperCase()) {
                alert(`त्रुटि: तपाईंले प्रविष्ट गरेको कोड '${enteredCode}' र कर्मचारीको कोड '${esc(emp.employee_code)}' मिलेन। कृपया सही कोड टाइप गर्नुहोस्।`);
                return;
            }

            if (!reason) { showToast('मेटाउने कारण छान्नुहोस्। केही मेटाइएको छैन।', 'error'); return; }   // round 4.4

            const btnDel = document.getElementById('btn-confirm-emp-delete');
            if (btnDel.disabled) return;
            setBusy(btnDel, true);
            try {
                await ePalikaDB.deleteEmployee(emp.id, reason, emp.updated_at);
                mount.innerHTML = '';
                selectedEmployeeId = null;
                showToast(`कर्मचारी '${esc(emp.full_name_ne)}' (${esc(emp.employee_code)}) को रेकर्ड सफलतापूर्वक मेटाइयो (कारण: ${reason})।`, 'success');
                renderEmployeesTab();
            } catch (err) {
                showToast(err.message, 'error');
                if (isStale(err)) { mount.innerHTML = ''; renderEmployeesTab(); return; }
                setBusy(btnDel, false);
            }
        });
    }

    // field sent to the server -> box of the employee form
    const FIELD_ELEMENTS = {
        employee_code: 'f-emp-code', serial_number: 'f-serial-no', full_name_ne: 'f-name-ne', gender: 'f-gender', dob: 'f-dob', age: 'f-dob', position_code: 'f-pos-code',
        office_id: 'f-office', employment_type_id: 'f-employment-type', service_type_id: 'f-service-type', designation_id: 'f-designation', level_id: 'f-level', service_id: 'f-service',
        group_id: 'f-group', qualification_id: 'f-qualification', department_id: 'f-department', ward_id: 'f-ward', staff_quota: 'f-staff-quota', duty_status: 'f-duty-status', email: 'f-email',
        mobile_number: 'f-mobile', family_contact_number: 'f-family-contact', transferred_from_office: 'f-transferred-from', current_position_appointment_date: 'f-curr-app-date',
        current_position_joining_date: 'f-curr-join-date', current_office_joining_date: 'f-office-join-date', transfer_release_date: 'f-transfer-date', initial_appointment_date: 'f-initial-app',
        personnel_sheet_roll_no: 'f-sheet-roll', provident_fund_no: 'f-pf-no', cit_insurance_no: 'f-cit-no', investment_fund_no: 'f-inv-no'
    };

    let employeeSaveInFlight = false;

    /**
     * W-1: the code typed in a "new employee" form belongs to a stored person. The form writes NOTHING to that person.
     * After the user agrees, the stored record is opened, and only the boxes the user changed are put on top of it.
     * Saving is then the ordinary Update: changed boxes only (an emptied box clears that field), with the version of the record just read.
     */
    async function openStoredForUsedCode(id, code, name) {
        const stored = await ePalikaDB.getEmployeeById(id);          // the server checks the right to see it
        if (!stored || String(stored.employee_code || '').trim().toUpperCase() !== code.toUpperCase()) throw new Error(`कोड '${code}' को रेकर्ड खोल्न सकिएन। केही परिवर्तन गरिएन।`);
        const other = String(stored.full_name_ne || '').trim() !== name;
        const typed = [...new Set(Object.values(FIELD_ELEMENTS))].map(elId => document.getElementById(elId)).filter(el => el && el.id !== 'f-emp-code' && !untouched(el)).map(el => [el.id, el.value]);
        const ok = confirm(`कर्मचारी कोड '${code}' पहिले नै '${stored.full_name_ne}' को हो। केही सुरक्षित गरिएको छैन।\n`
            + (other ? `\nसावधान: फारममा नाम '${name}' छ। फरक व्यक्ति हो भने Cancel थिचेर अर्को कोड राख्नुहोस्।\n` : '')
            + `\n'${stored.full_name_ne}' को रेकर्ड खोल्ने? तपाईंले फेरेका कोठा मात्र त्यसमा राखिनेछन्। जाँचेर Update थिचेपछि मात्र सुरक्षित हुन्छ।`);
        if (!ok) { showToast('केही परिवर्तन गरिएन।', 'info'); return; }
        selectedEmployeeId = Number(id);
        await renderEmployeesTab();
        const codeBox = document.getElementById('f-emp-code');
        if (selectedEmployeeId !== Number(id) || !codeBox || codeBox.value.trim().toUpperCase() !== code.toUpperCase()) throw new Error(`कोड '${code}' को रेकर्ड खोल्न सकिएन। केही परिवर्तन गरिएन।`);
        typed.forEach(([elId, value]) => {
            const el = document.getElementById(elId), before = el.value;
            el.value = value;
            if (el.value !== value) el.value = before;               // a list without that choice keeps the stored one
            if (elId === 'f-dob') el.dispatchEvent(new Event('input'));   // the age beside the box
        });
        showToast(`'${stored.full_name_ne}' को रेकर्ड खोलियो। अझै सुरक्षित भएको छैन; जाँचेर Update थिच्नुहोस्।`, 'info');
    }

    async function saveOrUpdateEmployee(isUpdate) {
        if (employeeSaveInFlight) return;               // prevent duplicate submissions
        const code = document.getElementById('f-emp-code').value.trim();
        let name = document.getElementById('f-name-ne').value.trim();

        // Ensure any remaining Roman text in employee name is transliterated before saving
        if (name && !(isUpdate && untouched(document.getElementById('f-name-ne'))) && window.NepaliUnicode && /[a-zA-Z]/.test(name)) {
            name = NepaliUnicode.transliterateText(name);
            const nameInp = document.getElementById('f-name-ne');
            if (nameInp) nameInp.value = name;
        }

        const NEP_DIGITS = {'०':'0','१':'1','२':'2','३':'3','४':'4','५':'5','६':'6','७':'7','८':'8','९':'9'};
        const rawMobile = document.getElementById('f-mobile').value.trim();
        const mobile = rawMobile.replace(/[०-९]/g, ch => NEP_DIGITS[ch] || ch).replace(/[^0-9]/g, '');

        if (!code || !name) {
            showToast('कृपया कर्मचारीको कोड र नाम अनिवार्य भर्नुहोस्।', 'error');
            return;
        }
        if (isUpdate && !selectedEmployeeId) {
            showToast('अद्यावधिक गर्न पहिले तलको सूचीबाट कर्मचारी छनोट गर्नुहोस्।', 'error');
            return;
        }

        const posCodeInput = document.getElementById('f-pos-code');
        const posCode = posCodeInput ? posCodeInput.value.trim().toUpperCase() : '';
        // (Typed position codes are registered in the master list by the server.)

        const rawEmail = document.getElementById('f-email').value.trim().toLowerCase();
        const cleanEmail = rawEmail.replace(/[^a-z0-9@._+-]/g, '');
        const rawFamContact = document.getElementById('f-family-contact').value.trim();
        const cleanFamContact = rawFamContact.replace(/[०-९]/g, ch => NEP_DIGITS[ch] || ch).replace(/[^0-9]/g, '');
        const idOrNull = elId => { const v = document.getElementById(elId).value; return v ? Number(v) : null; };

        const data = {
            employee_code: code,
            serial_number: document.getElementById('f-serial-no').value.trim(),
            full_name_ne: name,
            gender: document.getElementById('f-gender').value,
            dob: document.getElementById('f-dob').value.trim(),
            position_code: posCode,
            office_id: idOrNull('f-office'),
            employment_type_id: idOrNull('f-employment-type'),
            service_type_id: idOrNull('f-service-type'),
            designation_id: idOrNull('f-designation'),
            level_id: idOrNull('f-level'),
            service_id: idOrNull('f-service'),
            group_id: idOrNull('f-group'),
            qualification_id: idOrNull('f-qualification'),
            department_id: idOrNull('f-department'),
            ward_id: idOrNull('f-ward'),
            staff_quota: document.getElementById('f-staff-quota').value,
            duty_status: document.getElementById('f-duty-status').value,
            email: cleanEmail,
            mobile_number: mobile,
            family_contact_number: cleanFamContact,
            transferred_from_office: document.getElementById('f-transferred-from').value.trim(),
            current_position_appointment_date: document.getElementById('f-curr-app-date').value.trim(),
            current_position_joining_date: document.getElementById('f-curr-join-date').value.trim(),
            current_office_joining_date: document.getElementById('f-office-join-date').value.trim(),
            transfer_release_date: document.getElementById('f-transfer-date').value.trim(),
            initial_appointment_date: document.getElementById('f-initial-app').value.trim(),
            personnel_sheet_roll_no: document.getElementById('f-sheet-roll').value.trim(),
            provident_fund_no: document.getElementById('f-pf-no').value.trim(),
            cit_insurance_no: document.getElementById('f-cit-no').value.trim(),
            investment_fund_no: document.getElementById('f-inv-no').value.trim()
        };

        // Age is derived from the BS date of birth only when it can be determined; otherwise the
        // stored value is left untouched (never fabricated).
        const derivedAge = ePalikaDB.calculateBsAge(data.dob);
        if (derivedAge !== null) data.age = derivedAge;
        if (isUpdate) {
            Object.keys(data).forEach(k => { if (untouched(document.getElementById(FIELD_ELEMENTS[k]))) delete data[k]; });
            if (!Object.keys(data).length) { showToast('कुनै परिवर्तन छैन।', 'info'); return; }
        }

        const btnSave = document.getElementById('btn-ref-save');
        const btnUpdate = document.getElementById('btn-ref-update');
        employeeSaveInFlight = true;
        setBusy(isUpdate ? btnUpdate : btnSave, true);
        if (btnSave) btnSave.disabled = true;
        if (btnUpdate) btnUpdate.disabled = true;

        try {
            let res;
            if (isUpdate) {
                try {
                    res = await ePalikaDB.updateEmployee(selectedEmployeeId, selectedEmployeeVersion === null ? data : { ...data, expected_updated_at: selectedEmployeeVersion });
                } catch (err) {
                    if (err.status === 409 && err.code === 'STALE_RECORD') {   // C-08: someone else saved first; show their version, keep nothing silently
                        showToast(err.message, 'error');
                        await renderEmployeesTab();
                        return;
                    }
                    throw err;
                }
                showToast(`कर्मचारी '${name}' को विवरण अद्यावधिक (Updated) भयो।`, 'success');
            } else {
                try {
                    res = await ePalikaDB.createEmployee(data);
                    showToast(`नयाँ कर्मचारी '${name}' (${code}) सुरक्षित गरियो।`, 'success');
                } catch (err) {
                    // Previous behaviour silently overwrote the record that owned this code.
                    // Now nothing is written from this form; the stored record is opened for an ordinary Update.
                    if (err.status === 409 && err.code === 'DUPLICATE_CODE' && err.data.existing_id && can('employees.write')) {
                        await openStoredForUsedCode(err.data.existing_id, code, name);
                        return;
                    } else {
                        throw err;
                    }
                }
            }
            selectedEmployeeId = res.id;
            await renderEmployeesTab();
        } catch (err) {
            showToast(firstFieldError(err), 'error');
        } finally {
            employeeSaveInFlight = false;
            const s = document.getElementById('btn-ref-save');
            const u = document.getElementById('btn-ref-update');
            if (s && s.isConnected) { setBusy(s, false); s.disabled = false; }
            if (u && u.isConnected) { setBusy(u, false); u.disabled = false; }
        }
    }

    // =========================================================================
    // 2. सेटिङ (SETTINGS) - SUPER ADMIN EXCLUSIVE ROLE & USER MANAGEMENT
    //    (candidate: all accounts, roles and passwords are managed by the Worker API;
    //     nothing is stored in the browser and no password is ever kept client-side)
    // =========================================================================
    const INSTITUTION_CATEGORY_BY_LABEL = { 'सहकारी': 'cooperative', 'खानेपानी': 'drinking_water', 'वन': 'forest', 'संघसंस्था': 'organization' };

    function generateStrongPassword(length = 14) {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#%+';
        const pick = n => { const a = new Uint32Array(n); crypto.getRandomValues(a); return Array.from(a, x => chars[x % chars.length]).join(''); };
        let p = pick(length);
        while (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) p = pick(length);
        return p;
    }

    function mapAdminUser(u) {
        return {
            id: u.id, user_code: u.username, name: u.fullName, role: ROLE_DISPLAY[u.role] || (u.roleRaw || '-'),
            roleCode: u.role, mobile_number: u.mobileNumber || '-', wardId: u.wardId, status: u.status,
            institutionCategory: u.institutionCategory, institutionId: u.institutionId, version: u.version
        };
    }

    async function renderSettingsTab() {
        const targetContainer = document.getElementById('main-content-display') || mainContainer;
        if (!targetContainer) return;
        targetContainer.innerHTML = loadingHtml();
        const user = getCurrentUserSafe();
        const isSuperAdmin = (user && user.role === 'Super Admin');
        const canManageUsers = can('users.manage');
        let users = [], employees = [];
        try {
            if (canManageUsers) {
                const [u, e] = await Promise.all([ePalikaDB.getUsers(), can('employees.read') ? ePalikaDB.getEmployees({}) : Promise.resolve([])]);
                users = u.map(mapAdminUser);
                employees = e;
            }
        } catch (err) {
            targetContainer.innerHTML = errorPanelHtml('सेटिङ विवरण लोड गर्दा त्रुटि भयो', err);
            return;
        }
        if (activeTab !== 'settings') return;
        const roleAllowed = r => isSuperAdmin || ['Ward User', 'Employee', 'Institution User'].includes(r);
        const wards = ePalikaDB.getWards();

        targetContainer.innerHTML = `
            <!-- Top Role Authority Status Banner -->
            <div class="alert ${isSuperAdmin ? 'alert-danger bg-white border-danger' : 'alert-warning bg-white border-warning'} p-3 mb-4 d-flex align-items-center justify-content-between">
                <div>
                    <h6 class="fw-bold mb-1 font-devanagari ${isSuperAdmin ? 'text-danger' : 'text-dark'}">
                        <i class="fa-solid fa-shield-halved me-2"></i> ${isSuperAdmin ? '👑 Super Admin नियन्त्रण कक्ष: भूमिका (Role) तथा पासवर्ड व्यवस्थापन' : '🔒 सीमित पहुँच: भूमिका परिवर्तन केवल Super Admin ले मात्र गर्न सक्ने'}
                    </h6>
                    <div class="small text-muted">
                        ${isSuperAdmin ?
                            'कुन कर्मचारीलाई कुन Role (Super Admin, Admin/CAO, Ward User, Employee वा Institution) दिने भन्ने सम्पूर्ण अधिकार Super Admin मा सुरक्षित छ।' :
                            (canManageUsers ? 'तपाईं Admin हुनुहुन्छ: Ward User, Employee र Institution User खाता मात्र व्यवस्थापन गर्न सक्नुहुन्छ।' : 'तपाईं सामान्य प्रशासक/प्रयोगकर्ता हुनुहुन्छ। Role परिवर्तन गर्न Super Admin को रूपमा लगईन हुनुपर्नेछ।')
                        }
                    </div>
                </div>
                <div>
                    <span class="badge ${isSuperAdmin ? 'bg-danger' : 'bg-secondary'} font-devanagari fs-6 me-2">
                        तपाईंको भूमिका: ${esc(user ? user.role : '-')}
                    </span>
                    <button type="button" class="btn btn-sm btn-outline-secondary fw-bold me-1" id="btn-change-own-password">
                        <i class="fa-solid fa-key me-1"></i> मेरो पासवर्ड परिवर्तन
                    </button>
                    <button type="button" class="btn btn-sm btn-outline-primary fw-bold" onclick="window.openLoginModal();">
                        <i class="fa-solid fa-right-to-bracket me-1"></i> Super Admin लगईन
                    </button>
                </div>
            </div>

            <div class="row g-4 ${canManageUsers ? '' : 'd-none'}">
                <!-- Left: Create User & Assign Role (Form matching PDF Page 1) -->
                <div class="col-lg-5">
                    <div class="settings-diagram-card">
                        <div class="settings-sub-btns">
                            <div class="settings-btn-box active">
                                नयाँ प्रयोगकर्ता / एडमिन थप
                            </div>
                            <div class="settings-btn-box" onclick="alert('पासवर्ड वितरण सूची दायाँपट्टि उपलब्ध छ।');">
                                पासवर्ड वितरण
                            </div>
                            <div class="settings-btn-box" onclick="window.performPortalLogout();">
                                बाहिर
                            </div>
                        </div>

                        <!-- Form matching PDF Page 1 Diagram Box -->
                        <div class="p-3 border rounded bg-light">
                            <!-- Optional: Select from existing Employee to auto-fill -->
                            <div class="mb-2">
                                <label class="form-label-gov small text-primary fw-bold">कर्मचारी सूचीबाट छनोट गर्नुहोस् (Auto-fill):</label>
                                <select id="s-pick-employee" class="form-field-select form-field-select-sm mb-2">
                                    <option value="">-- नयाँ सिधा नाम टाइप गर्ने वा कर्मचारी छान्ने --</option>
                                    ${employees.map(e => `<option value="${esc(e.id)}" data-name="${esc(e.full_name_ne)}" data-code="${esc(e.employee_code)}" data-phone="${esc(e.mobile_number)}">${esc(e.full_name_ne)} (${esc(e.employee_code)}) - ${esc(e.designation_name || '-')}</option>`).join('')}
                                </select>
                            </div>

                            <table class="settings-form-table">
                                <tr>
                                    <td class="form-field-label">नाम:</td>
                                    <td><input type="text" id="s-name" class="form-field-input" placeholder="पूरा नाम..."></td>
                                </tr>
                                <tr>
                                    <td class="form-field-label">प्रयोगकर्ता संकेत:</td>
                                    <td>
                                        <input type="text" id="s-user-code" class="form-field-input fw-bold text-primary" placeholder="User ID (उदा: ward01)..." autocomplete="off">
                                    </td>
                                </tr>
                                <tr>
                                    <td class="form-field-label">भूमिका (Role):</td>
                                    <td>
                                        <select id="s-role" class="form-field-select fw-bold text-danger">
                                            <option value="Super Admin" ${roleAllowed('Super Admin') ? '' : 'disabled'}>Super Admin (सम्पूर्ण प्रणाली नियन्त्रण)</option>
                                            <option value="Admin" ${roleAllowed('Admin') ? '' : 'disabled'}>Admin (प्रमुख प्रशासकीय अधिकृत - CAO)</option>
                                            <option value="Ward User">Ward User (वडा कार्यालय प्रयोगकर्ता)</option>
                                            <option value="Employee" selected>Employee (कर्मचारी - सामान्य पहुँच)</option>
                                            <option value="Institution User">Institution User (संस्था/सहकारी)</option>
                                        </select>
                                        ${!isSuperAdmin ? `<div class="small text-danger mt-1">🔒 Super Admin / Admin भूमिका छनोट गर्न Super Admin चाहिन्छ।</div>` : ''}
                                    </td>
                                </tr>
                                <tr id="s-ward-row" style="display:none;">
                                    <td class="form-field-label">वडा:</td>
                                    <td>
                                        <select id="s-ward" class="form-field-select">
                                            ${wards.map(w => `<option value="${esc(w.id)}">वडा नं. ${esc(w.ward_number)} - ${esc(w.office_name_ne)}</option>`).join('')}
                                        </select>
                                    </td>
                                </tr>
                                <tr>
                                    <td class="form-field-label">वर्ग:</td>
                                    <td>
                                        <select id="s-category" class="form-field-select fw-bold text-primary">
                                            <option value="कर्मचारी">कर्मचारी</option>
                                            <option value="सहकारी">सहकारी</option>
                                            <option value="खानेपानी">खानेपानी</option>
                                            <option value="वन">वन</option>
                                            <option value="संघसंस्था">संघसंस्था</option>
                                        </select>
                                    </td>
                                </tr>
                                <tr id="s-institution-row" style="display:none;">
                                    <td class="form-field-label">संस्था:</td>
                                    <td><select id="s-institution" class="form-field-select"><option value="">-- संस्था छान्नुहोस् --</option></select></td>
                                </tr>
                                <tr>
                                    <td class="form-field-label">मोबाईल नं.:</td>
                                    <td><input type="text" id="s-mobile" class="form-field-input" placeholder="९८xxxxxxxx"></td>
                                </tr>
                                <tr>
                                    <td class="form-field-label">आन्तरिक/वाह्य:</td>
                                    <td>
                                        <select id="s-internal" class="form-field-select">
                                            <option value="1">आन्तरिक (Internal Staff)</option>
                                            <option value="0">वाह्य (External Entity)</option>
                                        </select>
                                    </td>
                                </tr>
                                <tr>
                                    <td class="form-field-label">पासवर्ड:</td>
                                    <td>
                                        <div class="input-group input-group-sm">
                                            <input type="text" id="s-password" class="form-control form-control-sm font-monospace" placeholder="कम्तीमा १२ अक्षर (अक्षर + अङ्क) वा Generate..." autocomplete="new-password">
                                            <button class="btn btn-outline-secondary" type="button" id="btn-generate-password-val" title="स्वचालित पासवर्ड">
                                                Generate
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                                <tr>
                                    <td></td>
                                    <td class="pt-3">
                                        <button type="button" class="btn btn-primary fw-bold px-4 py-2 w-100" id="btn-trigger-password-sms">
                                            <i class="fa-solid fa-key me-1"></i> पासवर्ड वितरण तथा दर्ता (Save & Distribute)
                                        </button>
                                    </td>
                                </tr>
                            </table>
                        </div>

                        <div class="mt-3 p-3 bg-white border rounded small">
                            <i class="fa-solid fa-circle-info text-primary me-1"></i>
                            <strong>निर्देशिका:</strong> खाता सर्भरमा सुरक्षित हुन्छ र पासवर्ड एकपटक मात्र देखाइन्छ। SMS सेवा अहिले जडान गरिएको छैन – पासवर्ड सुरक्षित तरिकाले आफैँ प्रयोगकर्तालाई दिनुहोस्। प्रयोगकर्ताले पहिलो लगईनपछि पासवर्ड परिवर्तन गर्नुपर्छ।
                        </div>
                    </div>
                </div>

                <!-- Right: Registered Admin & Users List with Super Admin Role Assignment -->
                <div class="col-lg-7">
                    <div class="gov-panel">
                        <div class="gov-panel-header">
                            <span class="gov-panel-title">
                                <i class="fa-solid fa-users text-primary me-2"></i> दर्ता खाताहरू तथा भूमिका (Role) व्यवस्थापन
                            </span>
                            <span class="badge bg-primary font-devanagari">${users.length} खाताहरू</span>
                        </div>
                        <div class="table-responsive">
                            <table class="table-gov">
                                <thead>
                                    <tr>
                                        <th>User ID</th>
                                        <th>नाम</th>
                                        <th>भूमिका (Role)</th>
                                        <th>मोबाईल नं</th>
                                        <th>कार्य</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${users.map(u => `
                                        <tr class="${Number(u.status) === 1 ? '' : 'text-muted'}">
                                            <td>
                                                <code class="fw-bold fs-6 text-primary">${esc(u.user_code)}</code>
                                            </td>
                                            <td class="fw-bold text-dark text-wrap">${esc(u.name)} ${Number(u.status) === 1 ? '' : '<span class="badge bg-secondary">निष्क्रिय</span>'}</td>
                                            <td>
                                                <span class="badge ${u.role === 'Super Admin' ? 'bg-danger' : 'bg-primary-subtle text-primary'} border px-2 py-1">
                                                    ${esc(u.role)}
                                                </span>
                                            </td>
                                            <td>${esc(u.mobile_number)}</td>
                                            <td>
                                                <div class="btn-group btn-group-sm">
                                                    <!-- Role Changer Button -->
                                                    <button class="btn btn-outline-danger btn-sm btn-assign-role" data-id="${esc(u.id)}" data-name="${esc(u.name)}" data-code="${esc(u.user_code)}" data-role="${esc(u.role)}" ${u.id === user.id ? 'disabled title="आफ्नै भूमिका परिवर्तन गर्न मिल्दैन"' : 'title="भूमिका / Role परिवर्तन गर्नुहोस्"'}>
                                                        <i class="fa-solid fa-user-shield me-1"></i> Role
                                                    </button>

                                                    <!-- Reset Password Button -->
                                                    <button class="btn btn-outline-warning btn-sm btn-change-user-pass" data-id="${esc(u.id)}" data-name="${esc(u.name)}" data-code="${esc(u.user_code)}" title="पासवर्ड Reset गर्नुहोस्">
                                                        <i class="fa-solid fa-key"></i>
                                                    </button>

                                                    <!-- SMS Re-dispatch -->
                                                    <button class="btn btn-outline-success btn-sm btn-resend-pass" title="SMS मार्फत पठाउनुहोस्">
                                                        <i class="fa-solid fa-paper-plane"></i>
                                                    </button>

                                                    ${u.id !== user.id ? `
                                                        <button class="btn btn-outline-danger btn-sm btn-del-user" data-id="${esc(u.id)}" data-name="${esc(u.name)}" title="निष्क्रिय गर्नुहोस्">
                                                            <i class="fa-solid fa-trash"></i>
                                                        </button>
                                                    ` : ''}
                                                </div>
                                            </td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Combobox Master Lists Management (Point 5) -->
            <div class="gov-panel mt-4">
                <div class="gov-panel-header d-flex justify-content-between align-items-center flex-wrap gap-2">
                    <div>
                        <span class="gov-panel-title">
                            <i class="fa-solid fa-list-check text-primary me-2"></i> Combobox / ड्रपडाउन मास्टर सूची व्यवस्थापन
                        </span>
                        <span class="small text-muted ms-2">(पद, तह, शाखा, सेवा, समूह आदि Combobox का विकल्पहरू थप्न र हटाउन)</span>
                    </div>
                    <div class="d-flex align-items-center gap-2">
                        <label class="small fw-bold text-dark mb-0 font-devanagari">Combobox वर्ग छनोट:</label>
                        <select id="setting-master-category-select" class="form-select form-select-sm fw-bold text-primary" style="min-width: 210px;">
                            <option value="positionCodes">पदको कोड (Position Codes)</option>
                            <option value="designations" selected>पद (Designations)</option>
                            <option value="levels">तह (Levels)</option>
                            <option value="services">सेवा (Services)</option>
                            <option value="groups">समूह (Groups)</option>
                            <option value="departments">शाखा (Departments)</option>
                            <option value="offices">कार्यालय (Offices)</option>
                            <option value="employmentTypes">स्थायी/करार (Employment Types)</option>
                            <option value="serviceTypes">सेवाको किसिम (Service Types)</option>
                            <option value="qualifications">शैक्षिक योग्यता (Qualifications)</option>
                        </select>
                    </div>
                </div>
                <div class="p-3 bg-light" id="setting-master-manager-body">
                    <!-- Dynamic Master List Content rendered by JS -->
                </div>
            </div>

            ${can('audit.read') ? `
            <!-- Audit Logs (Super Admin) -->
            <div class="gov-panel mt-4">
                <div class="gov-panel-header d-flex justify-content-between align-items-center">
                    <span class="gov-panel-title"><i class="fa-solid fa-clipboard-list text-primary me-2"></i> अडिट लग (Audit Logs)</span>
                    <button type="button" class="btn btn-sm btn-outline-primary" id="btn-load-audit-logs"><i class="fa-solid fa-rotate me-1"></i> पछिल्लो १०० हेर्नुहोस्</button>
                </div>
                <div class="table-responsive" id="audit-log-body"><div class="p-3 small text-muted">अडिट लग हेर्न माथिको बटन थिच्नुहोस्।</div></div>
            </div>` : ''}

            ${ePalikaDB.hasLegacyLocalData() && isSuperAdmin ? `
            <div class="alert alert-info mt-4 small font-devanagari d-flex justify-content-between align-items-center">
                <span><i class="fa-solid fa-database me-1"></i> यो Browser मा पुरानो LocalStorage डाटा भेटियो। यो डाटा सर्भरमा स्वतः सारिएको छैन र मेटिएको पनि छैन। माइग्रेसनका लागि यसको ब्याकअप फाइल डाउनलोड गर्नुहोस्।</span>
                <button type="button" class="btn btn-sm btn-info fw-bold" id="btn-export-legacy-data"><i class="fa-solid fa-download me-1"></i> ब्याकअप डाउनलोड</button>
            </div>` : ''}

            <!-- Role Assignment Modal Mount -->
            <div id="role-assignment-modal-mount"></div>
        `;

        // Setting Master Category Manager Renderer
        function renderSettingMasterManager(category) {
            const body = document.getElementById('setting-master-manager-body');
            if (!body) return;
            const masters = ePalikaDB.getMasters();
            const list = masters[category] || [];
            const categoryNames = {
                positionCodes: 'पदको कोड', designations: 'पद', levels: 'तह', services: 'सेवा', groups: 'समूह',
                departments: 'शाखा', offices: 'कार्यालय', employmentTypes: 'स्थायी/करार',
                serviceTypes: 'सेवाको किसिम', qualifications: 'शैक्षिक योग्यता'
            };
            const catLabel = categoryNames[category] || 'विकल्प';
            const canWrite = can('masters.write');
            const canDelete = can('masters.delete');

            body.innerHTML = `
                <div class="row g-3">
                    <div class="col-md-5 ${canWrite ? '' : 'd-none'}">
                        <div class="p-3 bg-white border rounded shadow-sm">
                            <h6 class="fw-bold font-devanagari text-dark mb-2">
                                <i class="fa-solid fa-plus-circle text-success me-1"></i> नयाँ ${catLabel} थप्नुहोस्
                            </h6>
                            <form id="setting-add-master-form">
                                <div class="mb-2">
                                    <label class="form-label small fw-bold text-muted">${catLabel}को नाम / मान:</label>
                                    <input type="text" id="setting-add-master-input" class="form-control form-control-sm" placeholder="उदा: नयाँ ${catLabel}..." required autocomplete="off" maxlength="200">
                                </div>
                                <button type="submit" class="btn btn-sm btn-primary fw-bold font-devanagari w-100" id="setting-add-master-submit">
                                    <i class="fa-solid fa-check me-1"></i> ${catLabel} सुरक्षित गर्नुहोस्
                                </button>
                            </form>
                        </div>
                    </div>
                    <div class="${canWrite ? 'col-md-7' : 'col-12'}">
                        <div class="p-3 bg-white border rounded shadow-sm">
                            <div class="d-flex justify-content-between align-items-center mb-2">
                                <h6 class="fw-bold font-devanagari text-dark mb-0">
                                    <i class="fa-solid fa-list text-primary me-1"></i> हाल उपलब्ध ${catLabel}हरू
                                </h6>
                                <span class="badge bg-primary font-devanagari">${list.length} विकल्पहरू</span>
                            </div>
                            <div style="max-height: 320px; overflow-y: auto;">
                                <table class="table table-sm table-hover mb-0 align-middle">
                                    <thead class="table-light">
                                        <tr>
                                            <th style="width: 45px;">क्र.सं.</th>
                                            <th>नाम / विवरण</th>
                                            <th class="text-end" style="width: 80px;">कार्य</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${list.length === 0 ? `
                                            <tr><td colspan="3" class="text-center text-muted small py-3">कुनै पनि रेकर्ड छैन।</td></tr>
                                        ` : list.map((item, idx) => `
                                            <tr>
                                                <td class="text-muted small">${idx + 1}</td>
                                                <td class="fw-bold text-dark font-devanagari">${esc(item.name_ne)}</td>
                                                <td class="text-end">
                                                    ${canDelete ? `<button type="button" class="btn btn-outline-danger btn-sm py-0 px-2 btn-del-setting-master" data-id="${esc(item.id)}" data-name="${esc(item.name_ne)}" title="हटाउनुहोस्">
                                                        <i class="fa-solid fa-trash-can"></i>
                                                    </button>` : ''}
                                                </td>
                                            </tr>
                                        `).join('')}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>
            `;

            const masterInput = document.getElementById('setting-add-master-input');
            if (masterInput && category !== 'positionCodes' && window.NepaliUnicode) {
                NepaliUnicode.attach(masterInput, { showToggle: false, enabled: true });
            }

            const addForm = document.getElementById('setting-add-master-form');
            if (addForm) addForm.addEventListener('submit', async function(e) {
                e.preventDefault();
                const btn = document.getElementById('setting-add-master-submit');
                if (btn && btn.disabled) return;
                const name = document.getElementById('setting-add-master-input').value.trim();
                if (!name) return;
                setBusy(btn, true);
                try {
                    const done = await addMasterName(category, name, `नयाँ ${catLabel} '${name}' सफलतापूर्वक थप गरियो।`);
                    if (!done) { showToast('केही परिवर्तन गरिएन।', 'info'); setBusy(btn, false); return; }
                    showToast(done, 'success');
                    renderSettingMasterManager(category);
                } catch (err) {
                    showToast(firstFieldError(err), 'error');
                    setBusy(btn, false);
                }
            });

            body.querySelectorAll('.btn-del-setting-master').forEach(btn => {
                btn.addEventListener('click', async function() {
                    const id = Number(this.getAttribute('data-id'));
                    const name = this.getAttribute('data-name');
                    if (!confirm(`के तपाईं निश्चित हुनुहुन्छ? '${name}' लाई ${catLabel} सूचीबाट हटाउन चाहनुहुन्छ?`)) return;
                    setBusy(this, true, '<i class="fa-solid fa-spinner fa-spin"></i>');
                    try {
                        await ePalikaDB.deleteMasterItem(category, id, name);
                        showToast(`'${name}' सफलतापूर्वक हटाइयो।`, 'info');
                        renderSettingMasterManager(category);
                    } catch (err) {
                        showToast(err.message, 'error');
                        if (isStale(err)) { await ePalikaDB.refreshMasters().catch(() => {}); renderSettingMasterManager(category); return; }
                        setBusy(this, false);
                    }
                });
            });
        }

        const catSelect = document.getElementById('setting-master-category-select');
        if (catSelect) {
            catSelect.addEventListener('change', function() { renderSettingMasterManager(this.value); });
            renderSettingMasterManager(catSelect.value || 'designations');
        }

        const btnOwnPass = document.getElementById('btn-change-own-password');
        if (btnOwnPass) btnOwnPass.addEventListener('click', openChangeOwnPasswordModal);

        const btnLegacy = document.getElementById('btn-export-legacy-data');
        if (btnLegacy) btnLegacy.addEventListener('click', () => {
            const dump = ePalikaDB.exportLegacyLocalData();
            if (!dump) { showToast('पुरानो डाटा भेटिएन।', 'info'); return; }
            const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `epalika-localstorage-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 2000);
            showToast('पुरानो LocalStorage डाटाको ब्याकअप डाउनलोड भयो (Browser को डाटा परिवर्तन गरिएको छैन)।', 'success');
        });

        /** Round 4.4: the server keeps UTC; the list shows Nepal time (UTC+5:45). Text that is not a full date and time is shown as it is. */
        const nepalTime = v => {
            const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.\d+)?Z?$/.exec(String(v ?? ''));
            const t = m ? Date.parse(`${m[1]}T${m[2]}Z`) : NaN;
            return Number.isNaN(t) ? String(v ?? '') : new Date(t + 345 * 60000).toISOString().slice(0, 19).replace('T', ' ');
        };
        const btnAudit = document.getElementById('btn-load-audit-logs');
        if (btnAudit) btnAudit.addEventListener('click', async () => {
            const box = document.getElementById('audit-log-body');
            setBusy(btnAudit, true);
            try {
                const r = await ePalikaDB.getAuditLogs({ limit: 100 });
                box.innerHTML = `<table class="table-gov"><thead><tr><th>मिति/समय</th><th>प्रयोगकर्ता</th><th>कार्य</th><th>मोड्युल</th><th>विवरण</th><th>IP</th></tr></thead><tbody>
                    ${(r.items || []).map(l => `<tr><td class="font-monospace small" title="नेपाल समय (UTC: ${esc(l.created_at)})">${esc(nepalTime(l.created_at))}</td><td>${esc(l.username || '-')}</td><td><span class="badge bg-light text-dark border">${esc(l.action)}</span></td><td>${esc(l.module)}</td><td class="small">${esc(l.details)}</td><td class="font-monospace small">${esc(l.ip || '')}</td></tr>`).join('')}
                    </tbody></table>`;
            } catch (err) {
                box.innerHTML = `<div class="p-3 text-danger small">${esc(err.message)}</div>`;
            } finally { setBusy(btnAudit, false); }
        });

        if (!canManageUsers) return;

        // Show ward / institution pickers only when the selected role needs them
        const roleSel = document.getElementById('s-role');
        const catSel = document.getElementById('s-category');
        async function syncScopeRows() {
            const role = roleSel.value;
            document.getElementById('s-ward-row').style.display = role === 'Ward User' ? '' : 'none';
            const instRow = document.getElementById('s-institution-row');
            instRow.style.display = role === 'Institution User' ? '' : 'none';
            if (role === 'Institution User') {
                const cat = INSTITUTION_CATEGORY_BY_LABEL[catSel.value];
                const sel = document.getElementById('s-institution');
                if (!cat) { sel.innerHTML = '<option value="">-- पहिले वर्ग (सहकारी/खानेपानी/वन/संघसंस्था) छान्नुहोस् --</option>'; return; }
                sel.innerHTML = '<option value="">लोड हुँदैछ...</option>';
                try {
                    const list = await ePalikaDB.getInstitutions(cat);
                    sel.innerHTML = '<option value="">-- संस्था छान्नुहोस् --</option>' + list.map(i => `<option value="${esc(i.id)}">${esc(i.name_ne)} (${esc(i.reg_number || '-')})</option>`).join('');
                } catch (err) { sel.innerHTML = `<option value="">${esc(err.message)}</option>`; }
            }
        }
        roleSel.addEventListener('change', syncScopeRows);
        catSel.addEventListener('change', syncScopeRows);

        // Pick Employee Dropdown Auto-Fill
        const pickEmp = document.getElementById('s-pick-employee');
        if (pickEmp) {
            pickEmp.addEventListener('change', function() {
                const opt = this.options[this.selectedIndex];
                if (opt.value) {
                    document.getElementById('s-name').value = opt.getAttribute('data-name');
                    document.getElementById('s-user-code').value = (opt.getAttribute('data-code') || '').toLowerCase();
                    document.getElementById('s-mobile').value = opt.getAttribute('data-phone') || '';
                    document.getElementById('s-category').value = 'कर्मचारी';
                }
            });
        }

        // Enforce English Phone Number in Settings User Creation
        enforceEnglishPhone('s-mobile');

        // Generate password button (cryptographically secure)
        const btnGen = document.getElementById('btn-generate-password-val');
        if (btnGen) btnGen.addEventListener('click', () => { document.getElementById('s-password').value = generateStrongPassword(); });

        // SECURE SERVER-SIDE ACCOUNT CREATION
        const btnCreateUser = document.getElementById('btn-trigger-password-sms');
        btnCreateUser.addEventListener('click', async () => {
            if (btnCreateUser.disabled) return;
            const fullName = document.getElementById('s-name').value.trim();
            const username = document.getElementById('s-user-code').value.trim();
            const roleLabel = roleSel.value;
            const password = document.getElementById('s-password').value;
            const mobile = document.getElementById('s-mobile').value.trim();
            if (!fullName || !username) {
                showToast('कृपया नाम र प्रयोगकर्ता संकेत (Username) अनिवार्य भर्नुहोस्।', 'error');
                return;
            }
            if (password.length < 12) {
                showToast('Password कम्तीमा १२ अक्षरको हुनुपर्छ (Generate थिच्न सक्नुहुन्छ)।', 'error');
                return;
            }
            const body = {
                fullName, username, password,
                role: ROLE_CODE_FROM_DISPLAY[roleLabel] || 'employee',
                mobile_number: mobile || null,
                category: catSel.value,
                is_internal: document.getElementById('s-internal').value === '1'
            };
            if (roleLabel === 'Ward User') body.ward_id = Number(document.getElementById('s-ward').value) || null;
            if (roleLabel === 'Institution User') {
                body.institution_category = INSTITUTION_CATEGORY_BY_LABEL[catSel.value] || null;
                body.institution_id = Number(document.getElementById('s-institution').value) || null;
            }
            if (roleLabel === 'Employee' && pickEmp && pickEmp.value) body.employee_id = Number(pickEmp.value);

            setBusy(btnCreateUser, true);
            try {
                await ePalikaDB.createUser(body);
                document.getElementById('s-password').value = '';
                showCredentialOnceModal(fullName, username, mobile, password, 'नयाँ खाता सर्भरमा सुरक्षित भयो');
                renderSettingsTab();
            } catch (err) {
                showToast(firstFieldError(err), 'error');
                setBusy(btnCreateUser, false);
            }
        });

        // Role Changer Modal Trigger
        document.querySelectorAll('.btn-assign-role').forEach(btn => {
            btn.addEventListener('click', function() {
                const uid = Number(this.getAttribute('data-id'));
                const target = users.find(x => x.id === uid);
                openRoleAssignmentModal(uid, this.getAttribute('data-name'), this.getAttribute('data-code'), this.getAttribute('data-role'), target);
            });
        });

        // Reset Password Button (server-side; the new password is shown once)
        document.querySelectorAll('.btn-change-user-pass').forEach(btn => {
            btn.addEventListener('click', async function() {
                const uid = Number(this.getAttribute('data-id'));
                const name = this.getAttribute('data-name');
                const code = this.getAttribute('data-code');
                if (!confirm(`प्रयोगकर्ता '${name}' (${code}) को पासवर्ड Reset गर्ने? उहाँको सबै खुला Session बन्द हुनेछ।`)) return;
                const newPass = generateStrongPassword();
                setBusy(this, true, '<i class="fa-solid fa-spinner fa-spin"></i>');
                try {
                    await ePalikaDB.resetUserPassword(uid, newPass);
                    const target = users.find(x => x.id === uid);
                    showCredentialOnceModal(name, code, target ? target.mobile_number : '', newPass, 'पासवर्ड Reset भयो');
                } catch (err) {
                    showToast(firstFieldError(err), 'error');
                } finally { setBusy(this, false); }
            });
        });

        // SMS delivery is disabled until a real, server-side SMS integration exists.
        document.querySelectorAll('.btn-resend-pass').forEach(btn => {
            btn.addEventListener('click', function() {
                showToast('SMS सेवा जडान गरिएको छैन। कुनै SMS पठाइएको छैन र Password देखाइएको छैन। आवश्यक भए पासवर्ड Reset गर्नुहोस्।', 'error');
            });
        });

        // Disable (soft delete) user button
        document.querySelectorAll('.btn-del-user').forEach(btn => {
            btn.addEventListener('click', async function() {
                const uid = Number(this.getAttribute('data-id'));
                const name = this.getAttribute('data-name');
                if (!confirm(`के तपाईं प्रयोगकर्ता '${name}' को खाता निष्क्रिय गर्न चाहनुहुन्छ? (अभिलेख मेटिँदैन, लगईन बन्द हुन्छ)`)) return;
                setBusy(this, true, '<i class="fa-solid fa-spinner fa-spin"></i>');
                try {
                    await ePalikaDB.deleteUser(uid, (users.find(x => x.id === uid) || {}).version);
                    showToast(`प्रयोगकर्ता '${name}' निष्क्रिय गरियो।`, 'success');
                    renderSettingsTab();
                } catch (err) {
                    showToast(err.message, 'error');
                    if (isStale(err)) { renderSettingsTab(); return; }
                    setBusy(this, false);
                }
            });
        });
    }

    // =========================================================================
    // ROLE ASSIGNMENT DIALOG (server enforces who may assign which role)
    // =========================================================================
    function openRoleAssignmentModal(uid, name, code, currentRoleVal, target) {
        const mount = document.getElementById('role-assignment-modal-mount');
        const wards = ePalikaDB.getWards();
        const isSuperAdmin = getCurrentUserSafe() && getCurrentUserSafe().role === 'Super Admin';
        const opt = (val, label) => `<option value="${val}" ${currentRoleVal === val ? 'selected' : ''} ${isSuperAdmin || ['Ward User', 'Employee', 'Institution User'].includes(val) ? '' : 'disabled'}>${label}</option>`;

        mount.innerHTML = `
            <div class="modal fade show d-block" style="background: rgba(0,0,0,0.6);" tabindex="-1">
                <div class="modal-dialog modal-dialog-centered">
                    <div class="modal-content border-0 shadow-lg">
                        <div class="modal-header bg-danger text-white">
                            <h5 class="modal-title font-devanagari text-white">
                                <i class="fa-solid fa-shield-halved me-2"></i> भूमिका (Role) तोक्ने प्यानल
                            </h5>
                            <button type="button" class="btn-close btn-close-white" onclick="document.getElementById('role-assignment-modal-mount').innerHTML='';"></button>
                        </div>
                        <div class="modal-body p-4 bg-light">
                            <div class="p-3 bg-white border rounded mb-3">
                                <div><strong>कर्मचारी / प्रयोगकर्ता:</strong> <span class="text-primary fw-bold">${esc(name)}</span></div>
                                <div><strong>प्रयोगकर्ता संकेत (User ID):</strong> <code>${esc(code)}</code></div>
                                <div><strong>हालको भूमिका:</strong> <span class="badge bg-secondary">${esc(currentRoleVal)}</span></div>
                            </div>

                            <form id="role-change-form">
                                <div class="mb-3">
                                    <label class="form-label fw-bold text-dark font-devanagari">नयाँ भूमिका (New Role) छनोट गर्नुहोस्:</label>
                                    <select id="modal-select-role" class="form-select form-select-lg fw-bold text-danger border-danger">
                                        ${opt('Super Admin', '👑 Super Admin (सुपर एडमिन - सम्पूर्ण प्रणाली नियन्त्रण)')}
                                        ${opt('Admin', '🏛️ Admin (प्रशासक - CAO / कर्मचारी तथा पालिका व्यवस्थापन)')}
                                        ${opt('Ward User', '📍 Ward User (वडा प्रयोगकर्ता - सम्बन्धित वडा मात्र)')}
                                        ${opt('Employee', '👤 Employee (कर्मचारी - सामान्य शाखा पहुँच)')}
                                        ${opt('Institution User', '🌾 Institution User (सहकारी/खानेपानी/वन/संस्था)')}
                                    </select>
                                </div>

                                <div class="mb-3" id="ward-assign-box" style="display: ${currentRoleVal === 'Ward User' ? 'block' : 'none'};">
                                    <label class="form-label fw-bold text-dark small">कुन वडा कार्यालयको अधिकार दिने?</label>
                                    <select id="modal-select-ward" class="form-select form-select-sm">
                                        ${wards.map(w => `<option value="${esc(w.id)}" ${target && Number(target.wardId) === Number(w.id) ? 'selected' : ''}>वडा नं. ${esc(w.ward_number)} - ${esc(w.office_name_ne)}</option>`).join('')}
                                    </select>
                                </div>

                                <div class="mb-3" id="inst-assign-box" style="display: ${currentRoleVal === 'Institution User' ? 'block' : 'none'};">
                                    <label class="form-label fw-bold text-dark small">कुन संस्थाको अधिकार दिने?</label>
                                    <div class="d-flex gap-2">
                                        <select id="modal-select-inst-cat" class="form-select form-select-sm" style="max-width:160px;">
                                            <option value="cooperative">सहकारी</option><option value="drinking_water">खानेपानी</option>
                                            <option value="forest">वन</option><option value="organization">संघसंस्था</option>
                                        </select>
                                        <select id="modal-select-inst" class="form-select form-select-sm"><option value="">--</option></select>
                                    </div>
                                </div>

                                <div class="alert alert-warning py-2 small mb-0 font-devanagari">
                                    <i class="fa-solid fa-triangle-exclamation me-1"></i> यो परिवर्तनपछि उक्त कर्मचारीको खुला Session तुरुन्त बन्द हुन्छ र तोकिएको भूमिका अनुसारका मेनु र अधिकार मात्र प्रयोग गर्न पाउनेछन्।
                                </div>

                                <div class="mt-4 d-flex justify-content-end gap-2">
                                    <button type="button" class="btn btn-secondary btn-sm" onclick="document.getElementById('role-assignment-modal-mount').innerHTML='';">रद्द गर्नुहोस्</button>
                                    <button type="submit" class="btn btn-danger btn-sm fw-bold px-3" id="btn-role-save">
                                        <i class="fa-solid fa-check me-1"></i> भूमिका सुरक्षित गर्नुहोस्
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            </div>
        `;

        const roleSelect = document.getElementById('modal-select-role');
        const wardBox = document.getElementById('ward-assign-box');
        const instBox = document.getElementById('inst-assign-box');
        const instCat = document.getElementById('modal-select-inst-cat');
        const instSel = document.getElementById('modal-select-inst');
        async function loadInst() {
            instSel.innerHTML = '<option value="">लोड हुँदैछ...</option>';
            try {
                const list = await ePalikaDB.getInstitutions(instCat.value);
                instSel.innerHTML = list.map(i => `<option value="${esc(i.id)}" ${target && Number(target.institutionId) === Number(i.id) ? 'selected' : ''}>${esc(i.name_ne)}</option>`).join('') || '<option value="">कुनै संस्था छैन</option>';
            } catch (err) { instSel.innerHTML = `<option value="">${esc(err.message)}</option>`; }
        }
        if (target && target.institutionCategory) instCat.value = target.institutionCategory;
        instCat.addEventListener('change', loadInst);
        roleSelect.addEventListener('change', function() {
            wardBox.style.display = this.value === 'Ward User' ? 'block' : 'none';
            instBox.style.display = this.value === 'Institution User' ? 'block' : 'none';
            if (this.value === 'Institution User') loadInst();
        });
        if (currentRoleVal === 'Institution User') loadInst();

        document.getElementById('role-change-form').addEventListener('submit', async function(e) {
            e.preventDefault();
            const btn = document.getElementById('btn-role-save');
            if (btn.disabled) return;
            const newRole = roleSelect.value;
            const body = { role: ROLE_CODE_FROM_DISPLAY[newRole] };
            if (newRole === 'Ward User') body.ward_id = Number(document.getElementById('modal-select-ward').value) || null;
            if (newRole === 'Institution User') { body.institution_category = instCat.value; body.institution_id = Number(instSel.value) || null; }
            setBusy(btn, true);
            try {
                await ePalikaDB.updateUser(uid, target && target.version !== undefined ? { ...body, expected_version: target.version } : body);
                mount.innerHTML = '';
                showToast(`कर्मचारी '${name}' को भूमिका '${newRole}' मा सफलतापूर्वक परिवर्तन भयो!`, 'success');
                renderSettingsTab();
            } catch (err) {
                showToast(firstFieldError(err), 'error');
                if (isStale(err)) { mount.innerHTML = ''; renderSettingsTab(); return; }
                setBusy(btn, false);
            }
        });
    }

    /** Shows a freshly set password ONCE. Nothing is stored; no SMS is claimed. */
    function showCredentialOnceModal(name, code, phone, pass, title) {
        const mount = document.getElementById('master-quick-modal-mount');
        mount.innerHTML = `
            <div class="modal fade show d-block" style="background:rgba(0,0,0,0.6);" tabindex="-1">
                <div class="modal-dialog modal-dialog-centered">
                    <div class="modal-content border-0 shadow-lg">
                        <div class="modal-header bg-success text-white">
                            <h5 class="modal-title font-devanagari text-white"><i class="fa-solid fa-key me-2"></i> ${esc(title || 'खाता विवरण')}</h5>
                            <button type="button" class="btn-close btn-close-white" data-close-cred="1"></button>
                        </div>
                        <div class="modal-body p-4 text-center">
                            <h5 class="fw-bold mb-1">${esc(name)}</h5>
                            ${phone && phone !== '-' ? `<div class="text-muted small mb-3">मोबाईल नं.: <strong>${esc(phone)}</strong></div>` : ''}
                            <div class="p-3 bg-light border rounded text-start mb-3">
                                <div class="mb-2"><strong>प्रयोगकर्ता संकेत (Username):</strong> <code class="fs-6 text-primary">${esc(code)}</code></div>
                                <div><strong>पासवर्ड (Password):</strong> <code class="fs-6 text-danger" id="cred-once-pass">${esc(pass)}</code>
                                    <button type="button" class="btn btn-sm btn-outline-secondary ms-2 py-0" id="btn-copy-cred"><i class="fa-regular fa-copy"></i></button></div>
                            </div>
                            <p class="small text-danger mb-0">
                                ⚠️ यो पासवर्ड एकपटक मात्र देखाइन्छ र कतै सुरक्षित गरिँदैन। SMS सेवा जडान नभएकाले कुनै SMS पठाइएको छैन – सुरक्षित तरिकाले प्रयोगकर्तालाई दिनुहोस्। पहिलो लगईनपछि पासवर्ड परिवर्तन गर्नुपर्छ।
                            </p>
                        </div>
                        <div class="modal-footer">
                            <button class="btn btn-secondary btn-sm" data-close-cred="1">बन्द गर्नुहोस्</button>
                        </div>
                    </div>
                </div>
            </div>
        `;
        mount.querySelectorAll('[data-close-cred]').forEach(b => b.addEventListener('click', () => { mount.innerHTML = ''; }));
        const copy = document.getElementById('btn-copy-cred');
        if (copy) copy.addEventListener('click', () => {
            const failed = () => {                                       // round 4.4: say so, and mark the password for copying by hand
                const box = document.getElementById('cred-once-pass');
                if (box) window.getSelection().selectAllChildren(box);
                showToast('पासवर्ड Copy भएन। चिन्ह लगाइएको पासवर्ड Ctrl+C थिचेर वा हातले टिप्नुहोस्।', 'error');
            };
            if (!navigator.clipboard) { failed(); return; }
            navigator.clipboard.writeText(pass).then(() => showToast('पासवर्ड Copy भयो।', 'success'), failed);
        });
    }
    function showPasswordSMSModal() {
        showToast('SMS सेवा जडान गरिएको छैन। Password browser मा वितरण गरिँदैन।', 'error');
    }

    function openChangeOwnPasswordModal() {
        const mount = document.getElementById('master-quick-modal-mount');
        mount.innerHTML = `
            <div class="modal fade show d-block" style="background:rgba(0,0,0,0.6);" tabindex="-1">
                <div class="modal-dialog modal-dialog-centered">
                    <div class="modal-content border-0 shadow-lg">
                        <div class="modal-header bg-navy text-white py-2" style="background:#0f3460;">
                            <h6 class="modal-title font-devanagari text-white mb-0"><i class="fa-solid fa-key me-2"></i> मेरो पासवर्ड परिवर्तन</h6>
                            ${currentUser.mustChangePassword ? '' : '<button type="button" class="btn-close btn-close-white" data-close-own="1"></button>'}
                        </div>
                        ${currentUser.mustChangePassword ? '<div class="alert alert-warning small m-3 mb-0">अस्थायी पासवर्ड: प्रणाली प्रयोग गर्नुअघि नयाँ पासवर्ड राख्नुहोस्।</div>' : ''}
                        <form id="own-pass-form" class="modal-body p-4 bg-light">
                            <div class="mb-3"><label class="form-label small fw-bold">हालको पासवर्ड:</label>
                                <input type="password" id="own-pass-current" class="form-control" autocomplete="current-password" required></div>
                            <div class="mb-3"><label class="form-label small fw-bold">नयाँ पासवर्ड (कम्तीमा १२ अक्षर, अक्षर + अङ्क):</label>
                                <input type="password" id="own-pass-new" class="form-control" autocomplete="new-password" minlength="12" required></div>
                            <div class="mb-3"><label class="form-label small fw-bold">नयाँ पासवर्ड पुनः:</label>
                                <input type="password" id="own-pass-new2" class="form-control" autocomplete="new-password" minlength="12" required></div>
                            <button type="submit" class="btn btn-primary w-100 fw-bold" id="own-pass-submit">परिवर्तन गर्नुहोस्</button>
                        </form>
                    </div>
                </div>
            </div>`;
        mount.querySelectorAll('[data-close-own]').forEach(b => b.addEventListener('click', () => { mount.innerHTML = ''; }));
        document.getElementById('own-pass-form').addEventListener('submit', async function(e) {
            e.preventDefault();
            const btn = document.getElementById('own-pass-submit');
            if (btn.disabled) return;
            const cur = document.getElementById('own-pass-current').value;
            const n1 = document.getElementById('own-pass-new').value;
            const n2 = document.getElementById('own-pass-new2').value;
            if (n1 !== n2) { showToast('नयाँ पासवर्ड मिलेन।', 'error'); return; }
            setBusy(btn, true);
            try {
                const forced = !!currentUser.mustChangePassword;
                const r = await ePalikaDB.changeOwnPassword(cur, n1);
                if (r.user) currentUser = mapApiUser(r.user);
                mount.innerHTML = '';
                if (forced && !currentUser.mustChangePassword) {   // C-03: now the server gives data
                    try { await ePalikaDB.loadReferenceData(); } catch (refErr) { showToast(refErr.message || 'सन्दर्भ विवरण लोड हुन सकेन।', 'error'); }
                    showInternalSystem();
                }
                showToast('पासवर्ड परिवर्तन भयो। अन्य सबै Session बन्द गरिएको छ।', 'success');
            } catch (err) {
                showToast(firstFieldError(err), 'error');
                setBusy(btn, false);
            }
        });
    }

    // =========================================================================
    // 3. पालिका प्रोफाइल (PALIKA PROFILE) – data from D1 via /api/municipality
    // =========================================================================
    // UAT-3: contact details saved in the profile form were never displayed anywhere.
    function munContactHtml(mun) {
        const site = /^https?:\/\//i.test(String(mun.website || '').trim()) ? String(mun.website).trim() : '';
        const rows = [
            mun.phone && `<span><i class="fa-solid fa-phone me-1" aria-hidden="true"></i>${esc(mun.phone)}</span>`,
            mun.email && `<span><i class="fa-solid fa-envelope me-1" aria-hidden="true"></i>${esc(mun.email)}</span>`,
            mun.website && `<span><i class="fa-solid fa-globe me-1" aria-hidden="true"></i>${site ? `<a href="${esc(site)}" target="_blank" rel="noopener noreferrer">${esc(site)}</a>` : esc(mun.website)}</span>`,
            (mun.information_officer_name || mun.information_officer_phone) && `<span><i class="fa-solid fa-circle-info me-1" aria-hidden="true"></i>सूचना अधिकारी: ${esc([mun.information_officer_name, mun.information_officer_phone].filter(Boolean).join(', '))}</span>`
        ].filter(Boolean);
        return rows.length ? `<div id="mun-contact" class="d-flex flex-wrap justify-content-center gap-3 small mb-2">${rows.join('')}</div>` : '';
    }

    function renderPalikaProfileTab() {
        const mun = ePalikaDB.getMunicipality();
        if (!mun) {
            mainContainer.innerHTML = `
                <div class="alert alert-warning m-4 p-4 font-devanagari">
                    <h6 class="fw-bold"><i class="fa-solid fa-circle-info me-2"></i>पालिका प्रोफाइल विवरण सर्भरमा उपलब्ध छैन।</h6>
                    <p class="small mb-2">आधिकारिक विवरण अझै D1 डाटाबेसमा राखिएको छैन वा लोड हुन सकेन। (नमुना/डेमो विवरण देखाइँदैन।)</p>
                    ${can('municipality.write') ? '<button class="btn btn-sm btn-primary" id="btn-edit-municipality"><i class="fa-solid fa-pen-to-square me-1"></i> विवरण भर्नुहोस्</button>' : ''}
                    <button class="btn btn-sm btn-outline-secondary ms-1" data-retry-tab="1"><i class="fa-solid fa-rotate-right me-1"></i> पुनः लोड</button>
                </div>`;
            const b = document.getElementById('btn-edit-municipality');
            if (b) b.addEventListener('click', openMunicipalityModal);
            ePalikaDB.refreshMunicipality().then(m => { if (m && activeTab === 'palika_profile') renderPalikaProfileTab(); }).catch(() => {});
            return;
        }

        mainContainer.innerHTML = `
            <div class="gov-panel p-4 mb-4 bg-white text-center position-relative">
                ${can('municipality.write') ? '<button class="btn btn-sm btn-outline-primary position-absolute top-0 end-0 m-3" id="btn-edit-municipality" title="पालिका प्रोफाइल सम्पादन"><i class="fa-solid fa-pen-to-square me-1"></i> सम्पादन</button>' : ''}
                <div class="brand-epalika mb-2">ePalika.com</div>
                <h2 class="fw-bold text-navy font-devanagari mb-1">${esc(mun.name_ne)}</h2>
                <div class="text-muted mb-2">${[[mun.address_ne, mun.district_ne].filter(Boolean).map(esc).join(', '), esc(mun.province_ne)].filter(Boolean).join(' | ')}</div>
                ${munContactHtml(mun)}
                <p class="text-secondary max-w-700 mx-auto small p-3 bg-light rounded">${esc(mun.profile_summary)}</p>
            </div>

            <div class="gov-panel p-4 mb-4">
                <div class="gov-panel-header px-0 pt-0 bg-transparent">
                    <span class="gov-panel-title">
                        <i class="fa-solid fa-file-arrow-down text-primary me-2"></i> विषयगत प्रोफाइल डाउनलोड (Subject-wise Profile Downloads)
                    </span>
                    <span class="text-muted small">विषयगत प्रोफाइलका फाइल अझै उपलब्ध छैनन्</span>
                </div>
                <div class="row g-3">
                    <div class="col-md-4">
                        <div class="p-3 border rounded bg-light d-flex justify-content-between align-items-center">
                            <div>
                                <h6 class="fw-bold mb-1"><i class="fa-solid fa-wheat-awn text-success me-1"></i> कृषि विकास प्रोफाइल</h6>
                                <div class="small text-muted">तथ्याङ्क तथा बाली उत्पादन विवरण</div>
                            </div>
                            <button type="button" class="btn btn-sm btn-outline-secondary" disabled title="फाइल अझै उपलब्ध छैन" aria-label="फाइल अझै उपलब्ध छैन">
                                <i class="fa-solid fa-download"></i>
                            </button>
                        </div>
                    </div>
                    <div class="col-md-4">
                        <div class="p-3 border rounded bg-light d-flex justify-content-between align-items-center">
                            <div>
                                <h6 class="fw-bold mb-1"><i class="fa-solid fa-heart-pulse text-danger me-1"></i> स्वास्थ्य सेवा प्रोफाइल</h6>
                                <div class="small text-muted">अस्पताल, स्वास्थ्य चौकी तथा जनशक्ति</div>
                            </div>
                            <button type="button" class="btn btn-sm btn-outline-secondary" disabled title="फाइल अझै उपलब्ध छैन" aria-label="फाइल अझै उपलब्ध छैन">
                                <i class="fa-solid fa-download"></i>
                            </button>
                        </div>
                    </div>
                    <div class="col-md-4">
                        <div class="p-3 border rounded bg-light d-flex justify-content-between align-items-center">
                            <div>
                                <h6 class="fw-bold mb-1"><i class="fa-solid fa-road text-secondary me-1"></i> पूर्वाधार विकास प्रोफाइल</h6>
                                <div class="small text-muted">सडक, पुल, भवन र सहरी योजना</div>
                            </div>
                            <button type="button" class="btn btn-sm btn-outline-secondary" disabled title="फाइल अझै उपलब्ध छैन" aria-label="फाइल अझै उपलब्ध छैन">
                                <i class="fa-solid fa-download"></i>
                            </button>
                        </div>
                    </div>
                    <div class="col-md-4">
                        <div class="p-3 border rounded bg-light d-flex justify-content-between align-items-center">
                            <div>
                                <h6 class="fw-bold mb-1"><i class="fa-solid fa-tree text-success me-1"></i> वन तथा वातावरण प्रोफाइल</h6>
                                <div class="small text-muted">सामुदायिक वन तथा जलाधार संरक्षण</div>
                            </div>
                            <button type="button" class="btn btn-sm btn-outline-secondary" disabled title="फाइल अझै उपलब्ध छैन" aria-label="फाइल अझै उपलब्ध छैन">
                                <i class="fa-solid fa-download"></i>
                            </button>
                        </div>
                    </div>
                    <div class="col-md-4">
                        <div class="p-3 border rounded bg-light d-flex justify-content-between align-items-center">
                            <div>
                                <h6 class="fw-bold mb-1"><i class="fa-solid fa-handshake-angle text-teal me-1"></i> सहकारी संस्था प्रोफाइल</h6>
                                <div class="small text-muted">बचत तथा कृषि सहकारी पुँजी विश्लेषण</div>
                            </div>
                            <button type="button" class="btn btn-sm btn-outline-secondary" disabled title="फाइल अझै उपलब्ध छैन" aria-label="फाइल अझै उपलब्ध छैन">
                                <i class="fa-solid fa-download"></i>
                            </button>
                        </div>
                    </div>
                    <div class="col-md-4">
                        <div class="p-3 border rounded bg-light d-flex justify-content-between align-items-center">
                            <div>
                                <h6 class="fw-bold mb-1"><i class="fa-solid fa-graduation-cap text-primary me-1"></i> शिक्षा तथा सामाजिक विकास</h6>
                                <div class="small text-muted">विद्यालय, विद्यार्थी तथा साक्षरता दर</div>
                            </div>
                            <button type="button" class="btn btn-sm btn-outline-secondary" disabled title="फाइल अझै उपलब्ध छैन" aria-label="फाइल अझै उपलब्ध छैन">
                                <i class="fa-solid fa-download"></i>
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Leadership Contacts -->
            <div class="row g-3">
                <div class="col-md-4">
                    <div class="p-3 border rounded bg-white text-center">
                        <div class="badge bg-primary mb-2">नगर प्रमुख (Mayor)</div>
                        <h5 class="fw-bold text-dark">${esc(mun.mayor_name || '-')}</h5>
                        <div class="text-primary fw-semibold"><i class="fa-solid fa-phone me-1"></i> ${esc(mun.mayor_phone || '-')}</div>
                    </div>
                </div>
                <div class="col-md-4">
                    <div class="p-3 border rounded bg-white text-center">
                        <div class="badge bg-danger mb-2">उप-प्रमुख (Deputy Mayor)</div>
                        <h5 class="fw-bold text-dark">${esc(mun.deputy_mayor_name || '-')}</h5>
                        <div class="text-danger fw-semibold"><i class="fa-solid fa-phone me-1"></i> ${esc(mun.deputy_mayor_phone || '-')}</div>
                    </div>
                </div>
                <div class="col-md-4">
                    <div class="p-3 border rounded bg-white text-center">
                        <div class="badge bg-secondary mb-2">प्रमुख प्रशासकीय अधिकृत (CAO)</div>
                        <h5 class="fw-bold text-dark">${esc(mun.chief_officer_name || '-')}</h5>
                        <div class="text-dark fw-semibold"><i class="fa-solid fa-phone me-1"></i> ${esc(mun.chief_officer_phone || '-')}</div>
                    </div>
                </div>
            </div>
        `;
        const b = document.getElementById('btn-edit-municipality');
        if (b) b.addEventListener('click', openMunicipalityModal);
    }

    const MUNICIPALITY_FORM_FIELDS = [
        ['name_ne', 'पालिकाको नाम (नेपाली)'], ['name_en', 'पालिकाको नाम (English)'],
        ['district_ne', 'जिल्ला (नेपाली)'], ['district_en', 'जिल्ला (English)'],
        ['province_ne', 'प्रदेश (नेपाली)'], ['province_en', 'प्रदेश (English)'],
        ['address_ne', 'ठेगाना'], ['phone', 'फोन'], ['email', 'ई-मेल'], ['website', 'वेबसाइट'],
        ['mayor_name', 'नगर प्रमुख'], ['mayor_phone', 'नगर प्रमुखको फोन'],
        ['deputy_mayor_name', 'उप-प्रमुख'], ['deputy_mayor_phone', 'उप-प्रमुखको फोन'],
        ['chief_officer_name', 'प्रमुख प्रशासकीय अधिकृत'], ['chief_officer_phone', 'प्रमुख प्रशासकीय अधिकृतको फोन'],
        ['information_officer_name', 'सूचना अधिकारी'], ['information_officer_phone', 'सूचना अधिकारीको फोन']
    ];

    function openMunicipalityModal() {
        const mount = document.getElementById('ward-modal-mount');
        if (!mount) return;
        const mun = { ...(ePalikaDB.getMunicipality() || {}) };
        mount.innerHTML = `
            <div class="modal fade show d-block" style="background:rgba(0,0,0,0.55);" tabindex="-1">
                <div class="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
                    <div class="modal-content border-0 shadow-lg">
                        <div class="modal-header bg-primary text-white py-2 px-3">
                            <h5 class="modal-title font-devanagari text-white m-0 fs-6"><i class="fa-solid fa-landmark me-2"></i> पालिका प्रोफाइल सम्पादन</h5>
                            <button type="button" class="btn-close btn-close-white" data-close-mun="1"></button>
                        </div>
                        <form id="mun-edit-form" class="d-flex flex-column overflow-hidden">
                            <div class="modal-body p-4 bg-light"><div class="row g-3">
                                ${MUNICIPALITY_FORM_FIELDS.map(([k, label]) => `
                                    <div class="col-md-6">
                                        <label class="form-label font-devanagari small fw-bold text-dark">${label}:</label>
                                        <input type="text" name="${k}" class="form-control form-control-sm" value="${esc(mun[k])}" maxlength="300">
                                    </div>`).join('')}
                                <div class="col-12">
                                    <label class="form-label font-devanagari small fw-bold text-dark">पालिकाको संक्षिप्त परिचय:</label>
                                    <textarea name="profile_summary" class="form-control form-control-sm" rows="4" maxlength="5000">${esc(mun.profile_summary)}</textarea>
                                </div>
                            </div></div>
                            <div class="modal-footer bg-white py-2 px-3">
                                <button type="button" class="btn btn-sm btn-secondary" data-close-mun="1">रद्द गर्नुहोस्</button>
                                <button type="submit" class="btn btn-sm btn-primary fw-bold px-3" id="btn-mun-save"><i class="fa-solid fa-floppy-disk me-1"></i> सुरक्षित गर्नुहोस्</button>
                            </div>
                        </form>
                    </div>
                </div>
            </div>`;
        mount.querySelectorAll('[data-close-mun]').forEach(b => b.addEventListener('click', () => { mount.innerHTML = ''; }));
        rememberLoaded(document.getElementById('mun-edit-form'));
        document.getElementById('mun-edit-form').addEventListener('submit', async function(e) {
            e.preventDefault();
            const btn = document.getElementById('btn-mun-save');
            if (btn.disabled) return;
            const fd = new FormData(this);
            const data = {};
            MUNICIPALITY_FORM_FIELDS.forEach(([k]) => { data[k] = String(fd.get(k) || '').trim(); });
            data.profile_summary = String(fd.get('profile_summary') || '').trim();
            Object.keys(data).forEach(k => { if (untouched(this.elements[k])) delete data[k]; });
            if (!Object.keys(data).length) { showToast('कुनै परिवर्तन छैन।', 'info'); return; }
            setBusy(btn, true);
            try {
                if (mun.id) await saveVersioned(this, mun, data, b => ePalikaDB.updateMunicipality(b), () => ePalikaDB.refreshMunicipality());
                else await ePalikaDB.updateMunicipality(data);
                mount.innerHTML = '';
                showToast('पालिका प्रोफाइल अद्यावधिक भयो।', 'success');
                renderPalikaProfileTab();
            } catch (err) {
                showToast(firstFieldError(err), 'error');
                setBusy(btn, false);
            }
        });
    }

    // =========================================================================
    // 4. WARDS MODULE (वडा कार्यालयहरू - पूर्ण सम्पादन, हटाउने र नयाँ थप्ने सुविधा)
    // =========================================================================
    function renderWardsTab() {
        const wards = ePalikaDB.getWards();
        const canManage = can('wards.manage');
        const user = getCurrentUserSafe();
        const canEditWard = w => can('wards.manage') || (can('wards.write') && user && Number(user.wardId) === Number(w.id));

        mainContainer.innerHTML = `
            <div class="gov-panel p-3 mb-3 d-flex justify-content-between align-items-center flex-wrap gap-2">
                <h5 class="fw-bold text-navy m-0">
                    <i class="fa-solid fa-map-location-dot me-2"></i> बाणगंगा नगरपालिकाका वडा कार्यालयहरू (${wards.length > 0 ? `वडा १-${wards.length}` : 'सूची'})
                </h5>
                <div class="d-flex align-items-center gap-2">
                    ${canManage ? `<button class="btn btn-sm btn-success fw-bold font-devanagari px-3" onclick="window.openWardModal()">
                        <i class="fa-solid fa-plus me-1"></i> नयाँ वडा थप्नुहोस् (New Ward)
                    </button>` : ''}
                    <button class="btn btn-sm btn-outline-secondary font-devanagari" onclick="window.print()">
                        <i class="fa-solid fa-print me-1"></i> प्रिन्ट
                    </button>
                </div>
            </div>

            <div class="row g-3">
                ${wards.map(w => `
                    <div class="col-md-4">
                        <div class="p-3 border rounded bg-white h-100 shadow-sm d-flex flex-column justify-content-between">
                            <div>
                                <div class="d-flex justify-content-between align-items-center mb-2">
                                    <span class="badge bg-primary font-devanagari">वडा नं. ${esc(w.ward_number)}</span>
                                    <span class="text-muted small">जनसंख्या: ${showNumber(w.population)}</span>
                                </div>
                                <h6 class="fw-bold text-dark mb-2">${esc(w.office_name_ne)}</h6>
                                <div class="small text-muted mb-2"><i class="fa-solid fa-location-dot text-danger me-1"></i> ${esc(w.address || '-')}</div>
                                <div class="small p-2 bg-light rounded mb-2">
                                    <div><strong>अध्यक्ष:</strong> ${esc(w.chairperson_name || '-')} <span class="font-monospace">(${esc(w.chairperson_phone || '-')})</span></div>
                                    <div><strong>सचिव:</strong> ${esc(w.secretary_name || '-')} <span class="font-monospace">(${esc(w.secretary_phone || '-')})</span></div>
                                    ${w.contact_number ? `<div class="mt-1 text-muted"><strong>कार्यालय सम्पर्क:</strong> <span class="font-monospace">${esc(w.contact_number)}</span></div>` : ''}
                                </div>
                                <div class="small fw-semibold text-primary">
                                    <i class="fa-solid fa-users me-1"></i> कर्मचारी संख्या: ${esc(w.employees_count || 0)}
                                </div>
                            </div>
                            <div class="border-top pt-2 mt-3 d-flex justify-content-end gap-2">
                                ${canEditWard(w) ? `<button class="btn btn-sm btn-outline-primary py-1 px-2 font-devanagari" onclick="window.openWardModal(${Number(w.id)})" title="वडा विवरण सम्पादन गर्नुहोस्">
                                    <i class="fa-solid fa-pen-to-square me-1"></i> सम्पादन (Edit)
                                </button>` : ''}
                                ${canManage ? `<button class="btn btn-sm btn-outline-danger py-1 px-2 font-devanagari" onclick="window.deleteWardItem(${Number(w.id)}, ${Number(w.ward_number)})" title="वडा हटाउनुहोस्">
                                    <i class="fa-solid fa-trash me-1"></i> हटाउनुहोस् (Delete)
                                </button>` : ''}
                            </div>
                        </div>
                    </div>
                `).join('')}
                ${wards.length === 0 ? `
                    <div class="col-12 text-center py-5 text-muted">
                        <i class="fa-solid fa-inbox fa-3x mb-3 text-secondary"></i>
                        <p class="font-devanagari">हाल कुनै पनि वडा दर्ता गरिएको छैन। "नयाँ वडा थप्नुहोस्" बटन थिची वडा दर्ता गर्नुहोस्।</p>
                    </div>
                ` : ''}
            </div>
        `;
    }

    // Ward Add/Edit Modal
    window.openWardModal = function(wardId = null) {
        const mount = document.getElementById('ward-modal-mount');
        if (!mount) return;

        const stored = wardId ? ePalikaDB.getWardById(wardId) : null, ward = stored ? { ...stored } : null;   // a copy: the form keeps the version it was opened with
        if (wardId && !ward) { showToast('यो वडा सक्रिय सूचीमा छैन (हटाइएको हुन सक्छ)। पृष्ठ फेरि खोल्नुहोस्।', 'error'); return; }
        const isEdit = !!ward;
        const isWardUser = !can('wards.manage');

        // Suggested next ward number
        const allWards = ePalikaDB.getWards();
        const nextWardNum = allWards.length > 0 ? Math.max(...allWards.map(w => Number(w.ward_number) || 0)) + 1 : 1;
        const v = (k, fallback = '') => esc(ward && ward[k] !== null && ward[k] !== undefined ? ward[k] : fallback);

        mount.innerHTML = `
            <div class="modal fade show d-block" style="background:rgba(0,0,0,0.55);" tabindex="-1">
                <div class="modal-dialog modal-dialog-centered modal-lg">
                    <div class="modal-content border-0 shadow-lg">
                        <div class="modal-header ${isEdit ? 'bg-primary' : 'bg-success'} text-white py-2 px-3">
                            <h5 class="modal-title font-devanagari text-white m-0 fs-6">
                                <i class="fa-solid ${isEdit ? 'fa-pen-to-square' : 'fa-plus'} me-2"></i>
                                ${isEdit ? `वडा नं. ${esc(ward.ward_number)} कार्यालय विवरण सम्पादन (Edit Ward)` : 'नयाँ वडा कार्यालय दर्ता (Add New Ward)'}
                            </h5>
                            <button type="button" class="btn-close btn-close-white" onclick="document.getElementById('ward-modal-mount').innerHTML='';"></button>
                        </div>
                        <form id="ward-edit-form">
                            <input type="hidden" name="id" value="${ward ? Number(ward.id) : ''}">
                            <div class="modal-body p-4 bg-light">
                                <div class="row g-3">
                                    <div class="col-md-3">
                                        <label class="form-label font-devanagari small fw-bold text-dark">वडा नं. (Ward No): <span class="text-danger">*</span></label>
                                        ${numberInput('ward_number', ward ? ward.ward_number : nextWardNum, { min: 1, max: 99, attrs: `required ${isWardUser ? 'readonly' : ''}` })}
                                    </div>
                                    <div class="col-md-9">
                                        <label class="form-label font-devanagari small fw-bold text-dark">वडा कार्यालयको नाम: <span class="text-danger">*</span></label>
                                        <input type="text" name="office_name_ne" id="ward_office_name_ne" class="form-control form-control-sm font-devanagari" value="${ward ? v('office_name_ne') : `वडा नं. ${nextWardNum} कार्यालय`}" required maxlength="200" placeholder="उदा: वडा नं. १ कार्यालय">
                                    </div>

                                    <div class="col-md-6">
                                        <label class="form-label font-devanagari small fw-bold text-dark"><i class="fa-solid fa-location-dot text-danger me-1"></i> ठेगाना / स्थान (Address):</label>
                                        <input type="text" name="address" id="ward_address" class="form-control form-control-sm font-devanagari" value="${v('address')}" maxlength="300" placeholder="उदा: उत्तमनगर">
                                    </div>
                                    <div class="col-md-3">
                                        <label class="form-label font-devanagari small fw-bold text-dark">जनसंख्या (Population):</label>
                                        ${numberInput('population', ward && ward.population, { max: 10000000, attrs: 'placeholder="उदा: 6850"' })}
                                    </div>
                                    <div class="col-md-3">
                                        <label class="form-label font-devanagari small fw-bold text-dark">कार्यालय फोन नं:</label>
                                        <input type="text" name="contact_number" class="form-control form-control-sm font-monospace" value="${v('contact_number')}" maxlength="50" placeholder="उदा: ०७६-५५१००१">
                                    </div>

                                    <div class="col-12"><hr class="my-1 text-muted"></div>

                                    <div class="col-md-6">
                                        <label class="form-label font-devanagari small fw-bold text-dark"><i class="fa-solid fa-user-tie text-primary me-1"></i> वडा अध्यक्षको नाम:</label>
                                        <input type="text" name="chairperson_name" id="ward_chairperson_name" class="form-control form-control-sm font-devanagari" value="${v('chairperson_name')}" maxlength="200" placeholder="अध्यक्षको नाम">
                                    </div>
                                    <div class="col-md-6">
                                        <label class="form-label font-devanagari small fw-bold text-dark"><i class="fa-solid fa-phone text-primary me-1"></i> अध्यक्षको मोबाईल नं:</label>
                                        <input type="text" name="chairperson_phone" class="form-control form-control-sm font-monospace" value="${v('chairperson_phone')}" maxlength="50" placeholder="उदा: 98XXXXXXXX">
                                    </div>

                                    <div class="col-md-6">
                                        <label class="form-label font-devanagari small fw-bold text-dark"><i class="fa-solid fa-user-pen text-secondary me-1"></i> वडा सचिवको नाम:</label>
                                        <input type="text" name="secretary_name" id="ward_secretary_name" class="form-control form-control-sm font-devanagari" value="${v('secretary_name')}" maxlength="200" placeholder="सचिवको नाम">
                                    </div>
                                    <div class="col-md-6">
                                        <label class="form-label font-devanagari small fw-bold text-dark"><i class="fa-solid fa-phone text-secondary me-1"></i> सचिवको मोबाईल नं:</label>
                                        <input type="text" name="secretary_phone" class="form-control form-control-sm font-monospace" value="${v('secretary_phone')}" maxlength="50" placeholder="उदा: 98XXXXXXXX">
                                    </div>
                                </div>
                            </div>
                            <div class="modal-footer bg-white py-2 px-3 d-flex justify-content-between">
                                <div>
                                    ${isEdit && can('wards.manage') ? `
                                        <button type="button" class="btn btn-sm btn-outline-danger font-devanagari" onclick="window.deleteWardItem(${Number(ward.id)}, ${Number(ward.ward_number)})">
                                            <i class="fa-solid fa-trash me-1"></i> यो वडा हटाउनुहोस् (Delete)
                                        </button>
                                    ` : ''}
                                </div>
                                <div class="d-flex gap-2">
                                    <button type="button" class="btn btn-sm btn-secondary font-devanagari" onclick="document.getElementById('ward-modal-mount').innerHTML='';">
                                        रद्द गर्नुहोस्
                                    </button>
                                    <button type="submit" class="btn btn-sm btn-primary font-devanagari fw-bold px-3" id="btn-ward-save">
                                        <i class="fa-solid fa-floppy-disk me-1"></i> सुरक्षित गर्नुहोस् (Save)
                                    </button>
                                </div>
                            </div>
                        </form>
                    </div>
                </div>
            </div>
        `;

        // Attach live Nepali Unicode transliteration to Nepali fields
        // (fixed: the library is exposed as window.NepaliUnicode, not window.ePalikaUnicode)
        if (window.NepaliUnicode) {
            ['ward_office_name_ne', 'ward_address', 'ward_chairperson_name', 'ward_secretary_name'].forEach(id => {
                const el = document.getElementById(id);
                if (el) window.NepaliUnicode.attach(el, { showToggle: false, enabled: true });
            });
        }

        // Form submit handler
        const form = document.getElementById('ward-edit-form');
        if (isEdit) rememberLoaded(form);
        form.addEventListener('submit', async function(e) {
            e.preventDefault();
            const btn = document.getElementById('btn-ward-save');
            if (btn.disabled) return;
            const formData = new FormData(form);
            const t = k => (formData.get(k) ? String(formData.get(k)).trim() : '');
            const data = {
                id: formData.get('id') ? Number(formData.get('id')) : null,
                ward_number: typedNumber(t('ward_number')),
                office_name_ne: t('office_name_ne'),
                address: t('address'),
                population: typedNumber(t('population')),
                contact_number: t('contact_number'),
                chairperson_name: t('chairperson_name'),
                chairperson_phone: t('chairperson_phone'),
                secretary_name: t('secretary_name'),
                secretary_phone: t('secretary_phone')
            };
            if (isWardUser) delete data.ward_number;
            if (isEdit) Object.keys(data).forEach(k => { if (k !== 'id' && untouched(form.elements[k])) delete data[k]; });
            if (isEdit && Object.keys(data).length < 2) { showToast('कुनै परिवर्तन छैन।', 'info'); return; }

            setBusy(btn, true);
            try {
                if (isEdit) await saveVersioned(form, ward, data, b => ePalikaDB.saveWard(b), async () => { await ePalikaDB.refreshWards(); return ePalikaDB.getWardById(ward.id); });
                else await ePalikaDB.saveWard(data);
                mount.innerHTML = '';
                showToast(`वडा नं. ${data.ward_number || (ward && ward.ward_number) || ''} को विवरण सफलतापूर्वक सुरक्षित गरियो।`, 'success');
                renderWardsTab();
            } catch (err) {
                showToast(firstFieldError(err), 'error');
                setBusy(btn, false);
            }
        });
    };

    window.deleteWardItem = async function(wardId, wardNumber) {
        const shown = ePalikaDB.getWardById(wardId), mountW = document.getElementById('ward-modal-mount');   // round 4.3: the version on the screen, taken before the question
        if (!confirm(`के तपाईं निश्चित रूपमा वडा नं. ${wardNumber} को सम्पूर्ण अभिलेख हटाउन (Delete गर्न) चाहनुहुन्छ?`)) return;
        try {
            await ePalikaDB.deleteWard(wardId, shown ? shown.updated_at : undefined);
            const mount = document.getElementById('ward-modal-mount');
            if (mount) mount.innerHTML = '';
            showToast(`वडा नं. ${wardNumber} सफलतापूर्वक हटाइयो।`, 'info');
            renderWardsTab();
        } catch (err) {
            showToast(err.message, 'error');
            if (isStale(err)) { if (mountW) mountW.innerHTML = ''; await ePalikaDB.refreshWards().catch(() => {}); renderWardsTab(); }
        }
    };

    // =========================================================================
    // 5. INSTITUTIONS (सहकारी, खानेपानी, वन, संघसंस्था) – D1 tables via /api/institutions
    // =========================================================================
    let institutionCache = { category: null, items: [] };

    async function renderInstitutionTab(categoryKey, categoryName) {
        mainContainer.innerHTML = loadingHtml();
        let institutions;
        try {
            institutions = await ePalikaDB.getInstitutions(categoryKey);
        } catch (err) {
            mainContainer.innerHTML = errorPanelHtml(`${categoryName} संस्था विवरण लोड गर्दा त्रुटि भयो`, err);
            return;
        }
        if (activeTab !== categoryKey) return;
        institutionCache = { category: categoryKey, name: categoryName, items: institutions };
        const canWrite = can('institutions.write');
        const canCreate = canWrite && (getCurrentUserSafe() || {}).role !== 'Institution User';
        const canDelete = can('institutions.delete');

        mainContainer.innerHTML = `
            <div class="gov-panel p-3 mb-3 d-flex justify-content-between align-items-center">
                <h5 class="fw-bold text-navy m-0"><i class="fa-solid fa-building me-2"></i> दर्ता ${esc(categoryName)} संस्था अभिलेख</h5>
                <div>
                    <button class="btn btn-sm btn-success me-1" id="btn-inst-export"><i class="fa-solid fa-file-excel"></i> Excel</button>
                    ${canCreate ? '<button class="btn btn-sm btn-primary" id="btn-inst-new"><i class="fa-solid fa-plus"></i> नयाँ संस्था थप</button>' : ''}
                </div>
            </div>

            <div class="table-responsive">
                <table class="table-gov">
                    <thead>
                        <tr>
                            <th>क्र.सं.</th>
                            <th>दर्ता नं</th>
                            <th>संस्थाको नाम</th>
                            <th>ठेगाना</th>
                            <th>सम्पर्क व्यक्ति</th>
                            <th>सम्पर्क फोन</th>
                            <th>सदस्य संख्या</th>
                            <th>पुँजी लगानी (रू)</th>
                            <th>स्थिति</th>
                            ${canWrite || canDelete ? '<th>कार्य</th>' : ''}
                        </tr>
                    </thead>
                    <tbody>
                        ${institutions.map((inst, i) => `
                            <tr>
                                <td>${i + 1}</td>
                                <td><span class="badge bg-light text-dark border">${esc(inst.reg_number || '-')}</span></td>
                                <td class="fw-bold text-primary">${esc(inst.name_ne)}</td>
                                <td>${esc(inst.address || '-')}</td>
                                <td>${esc(inst.contact_person || '-')}</td>
                                <td>${esc(inst.contact_phone || '-')}</td>
                                <td>${showNumber(inst.members_count, true)}</td>
                                <td class="fw-semibold">${showNumber(inst.capital_investment)}</td>
                                <td><span class="badge ${inst.status === 'active' ? 'bg-success-subtle text-success' : inst.status === 'inactive' ? 'bg-secondary-subtle text-dark' : 'bg-warning-subtle text-dark'}">${esc(institutionStatusText(inst.status))}</span></td>
                                ${canWrite || canDelete ? `<td class="text-nowrap">
                                    ${canWrite ? `<button class="btn btn-sm btn-outline-primary py-0 px-2 btn-inst-edit" data-id="${Number(inst.id)}" title="सम्पादन"><i class="fa-solid fa-pen-to-square"></i></button>` : ''}
                                    ${canDelete ? `<button class="btn btn-sm btn-outline-danger py-0 px-2 btn-inst-del" data-id="${Number(inst.id)}" title="हटाउनुहोस्"><i class="fa-solid fa-trash"></i></button>` : ''}
                                </td>` : ''}
                            </tr>
                        `).join('')}
                        ${institutions.length === 0 ? `<tr><td colspan="10" class="text-center text-muted py-4 font-devanagari">कुनै संस्था दर्ता गरिएको छैन।</td></tr>` : ''}
                    </tbody>
                </table>
            </div>
        `;

        document.getElementById('btn-inst-export').addEventListener('click', () => exportInstitutionsToCSV(categoryKey, categoryName, institutions));
        const btnNew = document.getElementById('btn-inst-new');
        if (btnNew) btnNew.addEventListener('click', () => openInstitutionModal(categoryKey, categoryName, null));
        mainContainer.querySelectorAll('.btn-inst-edit').forEach(b => b.addEventListener('click', function() {
            openInstitutionModal(categoryKey, categoryName, institutions.find(x => Number(x.id) === Number(this.getAttribute('data-id'))));
        }));
        mainContainer.querySelectorAll('.btn-inst-del').forEach(b => b.addEventListener('click', async function() {
            const inst = institutions.find(x => Number(x.id) === Number(this.getAttribute('data-id')));
            if (!inst || !confirm(`के तपाईं '${inst.name_ne}' को अभिलेख हटाउन चाहनुहुन्छ?`)) return;
            setBusy(this, true, '<i class="fa-solid fa-spinner fa-spin"></i>');
            try {
                await ePalikaDB.deleteInstitution(categoryKey, inst.id, inst.updated_at);
                showToast(`'${inst.name_ne}' हटाइयो।`, 'info');
                renderInstitutionTab(categoryKey, categoryName);
            } catch (err) { showToast(err.message, 'error'); if (isStale(err)) { renderInstitutionTab(categoryKey, categoryName); return; } setBusy(this, false); }
        }));
    }

    function openInstitutionModal(categoryKey, categoryName, inst) {
        const mount = document.getElementById('ward-modal-mount');
        if (!mount) return;
        const isEdit = !!inst;
        if (inst) inst = { ...inst };
        const limited = (getCurrentUserSafe() || {}).role === 'Institution User';
        const user = getCurrentUserSafe() || {};
        const wards = ePalikaDB.getWards().filter(w => user.role !== 'Ward User' || Number(w.id) === Number(user.wardId));
        const wardMissing = isEdit && !isBlank(inst.ward_id) && !wards.some(w => Number(w.id) === Number(inst.ward_id));
        const statusKnown = !isEdit || ['active', 'inactive'].includes(inst.status);
        const v = k => esc(inst && inst[k] !== null && inst[k] !== undefined ? inst[k] : '');
        const ro = k => (limited && !['address', 'contact_person', 'contact_phone', 'members_count', 'capital_investment'].includes(k)) ? 'disabled' : '';
        mount.innerHTML = `
            <div class="modal fade show d-block" style="background:rgba(0,0,0,0.55);" tabindex="-1">
                <div class="modal-dialog modal-dialog-centered modal-lg">
                    <div class="modal-content border-0 shadow-lg">
                        <div class="modal-header ${isEdit ? 'bg-primary' : 'bg-success'} text-white py-2 px-3">
                            <h5 class="modal-title font-devanagari text-white m-0 fs-6"><i class="fa-solid fa-building me-2"></i> ${isEdit ? 'संस्था विवरण सम्पादन' : `नयाँ ${esc(categoryName)} संस्था दर्ता`}</h5>
                            <button type="button" class="btn-close btn-close-white" data-close-inst="1"></button>
                        </div>
                        <form id="inst-edit-form">
                            <div class="modal-body p-4 bg-light"><div class="row g-3">
                                <div class="col-md-4"><label class="form-label small fw-bold">दर्ता नं:</label><input name="reg_number" class="form-control form-control-sm" value="${v('reg_number')}" maxlength="50" ${ro('reg_number')}></div>
                                <div class="col-md-8"><label class="form-label small fw-bold">संस्थाको नाम: <span class="text-danger">*</span></label><input name="name_ne" id="inst_name_ne" class="form-control form-control-sm font-devanagari" value="${v('name_ne')}" required maxlength="300" ${ro('name_ne')}></div>
                                <div class="col-md-4"><label class="form-label small fw-bold">वडा:</label>
                                    <select name="ward_id" class="form-select form-select-sm" ${ro('ward_id')}>
                                        ${user.role === 'Ward User' ? '' : `<option value="">-- नतोकिएको${inst && isBlank(inst.ward_id) && !isBlank(inst.ward_number) ? ` (पुरानो अभिलेखमा वडा नं. ${esc(inst.ward_number)})` : ''} --</option>`}
                                        ${wards.map(w => `<option value="${Number(w.id)}" ${inst && Number(inst.ward_id) === Number(w.id) ? 'selected' : ''}>वडा नं. ${esc(w.ward_number)}</option>`).join('')}
                                        ${wardMissing ? `<option value="${esc(inst.ward_id)}" selected>${isBlank(inst.ward_number) ? '' : `वडा नं. ${esc(inst.ward_number)}, `}ID ${esc(inst.ward_id)} (सक्रिय सूचीमा छैन)</option>` : ''}
                                    </select>${wardMissing ? legacyNote('ward_id', 'यो वडा हटाइएको छ वा भेटिएन। नछोए जस्ताको तस्तै रहन्छ; सच्याउन सक्रिय वडा छान्नुहोस्।') : ''}</div>
                                <div class="col-md-8"><label class="form-label small fw-bold">ठेगाना:</label><input name="address" id="inst_address" class="form-control form-control-sm font-devanagari" value="${v('address')}" maxlength="300"></div>
                                <div class="col-md-6"><label class="form-label small fw-bold">सम्पर्क व्यक्ति:</label><input name="contact_person" id="inst_contact_person" class="form-control form-control-sm font-devanagari" value="${v('contact_person')}" maxlength="200"></div>
                                <div class="col-md-6"><label class="form-label small fw-bold">सम्पर्क फोन:</label><input name="contact_phone" class="form-control form-control-sm font-monospace" value="${v('contact_phone')}" maxlength="50"></div>
                                <div class="col-md-4"><label class="form-label small fw-bold">दर्ता मिति (YYYY-MM-DD):</label><input name="registration_date" class="form-control form-control-sm font-monospace" value="${v('registration_date')}" maxlength="10" ${ro('registration_date')}></div>
                                <div class="col-md-4"><label class="form-label small fw-bold">सदस्य संख्या:</label>${numberInput('members_count', inst && inst.members_count, { max: 100000000 })}</div>
                                <div class="col-md-4"><label class="form-label small fw-bold">पुँजी लगानी (रू):</label>${numberInput('capital_investment', inst && inst.capital_investment, { max: 1e13, decimals: 2 })}</div>
                                <div class="col-md-4"><label class="form-label small fw-bold">स्थिति:</label>
                                    <select name="status" class="form-select form-select-sm" ${ro('status')}>
                                        ${statusKnown ? '' : `<option value="${isBlank(inst.status) ? '' : esc(inst.status)}" selected>${esc(institutionStatusText(inst.status))}</option>`}
                                        <option value="active" ${!inst || inst.status === 'active' ? 'selected' : ''}>सक्रिय</option>
                                        <option value="inactive" ${inst && inst.status === 'inactive' ? 'selected' : ''}>निष्क्रिय</option>
                                    </select>${statusKnown ? '' : legacyNote('status', 'पुरानो अवस्था प्रणालीले चिन्दैन। सक्रिय हो वा होइन भन्न सकिँदैन; सच्याउन सही अवस्था छान्नुहोस्।')}</div>
                            </div></div>
                            <div class="modal-footer bg-white py-2 px-3">
                                <button type="button" class="btn btn-sm btn-secondary" data-close-inst="1">रद्द गर्नुहोस्</button>
                                <button type="submit" class="btn btn-sm btn-primary fw-bold px-3" id="btn-inst-save"><i class="fa-solid fa-floppy-disk me-1"></i> सुरक्षित गर्नुहोस्</button>
                            </div>
                        </form>
                    </div>
                </div>
            </div>`;
        mount.querySelectorAll('[data-close-inst]').forEach(b => b.addEventListener('click', () => { mount.innerHTML = ''; }));
        if (window.NepaliUnicode) ['inst_name_ne', 'inst_address', 'inst_contact_person'].forEach(id => {
            const el = document.getElementById(id); if (el && !el.disabled) NepaliUnicode.attach(el, { showToggle: false, enabled: true });
        });
        if (isEdit) rememberLoaded(document.getElementById('inst-edit-form'));
        document.getElementById('inst-edit-form').addEventListener('submit', async function(e) {
            e.preventDefault();
            const btn = document.getElementById('btn-inst-save');
            if (btn.disabled) return;
            const data = {};
            Array.from(this.elements).forEach(el => {
                if (!el.name || el.disabled || (isEdit && untouched(el))) return;
                const val = String(el.value || '').trim();
                if (['ward_id', 'members_count', 'capital_investment'].includes(el.name)) data[el.name] = typedNumber(val);
                else data[el.name] = val;
            });
            if (isEdit && !Object.keys(data).length) { showToast('कुनै परिवर्तन छैन।', 'info'); return; }
            if (isEdit) data.id = inst.id;
            setBusy(btn, true);
            try {
                if (isEdit) await saveVersioned(this, inst, data, b => ePalikaDB.saveInstitution(categoryKey, b), async () => (await ePalikaDB.getInstitutions(categoryKey)).find(x => Number(x.id) === Number(inst.id)) || null);
                else await ePalikaDB.saveInstitution(categoryKey, data);
                mount.innerHTML = '';
                showToast(isEdit ? 'संस्था विवरण अद्यावधिक भयो।' : 'नयाँ संस्था दर्ता भयो।', 'success');
                renderInstitutionTab(categoryKey, categoryName);
            } catch (err) {
                showToast(firstFieldError(err), 'error');
                setBusy(btn, false);
            }
        });
    }

    function csvCell(v) {
        let s = v === null || v === undefined ? '' : String(v);
        if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;                // spreadsheet formula-injection guard
        return `"${s.replace(/"/g, '""')}"`;
    }

    function exportInstitutionsToCSV(categoryKey, categoryName, list) {
        const header = ['क्र.सं.', 'दर्ता नं', 'संस्थाको नाम', 'वडा नं', 'ठेगाना', 'सम्पर्क व्यक्ति', 'सम्पर्क फोन', 'दर्ता मिति', 'सदस्य संख्या', 'पुँजी लगानी (रू)', 'स्थिति'];
        const rows = list.map((i, idx) => [idx + 1, i.reg_number, i.name_ne, i.ward_number, i.address, i.contact_person, i.contact_phone, i.registration_date, i.members_count, i.capital_investment, institutionStatusText(i.status)]);
        const csv = '﻿' + [header, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `banganga_${categoryKey}_${new Date().toISOString().slice(0, 10)}.csv`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 2000);
        showToast(`${categoryName} संस्थाहरूको CSV फाइल डाउनलोड भयो।`, 'success');
    }

    // Quick Master Dropdown Modal (Add & Delete Options - Point 1 & 2) – server-backed
    window.openQuickMasterModal = function(type, label) {
        const mount = document.getElementById('master-quick-modal-mount');
        if (!mount) return;

        function renderMasterModalContent() {
            const masters = ePalikaDB.getMasters();
            const list = masters[type] || [];
            const canWrite = can('masters.write');
            const canDelete = can('masters.delete');

            mount.innerHTML = `
                <div class="modal fade show d-block" style="background:rgba(0,0,0,0.6);" tabindex="-1">
                    <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">
                        <div class="modal-content border-0 shadow-lg">
                            <div class="modal-header bg-navy text-white py-2" style="background: #0f3460;">
                                <h6 class="modal-title font-devanagari text-white mb-0">
                                    <i class="fa-solid fa-list-check me-2"></i> ${esc(label)} सूची व्यवस्थापन (थप तथा हटाउने)
                                </h6>
                                <button type="button" class="btn-close btn-close-white" onclick="document.getElementById('master-quick-modal-mount').innerHTML='';"></button>
                            </div>
                            <div class="modal-body p-3 bg-light">
                                <!-- Add New Form -->
                                <form id="quick-master-add-form" class="mb-3 p-2 bg-white border rounded ${canWrite ? '' : 'd-none'}">
                                    <label class="form-label fw-bold small text-dark mb-1 font-devanagari">
                                        नयाँ ${esc(label)} थप्नुहोस्:
                                    </label>
                                    <div class="input-group input-group-sm">
                                        <input type="text" id="quick-master-new-input" class="form-control" placeholder="नयाँ नाम/मान प्रविष्ट गर्नुहोस्..." required autocomplete="off" maxlength="200">
                                        <button type="submit" class="btn btn-primary fw-bold px-3" id="quick-master-add-btn">
                                            <i class="fa-solid fa-plus me-1"></i> थप्नुहोस्
                                        </button>
                                    </div>
                                </form>

                                <!-- Existing Items List -->
                                <div class="bg-white border rounded p-2">
                                    <div class="d-flex justify-content-between align-items-center mb-2 px-1">
                                        <span class="small fw-bold text-muted font-devanagari">हाल रहेका विकल्पहरू:</span>
                                        <span class="badge bg-primary font-devanagari">${list.length} वटा</span>
                                    </div>
                                    <div style="max-height: 280px; overflow-y: auto;">
                                        <table class="table table-sm table-hover mb-0 align-middle">
                                            <thead class="table-light">
                                                <tr>
                                                    <th style="width: 45px;">क्र.सं.</th>
                                                    <th>नाम / मान</th>
                                                    <th class="text-end" style="width: 80px;">कार्य</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                ${list.length === 0 ? `
                                                    <tr><td colspan="3" class="text-center text-muted small py-3">कुनै पनि रेकर्ड छैन।</td></tr>
                                                ` : list.map((item, idx) => `
                                                    <tr>
                                                        <td class="text-muted small">${idx + 1}</td>
                                                        <td class="fw-bold text-dark font-devanagari">${esc(item.name_ne)}</td>
                                                        <td class="text-end">
                                                            ${canDelete ? `<button type="button" class="btn btn-outline-danger btn-sm py-0 px-2 btn-delete-quick-master" data-id="${esc(item.id)}" data-name="${esc(item.name_ne)}" title="हटाउनुहोस्">
                                                                <i class="fa-solid fa-trash-can"></i>
                                                            </button>` : ''}
                                                        </td>
                                                    </tr>
                                                `).join('')}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            </div>
                            <div class="modal-footer py-2 bg-white">
                                <button type="button" class="btn btn-secondary btn-sm" onclick="document.getElementById('master-quick-modal-mount').innerHTML='';">
                                    बन्द गर्नुहोस् (Close)
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            `;

            // Auto-attach live Nepali Unicode if relevant
            const quickInput = document.getElementById('quick-master-new-input');
            if (quickInput && type !== 'positionCodes' && window.NepaliUnicode) {
                NepaliUnicode.attach(quickInput, { showToggle: false, enabled: true });
            }
            if (quickInput && canWrite) quickInput.focus();

            const refreshParentTab = () => {
                if (activeTab === 'employees') renderEmployeesTab();
                else if (activeTab === 'settings') renderSettingsTab();
            };

            // Submit Handler for Adding
            document.getElementById('quick-master-add-form').addEventListener('submit', async function(e) {
                e.preventDefault();
                const btn = document.getElementById('quick-master-add-btn');
                if (btn.disabled) return;
                const name = document.getElementById('quick-master-new-input').value.trim();
                if (!name) return;
                setBusy(btn, true);
                try {
                    const done = await addMasterName(type, name, `नयाँ ${label} '${name}' थप गरियो।`);
                    if (!done) { showToast('केही परिवर्तन गरिएन।', 'info'); setBusy(btn, false); return; }
                    showToast(done, 'success');
                    renderMasterModalContent();
                    refreshParentTab();
                } catch (err) {
                    showToast(firstFieldError(err), 'error');
                    setBusy(btn, false);
                }
            });

            // Delete Handler
            mount.querySelectorAll('.btn-delete-quick-master').forEach(btn => {
                btn.addEventListener('click', async function() {
                    const id = Number(this.getAttribute('data-id'));
                    const name = this.getAttribute('data-name');
                    if (!confirm(`के तपाईं निश्चित हुनुहुन्छ? '${name}' लाई ${label} सूचीबाट हटाउन चाहनुहुन्छ?`)) return;
                    setBusy(this, true, '<i class="fa-solid fa-spinner fa-spin"></i>');
                    try {
                        await ePalikaDB.deleteMasterItem(type, id, name);
                        showToast(`'${name}' हटाइयो।`, 'info');
                        renderMasterModalContent();
                        refreshParentTab();
                    } catch (err) {
                        showToast(err.message, 'error');
                        if (isStale(err)) { await ePalikaDB.refreshMasters().catch(() => {}); renderMasterModalContent(); refreshParentTab(); return; }
                        setBusy(this, false);
                    }
                });
            });
        }

        renderMasterModalContent();
    };

    // Filter Modal
    function openMultiFilterModal() {
        const masters = ePalikaDB.getMasters();
        const mount = document.getElementById('multifilter-modal-mount');

        mount.innerHTML = `
            <div class="modal fade show d-block" style="background:rgba(0,0,0,0.5);" tabindex="-1">
                <div class="modal-dialog modal-lg modal-dialog-centered">
                    <div class="modal-content border-0 shadow-lg">
                        <div class="modal-header bg-navy text-white" style="background:#0f3460;">
                            <h5 class="modal-title font-devanagari text-white"><i class="fa-solid fa-filter me-2"></i> फिल्टर (Filter)</h5>
                            <button type="button" class="btn-close btn-close-white" onclick="document.getElementById('multifilter-modal-mount').innerHTML='';"></button>
                        </div>
                        <div class="modal-body p-4 bg-light">
                            <div class="row g-3">
                                <!-- 1. कार्यालय (Office) -->
                                <div class="col-md-6">
                                    <label class="form-label fw-bold small text-navy"><i class="fa-solid fa-building text-primary me-1"></i>कार्यालय (Office):</label>
                                    <select class="form-select form-select-sm font-devanagari" id="mf-office">
                                        <option value="">-- सबै कार्यालय (All Offices) --</option>
                                        ${(masters.offices || []).map(o => `<option value="${esc(o.id)}" ${filterState.office_id && filterState.office_id.includes(o.id) ? 'selected':''}>${esc(o.name_ne)}</option>`).join('')}
                                    </select>
                                </div>

                                <!-- 2. शाखा (Departments) -->
                                <div class="col-md-6">
                                    <label class="form-label fw-bold small text-navy"><i class="fa-solid fa-sitemap text-primary me-1"></i>शाखा (Departments):</label>
                                    <select class="form-select form-select-sm font-devanagari" id="mf-dept">
                                        <option value="">-- सबै शाखा (All Departments) --</option>
                                        ${(masters.departments || []).map(d => `<option value="${esc(d.id)}" ${filterState.department_id && filterState.department_id.includes(d.id) ? 'selected':''}>${esc(d.name_ne)}</option>`).join('')}
                                    </select>
                                </div>

                                <!-- 3. पद (Designations) -->
                                <div class="col-md-6">
                                    <label class="form-label fw-bold small text-navy"><i class="fa-solid fa-user-tag text-primary me-1"></i>पद (Designations):</label>
                                    <select class="form-select form-select-sm font-devanagari" id="mf-des">
                                        <option value="">-- सबै पद (All Designations) --</option>
                                        ${(masters.designations || []).map(d => `<option value="${esc(d.id)}" ${filterState.designation_id && filterState.designation_id.includes(d.id) ? 'selected':''}>${esc(d.name_ne)}</option>`).join('')}
                                    </select>
                                </div>

                                <!-- 4. तह (Level) -->
                                <div class="col-md-6">
                                    <label class="form-label fw-bold small text-navy"><i class="fa-solid fa-layer-group text-primary me-1"></i>तह (Level):</label>
                                    <select class="form-select form-select-sm font-devanagari" id="mf-lev">
                                        <option value="">-- सबै तह (All Levels) --</option>
                                        ${(masters.levels || []).map(l => `<option value="${esc(l.id)}" ${filterState.level_id && filterState.level_id.includes(l.id) ? 'selected':''}>${esc(l.name_ne)}</option>`).join('')}
                                    </select>
                                </div>

                                <!-- 5. रोजगार प्रकार (Type) -->
                                <div class="col-md-6">
                                    <label class="form-label fw-bold small text-navy"><i class="fa-solid fa-id-badge text-primary me-1"></i>रोजगार प्रकार (Type):</label>
                                    <select class="form-select form-select-sm font-devanagari" id="mf-typ">
                                        <option value="">-- सबै प्रकार (All Types) --</option>
                                        ${(masters.employmentTypes || []).map(t => `<option value="${esc(t.id)}" ${filterState.employment_type_id && filterState.employment_type_id.includes(t.id) ? 'selected':''}>${esc(t.name_ne)}</option>`).join('')}
                                    </select>
                                </div>

                                <!-- 6. उमेर समूह (Age) -->
                                <div class="col-md-6">
                                    <label class="form-label fw-bold small text-navy"><i class="fa-solid fa-hourglass-half text-primary me-1"></i>उमेर समूह (Age):</label>
                                    <select class="form-select form-select-sm font-devanagari" id="mf-age">
                                        <option value="">-- सबै उमेर (All Ages) --</option>
                                        <option value="20-30" ${filterState.age_range === '20-30' ? 'selected':''}>२० देखि ३० वर्ष (20 - 30)</option>
                                        <option value="30-40" ${filterState.age_range === '30-40' ? 'selected':''}>३० देखि ४० वर्ष (30 - 40)</option>
                                        <option value="40-50" ${filterState.age_range === '40-50' ? 'selected':''}>४० देखि ५० वर्ष (40 - 50)</option>
                                        <option value="50-57" ${filterState.age_range === '50-57' ? 'selected':''}>५० देखि ५७ वर्ष (50 - 57)</option>
                                        <option value="57+" ${filterState.age_range === '57+' ? 'selected':''}>५७ वर्ष भन्दा माथि (57 - Above)</option>
                                    </select>
                                </div>

                                <!-- 7. लिङ्ग (Gender) -->
                                <div class="col-md-6">
                                    <label class="form-label fw-bold small text-navy"><i class="fa-solid fa-venus-mars text-primary me-1"></i>लिङ्ग (Gender):</label>
                                    <select class="form-select form-select-sm font-devanagari" id="mf-gender">
                                        <option value="">-- सबै लिङ्ग (All Genders) --</option>
                                        <option value="पुरुष" ${filterState.gender === 'पुरुष' ? 'selected':''}>पुरुष (Male)</option>
                                        <option value="महिला" ${filterState.gender === 'महिला' ? 'selected':''}>महिला (Female)</option>
                                        <option value="अन्य" ${filterState.gender === 'अन्य' ? 'selected':''}>अन्य (Other)</option>
                                    </select>
                                </div>
                            </div>
                        </div>
                        <div class="modal-footer">
                            <button type="button" class="btn btn-secondary btn-sm font-devanagari" id="btn-clear-mf">सबै हटाउनुहोस्</button>
                            <button type="button" class="btn btn-primary btn-sm font-devanagari fw-bold" id="btn-apply-mf"><i class="fa-solid fa-check me-1"></i>फिल्टर लागु गर्नुहोस्</button>
                        </div>
                    </div>
                </div>
            </div>
        `;

        // (fixed: the old inline onclick referenced variables that only exist inside this closure)
        document.getElementById('btn-clear-mf').addEventListener('click', () => {
            filterState = {};
            employeePage = 1;
            mount.innerHTML = '';
            renderEmployeesTab();
            showToast('सबै फिल्टरहरू हटाइयो।', 'info');
        });

        document.getElementById('btn-apply-mf').addEventListener('click', () => {
            const office = document.getElementById('mf-office').value;
            const dept = document.getElementById('mf-dept').value;
            const des = document.getElementById('mf-des').value;
            const lev = document.getElementById('mf-lev').value;
            const typ = document.getElementById('mf-typ').value;
            const age = document.getElementById('mf-age').value;
            const gender = document.getElementById('mf-gender').value;

            filterState = {};
            if (office) filterState.office_id = [Number(office)];
            if (dept) filterState.department_id = [Number(dept)];
            if (des) filterState.designation_id = [Number(des)];
            if (lev) filterState.level_id = [Number(lev)];
            if (typ) filterState.employment_type_id = [Number(typ)];
            if (age) filterState.age_range = age;
            if (gender) filterState.gender = gender;
            employeePage = 1;

            mount.innerHTML = '';
            renderEmployeesTab();
            showToast('फिल्टर लागु भयो।', 'success');
        });
    }

    async function exportEmployeesToCSV() {
        if (!can('employees.export')) { showToast('Export गर्ने अनुमति छैन।', 'error'); return; }
        const btn = document.getElementById('btn-ref-excel');
        setBusy(btn, true, '<i class="fa-solid fa-spinner fa-spin"></i>');
        try {
            // Generated, escaped and audited by the server; respects the active filters.
            const { blob, filename } = await ePalikaDB.exportEmployeesCsv(filterState);
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = filename;
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 2000);
            showToast('सबै ३२ वटै विवरणहरू सहितको Excel/CSV फाइल डाउनलोड भयो।', 'success');
        } catch (err) {
            showToast(err.message, 'error');
        } finally {
            setBusy(btn, false);
        }
    }

    // -------------------------------------------------------------------------
    // Import header mapping (moved from the old epalika-db.js importEmployees so the
    // exact same spreadsheet headers keep working). Values are taken as-is; NOTHING is
    // defaulted (no default gender, age, office, serial number or status).
    // -------------------------------------------------------------------------
    const IMPORT_HEADER_MAP = {
        full_name_ne: ['नाम', 'कर्मचारीको नाम', 'कर्मचारी नाम', 'पूरा नाम', 'name', 'full name', 'full_name', 'full_name_ne', 'employee name'],
        employee_code: ['कर्मचारी कोड', 'कर्मचारीको कोड', 'कोड', 'code', 'employee code', 'employee_code', 'emp_code', 'emp code'],
        mobile_number: ['मोबाईल नं', 'मोबाईल नं.', 'मोबाईल', 'मोबाइल', 'सम्पर्क नं', 'mobile', 'phone', 'mobile number', 'mobile_number'],
        family_contact_number: ['परिवारको सम्पर्क नं', 'परिवार सम्पर्क', 'घरको सम्पर्क', 'family contact', 'family contact number', 'family_contact_number'],
        dob: ['जन्म मिति', 'जन्ममिति', 'dob', 'date of birth'],
        age: ['उमेर', 'उमेर (वर्ष)', 'age'],
        position_code: ['पदको कोड', 'पद कोड', 'position code', 'pos code', 'pos_code', 'position_code'],
        designation_name: ['पद', 'पदको नाम', 'designation', 'post', 'designation_name'],
        level_name: ['तह', 'श्रेणी', 'तह/श्रेणी', 'level', 'rank', 'level_name'],
        department_name: ['शाखा', 'शाखा/वडा', 'विभाग', 'department', 'branch', 'section', 'department_name'],
        office_name: ['कार्यालय', 'कार्यालयको नाम', 'office', 'office_name'],
        // the ward where the employee works; resolveImportWard() turns it into ward_id
        ward_text: ['कार्यरत वडा', 'कार्यरत वडा नं', 'कार्यरत वडा नं.', 'वडा', 'वडा नं', 'वडा नं.', 'वडा नम्बर', 'वडा कार्यालय', 'ward', 'ward no', 'ward no.', 'ward number', 'ward_number'],
        employment_type_name: ['स्थायी/करार', 'रोजगार प्रकार', 'स्थायी करार', 'employment type', 'employment_type', 'type'],
        service_type_name: ['सेवाको किसिम', 'सेवा प्रकार', 'service type', 'service_type', 'service_type_name'],
        service_name: ['सेवा', 'सेवाको नाम', 'service', 'service_name'],
        group_name: ['समूह', 'समुह', 'group', 'group_name'],
        qualification_name: ['शैक्षिक योग्यता', 'योग्यता', 'qualification', 'education', 'qualification_name'],
        staff_quota: ['दरबन्दी', 'दरबन्दी स्वीकृत', 'quota', 'staff quota', 'staff_quota'],
        duty_status: ['बहाल विदा वा अन्य', 'बहाल स्थिति', 'हाजिरी स्थिति', 'duty status', 'duty_status'],
        gender: ['लिङ्ग', 'लिंग', 'gender', 'sex'],
        serial_number: ['क्र.सं.', 'क्र.सं', 'क्र सं', 'सि.नं.', 'सि.नं', 'sn', 's.n.', 's.n', 'serial number', 'serial_number'],
        email: ['ई-मेल', 'इमेल', 'इ-मेल', 'email', 'e-mail', 'mail'],
        transferred_from_office: ['यस कार्यालयमा आएको कार्यालय', 'आएको कार्यालय', 'transferred from', 'transferred_from_office'],
        current_position_appointment_date: ['हालको पदमा नियुक्ति', 'हालको पदमा नियुक्ती', 'हालको पदमा नियुक्ती मिति', 'current position appointment date', 'current_position_appointment_date'],
        current_position_joining_date: ['हालको पदमा हाजिर', 'हालको पदमा हाजिर मिति', 'current position joining date', 'current_position_joining_date'],
        current_office_joining_date: ['यस कार्यालयमा हाजिर', 'यस कार्यालयमा हाजिर मिति', 'कार्यालयमा हाजिर', 'current office joining date', 'current_office_joining_date'],
        transfer_release_date: ['रमानाभई आएको मिति', 'रमाना मिति', 'transfer release date', 'transfer_release_date'],
        initial_appointment_date: ['सुरु नियुक्ती', 'सुरु नियुक्ती मिति', 'शुरु नियुक्ती', 'शुरु नियुक्ती मिति', 'initial appointment date', 'initial_appointment_date'],
        personnel_sheet_roll_no: ['कर्मचारी संकेत नं', 'कर्मचारी संकेत नं.', 'संकेत नं', 'sheet roll no', 'sheet roll', 'personnel_sheet_roll_no'],
        provident_fund_no: ['संचयकोष नं', 'संचय कोष नं', 'कर्मचारी संचयकोष', 'pf no', 'provident fund', 'provident_fund_no'],
        cit_insurance_no: ['सा.जि.विमा नं', 'ना.जि.वि.ना नं', 'बीमा नं', 'cit no', 'cit insurance', 'cit_insurance_no'],
        investment_fund_no: ['लगानीकोष नं', 'नागरिक लगानी कोष', 'लगानी कोष नं', 'inv no', 'investment fund', 'investment_fund_no'],
        permanent_address: ['स्थायी ठेगाना', 'permanent address', 'permanent_address'],
        current_address: ['हालको ठेगाना', 'current address', 'current_address']
    };
    // Export-only/derived columns that must not be stored as "extra" data on re-import.
    const IMPORT_IGNORED_HEADERS = ['स्थिति', 'status'];
    const DATE_FIELDS_FOR_IMPORT = ['dob', 'current_position_appointment_date', 'current_position_joining_date', 'current_office_joining_date', 'transfer_release_date', 'initial_appointment_date'];

    // Ward number in a cell: "वडा नं. ०३", "३ नं. वडा कार्यालय", "Ward 3"; with bareAllowed also 3 or ३. null = not a ward number.
    function wardNumberFromText(text, bareAllowed) {
        const s = ePalikaDB.toEnglishDigits(text).replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
        const m = /^(?:वडा|ward) ?(?:कार्यालय )?(?:नं|न|नम्बर|no|number)?[ .:-]*0*(\d{1,2}) ?(?:को )?(?:कार्यालय)?$/.exec(s)
            || /^0*(\d{1,2}) ?(?:नं|न|नम्बर)?[ .]*वडा ?(?:कार्यालय)?$/.exec(s)
            || (bareAllowed && /^0*(\d{1,2})(?:\.0+)?$/.exec(s));
        return m ? Number(m[1]) : null;
    }

    // Sets rec.ward_id from the ward column, or from a branch cell that holds a ward ("शाखा/वडा": "वडा नं. ०३").
    // A ward that cannot be resolved makes the row an error: it must not be saved without its ward.
    function resolveImportWard(rec) {
        const wards = ePalikaDB.getWards() || [];
        const same = (a, b) => String(a || '').trim().replace(/\s+/g, ' ') === String(b || '').trim().replace(/\s+/g, ' ');
        const byNumber = n => wards.find(w => Number(w.ward_number) === n);
        if (/^(-|छैन)$/.test(rec.ward_text || '')) delete rec.ward_text;
        const found = [];
        if (rec.ward_text) {
            const n = wardNumberFromText(rec.ward_text, true);
            found.push(n === null ? wards.find(w => w.office_name_ne && same(w.office_name_ne, rec.ward_text)) : byNumber(n));
        }
        const branchWard = rec.department_name ? wardNumberFromText(rec.department_name, false) : null;
        if (branchWard !== null) {
            found.push(byNumber(branchWard));
            if (!rec.ward_text) rec.ward_text = rec.department_name;
            // A ward is not a branch: keep the text as branch only if the office put it in the branch list.
            if (!(ePalikaDB.getMasters().departments || []).some(d => same(d.name_ne, rec.department_name))) delete rec.department_name;
        }
        if (!found.length) return;
        if (found.some(w => !w)) rec.ward_error = 'यो वडा सूचीमा छैन';
        else if (found.some(w => w.id !== found[0].id)) rec.ward_error = 'वडा र शाखा column मा फरक वडा छ';
        // The server refuses a ward_id that is not a number. A bare number would be taken as a ward id, so text is sent.
        rec.ward_id = rec.ward_error ? 'वडा: ' + rec.ward_text : found[0].id;
        if (!rec.ward_error) rec.ward_text = 'वडा नं. ' + found[0].ward_number;
    }

    // W-3: a column title is recognised in spite of invisible signs or double spaces; otherwise the code column was lost and new codes were given
    const headKey = k => String(k).replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
    function mapImportRow(row) {
        const lowerKeyMap = {};
        Object.keys(row).forEach(k => { lowerKeyMap[headKey(k)] = k; });
        const used = new Set();
        const rec = {};
        Object.entries(IMPORT_HEADER_MAP).forEach(([field, aliases]) => {
            for (const a of aliases) {
                const realKey = lowerKeyMap[headKey(a)];
                if (realKey === undefined) continue;
                const val = row[realKey];
                if (val === undefined || val === null || String(val).trim() === '') continue;
                rec[field] = String(val).trim();
                used.add(realKey);
                break;
            }
            aliases.forEach(a => { const rk = lowerKeyMap[headKey(a)]; if (rk !== undefined) used.add(rk); });
        });
        // Representation-only normalisation (same as before): Devanagari digits → ASCII for phones/dates/age.
        ['mobile_number', 'family_contact_number'].forEach(f => { if (rec[f]) rec[f] = ePalikaDB.toEnglishDigits(rec[f]).replace(/[^0-9]/g, ''); });
        DATE_FIELDS_FOR_IMPORT.forEach(f => { if (rec[f]) rec[f] = ePalikaDB.toEnglishDigits(rec[f]); });
        if (rec.age !== undefined) {
            const n = parseInt(ePalikaDB.toEnglishDigits(rec.age), 10);
            if (Number.isInteger(n) && n > 0) rec.age = n; else delete rec.age;
        }
        if (rec.employee_code) rec.employee_code = rec.employee_code.toUpperCase();
        if (rec.position_code) rec.position_code = rec.position_code.toUpperCase();
        if (rec.staff_quota === 'स्वीकृत') rec.staff_quota = 'हो';
        if (rec.staff_quota === 'अस्वीकृत') rec.staff_quota = 'होइन';
        resolveImportWard(rec);
        // Unknown columns are preserved, not discarded.
        const extra = {};
        Object.keys(row).forEach(k => {
            if (used.has(k) || IMPORT_IGNORED_HEADERS.includes(headKey(k))) return;
            const val = row[k];
            if (val === undefined || val === null || String(val).trim() === '') return;
            if (/^__EMPTY/.test(k)) return;               // SheetJS placeholder headers
            extra[String(k).trim().slice(0, 100)] = String(val).trim().slice(0, 1000);
        });
        if (Object.keys(extra).length) rec.extra = extra;
        return rec;
    }

    // =========================================================================
    // EXCEL / CSV IMPORT SYSTEM (एक्सेलबाट कर्मचारी अभिलेख इम्पोर्ट)
    // =========================================================================
    function openExcelImportModal() {
        const mount = document.getElementById('excel-import-modal-mount');
        if (!mount) return;

        mount.innerHTML = `
            <div class="modal fade show d-block" style="background: rgba(0,0,0,0.6);" tabindex="-1">
                <div class="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
                    <div class="modal-content border-0 shadow-lg">
                        <div class="modal-header bg-success text-white py-2">
                            <h6 class="modal-title font-devanagari text-white mb-0">
                                <i class="fa-solid fa-file-excel me-2"></i> एक्सेलबाट कर्मचारी अभिलेख इम्पोर्ट (Excel / CSV Employee Import)
                            </h6>
                            <button type="button" class="btn-close btn-close-white" onclick="document.getElementById('excel-import-modal-mount').innerHTML='';"></button>
                        </div>
                        <div class="modal-body p-4 bg-light">
                            <!-- Step 1: Info & Template Download -->
                            <div class="alert alert-success bg-white border-success d-flex flex-wrap justify-content-between align-items-center gap-3 p-3 mb-3 shadow-sm rounded">
                                <div>
                                    <h6 class="fw-bold mb-1 font-devanagari text-success">
                                        <i class="fa-solid fa-circle-info me-2"></i> ३३ वटै विवरणहरू भएको एक्सेल टेम्प्लेट प्रयोग गर्नुहोस्
                                    </h6>
                                    <div class="small text-muted font-devanagari">
                                        एक्सेल फाइल (.xlsx, .xls) वा CSV (.csv) फाइलमा ३३ वटै स्तम्भहरू (क्र.सं., कोड, नाम, उमेर, लिङ्ग, पद, तह, शाखा, कार्यालय, कार्यरत वडा, जन्म मिति, सम्पर्क, आदि) भर्न सक्नुहुन्छ।
                                        <br>वडा कार्यालयको कर्मचारी भए मात्र "कार्यरत वडा" भर्नुहोस् (उदा: ३)। ठेगानाको वडा यहाँ नलेख्नुहोस्।
                                    </div>
                                </div>
                                <button type="button" class="btn btn-sm btn-outline-success font-devanagari fw-bold" id="btn-download-sample-template">
                                    <i class="fa-solid fa-download me-1"></i> नमुना एक्सेल टेम्प्लेट डाउनलोड (Sample Template)
                                </button>
                            </div>

                            <!-- Step 2: File Upload / Dropzone -->
                            <div class="card p-3 border shadow-sm mb-3 bg-white">
                                <div id="excel-dropzone" class="excel-dropzone">
                                    <i class="fa-solid fa-cloud-arrow-up fa-3x mb-2" style="color:#0d9488;"></i>
                                    <h6 class="fw-bold text-dark font-devanagari mb-1">यहाँ एक्सेल वा CSV फाइल ड्रप गर्नुहोस् वा क्लिक गर्नुहोस्</h6>
                                    <div class="small text-muted mb-2">समर्थित फाइलहरू: <strong>.xlsx, .xls, .csv</strong></div>
                                    <button type="button" class="btn btn-sm btn-outline-secondary font-devanagari px-3" id="btn-browse-excel-file">
                                        <i class="fa-solid fa-folder-open me-1"></i> फाइल छनोट गर्नुहोस्
                                    </button>
                                    <input type="file" id="excel-file-input" accept=".xlsx, .xls, .csv" class="d-none">
                                </div>

                                <!-- Policy Options -->
                                <div class="mt-3 pt-3 border-top d-flex flex-wrap align-items-center justify-content-between gap-2">
                                    <div class="fw-bold small text-navy font-devanagari">
                                        <i class="fa-solid fa-sliders text-primary me-1"></i> कर्मचारी कोड जुधेमा के गर्ने?
                                    </div>
                                    <div class="d-flex align-items-center gap-3">
                                        <div class="form-check form-check-inline mb-0">
                                            <input class="form-check-input" type="radio" name="import-policy" id="policy-overwrite" value="overwrite">
                                            <label class="form-check-label font-devanagari small text-dark" for="policy-overwrite">
                                                अद्यावधिक (Auto-Update) गर्ने – खाली कोठाले पुरानो मान मेटाउँदैन <span class="badge bg-success-subtle text-success ms-1">सिफारिस</span>
                                            </label>
                                        </div>
                                        <div class="form-check form-check-inline mb-0">
                                            <input class="form-check-input" type="radio" name="import-policy" id="policy-skip" value="skip" checked>
                                            <label class="form-check-label font-devanagari small text-dark" for="policy-skip">
                                                छोड्ने (Skip Duplicate Code)
                                            </label>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div class="form-check mb-3 small font-devanagari ${can('masters.write') ? '' : 'd-none'}">
                                <input class="form-check-input" type="checkbox" id="import-create-masters" checked>
                                <label class="form-check-label" for="import-create-masters">फाइलमा भएका तर सूचीमा नभएका पद/तह/शाखा आदि मास्टर सूचीमा स्वतः थप्ने</label>
                            </div>

                            <!-- Step 3: Preview Container -->
                            <div id="import-preview-wrapper" class="d-none">
                                <div class="card border shadow-sm bg-white p-3 mb-2">
                                    <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
                                        <div class="font-devanagari">
                                            <span class="fw-bold text-dark"><i class="fa-solid fa-table me-1 text-primary"></i> फाइल पूर्व-अवलोकन (Data Preview):</span>
                                            <span class="badge bg-light text-dark border ms-2" id="preview-file-name">-</span>
                                        </div>
                                        <div class="d-flex gap-2">
                                            <span class="badge bg-primary font-devanagari px-2 py-1" id="badge-total-rows">कुल: ०</span>
                                            <span class="badge bg-success font-devanagari px-2 py-1" id="badge-new-rows">नयाँ: ०</span>
                                            <span class="badge bg-warning text-dark font-devanagari px-2 py-1" id="badge-update-rows">अद्यावधिक: ०</span>
                                        </div>
                                    </div>
                                    <div class="table-responsive" style="max-height: 280px; overflow-y: auto;">
                                        <table class="table table-bordered table-sm table-hover font-devanagari small mb-0 align-middle">
                                            <thead class="table-light sticky-top">
                                                <tr>
                                                    <th>क्र.सं.</th>
                                                    <th>कोड</th>
                                                    <th>कर्मचारीको नाम</th>
                                                    <th>उमेर</th>
                                                    <th>लिङ्ग</th>
                                                    <th>पद</th>
                                                    <th>तह</th>
                                                    <th>शाखा</th>
                                                    <th>कार्यालय</th>
                                                    <th>वडा</th>
                                                    <th>मोबाईल नं</th>
                                                    <th>स्थिति</th>
                                                </tr>
                                            </thead>
                                            <tbody id="preview-table-body">
                                                <!-- Dynamic preview rows -->
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div class="modal-footer bg-white py-2">
                            <button type="button" class="btn btn-secondary btn-sm font-devanagari" onclick="document.getElementById('excel-import-modal-mount').innerHTML='';">
                                रद्द गर्नुहोस्
                            </button>
                            <button type="button" class="btn btn-success btn-sm font-devanagari fw-bold" id="btn-start-import-action" disabled>
                                <i class="fa-solid fa-cloud-arrow-up me-1"></i> इम्पोर्ट सुरु गर्नुहोस् (Import)
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        `;

        let parsedRecords = [];

        // Sample template download event
        document.getElementById('btn-download-sample-template').addEventListener('click', downloadSampleExcelTemplate);

        // Dropzone & File Input events
        const dropzone = document.getElementById('excel-dropzone');
        const fileInput = document.getElementById('excel-file-input');
        const btnBrowse = document.getElementById('btn-browse-excel-file');

        btnBrowse.addEventListener('click', () => fileInput.click());
        dropzone.addEventListener('click', (e) => {
            if (e.target !== btnBrowse && !btnBrowse.contains(e.target)) fileInput.click();
        });

        dropzone.addEventListener('dragover', (e) => {
            e.preventDefault();
            dropzone.classList.add('dragover');
        });
        dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
        dropzone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropzone.classList.remove('dragover');
            if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                handleSelectedFile(e.dataTransfer.files[0]);
            }
        });

        fileInput.addEventListener('change', () => {
            if (fileInput.files && fileInput.files[0]) {
                handleSelectedFile(fileInput.files[0]);
            }
        });

        function handleSelectedFile(file) {
            const fileName = file.name;
            const ext = fileName.split('.').pop().toLowerCase();
            if (!['xlsx', 'xls', 'csv'].includes(ext)) {
                showToast('कृपया केवल .xlsx, .xls वा .csv फाइल मात्र छनोट गर्नुहोस्।', 'error');
                return;
            }

            if (file.size > 10 * 1024 * 1024) {
                showToast('फाइल १० MB भन्दा ठूलो छ।', 'error');
                return;
            }
            parseFileToRecords(file).then(records => {
                if (!records || records.length === 0) {
                    showToast('फाइलमा कुनै पनि कर्मचारीको रेकर्ड भेटिएन।', 'warning');
                    return;
                }
                parsedRecords = records;
                renderImportPreview(fileName, records);
            }).catch(err => {
                showToast(`फाइल पढ्न सकिएन: ${err && err.message ? err.message : err}`, 'error');
            });
        }

        let mappedRecords = [];
        let lastPolicyPreviewed = null;

        const policyValue = () => (document.querySelector('input[name="import-policy"]:checked')?.value === 'overwrite' ? 'update' : 'skip');
        const createMastersValue = () => { const c = document.getElementById('import-create-masters'); return !!(c && c.checked); };

        async function dryRunAll(records) {
            const CHUNK = 500;
            const summary = { total: 0, new: 0, update: 0, skip: 0, error: 0 };
            const rows = [];
            for (let i = 0; i < records.length; i += CHUNK) {
                const r = await ePalikaDB.importEmployees(records.slice(i, i + CHUNK), { dryRun: true, policy: policyValue(), createMissingMasters: createMastersValue(), rowOffset: i });
                Object.keys(summary).forEach(k => { summary[k] += (r.summary && r.summary[k]) || 0; });
                rows.push(...(r.rows || []));
            }
            return { summary, rows };
        }

        async function renderImportPreview(fileName, records) {
            const previewWrapper = document.getElementById('import-preview-wrapper');
            const previewFileName = document.getElementById('preview-file-name');
            const badgeTotal = document.getElementById('badge-total-rows');
            const badgeNew = document.getElementById('badge-new-rows');
            const badgeUpdate = document.getElementById('badge-update-rows');
            const tbody = document.getElementById('preview-table-body');
            const btnImport = document.getElementById('btn-start-import-action');

            previewWrapper.classList.remove('d-none');
            previewFileName.textContent = fileName;
            btnImport.disabled = true;
            tbody.innerHTML = `<tr><td colspan="12" class="text-center text-muted py-3"><i class="fa-solid fa-spinner fa-spin me-1"></i> सर्भरमा जाँच (Dry Run) हुँदैछ...</td></tr>`;

            mappedRecords = records.map(mapImportRow);
            let result;
            try {
                result = await dryRunAll(mappedRecords);
            } catch (err) {
                tbody.innerHTML = `<tr><td colspan="12" class="text-danger py-3">${esc(err.message)}</td></tr>`;
                return;
            }
            lastPolicyPreviewed = policyValue() + '|' + createMastersValue();
            // round 4.3: what this preview says travels with every row; the server refuses only the rows that are no longer so
            result.rows.forEach(r => {
                const rec = mappedRecords[r.row - 1]; if (!rec) return;
                if (r.action !== 'update') rec.expected_new = true;
                else if (r.updated_at !== undefined) rec.expected_updated_at = r.updated_at;
            });
            const s = result.summary;
            const statusBadge = r => {
                if (r.action === 'new') return '<span class="badge bg-success-subtle text-success border border-success">नयाँ थपिने (New)</span>';
                if (r.action === 'update') return '<span class="badge bg-warning-subtle text-dark border border-warning">अद्यावधिक हुने (Update)</span>';
                if (r.action === 'skip') return '<span class="badge bg-secondary-subtle text-dark border">छोडिने (Skip)</span>';
                return `<span class="badge bg-danger-subtle text-danger border border-danger" title="${esc((r.errors || []).join(' | '))}">त्रुटि: ${esc((r.errors || [])[0] || '')}</span>`;
            };
            const errorRows = result.rows.filter(r => r.action === 'error');
            const showRows = result.rows.slice(0, 15).concat(errorRows.filter(r => r.row > 15).slice(0, 25));
            tbody.innerHTML = showRows.map(r => {
                const rec = mappedRecords[r.row - 1] || {};
                return `
                    <tr>
                        <td>${esc(r.row)}</td>
                        <td><span class="badge bg-light text-dark border font-monospace">${esc(r.code || '(स्वतः EMP-xxx)')}</span></td>
                        <td class="fw-bold text-primary">${rec.full_name_ne ? esc(rec.full_name_ne) : '<span class="text-danger">रिक्त नाम</span>'}</td>
                        <td>${esc(rec.age || '-')}</td>
                        <td>${esc(rec.gender || '-')}</td>
                        <td>${esc(rec.designation_name || '-')}</td>
                        <td>${esc(rec.level_name || '-')}</td>
                        <td>${esc(rec.department_name || '-')}</td>
                        <td>${esc(rec.office_name || '-')}</td>
                        <td>${esc(rec.ward_text || '-')}${rec.ward_error ? `<div class="small text-danger">${esc(rec.ward_error)}</div>` : ''}</td>
                        <td class="font-monospace">${esc(rec.mobile_number || '-')}</td>
                        <td>${statusBadge(r)}${(r.warnings || []).length ? `<div class="small text-muted">${esc(r.warnings.join(' | '))}</div>` : ''}</td>
                    </tr>`;
            }).join('');

            badgeTotal.textContent = `कुल: ${esc(s.total)} जना`;
            badgeNew.textContent = `नयाँ: ${esc(s.new)} जना`;
            badgeUpdate.textContent = `अद्यावधिक: ${esc(s.update)} जना` + (s.skip ? ` | छोडिने: ${esc(s.skip)}` : '') + (s.error ? ` | त्रुटि: ${esc(s.error)}` : '');
            const importable = s.new + s.update;
            btnImport.disabled = importable === 0;
            btnImport.innerHTML = `<i class="fa-solid fa-cloud-arrow-up me-1"></i> ${importable} वटा रेकर्ड इम्पोर्ट गर्नुहोस्` + (s.error ? ` (${esc(s.error)} त्रुटि छोडिनेछ)` : '');
        }

        // Re-run the dry run when the policy changes, so the counts stay truthful.
        document.querySelectorAll('input[name="import-policy"], #import-create-masters').forEach(el => el.addEventListener('change', () => {
            if (parsedRecords.length) renderImportPreview(document.getElementById('preview-file-name').textContent, parsedRecords);
        }));

        // Start Import Button Event
        document.getElementById('btn-start-import-action').addEventListener('click', async function() {
            if (!mappedRecords.length || this.disabled) return;
            if (lastPolicyPreviewed !== policyValue() + '|' + createMastersValue()) {
                showToast('नीति परिवर्तन भएकोले पहिले पुनः जाँच गरिँदैछ...', 'info');
                return renderImportPreview(document.getElementById('preview-file-name').textContent, parsedRecords);
            }
            const btn = this;
            btn.disabled = true;
            const CHUNK = 200;
            const total = { new: 0, update: 0, skip: 0, error: 0 };
            let committed = 0;
            const errors = [];
            try {
                for (let i = 0; i < mappedRecords.length; i += CHUNK) {
                    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin me-1"></i> इम्पोर्ट हुँदैछ... (${Math.min(i + CHUNK, mappedRecords.length)}/${mappedRecords.length})`;
                    const res = await ePalikaDB.importEmployees(mappedRecords.slice(i, i + CHUNK), { policy: policyValue(), createMissingMasters: createMastersValue(), rowOffset: i });
                    Object.keys(total).forEach(k => { total[k] += (res.summary && res.summary[k]) || 0; });
                    (res.rows || []).filter(r => r.action === 'error').forEach(r => errors.push(r));
                    committed = Math.min(i + CHUNK, mappedRecords.length);
                }
                await ePalikaDB.refreshMasters().catch(() => {});
                let msg = `सफलतापूर्वक इम्पोर्ट सम्पन्न! नयाँ थपिएका: ${total.new} जना, अद्यावधिक: ${total.update} जना।`;
                if (total.skip > 0) msg += ` (नीति अनुसार दोहोरिएका ${total.skip} जना छोडियो)।`;
                if (total.error > 0) msg += ` ${total.error} पङ्क्तिमा त्रुटि भएकाले सुरक्षित गरिएन।`;
                showToast(msg, total.error ? 'warning' : 'success');
                if (!errors.length) {
                    mount.innerHTML = '';
                } else {
                    document.getElementById('preview-table-body').innerHTML = errors.slice(0, 100).map(r =>
                        `<tr class="table-danger"><td>${esc(r.row)}</td><td>${esc(r.code || '')}</td><td colspan="10">${esc((r.errors || []).join(' | '))}</td></tr>`).join('');
                    btn.innerHTML = 'सम्पन्न – माथि त्रुटि भएका पङ्क्ति हेर्नुहोस्';
                }
                renderEmployeesTab();
            } catch (err) {
                // Nothing is pretended: report exactly how far the server confirmed the import.
// W-4: when the server says how many rows of this part it stored, its own sentence is shown; ours would say that none were
                if (err.data && err.data.stored > 0) showToast(`इम्पोर्ट अधुरो रोकियो: ${committed ? `पहिलो ${committed} पङ्क्ति पुष्टि भए। त्यसपछिको भागमा: ` : ''}${err.message}`, 'error');
                else showToast(`इम्पोर्ट अधुरो रोकियो: ${err.message} – पहिलो ${committed} पङ्क्ति सर्भरमा पुष्टि भए; बाँकी ${mappedRecords.length - committed} सुरक्षित भएनन्। पुनः प्रयास गर्दा 'छोड्ने' नीति प्रयोग गर्नुहोस्।`, 'error');
                btn.disabled = false;
                btn.innerHTML = '<i class="fa-solid fa-cloud-arrow-up me-1"></i> पुनः प्रयास गर्नुहोस्';
                lastPolicyPreviewed = null;   // round 4.3: rows already stored have a new version; the next click checks the file again first
                renderEmployeesTab();
            }
        });
    }

    // Parse Excel or CSV to JSON array
    function parseFileToRecords(file) {
        return new Promise((resolve, reject) => {
            const isCsv = file.name.endsWith('.csv');
            if (typeof XLSX !== 'undefined') {
                const reader = new FileReader();
                reader.onload = function(e) {
                    try {
                        const data = new Uint8Array(e.target.result);
                        const workbook = XLSX.read(data, { type: 'array' });
                        const firstSheetName = workbook.SheetNames[0];
                        const worksheet = workbook.Sheets[firstSheetName];
                        const json = XLSX.utils.sheet_to_json(worksheet, { defval: '' });
                        resolve(json);
                    } catch (err) {
                        reject(err);
                    }
                };
                reader.onerror = reject;
                reader.readAsArrayBuffer(file);
            } else if (isCsv) {
                const reader = new FileReader();
                reader.onload = function(e) {
                    try {
                        const text = e.target.result;
                        const json = parseCsvText(text);
                        resolve(json);
                    } catch(err) {
                        reject(err);
                    }
                };
                reader.onerror = reject;
                reader.readAsText(file, 'utf-8');
            } else {
                reject(new Error('SheetJS लाइब्रेरी लोड हुन सकेन। कृपया CSV फाइल प्रयोग गर्नुहोस् वा इन्टरनेट जडान जाँच गर्नुहोस्।'));
            }
        });
    }

    // Built-in Native CSV Parser with UTF-8 Devanagari and quote handling
    function parseCsvText(csvText) {
        if (!csvText) return [];
        if (csvText.charCodeAt(0) === 0xFEFF) {
            csvText = csvText.slice(1);
        }
        const lines = [];
        let row = [''];
        let inQuotes = false;
        for (let i = 0; i < csvText.length; i++) {
            const c = csvText[i];
            const next = csvText[i + 1];
            if (c === '"') {
                if (inQuotes && next === '"') {
                    row[row.length - 1] += '"';
                    i++;
                } else {
                    inQuotes = !inQuotes;
                }
            } else if (c === ',' && !inQuotes) {
                row.push('');
            } else if ((c === '\r' || c === '\n') && !inQuotes) {
                if (c === '\r' && next === '\n') {
                    i++;
                }
                if (row.length > 1 || row[0] !== '') {
                    lines.push(row);
                }
                row = [''];
            } else {
                row[row.length - 1] += c;
            }
        }
        if (row.length > 1 || row[0] !== '') {
            lines.push(row);
        }
        if (lines.length < 2) return [];
        const headers = lines[0].map(h => h.trim());
        const records = [];
        for (let i = 1; i < lines.length; i++) {
            const line = lines[i];
            if (line.length === 1 && line[0].trim() === '') continue;
            const obj = {};
            headers.forEach((h, idx) => {
                obj[h] = (line[idx] !== undefined ? line[idx].trim() : '');
            });
            records.push(obj);
        }
        return records;
    }

    // Download Sample Excel Template
    function downloadSampleExcelTemplate() {
        const sampleRows = [
            {
                "क्र.सं.": "१",
                "कर्मचारी कोड": "EMP-010",
                "नाम": "हरिप्रसाद न्यौपाने",
                "उमेर": "४२",
                "लिङ्ग": "पुरुष",
                "पदको कोड": "POS-001",
                "पद": "शाखा अधिकृत",
                "तह": "छैटौं",
                "सेवा": "नेपाल प्रशासन सेवा",
                "समूह": "सामान्य प्रशासन",
                "शैक्षिक योग्यता": "स्नातकोत्तर",
                "शाखा": "प्रशासन तथा आन्तरिक नियन्त्रण",
                "कार्यालय": "नगर कार्यपालिकाको कार्यालय",
                "कार्यरत वडा": "",
                "स्थायी/करार": "स्थायी",
                "सेवाको किसिम": "निजामती",
                "दरबन्दी": "हो",
                "बहाल विदा वा अन्य": "कार्यरत",
                "ई-मेल": "hari.neupane@bangangamun.gov.np",
                "मोबाईल नं": "9857012345",
                "यस कार्यालयमा आएको कार्यालय": "जिल्ला प्रशासन कार्यालय, कपिलवस्तु",
                "परिवारको सम्पर्क नं": "9847123456",
                "सुरु नियुक्ती": "2070-05-12",
                "हालको पदमा नियुक्ति": "2076-08-15",
                "हालको पदमा हाजिर": "2076-08-20",
                "यस कार्यालयमा हाजिर": "2078-01-10",
                "रमानाभई आएको मिति": "2078-01-08",
                "कर्मचारी संकेत नं": "SKN-11223",
                "संचयकोष नं": "PF-99881",
                "सा.जि.विमा नं": "CIT-44332",
                "लगानीकोष नं": "INV-8877",
                "जन्म मिति": "2041-03-15",
                "स्थिति": "कार्यरत"
            },
            {
                "क्र.सं.": "२",
                "कर्मचारी कोड": "EMP-011",
                "नाम": "सुनिता पौडेल",
                "उमेर": "३२",
                "लिङ्ग": "महिला",
                "पदको कोड": "POS-003",
                "पद": "सव-इन्जिनियर",
                "तह": "पाँचौं",
                "सेवा": "नेपाल इन्जिनियरिङ सेवा",
                "समूह": "सिभिल",
                "शैक्षिक योग्यता": "डिप्लोमा",
                "शाखा": "पूर्वाधार विकास तथा प्राविधिक शाखा",
                "कार्यालय": "वडा कार्यालय",
                "कार्यरत वडा": "३",
                "स्थायी/करार": "स्थायी",
                "सेवाको किसिम": "स्थानीय तह",
                "दरबन्दी": "हो",
                "बहाल विदा वा अन्य": "कार्यरत",
                "ई-मेल": "sunita.eng@bangangamun.gov.np",
                "मोबाईल नं": "9857065432",
                "यस कार्यालयमा आएको कार्यालय": "बुटवल उपमहानगरपालिका",
                "परिवारको सम्पर्क नं": "9847654321",
                "सुरु नियुक्ती": "2075-02-10",
                "हालको पदमा नियुक्ति": "2078-04-01",
                "हालको पदमा हाजिर": "2078-04-05",
                "यस कार्यालयमा हाजिर": "2079-02-15",
                "रमानाभई आएको मिति": "2079-02-10",
                "कर्मचारी संकेत नं": "SKN-44552",
                "संचयकोष नं": "PF-33221",
                "सा.जि.विमा नं": "CIT-77881",
                "लगानीकोष नं": "INV-9901",
                "जन्म मिति": "2051-09-20",
                "स्थिति": "कार्यरत"
            }
        ];

        if (typeof XLSX !== 'undefined') {
            const ws = XLSX.utils.json_to_sheet(sampleRows);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, "Employees");
            XLSX.writeFile(wb, "banganga_employee_import_sample.xlsx");
            showToast('नमुना एक्सेल फाइल (banganga_employee_import_sample.xlsx) डाउनलोड भयो।', 'success');
        } else {
            // Fallback CSV download
            const headers = Object.keys(sampleRows[0]);
            let csv = "\uFEFF" + headers.join(',') + "\n";
            sampleRows.forEach(row => {
                csv += headers.map(h => `"${row[h] || ''}"`).join(',') + "\n";
            });
            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = `banganga_employee_import_sample.csv`;
            link.click();
            showToast('नमुना CSV फाइल (banganga_employee_import_sample.csv) डाउनलोड भयो।', 'success');
        }
    }

    function showToast(msg, type = 'info') {
        // UAT-8: do not repeat a message that is still on the screen (e.g. session expiry is reported twice).
        if (Array.from(toastMount.children).some(t => t.dataset.msg === String(msg ?? ''))) return;
        const div = document.createElement('div');
        div.dataset.msg = String(msg ?? '');
        div.className = 'toast-notice';
        const label = document.createElement('strong');
        label.textContent = type === 'error' ? 'त्रुटि:' : 'सूचना:';
        div.appendChild(label);
        div.appendChild(document.createTextNode(` ${String(msg ?? '')}`));
        toastMount.appendChild(div);
        setTimeout(() => div.remove(), 3500);
    }

    window.openLoginModal = openLoginModal;
    window.openExcelImportModal = openExcelImportModal;
    window.downloadSampleExcelTemplate = downloadSampleExcelTemplate;
    window.getCurrentUser = getCurrentUserSafe;
    window.setCurrentUser = function() {
        console.warn('Client-side user assignment is disabled; authenticate through the server API.');
    };
    window.showInternalSystem = showInternalSystem;
    window.showLandingPortal = showLandingPortal;
    window.renderTab = renderTab;
    window.switchTab = switchTab;
    window.performPortalLogin = performPortalLogin;
    window.performDirectLogin = performPortalLogin;
    window.submitPortalLogin = function() { performPortalLogin(); };
});
