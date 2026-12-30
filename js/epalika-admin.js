/**
 * epalika-admin.candidate.js — Phase 4 internal admin screens (DEVELOPMENT CANDIDATE, 2026-12-08)
 *   • सूचना (Notices) management      — tab "notices"        (permission notices.manage)
 *   • साइट सेटिङ (Site settings)        — tab "site_settings"  (permission settings.read; edits per server "editable")
 *   • Employee photo widget            — inside the employee form (employees.read to view, employees.write to change)
 * Uses only the Phase 3/4 API through ePalikaDB. Every value from the server or the user is escaped before it is
 * placed into HTML. The Worker re-checks every permission; hiding a button here is convenience, not security.
 * Load after epalika-db.candidate.js and before epalika-app-v3.candidate.js.
 */
(function (window) {
    'use strict';

    const document = window.document;
    const DB = () => window.ePalikaDB;

    function esc(value) {
        if (value === null || value === undefined) return '';
        return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/`/g, '&#96;');
    }
    const errMsg = e => (e && e.message) || 'त्रुटि भयो।';
    const isStale = e => !!e && e.status === 409 && !!e.data && e.data.code === 'STALE_RECORD';   // round 4.3: someone else changed the record meanwhile
    const versionOf = x => (x && x.version !== undefined ? { expected_version: x.version } : {});  // an older Worker gives none
    const errFields = e => (e && e.data && e.data.errors && typeof e.data.errors === 'object') ? e.data.errors : {};
    const HTML_TAG_RE = /<\s*\/?\s*[A-Za-z!?]/;
    const DATE_RE = /^[0-9०-९]{4}-[0-9०-९]{1,2}-[0-9०-९]{1,2}$/;
    const spinner = text => `<div class="text-center text-muted py-4" role="status"><i class="fa-solid fa-spinner fa-spin me-1" aria-hidden="true"></i> ${esc(text || 'लोड हुँदैछ...')}</div>`;
    function toast(opts, text, type) { if (opts && typeof opts.showToast === 'function') opts.showToast(text, type); }

    // ------------------------------------------------------------------ tabs
    const TABS = [
        { id: 'notices', label: 'सूचना', icon: 'fa-bullhorn', perm: 'notices.manage' },
        { id: 'site_settings', label: 'साइट सेटिङ', icon: 'fa-globe', perm: 'settings.read' }
    ];
    function injectTabs(opts) {
        const can = (opts && opts.can) || (() => false);
        const ul = document.querySelector('.official-tabs');
        if (!ul) return [];
        ul.querySelectorAll('[data-admin-ext]').forEach(li => li.remove());
        const added = [];
        TABS.forEach(t => {
            if (!can(t.perm)) return;
            const li = document.createElement('li');
            li.setAttribute('data-admin-ext', '1');
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'official-tab-btn';
            btn.setAttribute('data-tab', t.id);
            btn.innerHTML = `<i class="fa-solid ${t.icon}" aria-hidden="true"></i> ${esc(t.label)}`;
            btn.addEventListener('click', () => { if (typeof window.switchTab === 'function') window.switchTab(t.id); });
            li.appendChild(btn);
            ul.appendChild(li);
            added.push(t.id);
        });
        return added;
    }

    function renderTab(tab, container, opts) {
        if (!container) return;
        if (tab === 'notices') return renderNotices(container, opts || {});
        if (tab === 'site_settings') return renderSettings(container, opts || {});
    }

    // ------------------------------------------------------------------ dates (display + form)
    function fmtDate(item, key) {
        const cal = item[`${key}_calendar`];
        if (cal === 'AD-ISO') return item[`${key}_bs`] ? `वि.सं. ${item[`${key}_bs`]} <span class="text-muted small">(${esc(item[`${key}_ad`])})</span>` : esc(item[`${key}_ad`]);
        if (cal === 'unverified') return `${esc(item[key])} <span class="badge text-bg-warning" title="यो पुरानो मितिको पात्रो (BS/AD) पुष्टि भएको छैन">पात्रो पुष्टि बाँकी</span>`;
        return '—';
    }
    function dateField(id, label, item, key) {
        const cal = item ? item[`${key}_calendar`] : null;
        const calSel = cal === 'unverified' ? '' : 'BS';
        const value = !item ? '' : cal === 'AD-ISO' ? (item[`${key}_bs`] || item[`${key}_ad`] || '') : cal === 'unverified' ? (item[key] || '') : '';
        const calValue = cal === 'AD-ISO' && !item[`${key}_bs`] ? 'AD' : calSel;
        return `
            <div class="col-12 col-md-6">
                <label class="form-label fw-bold small" for="${id}-value">${esc(label)}</label>
                <div class="input-group">
                    <select class="form-select" id="${id}-cal" aria-label="${esc(label)} पात्रो" style="max-width:9rem">
                        <option value="" ${calValue === '' ? 'selected' : ''}>पात्रो छान्नुहोस्</option>
                        <option value="BS" ${calValue === 'BS' ? 'selected' : ''}>वि.सं. (BS)</option>
                        <option value="AD" ${calValue === 'AD' ? 'selected' : ''}>ई.सं. (AD)</option>
                    </select>
                    <input type="text" class="form-control" id="${id}-value" inputmode="numeric" placeholder="YYYY-MM-DD" maxlength="10"
                        value="${esc(value)}" data-original="${esc(value)}" data-original-cal="${esc(calValue)}">
                </div>
                ${cal === 'unverified' ? '<div class="form-text text-warning">पुरानो मिति: पात्रो छानेर पुष्टि गर्नुहोस्, नत्र यो मिति परिवर्तन हुँदैन।</div>' : ''}
                <div class="invalid-feedback d-block" data-err="${key}"></div>
            </div>`;
    }

    // ------------------------------------------------------------------ NOTICES
    const noticeState = { page: 1, q: '', status: '', total: 0, items: [] };

    function renderNotices(container, opts) {
        const can = opts.can || (() => false);
        if (!can('notices.manage')) {
            container.innerHTML = '<div class="alert alert-warning font-devanagari" role="alert">सूचना व्यवस्थापन गर्ने अनुमति छैन।</div>';
            return;
        }
        container.innerHTML = `
            <section class="adm-notices font-devanagari" aria-labelledby="adm-notices-title">
                <div class="d-flex flex-column flex-md-row justify-content-between align-items-md-center gap-2 mb-3">
                    <h2 class="h5 fw-bold mb-0" id="adm-notices-title"><i class="fa-solid fa-bullhorn text-primary me-1" aria-hidden="true"></i> सूचना व्यवस्थापन</h2>
                    <button type="button" class="btn btn-primary btn-sm" id="adm-notice-new"><i class="fa-solid fa-plus me-1" aria-hidden="true"></i> नयाँ सूचना</button>
                </div>
                <div class="row g-2 mb-3">
                    <div class="col-12 col-md-6"><input type="search" class="form-control form-control-sm" id="adm-notice-q" placeholder="शीर्षकबाट खोज्नुहोस्" aria-label="शीर्षकबाट खोज्नुहोस्" maxlength="100" value="${esc(noticeState.q)}"></div>
                    <div class="col-8 col-md-3">
                        <select class="form-select form-select-sm" id="adm-notice-status" aria-label="स्थिति">
                            <option value="">सबै</option><option value="1" ${noticeState.status === '1' ? 'selected' : ''}>सक्रिय</option><option value="0" ${noticeState.status === '0' ? 'selected' : ''}>निष्क्रिय</option>
                        </select>
                    </div>
                    <div class="col-4 col-md-3 d-grid"><button type="button" class="btn btn-outline-secondary btn-sm" id="adm-notice-search">खोज्नुहोस्</button></div>
                </div>
                <div id="adm-notice-alert" aria-live="polite"></div>
                <div id="adm-notice-form-wrap" class="d-none mb-3"></div>
                <div id="adm-notice-list"></div>
                <nav class="d-flex justify-content-between align-items-center mt-2" aria-label="पृष्ठ">
                    <button type="button" class="btn btn-sm btn-outline-secondary" id="adm-notice-prev">‹ अघिल्लो</button>
                    <span class="small text-muted" id="adm-notice-pageinfo"></span>
                    <button type="button" class="btn btn-sm btn-outline-secondary" id="adm-notice-next">अर्को ›</button>
                </nav>
            </section>`;
        const $ = id => container.querySelector('#' + id);
        $('adm-notice-new').addEventListener('click', () => openNoticeForm(container, null, opts));
        const search = () => { noticeState.q = $('adm-notice-q').value.trim(); noticeState.status = $('adm-notice-status').value; noticeState.page = 1; loadNotices(container, opts); };
        $('adm-notice-search').addEventListener('click', search);
        $('adm-notice-q').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); search(); } });
        $('adm-notice-status').addEventListener('change', search);
        $('adm-notice-prev').addEventListener('click', () => { if (noticeState.page > 1) { noticeState.page--; loadNotices(container, opts); } });
        $('adm-notice-next').addEventListener('click', () => { if (noticeState.page * 20 < noticeState.total) { noticeState.page++; loadNotices(container, opts); } });
        return loadNotices(container, opts);
    }

    async function loadNotices(container, opts) {
        const list = container.querySelector('#adm-notice-list');
        if (!list) return;
        list.innerHTML = spinner('सूचना लोड हुँदैछ...');
        try {
            const r = await DB().listNotices({ page: noticeState.page, limit: 20, q: noticeState.q, status: noticeState.status }, true);
            noticeState.items = r.items || []; noticeState.total = r.total || 0;
            const info = container.querySelector('#adm-notice-pageinfo');
            if (info) info.textContent = `जम्मा ${noticeState.total} • पृष्ठ ${noticeState.page}`;
            container.querySelector('#adm-notice-prev').disabled = noticeState.page <= 1;
            container.querySelector('#adm-notice-next').disabled = noticeState.page * 20 >= noticeState.total;
            if (!noticeState.items.length) { list.innerHTML = '<div class="alert alert-light border text-center" role="status">कुनै सूचना भेटिएन।</div>'; return; }
            const badge = n => Number(n.status) === 1 ? '<span class="badge text-bg-success">सक्रिय</span>' : '<span class="badge text-bg-secondary">निष्क्रिय</span>';
            const actions = n => `
                <button type="button" class="btn btn-sm btn-outline-primary" data-act="edit" data-id="${esc(n.id)}" aria-label="सम्पादन: ${esc(n.title_ne)}"><i class="fa-solid fa-pen" aria-hidden="true"></i> सम्पादन</button>
                ${Number(n.status) === 1
                    ? `<button type="button" class="btn btn-sm btn-outline-danger" data-act="deactivate" data-id="${esc(n.id)}" aria-label="निष्क्रिय: ${esc(n.title_ne)}"><i class="fa-solid fa-eye-slash" aria-hidden="true"></i> निष्क्रिय</button>`
                    : `<button type="button" class="btn btn-sm btn-outline-success" data-act="activate" data-id="${esc(n.id)}" aria-label="सक्रिय: ${esc(n.title_ne)}"><i class="fa-solid fa-eye" aria-hidden="true"></i> सक्रिय</button>`}`;
            list.innerHTML = `
                <div class="table-responsive d-none d-md-block">
                    <table class="table table-sm table-hover align-middle" id="adm-notice-table">
                        <thead><tr><th scope="col">शीर्षक</th><th scope="col">वर्ग</th><th scope="col">प्रकाशित</th><th scope="col">समाप्ति</th><th scope="col">स्थिति</th><th scope="col" class="text-end">कार्य</th></tr></thead>
                        <tbody>${noticeState.items.map(n => `
                            <tr data-id="${esc(n.id)}">
                                <td><div class="fw-bold">${esc(n.title_ne)}</div>${n.title_en ? `<div class="small text-muted">${esc(n.title_en)}</div>` : ''}</td>
                                <td>${esc(n.category || '—')}</td><td>${fmtDate(n, 'published_date')}</td><td>${fmtDate(n, 'expiry_date')}</td>
                                <td>${badge(n)}</td><td class="text-end text-nowrap">${actions(n)}</td>
                            </tr>`).join('')}</tbody>
                    </table>
                </div>
                <div class="d-md-none" id="adm-notice-cards">${noticeState.items.map(n => `
                    <div class="card mb-2" data-id="${esc(n.id)}"><div class="card-body p-2">
                        <div class="d-flex justify-content-between gap-2"><div class="fw-bold">${esc(n.title_ne)}</div>${badge(n)}</div>
                        <div class="small text-muted">${esc(n.category || '')}</div>
                        <div class="small">प्रकाशित: ${fmtDate(n, 'published_date')}</div><div class="small">समाप्ति: ${fmtDate(n, 'expiry_date')}</div>
                        <div class="d-flex gap-2 mt-2">${actions(n)}</div>
                    </div></div>`).join('')}</div>`;
            list.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => onNoticeAction(container, opts, b.getAttribute('data-act'), Number(b.getAttribute('data-id')), b)));
        } catch (e) {
            list.innerHTML = `<div class="alert alert-danger" role="alert">${esc(errMsg(e))}</div>`;
        }
    }

    async function onNoticeAction(container, opts, act, id, btn) {
        const item = noticeState.items.find(n => Number(n.id) === id);
        if (act === 'edit') return openNoticeForm(container, item || null, opts);
        if (act === 'deactivate' && !window.confirm('यो सूचना निष्क्रिय गर्ने? (स्थायी रूपमा मेटिँदैन, पछि फेरि सक्रिय गर्न सकिन्छ)')) return;
        btn.disabled = true;
        try {
            if (act === 'deactivate') await DB().deactivateNotice(id, item ? item.version : undefined);
            if (act === 'activate') await DB().updateNotice(id, { status: 1, ...versionOf(item) });
            toast(opts, act === 'deactivate' ? 'सूचना निष्क्रिय गरियो।' : 'सूचना सक्रिय गरियो।', 'success');
            await loadNotices(container, opts);
        } catch (e) {
            toast(opts, errMsg(e), 'error'); btn.disabled = false;
            if (isStale(e)) await loadNotices(container, opts);      // shows the notice as it is now; nothing is repeated by itself
        }
    }

    function openNoticeForm(container, item, opts) {
        const wrap = container.querySelector('#adm-notice-form-wrap');
        const it = item || {};
        wrap.innerHTML = `
            <form class="card card-body border-primary" id="adm-notice-form" novalidate data-id="${esc(it.id || '')}">
                <h3 class="h6 fw-bold mb-3">${item ? 'सूचना सम्पादन' : 'नयाँ सूचना'}</h3>
                <div class="row g-2">
                    <div class="col-12 col-md-8"><label class="form-label fw-bold small" for="adm-n-title_ne">शीर्षक (नेपाली) *</label>
                        <input class="form-control" id="adm-n-title_ne" maxlength="300" required value="${esc(it.title_ne || '')}"><div class="invalid-feedback d-block" data-err="title_ne"></div></div>
                    <div class="col-12 col-md-4"><label class="form-label fw-bold small" for="adm-n-category">वर्ग</label>
                        <input class="form-control" id="adm-n-category" maxlength="100" value="${esc(it.category || '')}"><div class="invalid-feedback d-block" data-err="category"></div></div>
                    <div class="col-12"><label class="form-label fw-bold small" for="adm-n-title_en">Title (English)</label>
                        <input class="form-control" id="adm-n-title_en" maxlength="300" value="${esc(it.title_en || '')}"><div class="invalid-feedback d-block" data-err="title_en"></div></div>
                    <div class="col-12"><label class="form-label fw-bold small" for="adm-n-content_ne">विवरण (सादा पाठ)</label>
                        <textarea class="form-control" id="adm-n-content_ne" rows="4" maxlength="20000">${esc(it.content_ne || '')}</textarea><div class="invalid-feedback d-block" data-err="content_ne"></div></div>
                    <div class="col-12"><label class="form-label fw-bold small" for="adm-n-content_en">Content (English)</label>
                        <textarea class="form-control" id="adm-n-content_en" rows="2" maxlength="20000">${esc(it.content_en || '')}</textarea><div class="invalid-feedback d-block" data-err="content_en"></div></div>
                    ${dateField('adm-n-pub', 'प्रकाशित मिति', item, 'published_date')}
                    ${dateField('adm-n-exp', 'समाप्ति मिति', item, 'expiry_date')}
                    <div class="col-12 col-md-6"><label class="form-label fw-bold small" for="adm-n-image">तस्बिर (https URL वा पथ)</label>
                        <input class="form-control" id="adm-n-image" maxlength="500" value="${esc(it.image || '')}"><div class="invalid-feedback d-block" data-err="image"></div></div>
                    <div class="col-12 col-md-6"><label class="form-label fw-bold small" for="adm-n-file_url">फाइल (https URL वा पथ)</label>
                        <input class="form-control" id="adm-n-file_url" maxlength="500" value="${esc(it.file_url || '')}"><div class="invalid-feedback d-block" data-err="file_url"></div></div>
                    <div class="col-12 col-md-4"><label class="form-label fw-bold small" for="adm-n-status">स्थिति</label>
                        <select class="form-select" id="adm-n-status"><option value="1" ${Number(it.status ?? 1) === 1 ? 'selected' : ''}>सक्रिय</option><option value="0" ${Number(it.status ?? 1) === 0 ? 'selected' : ''}>निष्क्रिय</option></select></div>
                </div>
                <div class="d-flex flex-column flex-sm-row gap-2 mt-3">
                    <button type="submit" class="btn btn-primary" id="adm-n-save"><i class="fa-solid fa-floppy-disk me-1" aria-hidden="true"></i> सुरक्षित गर्नुहोस्</button>
                    <button type="button" class="btn btn-outline-secondary" id="adm-n-cancel">रद्द</button>
                </div>
            </form>`;
        wrap.classList.remove('d-none');
        const form = wrap.querySelector('#adm-notice-form');
        form.addEventListener('submit', e => { e.preventDefault(); saveNotice(container, item, opts); });
        wrap.querySelector('#adm-n-cancel').addEventListener('click', () => { wrap.classList.add('d-none'); wrap.innerHTML = ''; });
        const first = wrap.querySelector('#adm-n-title_ne'); if (first && first.focus) first.focus();
    }

    function readDate(form, prefix, errors, key, label, isEdit) {
        const cal = form.querySelector(`#${prefix}-cal`).value;
        const input = form.querySelector(`#${prefix}-value`);
        const value = input.value.trim();
        const unchanged = value === input.getAttribute('data-original') && cal === input.getAttribute('data-original-cal');
        if (isEdit && unchanged) return undefined;               // never resend (or reinterpret) a date the user did not touch
        if (!value) return isEdit ? null : undefined;
        if (!cal) { errors[key] = `${label}: पात्रो (BS वा AD) छान्नुहोस्।`; return undefined; }
        if (!DATE_RE.test(value)) { errors[key] = `${label}: YYYY-MM-DD ढाँचामा लेख्नुहोस्।`; return undefined; }
        return `${cal}:${value}`;
    }

    const NOTICE_LABELS = { title_ne: 'शीर्षक', title_en: 'Title', category: 'वर्ग', content_ne: 'विवरण', content_en: 'Content', image: 'तस्बिर', file_url: 'फाइल', published_date: 'प्रकाशित मिति', expiry_date: 'समाप्ति मिति', status: 'स्थिति' };
    /**
     * Round 4.3, the rule of the other forms: someone saved this notice meanwhile. Other fields changed: saved again on the new version, both changes stay.
     * The same field changed: nothing is written, the form keeps the user's text and shows the other value; saving again is then a deliberate choice.
     */
    async function updateNoticeChecked(form, item, body) {
        for (let attempt = 0; ; attempt++) {
            try { return await DB().updateNotice(item.id, { ...body, ...versionOf(item) }); }
            catch (e) {
                if (!isStale(e)) throw e;
                const now = await DB().getNotice(item.id, true);
                if (!now) throw e;
                const text = v => String(v ?? ''), typed = k => { const m = /^(BS|AD):(.*)$/.exec(text(body[k])); return m ? m[2] === text(now[`${k}_${m[1].toLowerCase()}`]) : false; };
                const clash = Object.keys(body).filter(k => text(now[k]) !== text(item[k]) && text(now[k]) !== text(body[k]) && !typed(k));
                for (const k of ['title_ne', 'title_en', 'category', 'content_ne', 'content_en', 'image', 'file_url']) {   // fields the user did not touch follow the stored notice
                    const el = form.querySelector('#adm-n-' + k); if (el && !(k in body)) el.value = text(now[k]);
                }
                if (!('status' in body)) form.querySelector('#adm-n-status').value = String(Number(now.status ?? 1));
                Object.assign(item, now);
                if (!clash.length && attempt < 2) continue;
                const shown = k => (k === 'status' ? (Number(now.status) === 1 ? 'सक्रिय' : 'निष्क्रिय') : (now[`${k}_bs`] || text(now[k]) || 'खाली'));
                const errors = Object.fromEntries(clash.map(k => [k, `अर्को प्रयोगकर्ताले यसबीच यहाँ "${shown(k)}" राख्नुभयो।`]));
                const err = new Error('अर्को प्रयोगकर्ताले यही सूचना परिवर्तन गर्नुभयो; केही सुरक्षित भएको छैन। ' + (clash.length ? `जाँच्नुहोस्: ${clash.map(k => NOTICE_LABELS[k] + (k === 'status' ? ` (अहिले ${shown(k)})` : '')).join(', ')}। ` : '') + 'आफ्नै मान राख्ने भए फेरि सुरक्षित गर्नुहोस्।');
                err.data = { errors }; throw err;
            }
        }
    }

    async function saveNotice(container, item, opts) {
        const form = container.querySelector('#adm-notice-form');
        const btn = form.querySelector('#adm-n-save');
        form.querySelectorAll('[data-err]').forEach(el => { el.textContent = ''; });
        const get = id => form.querySelector('#adm-n-' + id).value.trim();
        const isEdit = !!item;
        const errors = {}, body = {};
        for (const k of ['title_ne', 'title_en', 'category', 'content_ne', 'content_en', 'image', 'file_url']) {
            const v = get(k);
            if (isEdit && v === String(item[k] ?? '')) continue;
            if (['title_ne', 'title_en', 'category', 'content_ne', 'content_en'].includes(k) && HTML_TAG_RE.test(v)) { errors[k] = 'HTML/ट्याग राख्न मिल्दैन (सादा पाठ मात्र)।'; continue; }
            if ((k === 'image' || k === 'file_url') && v && !(/^https:\/\/[^\s"'<>]+$/.test(v) || (/^[A-Za-z0-9_\-/.]+$/.test(v) && !v.includes('..')))) { errors[k] = 'https:// URL वा सापेक्ष पथ मात्र।'; continue; }
            body[k] = v;
        }
        if (!isEdit && !get('title_ne')) errors.title_ne = 'शीर्षक अनिवार्य छ।';
        if (isEdit && 'title_ne' in body && !body.title_ne) errors.title_ne = 'शीर्षक अनिवार्य छ।';
        const pub = readDate(form, 'adm-n-pub', errors, 'published_date', 'प्रकाशित मिति', isEdit);
        const exp = readDate(form, 'adm-n-exp', errors, 'expiry_date', 'समाप्ति मिति', isEdit);
        if (pub !== undefined) body.published_date = pub;
        if (exp !== undefined) body.expiry_date = exp;
        const status = Number(form.querySelector('#adm-n-status').value);
        if (!isEdit || status !== Number(item.status ?? 1)) body.status = status;
        if (Object.keys(errors).length) { showFieldErrors(form, errors); return; }
        if (isEdit && !Object.keys(body).length) { toast(opts, 'कुनै परिवर्तन छैन।', 'info'); return; }
        btn.disabled = true; btn.setAttribute('aria-busy', 'true');
        try {
            if (isEdit) await updateNoticeChecked(form, item, body); else await DB().createNotice(body);
            toast(opts, isEdit ? 'सूचना अद्यावधिक भयो।' : 'सूचना थपियो।', 'success');
            const wrap = container.querySelector('#adm-notice-form-wrap'); wrap.classList.add('d-none'); wrap.innerHTML = '';
            await loadNotices(container, opts);
        } catch (e) {
            showFieldErrors(form, errFields(e));
            const alert = container.querySelector('#adm-notice-alert');
            if (alert) alert.innerHTML = `<div class="alert alert-danger py-2" role="alert">${esc(errMsg(e))}</div>`;
        } finally { if (btn.isConnected) { btn.disabled = false; btn.setAttribute('aria-busy', 'false'); } }
    }
    function showFieldErrors(form, errors) {
        Object.keys(errors).forEach(k => { const el = form.querySelector(`[data-err="${k}"]`); if (el) el.textContent = String(errors[k]); });
    }

    // ------------------------------------------------------------------ SITE SETTINGS
    async function renderSettings(container, opts) {
        const can = opts.can || (() => false);
        if (!can('settings.read')) {
            container.innerHTML = '<div class="alert alert-warning font-devanagari" role="alert">साइट सेटिङ हेर्ने अनुमति छैन।</div>';
            return;
        }
        container.innerHTML = `<section class="adm-settings font-devanagari" aria-labelledby="adm-settings-title">
            <h2 class="h5 fw-bold mb-3" id="adm-settings-title"><i class="fa-solid fa-globe text-primary me-1" aria-hidden="true"></i> साइट सेटिङ</h2>
            <div id="adm-settings-body">${spinner('सेटिङ लोड हुँदैछ...')}</div></section>`;
        const body = container.querySelector('#adm-settings-body');
        let items;
        try { items = await DB().getAllSettings(); }
        catch (e) { body.innerHTML = `<div class="alert alert-danger" role="alert">${esc(errMsg(e))}</div>`; return; }
        const groups = [
            ['सार्वजनिक विवरण', items.filter(i => i.registered && !i.sensitive)],
            ['संवेदनशील सेटिङ (सुपर एडमिन मात्र परिवर्तन गर्न सक्छ)', items.filter(i => i.registered && i.sensitive)],
            ['पुराना / दर्ता नभएका (हेर्न मात्र)', items.filter(i => !i.registered)]
        ];
        body.innerHTML = groups.filter(g => g[1].length).map(([title, rows]) => `
            <div class="card mb-3"><div class="card-header fw-bold small">${esc(title)}</div>
            <ul class="list-group list-group-flush">${rows.map(settingRow).join('')}</ul></div>`).join('');
        body.querySelectorAll('[data-setting-save]').forEach(b => b.addEventListener('click', () => saveSetting(body, b.getAttribute('data-setting-save'), opts, b, items.find(i => i.key === b.getAttribute('data-setting-save')) || {})));
        body.querySelectorAll('[data-setting-input]').forEach(inp => inp.addEventListener('input', () => {
            const b = body.querySelector(`[data-setting-save="${inp.getAttribute('data-setting-input')}"]`); if (b) b.disabled = false;
        }));
    }
    function settingRow(s) {
        const id = 'adm-s-' + s.key;
        const ro = !s.editable;
        const masked = s.value === '[hidden]';
        let control;
        if (s.type === 'bool') {
            control = `<div class="form-check form-switch"><input class="form-check-input" type="checkbox" role="switch" id="${id}" data-setting-input="${esc(s.key)}" ${String(s.value) === '1' ? 'checked' : ''} ${ro ? 'disabled' : ''}>
                <label class="form-check-label small" for="${id}">${String(s.value) === '1' ? 'हो' : 'होइन'}</label></div>`;
        } else {
            const type = s.type === 'email' ? 'email' : s.type === 'url' ? 'url' : 'text';
            control = `<input class="form-control form-control-sm" type="${type}" id="${id}" data-setting-input="${esc(s.key)}" value="${esc(s.value ?? '')}" maxlength="500" ${ro || masked ? 'readonly' : ''} aria-describedby="${id}-err">`;
        }
        return `<li class="list-group-item" data-key="${esc(s.key)}">
            <div class="row g-2 align-items-center">
                <div class="col-12 col-md-4"><label class="fw-bold small mb-0" for="${id}">${esc(s.label || s.key)}</label>
                    <div class="small text-muted"><code>${esc(s.key)}</code> ${s.public ? '<span class="badge text-bg-light border">सार्वजनिक</span>' : ''} ${s.sensitive ? '<span class="badge text-bg-warning">संवेदनशील</span>' : ''} ${masked ? '<span class="badge text-bg-dark">लुकाइएको</span>' : ''}</div></div>
                <div class="col-9 col-md-6">${control}<div class="invalid-feedback d-block small" id="${id}-err"></div></div>
                <div class="col-3 col-md-2 d-grid">${ro ? '<span class="small text-muted text-center" title="परिवर्तन गर्ने अनुमति छैन">🔒</span>' : `<button type="button" class="btn btn-sm btn-primary" data-setting-save="${esc(s.key)}" disabled>सेभ</button>`}</div>
            </div></li>`;
    }
    async function saveSetting(body, key, opts, btn, item) {
        const inp = body.querySelector(`[data-setting-input="${key}"]`);
        const err = body.querySelector(`#adm-s-${key}-err`);
        if (err) err.textContent = '';
        let value;
        if (inp.type === 'checkbox') value = inp.checked ? '1' : '0';
        else {
            value = inp.value.trim();
            if (value && HTML_TAG_RE.test(value)) { if (err) err.textContent = 'HTML/ट्याग राख्न मिल्दैन।'; return; }
            if (value && inp.type === 'url' && !/^https:\/\//.test(value)) { if (err) err.textContent = 'https:// बाट सुरु हुनुपर्छ।'; return; }
            if (value && inp.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) { if (err) err.textContent = 'सही Email होइन।'; return; }
        }
        btn.disabled = true; btn.setAttribute('aria-busy', 'true');
        try {
            const saved = await DB().updateSetting(key, value, item.updated_at);
            item.updated_at = saved ? saved.updated_at : undefined;      // round 4.3: the version for the next save; an older Worker gives none
            toast(opts, 'सेटिङ अद्यावधिक भयो।', 'success');
            const lbl = inp.type === 'checkbox' ? body.querySelector(`label[for="${inp.id}"]`) : null;
            if (lbl) lbl.textContent = value === '1' ? 'हो' : 'होइन';
        } catch (e) {
            const f = errFields(e); let msg = f.value || errMsg(e);
            if (isStale(e)) {                                            // round 4.3: the text of the user stays, the other value is shown
                const now = await DB().getAllSettings().then(l => l.find(i => i.key === key), () => null);
                if (now) {
                    item.updated_at = now.updated_at;
                    const v = item.type === 'bool' ? (String(now.value) === '1' ? 'हो' : 'होइन') : (now.value || 'खाली');
                    msg = `अर्को प्रयोगकर्ताले यसबीच यहाँ "${v}" राख्नुभयो; केही सुरक्षित भएको छैन। आफ्नै मान राख्ने भए फेरि सुरक्षित गर्नुहोस्।`;
                }
            }
            if (err) err.textContent = msg;
            btn.disabled = false;
        } finally { btn.setAttribute('aria-busy', 'false'); }
    }

    // ------------------------------------------------------------------ PHOTO WIDGET
    const liveUrls = new Set();
    function revokeAll() { liveUrls.forEach(u => DB().revokePreview(u)); liveUrls.clear(); }

    function mountPhotoWidget(host, employeeId, opts) {
        if (!host || !employeeId) return null;
        const o = opts || {};
        revokeAll();
        const old = host.querySelector('#emp-photo-widget'); if (old) old.remove();
        const box = document.createElement('div');
        box.id = 'emp-photo-widget';
        box.className = 'card mb-2 font-devanagari';
        box.setAttribute('data-employee-id', String(employeeId));
        box.innerHTML = `
            <div class="card-body p-2 d-flex flex-column flex-sm-row gap-3 align-items-sm-center">
                <div class="emp-photo-frame border rounded bg-light d-flex align-items-center justify-content-center overflow-hidden" style="width:120px;height:150px;flex:0 0 auto">
                    <img id="emp-photo-img" class="d-none" alt="कर्मचारीको फोटो" style="width:100%;height:100%;object-fit:cover">
                    <span id="emp-photo-empty" class="text-muted small text-center px-1"><i class="fa-solid fa-user fa-2x d-block mb-1" aria-hidden="true"></i>फोटो छैन</span>
                </div>
                <div class="flex-grow-1">
                    <div class="small fw-bold mb-1">कर्मचारीको फोटो</div>
                    <div id="emp-photo-status" class="small text-muted mb-2" role="status" aria-live="polite">लोड हुँदैछ...</div>
                    ${o.canEdit ? `
                    <div class="d-flex flex-wrap gap-2">
                        <label class="btn btn-sm btn-outline-primary mb-0" for="emp-photo-file"><i class="fa-solid fa-image me-1" aria-hidden="true"></i> फोटो छान्नुहोस्</label>
                        <input type="file" id="emp-photo-file" class="visually-hidden" accept="image/jpeg,image/png,image/webp">
                        <button type="button" class="btn btn-sm btn-primary d-none" id="emp-photo-upload"><i class="fa-solid fa-upload me-1" aria-hidden="true"></i> अपलोड गर्नुहोस्</button>
                        <button type="button" class="btn btn-sm btn-outline-secondary d-none" id="emp-photo-cancel">रद्द</button>
                        <button type="button" class="btn btn-sm btn-outline-danger d-none" id="emp-photo-remove"><i class="fa-solid fa-trash me-1" aria-hidden="true"></i> फोटो हटाउनुहोस्</button>
                    </div>
                    <div class="form-text">JPG, PNG वा WEBP, 2 MB सम्म। अपलोड गर्नु अघि फोटोबाट स्थान (GPS) र अन्य metadata हटाइन्छ।</div>` : ''}
                    <div id="emp-photo-error" class="text-danger small mt-1" role="alert"></div>
                </div>
            </div>`;
        host.insertBefore(box, host.firstChild);
        const $ = id => box.querySelector('#' + id);
        const state = { prepared: null, previewUrl: null, hasPhoto: false };
        const show = (url) => {
            const img = $('emp-photo-img'), empty = $('emp-photo-empty');
            if (url) { img.src = url; img.classList.remove('d-none'); empty.classList.add('d-none'); }
            else { img.removeAttribute('src'); img.classList.add('d-none'); empty.classList.remove('d-none'); }
        };
        const setStatus = t => { $('emp-photo-status').textContent = t; };
        const setError = t => { $('emp-photo-error').textContent = t || ''; };
        const toggleEditButtons = previewing => {
            if (!o.canEdit) return;
            $('emp-photo-upload').classList.toggle('d-none', !previewing);
            $('emp-photo-cancel').classList.toggle('d-none', !previewing);
            $('emp-photo-remove').classList.toggle('d-none', previewing || !state.hasPhoto);
        };
        async function load() {
            setError('');
            try {
                const url = await DB().getEmployeePhotoUrl(employeeId);
                if (url) liveUrls.add(url);
                state.hasPhoto = !!url; show(url);
                setStatus(url ? 'हालको फोटो' : 'फोटो राखिएको छैन।');
            } catch (e) { show(null); setStatus(''); setError(errMsg(e)); }
            toggleEditButtons(false);
        }
        if (o.canEdit) {
            $('emp-photo-file').addEventListener('change', async (ev) => {
                const file = ev.target.files && ev.target.files[0];
                ev.target.value = '';
                if (!file) return;
                setError('');
                const problem = DB().checkPhotoFile(file);
                if (problem) { setError(problem); return; }
                setStatus('फोटो तयार हुँदैछ...');
                try {
                    state.prepared = await DB().prepareImageForUpload(file);
                    if (state.previewUrl) { DB().revokePreview(state.previewUrl); liveUrls.delete(state.previewUrl); }
                    state.previewUrl = DB().createPhotoPreview(state.prepared.file); liveUrls.add(state.previewUrl);
                    show(state.previewUrl);
                    setStatus(state.prepared.reencoded ? `पूर्वावलोकन (${state.prepared.width}×${state.prepared.height}, metadata हटाइएको) — अपलोड थिच्नुहोस्।` : 'पूर्वावलोकन — अपलोड थिच्नुहोस्।');
                    toggleEditButtons(true);
                } catch (e) { state.prepared = null; setStatus(''); setError(errMsg(e)); }
            });
            $('emp-photo-cancel').addEventListener('click', () => { state.prepared = null; load(); });
            $('emp-photo-upload').addEventListener('click', async () => {
                if (!state.prepared) return;
                const b = $('emp-photo-upload'); b.disabled = true; b.setAttribute('aria-busy', 'true'); setError(''); setStatus('अपलोड हुँदैछ...');
                try {
                    await DB().uploadEmployeePhoto(employeeId, state.prepared.file);
                    state.prepared = null;
                    toast(o, 'फोटो अपलोड भयो।', 'success');
                    await load();
                } catch (e) { setStatus(''); setError(errMsg(e)); }
                finally { b.disabled = false; b.setAttribute('aria-busy', 'false'); }
            });
            $('emp-photo-remove').addEventListener('click', async () => {
                if (!window.confirm('यो कर्मचारीको फोटो हटाउने?')) return;
                const b = $('emp-photo-remove'); b.disabled = true;
                try { await DB().deleteEmployeePhoto(employeeId); toast(o, 'फोटो हटाइयो।', 'success'); await load(); }
                catch (e) { setError(errMsg(e)); }
                finally { b.disabled = false; }
            });
        }
        const ready = load();
        return { element: box, ready };
    }

    window.ePalikaAdmin = { TABS, injectTabs, renderTab, renderNotices, renderSettings, mountPhotoWidget, fmtDate, _esc: esc };
})(typeof window !== 'undefined' ? window : globalThis);
