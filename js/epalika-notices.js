/*
 * epalika-notices.js — public notices and office contact page (UAT-5, 2026-12-12).
 * Read-only: anonymous GET of /api/notices and /api/site-settings. Never reads or sends a login token.
 * All server text is written with textContent; only http(s) addresses become links or images.
 */
(function () {
    'use strict';
    var DEFAULT_API_BASE = 'https://epalika-api.info-arunadhikari2053.workers.dev';
    var PAGE_SIZE = 10, TIMEOUT_MS = 15000;
    var MONTHS = ['बैशाख', 'जेठ', 'असार', 'साउन', 'भदौ', 'असोज', 'कार्तिक', 'मंसिर', 'पुस', 'माघ', 'फागुन', 'चैत'];
    var $ = function (id) { return document.getElementById(id); };
    var state = { page: 1, q: '', seq: 0 };

    function apiBase() {
        var meta = document.querySelector('meta[name="epalika-api-base"]');
        return String(window.EPALIKA_API_BASE || (meta && meta.content) || DEFAULT_API_BASE).trim().replace(/\/+$/, '');
    }
    async function get(path) {
        var ctl = new AbortController(), timer = setTimeout(function () { ctl.abort(); }, TIMEOUT_MS);
        try {
            var res = await fetch(apiBase() + path, { credentials: 'omit', signal: ctl.signal });
            var data = await res.json().catch(function () { return null; });
            if (!res.ok || !data || data.success !== true) { var e = new Error('HTTP ' + res.status); e.status = res.status; throw e; }
            return data;
        } finally { clearTimeout(timer); }
    }

    function el(tag, text, cls) {
        var n = document.createElement(tag);
        if (text !== undefined && text !== null) n.textContent = text;
        if (cls) n.className = cls;
        return n;
    }
    function safeUrl(v) {
        if (!v) return null;
        try { var u = new URL(String(v).trim(), location.href); return /^https?:$/.test(u.protocol) ? u.href : null; } catch (e) { return null; }
    }
    function link(url, text) {
        var a = el('a', text);
        a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        return a;
    }
    function dev(n) { return String(n).replace(/\d/g, function (d) { return '०१२३४५६७८९'[d]; }); }
    function dateText(item, key) {
        var bs = /^(\d{4})-(\d{2})-(\d{2})$/.exec(item[key + '_bs'] || '');
        if (bs) return 'वि.सं. ' + dev(bs[1]) + ' ' + MONTHS[Number(bs[2]) - 1] + ' ' + dev(Number(bs[3]));
        if (item[key + '_ad']) return 'ई.सं. ' + dev(item[key + '_ad']);
        return item[key] ? dev(item[key]) : '';          // legacy text: shown as stored, calendar never guessed
    }

    function noticeNode(n, full) {
        var art = el('article', null, 'notice');
        var h = el('h3'), title = n.title_ne || n.title_en || 'शीर्षक नभएको सूचना';
        if (full) h.textContent = title;
        else { var a = el('a', title); a.href = 'notices.html?id=' + encodeURIComponent(n.id); h.appendChild(a); }
        art.appendChild(h);
        if (full && n.title_en && n.title_ne) { var en = el('div', n.title_en, 'muted'); en.lang = 'en'; art.appendChild(en); }
        var meta = el('div', null, 'muted');
        if (n.category) meta.appendChild(el('span', n.category, 'tag'));
        var pub = dateText(n, 'published_date'), exp = dateText(n, 'expiry_date');
        meta.appendChild(document.createTextNode([pub && 'प्रकाशित: ' + pub, exp && 'अन्तिम मिति: ' + exp].filter(Boolean).join(' · ')));
        if (meta.textContent) art.appendChild(meta);
        if (full) {
            if (n.content_ne) art.appendChild(el('p', n.content_ne, 'body'));
            if (n.content_en) { var ce = el('p', n.content_en, 'body'); ce.lang = 'en'; art.appendChild(ce); }
            var img = safeUrl(n.image);
            if (img) {
                var i = el('img'); i.alt = title; i.loading = 'lazy'; i.referrerPolicy = 'no-referrer';
                i.addEventListener('error', function () { i.remove(); }); i.src = img; art.appendChild(i);
            }
        }
        var file = safeUrl(n.file_url);
        if (file) { var p = el('p'); p.style.margin = '.6rem 0 0'; p.appendChild(link(file, 'संलग्न फाइल हेर्नुहोस्')); art.appendChild(p); }
        return art;
    }

    function status(text, retry) {
        var s = $('notice-status'); s.textContent = '';
        if (!text) return;
        var box = el('div', text, 'alert');
        if (retry) { var b = el('button', 'पुनः प्रयास'); b.type = 'button'; b.style.marginLeft = '.8rem'; b.addEventListener('click', retry); box.appendChild(b); }
        s.appendChild(box);
    }

    async function loadList() {
        var seq = ++state.seq, list = $('notice-list');
        $('notice-pager').hidden = true; list.textContent = ''; status('सूचना लोड हुँदैछ...');
        try {
            var r = await get('/api/notices?page=' + state.page + '&limit=' + PAGE_SIZE + (state.q ? '&q=' + encodeURIComponent(state.q) : ''));
            if (seq !== state.seq) return;               // a newer search already started
            var items = r.items || [], pages = Math.max(1, Math.ceil((r.total || 0) / PAGE_SIZE));
            status(items.length ? '' : (state.q ? 'यो शीर्षकको सूचना भेटिएन।' : 'हाल कुनै सार्वजनिक सूचना छैन।'));
            items.forEach(function (n) { list.appendChild(noticeNode(n, false)); });
            $('notice-page').textContent = 'पृष्ठ ' + dev(state.page) + ' / ' + dev(pages);
            $('notice-prev').disabled = state.page <= 1; $('notice-next').disabled = state.page >= pages;
            $('notice-pager').hidden = pages <= 1;
        } catch (e) { if (seq === state.seq) status('सूचना लोड हुन सकेन। इन्टरनेट जाँचेर फेरि प्रयास गर्नुहोस्।', loadList); }
    }
    async function loadOne(id) {
        $('notice-search').hidden = true; $('notice-back').hidden = false; status('सूचना लोड हुँदैछ...');
        try {
            var n = (await get('/api/notices/' + id)).item;
            status(''); $('notice-list').textContent = ''; $('notice-list').appendChild(noticeNode(n, true));
            document.title = (n.title_ne || n.title_en || 'सूचना') + ' | बाणगंगा नगरपालिका';
        } catch (e) {
            if (e.status === 404) status('यो सूचना उपलब्ध छैन। म्याद सकिएको वा हटाइएको हुन सक्छ।');
            else status('सूचना लोड हुन सकेन। इन्टरनेट जाँचेर फेरि प्रयास गर्नुहोस्।', function () { loadOne(id); });
        }
    }

    function showSettings(s) {
        if (s.site_title_ne) $('site-title').textContent = s.site_title_ne;
        if (s.site_tagline_ne) $('site-tagline').textContent = s.site_tagline_ne;
        if (s.footer_text_ne) $('site-footer').textContent = s.footer_text_ne;
        var dl = $('contact-list'); dl.textContent = '';
        function row(label, node) { if (!node) return; dl.appendChild(el('dt', label)); var dd = el('dd'); dd.appendChild(node); dl.appendChild(dd); }
        function proto(scheme, v) { var a = el('a', v); a.href = scheme + v; return a; }
        var tel = String(s.contact_phone || '').replace(/[०-९]/g, function (d) { return '०१२३४५६७८९'.indexOf(d); });
        row('ठेगाना', s.office_address_ne && el('span', s.office_address_ne));
        row('फोन', s.contact_phone && (/^\+?[\d\s()-]{6,20}$/.test(tel) ? (function () { var a = el('a', s.contact_phone); a.href = 'tel:' + tel.replace(/[^\d+]/g, ''); return a; })() : el('span', s.contact_phone)));
        row('इमेल', s.contact_email && proto('mailto:', s.contact_email));
        [['website_url', 'वेबसाइट'], ['facebook_url', 'Facebook'], ['youtube_url', 'YouTube']].forEach(function (p) {
            var u = safeUrl(s[p[0]]); if (u) row(p[1], link(u, u.replace(/^https?:\/\//, '').replace(/\/$/, '')));
        });
        $('contact').hidden = !dl.children.length;
    }

    async function start() {
        $('notice-search').addEventListener('submit', function (ev) { ev.preventDefault(); state.q = $('notice-q').value.trim(); state.page = 1; loadList(); });
        $('notice-prev').addEventListener('click', function () { state.page--; loadList(); });
        $('notice-next').addEventListener('click', function () { state.page++; loadList(); });
        var settings = {};
        try { settings = (await get('/api/site-settings')).settings || {}; } catch (e) { /* notices still load; the contact box stays hidden */ }
        showSettings(settings);
        if (['1', 'true'].includes(String(settings.maintenance_mode))) {
            $('notice-search').hidden = true;
            status(settings.maintenance_message_ne || 'मर्मत कार्य भइरहेको छ। केही समयपछि फेरि हेर्नुहोस्।');
            return;
        }
        var id = new URLSearchParams(location.search).get('id');
        if (id && /^\d{1,12}$/.test(id)) loadOne(id); else loadList();
    }
    start();
})();
