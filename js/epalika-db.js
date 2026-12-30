/**
 * ePalika.com - Data access layer (CANDIDATE)
 * बाणगंगा नगरपालिका, कपिलवस्तु
 *
 * All persistent business data now lives in Cloudflare D1 behind the Worker API.
 *  - No business data, passwords or user profiles are written to LocalStorage.
 *  - Reference data (masters, municipality, wards) is cached IN MEMORY only, after login.
 *  - Every failed request throws an ApiError with a Nepali message; there is NO local
 *    fallback that could pretend a save succeeded.
 *  - The legacy LocalStorage database ('epalika_production_database_v5') is NEVER modified
 *    or deleted by this file. It can be exported (read-only) for the migration procedure.
 *
 * Compatibility: getMasters(), getMunicipality(), getWards(), getWardById() stay synchronous
 * (served from the in-memory cache). Everything that touches the server returns a Promise.
 */

const ePalikaDB = (function () {
    'use strict';

    const LEGACY_STORAGE_KEY = 'epalika_production_database_v5';
    const TOKEN_KEY = 'epalika_jwt_token';           // same key dashboard.html uses
    const REQUEST_TIMEOUT_MS = 30000;

    const apiBase = (typeof window !== 'undefined' && window.EPALIKA_API_BASE)
        || 'https://epalika-api.info-arunadhikari2053.workers.dev';

    const MASTER_KEYS = ['positionCodes', 'designations', 'levels', 'services', 'groups',
        'qualifications', 'offices', 'departments', 'employmentTypes', 'serviceTypes'];

    const cache = {
        masters: emptyMasters(),
        municipality: null,
        wards: [],
        loaded: false
    };

    function emptyMasters() {
        const m = {};
        MASTER_KEYS.forEach(k => { m[k] = []; });
        return m;
    }

    // ------------------------------------------------------------------
    // Errors
    // ------------------------------------------------------------------
    class ApiError extends Error {
        constructor(message, status, data) {
            super(message);
            this.name = 'ApiError';
            this.status = status || 0;
            this.data = data || {};
            this.errors = (data && data.errors) || null;
            this.code = (data && data.code) || null;
        }
    }

    function messageForStatus(status, data) {
        // UAT-8: the Worker sends these in English (its file is P8-tested, so the text is translated here).
        if (data && data.message === 'Invalid username or password') return 'Username वा Password मिलेन। पुनः प्रयास गर्नुहोस्।';
        if (data && data.message && !(status === 401 && data.code === 'SESSION_INVALID')) return data.message;
        switch (status) {
            case 0: return 'सर्भरसँग सम्पर्क हुन सकेन। इन्टरनेट जडान जाँच गरी पुनः प्रयास गर्नुहोस्। (कुनै परिवर्तन सुरक्षित भएको छैन)';
            case 401: return 'सत्र (Session) समाप्त भयो। कृपया पुनः लगईन गर्नुहोस्।';
            case 403: return 'यो कार्य गर्न तपाईंलाई अनुमति छैन।';
            case 404: return 'अभिलेख फेला परेन।';
            case 409: return 'यो अभिलेख पहिले नै अवस्थित छ।';
            case 413: return 'अनुरोध धेरै ठूलो भयो।';
            case 422: return 'केही विवरण अमान्य छन्।';
            case 429: return 'धेरै अनुरोध भयो। केही समयपछि प्रयास गर्नुहोस्।';
            default: return 'सर्भरमा त्रुटि भयो। कृपया पुनः प्रयास गर्नुहोस्।';
        }
    }

    // ------------------------------------------------------------------
    // Session token (sessionStorage – per tab, cleared when the tab closes)
    // ------------------------------------------------------------------
    function getToken() {
        try { return sessionStorage.getItem(TOKEN_KEY); } catch (e) { return null; }
    }
    function setToken(token) {
        try { sessionStorage.setItem(TOKEN_KEY, token); } catch (e) { /* storage blocked */ }
    }
    function clearLocalSession() {
        try {
            sessionStorage.removeItem(TOKEN_KEY);
            sessionStorage.removeItem('active_session');
            sessionStorage.removeItem('auth_user_code');
            // Remove the plaintext user profile the old version kept in LocalStorage.
            localStorage.removeItem('epalika_current_user');
            localStorage.removeItem('epalika_auth');
        } catch (e) { /* ignore */ }
        cache.masters = emptyMasters();
        cache.municipality = null;
        cache.wards = [];
        cache.loaded = false;
    }

    function emitSessionExpired(message) {
        clearLocalSession();
        try {
            window.dispatchEvent(new CustomEvent('epalika:session-expired', { detail: { message } }));
        } catch (e) { /* non-browser */ }
    }

    // ------------------------------------------------------------------
    // Phase 3: photo rules (mirror of the Worker; the server is authoritative)
    // ------------------------------------------------------------------
    const PHOTO_RULES = Object.freeze({
        maxBytes: 2 * 1024 * 1024, minBytes: 1024,
        types: Object.freeze({ 'image/jpeg': ['jpg', 'jpeg'], 'image/png': ['png'], 'image/webp': ['webp'] })
    });
    function checkPhotoFile(file) {
        if (!file || typeof file.size !== 'number') return 'फोटो छान्नुहोस्।';
        const exts = PHOTO_RULES.types[String(file.type || '').toLowerCase()];
        if (!exts) return 'JPG, PNG वा WEBP फोटो मात्र स्वीकार्य छ।';
        const name = String(file.name || '').toLowerCase();
        const parts = name.split('.');
        const ext = parts.length > 1 ? parts.pop() : '';
        if (!exts.includes(ext) || parts.some(x => /^(php\d?|phtml|exe|js|mjs|html?|svg|sh|bat|cmd|ps1|jsp|aspx?|cgi|pl|py)$/.test(x))) {
            return 'फाइलको extension फोटोको प्रकारसँग मिलेन।';
        }
        if (file.size > PHOTO_RULES.maxBytes) return 'फोटो 2 MB भन्दा ठूलो हुन सक्दैन।';
        if (file.size < PHOTO_RULES.minBytes) return 'फोटो फाइल खाली वा धेरै सानो छ।';
        return null;
    }

    /**
     * Phase 4 (SR-1): decode the chosen image in the browser and re-encode it. The browser's own decoder applies
     * the EXIF orientation, and a canvas re-encode carries NO metadata (EXIF, GPS, XMP, comments). Large photos are
     * scaled down to maxSide. PNG stays PNG (keeps transparency); JPEG and WEBP become JPEG.
     * Returns { file, reencoded, width, height }. When the browser cannot decode (very old browser), the original is
     * returned with reencoded=false — the server still removes all metadata and validates the structure.
     */
    async function prepareImageForUpload(file, opts) {
        const o = Object.assign({ maxSide: 1600, quality: 0.85 }, opts || {});
        const problem = checkPhotoFile(file);
        if (problem) throw new ApiError(problem, 422, { code: 'PHOTO_CLIENT_CHECK' });
        const g = typeof window !== 'undefined' ? window : globalThis;
        if (typeof g.createImageBitmap !== 'function') return { file: file, reencoded: false };
        let bmp;
        try { bmp = await g.createImageBitmap(file, { imageOrientation: 'from-image' }); }
        catch (e) { throw new ApiError('फोटो खोल्न सकिएन — फाइल बिग्रिएको हुन सक्छ।', 422, { code: 'PHOTO_DECODE' }); }
        const scale = Math.min(1, o.maxSide / Math.max(bmp.width, bmp.height));
        const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
        const outType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        let canvas;
        if (typeof g.OffscreenCanvas === 'function') canvas = new g.OffscreenCanvas(w, h);
        else { canvas = g.document.createElement('canvas'); canvas.width = w; canvas.height = h; }
        const ctx2d = canvas.getContext('2d');
        if (!ctx2d) { if (bmp.close) bmp.close(); return { file: file, reencoded: false }; }
        if (outType === 'image/jpeg') { ctx2d.fillStyle = '#ffffff'; ctx2d.fillRect(0, 0, w, h); }
        ctx2d.drawImage(bmp, 0, 0, w, h);
        if (bmp.close) bmp.close();
        const blob = canvas.convertToBlob
            ? await canvas.convertToBlob({ type: outType, quality: o.quality })
            : await new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('encode'))), outType, o.quality));
        if (!blob || blob.type !== outType || blob.size < PHOTO_RULES.minBytes) {
            throw new ApiError('फोटो तयार गर्न सकिएन। अर्को फाइल प्रयोग गर्नुहोस्।', 422, { code: 'PHOTO_ENCODE' });
        }
        if (blob.size > PHOTO_RULES.maxBytes) throw new ApiError('फोटो 2 MB भन्दा ठूलो भयो। सानो फोटो छान्नुहोस्।', 413, { code: 'PHOTO_TOO_LARGE' });
        const base = String(file.name || 'photo').replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '').slice(0, 80) || 'photo';
        const name = base + (outType === 'image/png' ? '.png' : '.jpg');
        const out = typeof g.File === 'function' ? new g.File([blob], name, { type: outType }) : Object.assign(blob, { name: name });
        return { file: out, reencoded: true, width: w, height: h };
    }

    // ------------------------------------------------------------------
    // HTTP
    // ------------------------------------------------------------------
    async function request(method, path, body, opts) {
        opts = opts || {};
        const headers = { 'Accept': opts.accept || 'application/json' };
        const token = getToken();
        if (token && !opts.anonymous) headers['Authorization'] = 'Bearer ' + token;
        let payload;
        if (opts.binary) {
            // Phase 3: raw file upload (photos). The file name is only sent for the server's extension check.
            headers['Content-Type'] = opts.binary.contentType;
            if (opts.binary.fileName) headers['X-File-Name'] = encodeURIComponent(String(opts.binary.fileName).slice(0, 200));
            payload = opts.binary.data;
        } else if (body !== undefined) {
            headers['Content-Type'] = 'application/json';
            payload = JSON.stringify(body);
        }
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), opts.timeout || REQUEST_TIMEOUT_MS) : null;
        let response;
        try {
            response = await fetch(apiBase + path, {
                method, headers, body: payload, signal: controller ? controller.signal : undefined,
                credentials: 'omit', cache: 'no-store'
            });
        } catch (networkError) {
            throw new ApiError(messageForStatus(0), 0, { network: true });
        } finally {
            if (timer) clearTimeout(timer);
        }
        if (opts.raw && response.ok) return response;
        let data = {};
        try { data = await response.json(); } catch (e) { data = {}; }
        if (!response.ok || data.success === false) {
            const err = new ApiError(messageForStatus(response.status, data), response.status, data);
            if (response.status === 401 && !opts.anonymous) emitSessionExpired(err.message);
            throw err;
        }
        return data;
    }

    /** Round 4.3: the version of the record the user saw, for the address of a removal. undefined = the server gave none (older Worker): nothing is sent. */
    function seen(name, version, first) {
        return version === undefined ? '' : (first ? '?' : '&') + name + '=' + encodeURIComponent(version === null ? '' : version);
    }

    function qs(params) {
        const parts = [];
        Object.keys(params || {}).forEach(k => {
            const v = params[k];
            if (v === undefined || v === null || v === '') return;
            if (Array.isArray(v)) { if (v.length) parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v.join(','))); }
            else parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
        });
        return parts.length ? '?' + parts.join('&') : '';
    }

    function filtersToParams(filters) {
        const f = filters || {};
        return {
            search: f.search, office_id: f.office_id, department_id: f.department_id,
            designation_id: f.designation_id, level_id: f.level_id, employment_type_id: f.employment_type_id,
            ward_id: f.ward_id, gender: f.gender, age_range: f.age_range
        };
    }

    // ------------------------------------------------------------------
    // Reference-data cache
    // ------------------------------------------------------------------
    async function refreshMasters() {
        const r = await request('GET', '/api/masters');
        const m = emptyMasters();
        MASTER_KEYS.forEach(k => { m[k] = Array.isArray(r.masters && r.masters[k]) ? r.masters[k] : []; });
        cache.masters = m;
        return m;
    }
    async function refreshWards() {
        const r = await request('GET', '/api/wards');
        cache.wards = r.items || [];
        return cache.wards;
    }
    async function refreshMunicipality() {
        const r = await request('GET', '/api/municipality');
        cache.municipality = r.item || null;
        return cache.municipality;
    }

    // ------------------------------------------------------------------
    // Bikram Sambat helpers (year precision, same rule as the Worker)
    // ------------------------------------------------------------------
    function currentBsYear(date) {
        const d = date || new Date();
        const npt = new Date(d.getTime() + (5 * 60 + 45) * 60 * 1000);
        const y = npt.getUTCFullYear(), m = npt.getUTCMonth(), day = npt.getUTCDate();
        return (m > 3 || (m === 3 && day >= 14)) ? y + 57 : y + 56;
    }
    const NEP = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };
    function toEnglishDigits(v) { return String(v == null ? '' : v).replace(/[०-९]/g, ch => NEP[ch] || ch); }
    /** Age from a BS date of birth, or null when it cannot be determined (never a guess). */
    function calculateBsAge(dob) {
        if (!dob) return null;
        const yr = parseInt(toEnglishDigits(dob).split(/[-/.]/)[0], 10);
        const bs = currentBsYear();
        if (yr >= 2000 && yr <= bs) return bs - yr;
        return null;
    }

    // ------------------------------------------------------------------
    // Public API
    // ------------------------------------------------------------------
    return {
        ApiError,
        authApiBase: apiBase,
        currentBsYear,
        calculateBsAge,
        toEnglishDigits,
        getToken,

        // ---------- auth ----------
        loginToServer: async function (username, password) {
            try {
                const r = await request('POST', '/api/auth/login', { username, password }, { anonymous: true });
                setToken(r.token);
                try { localStorage.removeItem('epalika_current_user'); } catch (e) { /* ignore */ }
                return { success: true, user: r.user, token: r.token };
            } catch (e) {
                return { success: false, message: e.message, status: e.status };
            }
        },

        /**
         * Returns { success:true, user } when valid; { success:false, sessionInvalid:true } on 401/403;
         * null when there is no token; throws ApiError on network/server failure (token kept).
         */
        verifyServerSession: async function () {
            if (!getToken()) return null;
            try {
                const r = await request('GET', '/api/auth/me');
                return { success: true, user: r.user };
            } catch (e) {
                if (e.status === 401 || e.status === 403) return { success: false, sessionInvalid: true, message: e.message };
                throw e;
            }
        },

        loadReferenceData: async function () {
            await Promise.all([refreshMasters(), refreshWards(), refreshMunicipality()]);
            cache.loaded = true;
            return true;
        },
        isReferenceDataLoaded: function () { return cache.loaded; },

        changeOwnPassword: async function (currentPassword, newPassword) {
            const r = await request('POST', '/api/auth/change-password', { current_password: currentPassword, new_password: newPassword });
            if (r.token) setToken(r.token);
            return r;
        },

        clearServerSession: function () { clearLocalSession(); return true; },

        /** Revokes the token on the server (best effort) and always clears the local session. */
        logout: async function () {
            const token = getToken();
            if (token) {
                try { await request('POST', '/api/auth/logout', undefined, { timeout: 8000 }); } catch (e) { /* still clear locally */ }
            }
            clearLocalSession();
            return true;
        },

        authenticate: function () { return null; },          // legacy local login permanently disabled
        getCurrentUser: function () { return null; },        // user profile is no longer stored client-side
        setCurrentUser: function () { return false; },

        // ---------- municipality ----------
        getMunicipality: function () { return cache.municipality; },
        refreshMunicipality,
        updateMunicipality: async function (fields) {
            const r = await request('PUT', '/api/municipality', fields);
            cache.municipality = r.item || cache.municipality;
            return cache.municipality;
        },

        // ---------- employees ----------
        /** Resolves { items, total, page, limit }. */
        fetchEmployees: async function (filters, page, limit) {
            const params = filtersToParams(filters);
            params.page = page || 1;
            params.limit = limit || 500;
            const r = await request('GET', '/api/employees' + qs(params));
            return { items: r.items || [], total: r.total || 0, page: r.page || 1, limit: r.limit || params.limit };
        },
        /** Legacy name – now async; resolves the array of items. */
        getEmployees: async function (filters) {
            return (await this.fetchEmployees(filters, 1, 1000)).items;
        },
        getEmployeeById: async function (id) {
            const r = await request('GET', '/api/employees/' + encodeURIComponent(id));
            return r.item;
        },
        createEmployee: async function (data) { return request('POST', '/api/employees', data); },
        updateEmployee: async function (id, data) { return request('PUT', '/api/employees/' + encodeURIComponent(id), data); },
        /** Legacy shape: saveEmployee({id?, ...}) */
        saveEmployee: async function (data) {
            const body = Object.assign({}, data);
            const id = body.id; delete body.id;
            return id ? this.updateEmployee(id, body) : this.createEmployee(body);
        },
        deleteEmployee: async function (id, reason, version) {
            return request('DELETE', '/api/employees/' + encodeURIComponent(id) + qs({ reason: reason || 'अन्य' }) + seen('expected_updated_at', version, false));
        },
        importEmployees: async function (records, options) {
            const o = options || {};
            return request('POST', '/api/employees/import', {
                records, policy: o.policy === 'update' ? 'update' : 'skip', dry_run: !!o.dryRun,
                create_missing_masters: !!o.createMissingMasters, auto_code: o.autoCode !== false,
                row_offset: o.rowOffset || 0, with_versions: !!o.dryRun
            }, { timeout: 120000 });
        },
        /** Downloads the CSV produced (and audited) by the server. */
        exportEmployeesCsv: async function (filters) {
            const res = await request('GET', '/api/employees/export' + qs(filtersToParams(filters)), undefined, { raw: true, accept: 'text/csv', timeout: 120000 });
            const blob = await res.blob();
            const cd = res.headers.get('Content-Disposition') || '';
            const m = /filename="([^"]+)"/.exec(cd);
            return { blob, filename: m ? m[1] : 'employees.csv' };
        },

        // ---------- wards ----------
        getWards: function () { return cache.wards.slice(); },
        getWardById: function (id) { return cache.wards.find(w => Number(w.id) === Number(id)) || null; },
        refreshWards,
        saveWard: async function (wardData) {
            const body = Object.assign({}, wardData);
            const id = body.id; delete body.id;
            const r = id ? await request('PUT', '/api/wards/' + encodeURIComponent(id), body) : await request('POST', '/api/wards', body);
            await refreshWards();
            return r;
        },
        deleteWard: async function (id, version) {
            const r = await request('DELETE', '/api/wards/' + encodeURIComponent(id) + seen('expected_updated_at', version, true));
            await refreshWards();
            return r;
        },

        // ---------- institutions ----------
        getInstitutions: async function (category, params) {
            const r = await request('GET', '/api/institutions/' + encodeURIComponent(category) + qs(Object.assign({ limit: 1000 }, params || {})));
            return r.items || [];
        },
        saveInstitution: async function (category, data) {
            const body = Object.assign({}, data);
            const id = body.id; delete body.id;
            return id
                ? request('PUT', '/api/institutions/' + encodeURIComponent(category) + '/' + encodeURIComponent(id), body)
                : request('POST', '/api/institutions/' + encodeURIComponent(category), body);
        },
        deleteInstitution: async function (category, id, version) {
            return request('DELETE', '/api/institutions/' + encodeURIComponent(category) + '/' + encodeURIComponent(id) + seen('expected_updated_at', version, true));
        },

        // ---------- masters ----------
        getMasters: function () { return cache.masters; },
        refreshMasters,
        addMasterItem: async function (type, name) {
            const r = await request('POST', '/api/masters/' + encodeURIComponent(type), { name_ne: name });
            await refreshMasters();
            return r;
        },
        reactivateMasterItem: async function (type, id) {
            const r = await request('POST', '/api/masters/' + encodeURIComponent(type) + '/' + encodeURIComponent(id) + '/reactivate', {});
            await refreshMasters();
            return r;
        },
        renameMasterItem: async function (type, id, name) {
            const r = await request('PUT', '/api/masters/' + encodeURIComponent(type) + '/' + encodeURIComponent(id), { name_ne: name });
            await refreshMasters();
            return r;
        },
        deleteMasterItem: async function (type, id, shownName) {
            const r = await request('DELETE', '/api/masters/' + encodeURIComponent(type) + '/' + encodeURIComponent(id) + seen('expected_name_ne', shownName, true));
            await refreshMasters();
            return r;
        },

        // ---------- users ----------
        getUsers: async function () { return (await request('GET', '/api/admin-users')).items || []; },
        createUser: async function (data) { return request('POST', '/api/admin-users', data); },
        updateUser: async function (id, data) { return request('PUT', '/api/admin-users/' + encodeURIComponent(id), data); },
        updateUserRole: async function (id, role, wardId) {
            const body = { role };
            if (wardId) body.ward_id = wardId;
            return request('PUT', '/api/admin-users/' + encodeURIComponent(id), body);
        },
        resetUserPassword: async function (id, newPassword) {
            return request('POST', '/api/admin-users/' + encodeURIComponent(id) + '/reset-password', { new_password: newPassword });
        },
        deleteUser: async function (id, version) { return request('DELETE', '/api/admin-users/' + encodeURIComponent(id) + seen('expected_version', version, true)); },

        // ---------- audit ----------
        getAuditLogs: async function (params) { return request('GET', '/api/audit-logs' + qs(params || {})); },

        // ---------------- Phase 3: notices ----------------
        /** Public list (no login needed). params: { page, limit, category, q }. With manage=true: all notices (notices.manage). */
        listNotices: async function (params, manage) {
            const p = Object.assign({}, params || {});
            if (manage) p.all = 1;
            return request('GET', '/api/notices' + qs(p), undefined, { anonymous: !manage });
        },
        getNotice: async function (id, manage) {
            return (await request('GET', '/api/notices/' + encodeURIComponent(id), undefined, { anonymous: !manage })).item || null;
        },
        createNotice: async function (data) { return request('POST', '/api/notices', data); },
        updateNotice: async function (id, data) { return request('PUT', '/api/notices/' + encodeURIComponent(id), data); },
        /** Deactivates (status 0). Notices are never permanently deleted. */
        deactivateNotice: async function (id, version) { return request('DELETE', '/api/notices/' + encodeURIComponent(id) + seen('expected_version', version, true)); },

        // ---------------- Phase 3: site settings ----------------
        getPublicSettings: async function () { return (await request('GET', '/api/site-settings', undefined, { anonymous: true })).settings || {}; },
        getAllSettings: async function () { return (await request('GET', '/api/site-settings/all')).items || []; },
        updateSetting: async function (key, value, version) {
            if (!/^[a-z][a-z0-9_]{1,63}$/.test(String(key))) throw new ApiError('सेटिङ key अमान्य छ।', 400, {});
            return request('PUT', '/api/site-settings/' + encodeURIComponent(key), version === undefined ? { value: value } : { value: value, expected_updated_at: version === null ? '' : version });
        },

        // ---------------- Phase 3: employee photos ----------------
        PHOTO_RULES: PHOTO_RULES,
        /** Client-side pre-check (the server repeats every check). Returns null when OK, else a Nepali message. */
        checkPhotoFile: checkPhotoFile,
        prepareImageForUpload: prepareImageForUpload,
        /** Local preview of a chosen file, without uploading. Returns an object URL; call revokePreview() when done. */
        createPhotoPreview: function (file) {
            const problem = checkPhotoFile(file);
            if (problem) throw new ApiError(problem, 422, { code: 'PHOTO_CLIENT_CHECK' });
            return URL.createObjectURL(file);
        },
        revokePreview: function (url) { try { if (url) URL.revokeObjectURL(url); } catch (e) { /* ignore */ } },
        /** Uploads the file as given; call prepareImageForUpload() first (the admin photo widget does). */
        uploadEmployeePhoto: async function (employeeId, file) {
            const problem = checkPhotoFile(file);
            if (problem) throw new ApiError(problem, 422, { code: 'PHOTO_CLIENT_CHECK' });
            return request('POST', '/api/employees/' + encodeURIComponent(employeeId) + '/photo', undefined,
                { binary: { contentType: file.type, data: file, fileName: file.name }, timeout: 60000 });
        },
        /** The photo endpoint needs the Authorization header, so it is fetched and shown through an object URL. Null when there is no photo. */
        getEmployeePhotoUrl: async function (employeeId) {
            try {
                const res = await request('GET', '/api/employees/' + encodeURIComponent(employeeId) + '/photo', undefined, { raw: true, accept: 'image/*' });
                const blob = await res.blob();
                if (!/^image\/(jpeg|png|webp)$/.test(blob.type)) return null;
                return URL.createObjectURL(blob);
            } catch (e) {
                if (e && (e.status === 404 || e.status === 503)) return null;
                throw e;
            }
        },
        deleteEmployeePhoto: async function (employeeId) { return request('DELETE', '/api/employees/' + encodeURIComponent(employeeId) + '/photo'); },
        addAuditLog: function () { return true; },          // auditing now happens on the server for every change
        clearAuditLogs: function () { return false; },      // audit logs can no longer be cleared from a browser

        // ---------- legacy LocalStorage (read-only, for migration) ----------
        hasLegacyLocalData: function () {
            try { return !!localStorage.getItem(LEGACY_STORAGE_KEY); } catch (e) { return false; }
        },
        /** Exact, unmodified copy of the legacy LocalStorage database plus a checksum-friendly envelope. */
        exportLegacyLocalData: function () {
            let raw = null;
            try { raw = localStorage.getItem(LEGACY_STORAGE_KEY); } catch (e) { raw = null; }
            if (!raw) return null;
            return {
                format: 'epalika-localstorage-export/v1',
                exported_at: new Date().toISOString(),
                origin: (typeof location !== 'undefined' ? location.origin : ''),
                storage_key: LEGACY_STORAGE_KEY,
                raw_length: raw.length,
                raw: raw
            };
        }
    };
})();

if (typeof window !== 'undefined') window.ePalikaDB = ePalikaDB;
