(function() {
    if (window.__fpDispose) window.__fpDispose();
    const intervals = [];
    let observer = null;
    let configLoaded = false;
    let lastUrl = location.href;

    // --- 1. ROUTE LISTENER ---
    intervals.push(setInterval(() => {
        if (location.href !== lastUrl) {
            lastUrl = location.href;
            setTimeout(() => window.frappePilot && window.frappePilot.refreshState(true), 500);
            setTimeout(() => window.frappePilot && window.frappePilot.refreshState(true), 1500);
        }
    }, 500));

    // --- 2. HANDSHAKE ---
    const handshakeInterval = setInterval(() => {
        if (configLoaded) { clearInterval(handshakeInterval); return; }
        window.postMessage({ type: "FRAPPE_PILOT_HELLO" }, "*");
    }, 500);
    setTimeout(() => clearInterval(handshakeInterval), 5000);

    // --- 3. SAFETY NET ---
    intervals.push(setInterval(() => {
        if (window.frappePilot?.config?.teleport) window.frappePilot.injectTeleportButton();
        if (window.frappePilot?.config?.xray) window.frappePilot.refreshXRay();
        if (window.frappePilot?.config?.hidden_fields) window.frappePilot.toggleHiddenFields(true, true);
        if (window.frappePilot?.config?.link_peek) window.frappePilot.refreshLinkedPeek();
        if (window.frappePilot?.config?.schema_export) window.frappePilot.injectSchemaExportBtn();
        if (window.frappePilot?.config?.perm_inspector) window.frappePilot.refreshPermInspector();
    }, 1500));

    // --- 4. MAIN CONTROLLER ---
    window.frappePilot = {
        config: { xray: false, magic: false, hidden_fields: false, teleport: true, link_peek: false, glance: false, schema_export: false, perm_inspector: false },
        fieldClipboard: null,
        burstInterval: null,
        keysSetup: false,
        peekCache: {},
        _lastPermDoctype: null,

        updateConfig: function(newConfig) {
            const hiddenChanged   = this.config.hidden_fields  !== newConfig.hidden_fields;
            const teleportOn      = !this.config.teleport       && newConfig.teleport;
            const schemaOn        = !this.config.schema_export  && newConfig.schema_export;
            const permOn          = !this.config.perm_inspector && newConfig.perm_inspector;
            const peekOn          = !this.config.link_peek      && newConfig.link_peek;

            this.config = { ...this.config, ...newConfig };
            configLoaded = true;

            if (hiddenChanged) this.toggleHiddenFields(this.config.hidden_fields, false);
            else this.refreshState(false);

            // Burst-retry any feature that just turned ON so it activates immediately
            // without waiting for the 1500ms safety net (cur_frm may not be ready yet).
            const burst = (fn, doneCheck) => {
                let n = 0;
                const t = setInterval(() => {
                    fn();
                    if (++n >= 10 || doneCheck()) clearInterval(t);
                }, 300);
            };

            if (teleportOn) burst(() => this.injectTeleportButton(),   () => this.hasTeleportBtn());
            if (schemaOn)   burst(() => this.injectSchemaExportBtn(),   () => this.hasSchemaBtn());
            if (permOn)     burst(() => this.refreshPermInspector(),    () => !!document.getElementById('fp-perm-panel'));
            if (peekOn)     burst(() => this.refreshLinkedPeek(),       () => false); // peek binds incrementally, just run 10 times
        },

        refreshState: function(silent) {
            if (this.config.xray) {
                document.body.classList.add('frappe-pilot-xray-active');
                this.startObserver();
                this.refreshXRay();
            } else {
                document.body.classList.remove('frappe-pilot-xray-active');
                document.querySelectorAll('.frappe-pilot-badge').forEach(el => el.remove());
                this.stopObserver();
            }
            if(this.config.hidden_fields) this.toggleHiddenFields(true, true);
            this.injectTeleportButton();
            this.refreshLinkedPeek();
            this.injectSchemaExportBtn();
            this.refreshPermInspector();
            this.setupKeys();
            this.setupRefreshHooks();
        },

        // Re-check right away on in-app navigation and when the tab comes back, instead of waiting for the slow safety-net timer.
        setupRefreshHooks: function() {
            if (!this._visHandler) {
                this._visHandler = () => { if (!document.hidden) this.refreshState(true); };
                document.addEventListener('visibilitychange', this._visHandler);
            }
            if (!this._routeKick) {
                try {
                    if (window.frappe && frappe.router && frappe.router.on) {
                        this._routeKick = () => { setTimeout(() => this.refreshState(true), 150); setTimeout(() => this.refreshState(true), 900); };
                        frappe.router.on('change', this._routeKick);
                    }
                } catch (_) {}
            }
        },

        teardownRefreshHooks: function() {
            if (this._visHandler) document.removeEventListener('visibilitychange', this._visHandler);
            try { if (this._routeKick && frappe.router && frappe.router.off) frappe.router.off('change', this._routeKick); } catch (_) {}
            this._visHandler = null; this._routeKick = null;
        },

        init: function() { 
            this.refreshState(true);
            this.setupKeys();
        },

        setupKeys: function() {
            if (this.keysSetup) return;
            this.keysSetup = true;
            document.addEventListener('keydown', (e) => {
                const isTrigger = (e.altKey || e.metaKey) && e.shiftKey && e.code === 'KeyF';
                if (this.config.magic && isTrigger) { 
                    e.preventDefault(); e.stopPropagation();
                    this.fillMagicData(); 
                }
            });
        },

        // ============================================================
        //  FEATURE 1: X-RAY
        // ============================================================
        startObserver: function() {
            if (observer) return;
            observer = new MutationObserver((mutations) => {
                let shouldUpdate = false;
                for (let m of mutations) { if (m.type === 'childList' && m.addedNodes.length > 0) shouldUpdate = true; }
                if (shouldUpdate) {
                    this.refreshXRay();
                    if (this.burstInterval) clearInterval(this.burstInterval);
                    let count = 0;
                    this.burstInterval = setInterval(() => {
                        count++;
                        this.refreshXRay();
                        if (count >= 10) clearInterval(this.burstInterval);
                    }, 200);
                }
            });
            observer.observe(document.body, { childList: true, subtree: true });
        },

        stopObserver: function() { if(observer) { observer.disconnect(); observer=null; } },

        refreshXRay: function() {
            if (!this.config.xray) return;
            document.querySelectorAll('.frappe-pilot-badge').forEach(b => { if(!document.body.contains(b)) b.remove(); });

            const controls = document.querySelectorAll('[data-fieldname]');
            const GARBAGE_REGEX = /^(sec_break|col_break|tab_break|column_break|section_break|spacer_|header_|__)/i;
            const IGNORED_TYPES = ['Section Break', 'Column Break', 'Tab Break', 'HTML', 'Fold', 'Spacer', 'Heading', 'Image'];

            // Form Builder (Customize Form / DocType) previews fields for drag-and-drop; badges only get in the way there.
            document.querySelectorAll('.form-builder-container .frappe-pilot-badge').forEach(b => b.remove());

            controls.forEach(control => {
                if (control.closest('.form-builder-container')) return;
                let fieldname = control.getAttribute('data-fieldname');
                if (!fieldname || GARBAGE_REGEX.test(fieldname)) return;
                
                const existingBadge = control.querySelector('.frappe-pilot-badge') || 
                                      (control.nextSibling && control.nextSibling.classList && control.nextSibling.classList.contains('frappe-pilot-badge') ? control.nextSibling : null);

                if (control.classList.contains('section-break') || control.classList.contains('col-break') || control.classList.contains('column-break')) return;
                if (control.closest('.grid-row') && !control.closest('.grid-row-open')) return;

                let fieldDef = this.findFieldDef(fieldname, control);
                if (fieldDef && IGNORED_TYPES.includes(fieldDef.fieldtype)) return;

                if (existingBadge) {
                    if (existingBadge.getAttribute('data-incomplete') === 'true' && fieldDef) existingBadge.remove();
                    else return;
                }
                this.renderBadge(control, fieldDef, fieldname);
            });
        },

        findFieldDef: function(fieldname, control) {
            if (window.cur_dialog && $(window.cur_dialog.wrapper).is(':visible')) {
                if (window.cur_dialog.fields) {
                    const found = window.cur_dialog.fields.find(f => f.fieldname === fieldname);
                    if (found) return found.df || found;
                }
                if (window.cur_dialog.fields_dict && window.cur_dialog.fields_dict[fieldname]) return window.cur_dialog.fields_dict[fieldname].df;
            }
            if (window.cur_frm) {
                 const gridRowOpen = control ? control.closest('.grid-row-open') : null;
                 if (gridRowOpen) {
                    const gridWrapper = gridRowOpen.closest('.form-grid');
                    if (gridWrapper) {
                        const allFields = window.cur_frm.meta.fields.filter(f => f.fieldtype === 'Table');
                        for (let tf of allFields) {
                            if (gridWrapper.closest(`[data-fieldname="${tf.fieldname}"]`)) {
                                if (tf.options) return frappe.meta.get_docfield(tf.options, fieldname);
                            }
                        }
                    }
                 }
                 let found = frappe.meta.get_docfield(window.cur_frm.doctype, fieldname);
                 if (found) return found;
                 if (window.cur_frm.fields_dict && window.cur_frm.fields_dict[fieldname]) return window.cur_frm.fields_dict[fieldname].df;
            }
            return null;
        },

        renderBadge: function(control, fieldDef, fallbackName) {
            if (fieldDef && fieldDef.df) fieldDef = fieldDef.df;
            const badge = document.createElement('span');
            badge.className = 'frappe-pilot-badge';
            if (!fieldDef) badge.setAttribute('data-incomplete', 'true');

            badge.style.cssText = 'display:inline-flex;align-items:center;gap:6px;margin-left:10px;align-self:center;white-space:nowrap;max-width:100%';

            let fName = fieldDef ? fieldDef.fieldname : fallbackName;
            let fType = fieldDef ? fieldDef.fieldtype : '';
            
            let fOpts = '';
            if (fieldDef && fieldDef.options) {
                if (Array.isArray(fieldDef.options)) fOpts = fieldDef.options.map(o => (typeof o === 'object' && o ? (o.label||o.value) : o)).join(', ');
                else fOpts = String(fieldDef.options);
            }

            const textSpan = document.createElement('span');
            textSpan.className = 'fp-badge-text';
            textSpan.style.cssText = 'cursor:copy;max-width:250px;overflow:hidden;text-overflow:ellipsis;display:block';
            
            let meta = fType;
            if (fOpts) {
                let cleanOpts = fOpts.replace(/\n/g, ', ');
                if (cleanOpts.length > 25) cleanOpts = cleanOpts.substring(0, 22) + '...';
                meta += ` : ${cleanOpts}`;
            }
            const isCustom = cint(fieldDef?.is_custom_field);
            if (isCustom) {
                badge.classList.add('fp-custom');
                badge.title = 'Custom field';
            }
            textSpan.innerHTML = `${isCustom ? '★ ' : ''}<b>${fName}</b> <span style="opacity:0.6">| ${meta}</span>`;
            textSpan.onclick = (e) => {
                e.preventDefault(); e.stopPropagation();
                const t = document.createElement('textarea'); t.value = fName;
                document.body.appendChild(t); t.select(); document.execCommand('copy'); document.body.removeChild(t);
                frappe.show_alert(`Copied: ${fName}`);
            };
            badge.appendChild(textSpan);

            if (fType !== 'Button') {
                const iconSpan = document.createElement('span');
                iconSpan.innerHTML = '📋';
                iconSpan.style.cssText = 'cursor:pointer;flex-shrink:0';
                iconSpan.title = "Copy Value";
                iconSpan.onclick = (e) => {
                    e.preventDefault(); e.stopPropagation();
                    let def = fieldDef || { fieldname: fName, fieldtype: fType || 'Data', label: fName };
                    this.handleFieldAction(def, control); 
                };
                badge.appendChild(iconSpan);
            }

            const makeIcon = (icon, title, onClick) => {
                const s = document.createElement('span');
                s.innerHTML = icon;
                s.style.cssText = 'cursor:pointer;flex-shrink:0';
                s.title = title;
                s.onclick = (e) => { e.preventDefault(); e.stopPropagation(); onClick(); };
                badge.appendChild(s);
            };

            const ownerDoctype = this.findOwnerDoctype(fieldDef, control);
            if (ownerDoctype && fName) {
                makeIcon('⚙️', `Customize "${fName}" in ${ownerDoctype}`, () => this.openCustomize(ownerDoctype, fName));
            }

            const targetDoctype = typeof fieldDef?.options === 'string' ? fieldDef.options.trim() : '';
            if (['Link', 'Table', 'Table MultiSelect'].includes(fType) && targetDoctype) {
                makeIcon('↗️', `Customize ${targetDoctype}`, () => this.openCustomize(targetDoctype));
            }

            if (fieldDef?.fieldtype === 'Button') {
                const btn = control.querySelector('button');
                if (btn) {
                    if (btn.nextSibling) btn.parentNode.insertBefore(badge, btn.nextSibling);
                    else btn.parentNode.appendChild(badge);
                    return; 
                }
            }

            let target = control.querySelector('.control-label');
            if(!target) target = control.querySelector('label'); 
            if(!target && control.closest('.grid-row-open')) target = control.closest('.form-group')?.querySelector('.control-label');
            if(target && !target.querySelector('.frappe-pilot-badge')) {
                badge.style.marginLeft = '8px';
                target.appendChild(badge);
            }
        },

        // Doctype that owns the field: the child doctype inside an open grid row, else the form's doctype.
        // Dialog fields don't belong to a doctype, so they get no customize icon.
        findOwnerDoctype: function(fieldDef, control) {
            if (control && control.closest('.modal')) return null;
            if (!window.cur_frm) return null;
            const gridRowOpen = control ? control.closest('.grid-row-open') : null;
            if (gridRowOpen) {
                const tableField = window.cur_frm.meta.fields.find(tf =>
                    ['Table', 'Table MultiSelect'].includes(tf.fieldtype) &&
                    gridRowOpen.closest(`[data-fieldname="${tf.fieldname}"]`));
                return tableField ? tableField.options : null;
            }
            return fieldDef?.parent || window.cur_frm.doctype;
        },

        // Mirrors Frappe's own "Customize" menu: custom doctypes open in DocType, standard ones in Customize Form.
        // With a fieldname, it also opens that field's row once the form has loaded.
        openCustomize: function(doctype, fieldname) {
            frappe.model.with_doctype(doctype, () => {
                const meta = frappe.get_meta(doctype);
                if (!meta) { frappe.show_alert({ message: `DocType not found: ${doctype}`, indicator: 'red' }); return; }
                if (meta.issingle) { frappe.show_alert({ message: `${doctype} is a Single DocType and can't be customized`, indicator: 'orange' }); return; }
                const formDoctype = meta.custom ? 'DocType' : 'Customize Form';
                if (meta.custom) frappe.set_route('Form', 'DocType', doctype);
                else frappe.set_route('Form', 'Customize Form', { doc_type: doctype });
                if (fieldname) this.focusCustomizeField(formDoctype, doctype, fieldname);
            });
        },

        focusCustomizeField: function(formDoctype, doctype, fieldname) {
            let tries = 0;
            const t = setInterval(() => {
                if (++tries > 40) { clearInterval(t); return; }
                const frm = window.cur_frm;
                if (!frm || frm.doctype !== formDoctype) return;
                const loadedFor = formDoctype === 'DocType' ? frm.doc.name : frm.doc.doc_type;
                if (loadedFor !== doctype) return;

                // v15+: Customize Form / DocType open on the Form Builder tab, so select the field there.
                if (frm.get_field('form_builder')) {
                    const store = frappe.form_builder?.doctype === doctype && frappe.form_builder.store;
                    const tabs = store?.form?.layout?.tabs;
                    if (!tabs || !tabs.length) return;
                    for (const tab of tabs) {
                        for (const section of tab.sections || []) {
                            for (const column of section.columns || []) {
                                const field = (column.fields || []).find(f => f.df.fieldname === fieldname);
                                if (!field) continue;
                                clearInterval(t);
                                store.form.active_tab = tab.df.name;
                                store.form.selected_field = field.df;
                                let scrollTries = 0;
                                const s = setInterval(() => {
                                    const el = document.querySelector('.form-builder-container .field.selected');
                                    if (el || ++scrollTries > 12) clearInterval(s);
                                    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
                                }, 250);
                                return;
                            }
                        }
                    }
                    return;
                }

                // v13/v14: no Form Builder, open the row in the classic fields table.
                const row = (frm.doc.fields || []).find(f => f.fieldname === fieldname);
                const grid = frm.fields_dict.fields?.grid;
                if (!row || !grid) return;
                const pager = grid.grid_pagination;
                if (pager && pager.page_length) {
                    const page = Math.ceil(row.idx / pager.page_length);
                    if (pager.page_index !== page) pager.go_to_page(page);
                }
                const gridRow = grid.grid_rows_by_docname?.[row.name];
                if (!gridRow || !gridRow.row || !document.body.contains(gridRow.row[0])) return;
                clearInterval(t);
                gridRow.toggle_view(true);
            }, 250);
        },

        // ============================================================
        //  FEATURE 2: FIELD CLIPBOARD (Cross-Domain)
        // ============================================================
        handleFieldAction: function(fieldDef, control) {
            let context = window.cur_dialog && $(window.cur_dialog.wrapper).is(':visible') ? window.cur_dialog : window.cur_frm;
            if(!context) return;

            const hasClip = this.fieldClipboard !== null && this.fieldClipboard !== undefined;
            let options = [];

            if (fieldDef.fieldtype === 'Table') {
                options.push({ label: 'Copy Entire Table', action: () => this.copyFieldData(fieldDef, context, control, true) });
                options.push({ label: 'Copy Selected Rows', action: () => this.copyFieldData(fieldDef, context, control) });
            } else {
                options.push({ label: 'Copy Value', action: () => this.copyFieldData(fieldDef, context, control) });
            }

            if (hasClip) {
                let clipData = this.fieldClipboard;
                let typeInfo = clipData.type === 'rows' ? `(${clipData.value.length} rows)` : `(Value)`;
                options.push({ label: `Paste ${typeInfo}`, action: () => this.pasteFieldData(fieldDef, context, clipData) });
                options.push({ label: 'Clear Clipboard', action: () => this.clearFieldClipboard() });
            }

            let d = new frappe.ui.Dialog({
                title: `${fieldDef.label || fieldDef.fieldname}`,
                width: 300,
                fields: [{ fieldtype: 'HTML', options: `<div style="padding:5px 0;">${options.map(o => `<button class="btn btn-default btn-block btn-sm" style="margin-bottom:5px; text-align:left;" data-label="${o.label}">${o.label}</button>`).join('')}</div>` }]
            });
            d.show();
            d.$wrapper.find('button').on('click', function() {
                let label = $(this).attr('data-label');
                let opt = options.find(o => o.label === label);
                try { if(opt) opt.action(); } catch(e) { frappe.msgprint("Error: " + e.message); } finally { d.hide(); }
            });
        },

        copyFieldData: function(fieldDef, context, control, entireTable) {
            let val = null;
            let type = 'value';
            if (fieldDef.fieldtype === 'Table') {
                if (context.fields_dict[fieldDef.fieldname]?.grid) {
                    val = entireTable
                        ? (context.doc?.[fieldDef.fieldname] || [])
                        : context.fields_dict[fieldDef.fieldname].grid.get_selected_children();
                    if(!val || val.length === 0) throw new Error(entireTable ? "Table is empty." : "Select rows first.");
                    type = 'rows';
                }
            } else {
                const gridRow = $(control).closest('.grid-row');
                if (gridRow.length) {
                    const docName = gridRow.attr('data-name');
                    const cdt = gridRow.attr('data-doctype');
                    if (docName && cdt) {
                        if (locals[cdt] && locals[cdt][docName]) val = locals[cdt][docName][fieldDef.fieldname];
                        if (val === undefined || val === null) val = frappe.model.get_value(cdt, docName, fieldDef.fieldname);
                    } 
                } else {
                    if (context.doc && context.doc[fieldDef.fieldname] !== undefined) val = context.doc[fieldDef.fieldname];
                    else if (typeof context.get_value === 'function') val = context.get_value(fieldDef.fieldname);
                }
            }
            if (val === null || val === undefined || val === "") throw new Error("Value is empty.");
            
            const payload = { type, value: val };
            this.fieldClipboard = payload; 
            window.postMessage({ type: "FRAPPE_PILOT_COPY_FIELD", payload: payload }, "*");
            
            frappe.show_alert(`📋 Copied ${type === 'rows' ? val.length + ' rows' : 'value'}.`);
        },

        // A row is blank when its mandatory and grid-visible fields are all empty (e.g. the row a new form starts with).
        // Other fields are ignored because Frappe pre-fills things like UOM and cost center from defaults.
        removeBlankRows: function(context, fieldDef) {
            const rows = context.doc?.[fieldDef.fieldname];
            if (!rows || !rows.length || !fieldDef.options) return;
            const meta = frappe.get_meta(fieldDef.options);
            if (!meta) return;
            const valueFields = meta.fields.filter(df => !frappe.model.no_value_type.includes(df.fieldtype));
            const keyFields = valueFields.filter(df => cint(df.reqd) || cint(df.in_list_view));
            const checkFields = keyFields.length ? keyFields : valueFields;
            const isBlank = row => checkFields.every(df => {
                const v = row[df.fieldname];
                if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return true;
                if (df.default !== undefined && df.default !== null && String(v) === String(df.default)) return true;
                return ['Int', 'Float', 'Currency', 'Percent', 'Check'].includes(df.fieldtype) && flt(v) === 0;
            });
            const blanks = rows.filter(isBlank);
            if (!blanks.length) return;
            blanks.forEach(row => frappe.model.clear_doc(row.doctype, row.name));
            context.doc[fieldDef.fieldname] = rows.filter(r => !blanks.includes(r));
            context.doc[fieldDef.fieldname].forEach((r, i) => { r.idx = i + 1; });
        },

        pasteFieldData: function(fieldDef, context, clipData) {
            if (clipData.type === 'rows') {
                if (fieldDef.fieldtype !== 'Table') { frappe.msgprint("Can only paste rows into a Table."); return; }
                let rows = clipData.value;
                this.removeBlankRows(context, fieldDef);
                rows.forEach(row => {
                    let newRow = frappe.model.copy_doc(row);
                    delete newRow.name; delete newRow.creation; delete newRow.modified; delete newRow.idx; delete newRow.parent;
                    context.add_child(fieldDef.fieldname, newRow);
                });
                context.refresh_field(fieldDef.fieldname);
                frappe.show_alert(`📋 Appended ${rows.length} rows.`);
            } else {
                if(context.set_value) {
                    context.set_value(fieldDef.fieldname, clipData.value);
                    frappe.show_alert(`📋 Pasted value.`);
                }
            }
        },

        clearFieldClipboard: function() {
            this.fieldClipboard = null;
            window.postMessage({ type: "FRAPPE_PILOT_CLEAR_CLIPBOARD" }, "*");
            frappe.show_alert('📋 Clipboard cleared.');
        },

        // ============================================================
        //  FEATURE 3: MAGIC FILLER (AI-powered)
        // ============================================================
        fillMagicData: async function() {
            let context = window.cur_dialog && $(window.cur_dialog.wrapper).is(':visible') ? window.cur_dialog : window.cur_frm;
            if (!context) { frappe.msgprint("No active form."); return; }

            let allFields = [];
            if (context.fields) allFields = context.fields.map(f => f.df || f);
            else if (context.meta && context.meta.fields) allFields = context.meta.fields;

            const SKIP_TYPES  = new Set(['Section Break','Column Break','HTML','Tab Break','Button','Table','Table MultiSelect','Signature','Attach','Attach Image']);
            const SKIP_FIELDS = new Set(['naming_series','company','amended_from','parent','parenttype','parentfield']);

            const fillable = allFields.filter(f =>
                f && f.fieldname &&
                !cint(f.hidden) && !cint(f.read_only) && !cint(f.is_virtual) &&
                !SKIP_TYPES.has(f.fieldtype) &&
                !SKIP_FIELDS.has(f.fieldname)
            );

            if (fillable.length === 0) { frappe.show_alert('No fillable fields found.'); return; }

            const doctype = context.doctype || (context.meta && context.meta.name) || 'Form';

            frappe.show_alert('🪄 Asking AI...', 2);

            // Build compact field metadata for the AI prompt
            const fieldsMeta = fillable.map(f => {
                let opts = '';
                if (typeof f.options === 'string') opts = f.options;
                else if (Array.isArray(f.options)) opts = f.options.map(o => (o && typeof o === 'object') ? (o.value || o.label) : o).join('\n');
                return {
                    label:     f.label || f.fieldname,
                    fieldname: f.fieldname,
                    fieldtype: f.fieldtype,
                    options:   opts,
                    reqd:      cint(f.reqd)
                };
            });

            // Request AI data; wait up to 40 s (the background retries once if the provider is busy)
            const aiData = await new Promise((resolve) => {
                const tid = setTimeout(() => resolve({ error: 'Request timed out.' }), 40000);
                const handler = (event) => {
                    if (event.source !== window || event.data.type !== "FRAPPE_PILOT_AI_FILL_RESPONSE") return;
                    window.removeEventListener("message", handler);
                    clearTimeout(tid);
                    resolve(event.data.payload);
                };
                window.addEventListener("message", handler);
                window.postMessage({ type: "FRAPPE_PILOT_AI_FILL_REQUEST", doctype, fields: fieldsMeta }, "*");
            });

            if (!aiData || aiData.error) {
                frappe.msgprint(`🪄 Magic Filler: ${aiData?.error || 'Unknown error.'}`);
                return;
            }

            let count = 0;
            for (const field of fillable) {
                const val = aiData[field.fieldname];
                if (val === undefined || val === null || val === '') continue;
                try {
                    if (window.cur_dialog && $(window.cur_dialog.wrapper).is(':visible'))
                        window.cur_dialog.set_value(field.fieldname, val);
                    else
                        window.cur_frm.set_value(field.fieldname, val);
                    count++;
                } catch(e) {}
            }
            frappe.show_alert(`🪄 AI filled ${count} fields.`);
        },

        // ============================================================
        //  FEATURE 4: HIDDEN FIELDS
        // ============================================================
        toggleHiddenFields: function(enable, silent) {
            if (!silent && window.cur_frm) {
                if(enable) frappe.show_alert('👁️ Revealing hidden fields...');
                else frappe.show_alert('🙈 Hiding fields...');
            }
            const process = (field) => {
                if (!field || !field.df) return;
                if (enable) {
                    // cint: other extensions set hidden to the string "0", which is truthy.
                    if (cint(field.df.hidden)) {
                        field.df.hidden = 0; field.__fp_was_hidden = true; field.refresh();
                        const label = $(field.wrapper).find('.control-label');
                        if (label.length && !label.find('.fp-hidden-tag').length) label.append('<span class="fp-hidden-tag" style="color:#e24c4c; font-size:9px; margin-left:6px; background:#fff0f0; padding:1px 4px; border-radius:3px;">(Hidden)</span>');
                        $(field.wrapper).css('border-left', '3px solid #ffcc00');
                    }
                } else if (field.__fp_was_hidden) {
                    field.df.hidden = 1; delete field.__fp_was_hidden; field.refresh();
                    $(field.wrapper).css('border-left', 'none').find('.fp-hidden-tag').remove();
                }
            };
            if (window.cur_frm && window.cur_frm.fields_dict) $.each(window.cur_frm.fields_dict, (fn, f) => process(f));
            if (window.cur_dialog && $(window.cur_dialog.wrapper).is(':visible')) $.each(window.cur_dialog.fields_dict, (fn, f) => process(f));
        },

        // ============================================================
        //  FEATURE 5: TELEPORT / EXPORTS
        // ============================================================
        // Frappe keeps every visited list page in the DOM, so look only inside the page being shown.
        pageEl: function(page) { const w = page && page.wrapper; return w ? (w[0] || w) : null; },
        hasTeleportBtn: function() {
            const w = this.onSettingsForm() ? this.pageEl(cur_frm.page) : this.pageEl(window.cur_list && window.cur_list.page);
            return !!(w && w.querySelector('.fp-teleport-btn'));
        },
        onSettingsForm: function() { return !!(window.cur_frm && cur_frm.meta && cur_frm.meta.issingle && frappe.get_route()[0] === 'Form'); },
        hasSchemaBtn: function() { const w = this.pageEl(window.cur_frm && window.cur_frm.page); return !!(w && w.querySelector('.fp-schema-btn')); },

        injectTeleportButton: function() {
            if (!this.config.teleport) { document.querySelectorAll('.fp-teleport-btn').forEach(e => e.remove()); return; }
            this.injectSettingsTeleport();
            const wrap = this.pageEl(window.cur_list && window.cur_list.page);
            if (!wrap || wrap.querySelector('.fp-teleport-btn')) return;

            const pageActions = $(wrap).find('.page-actions');
            const standardActions = $(wrap).find('.standard-actions');
            let anchor = standardActions.length ? standardActions : pageActions;
            if (!anchor.length) return;

            const btnGroup = document.createElement('div');
            btnGroup.className = 'standard-actions btn-group fp-teleport-btn';
            btnGroup.style.marginRight = '10px';
            btnGroup.style.display = 'inline-block';

            btnGroup.innerHTML = `<button class="btn btn-secondary btn-default dropdown-toggle" data-toggle="dropdown" style="color:var(--primary); font-weight:600; display:flex; align-items:center;"><span class="icon icon-sm" style="margin-right:4px;"><svg class="icon icon-sm" style="width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg></span>Teleport</button><ul class="dropdown-menu"><li><a class="dropdown-item" data-fp="copy">📋 Copy Selected</a></li><li><a class="dropdown-item" data-fp="paste">📥 Paste Docs</a></li><li class="divider"></li><li><a class="dropdown-item" data-fp="csv">📊 Export CSV (List)</a></li><li><a class="dropdown-item" data-fp="json">💾 Export JSON</a></li></ul>`;

            anchor.prepend(btnGroup);
            btnGroup.querySelector('[data-fp="copy"]').onclick = () => this.teleportCopy();
            btnGroup.querySelector('[data-fp="paste"]').onclick = () => this.teleportPaste();
            btnGroup.querySelector('[data-fp="csv"]').onclick = () => this.exportCSV();
            btnGroup.querySelector('[data-fp="json"]').onclick = () => this.exportJSON();
        },

        injectSettingsTeleport: function() {
            if (!this.onSettingsForm()) return;
            const wrap = this.pageEl(cur_frm.page);
            if (!wrap || wrap.querySelector('.fp-teleport-btn')) return;
            const anchor = $(wrap).find('.page-actions');
            if (!anchor.length) return;
            const btnGroup = document.createElement('div');
            btnGroup.className = 'btn-group fp-teleport-btn';
            btnGroup.style.cssText = 'margin-right:10px;display:inline-block';
            btnGroup.innerHTML = `<button class="btn btn-secondary btn-default btn-sm dropdown-toggle" data-toggle="dropdown" style="color:var(--primary);font-weight:600">📦 Teleport</button><ul class="dropdown-menu"><li><a class="dropdown-item" data-fp="copy">📋 Copy Settings</a></li><li><a class="dropdown-item" data-fp="paste">📥 Paste Settings</a></li></ul>`;
            anchor.prepend(btnGroup);
            btnGroup.querySelector('[data-fp="copy"]').onclick = () => this.copySettings();
            btnGroup.querySelector('[data-fp="paste"]').onclick = () => this.teleportPaste();
        },

        copySettings: async function() {
            const dt = cur_frm.doctype;
            if (cur_frm.is_dirty()) { frappe.msgprint('Save these settings first. Teleport copies what is saved.'); return; }
            frappe.show_alert(`📦 Copying ${dt}...`);
            const doc = await frappe.db.get_doc(dt, dt);
            // Passwords only come back masked, so pasting them would overwrite the real ones with asterisks.
            cur_frm.meta.fields.filter(df => df.fieldtype === 'Password').forEach(df => delete doc[df.fieldname]);
            const deps = await this.collectDependencies([doc]);
            window.postMessage({ type: "FRAPPE_PILOT_SAVE_DOCS", payload: { docs: [doc], deps } }, "*");
            frappe.msgprint(`✅ Copied ${frappe.utils.escape_html(dt)}` + (deps.length ? `, plus ${deps.length} linked record(s) it needs.` : '.'));
        },

        isTableField: function(df) { return df.fieldtype === 'Table' || df.fieldtype === 'Table MultiSelect'; },

        settingsRowKey: function(r) {
            const META = new Set(['name', 'parent', 'parentfield', 'parenttype', 'creation', 'modified', 'modified_by', 'owner', 'idx', 'docstatus', 'doctype']);
            return JSON.stringify(Object.keys(r).filter(k => !META.has(k) && !k.startsWith('_')).sort().map(k => [k, r[k] ?? '']));
        },

        settingsValue: function(df, doc) {
            const v = doc[df.fieldname];
            if (this.isTableField(df)) return JSON.stringify((v || []).map(r => this.settingsRowKey(r)));
            if (df.fieldtype === 'Check' || frappe.model.numeric_fieldtypes.includes(df.fieldtype)) return String(Number(v || 0));
            return String(v ?? '');
        },

        settingsText: function(df, doc) {
            const v = doc[df.fieldname];
            if (df.fieldtype === 'Check') return cint(v) ? 'Yes' : 'No';
            return String(v ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        },

        settingsDisplay: function(df, doc) {
            if (df.fieldtype === 'Check') return cint(doc[df.fieldname]) ? '✓ Yes' : '✗ No';
            const s = this.settingsText(df, doc);
            if (s === '') return '<span class="text-muted">empty</span>';
            const esc = frappe.utils.escape_html;
            return s.length > 80 ? `<span title="${esc(s)}">${esc(s.slice(0, 80))}…</span>` : esc(s);
        },

        // Rows only on one side, matched on content so a reorder or untouched row isn't shown as a change.
        tableDiff: function(df, local, copied) {
            const left = new Map();
            (local[df.fieldname] || []).forEach(r => { const k = this.settingsRowKey(r); left.set(k, [...(left.get(k) || []), r]); });
            const added = [], same = [];
            (copied[df.fieldname] || []).forEach(r => {
                const k = this.settingsRowKey(r), match = left.get(k);
                if (match && match.length) { match.shift(); same.push(r); } else added.push(r);
            });
            const removed = [...left.values()].flat();
            const childMeta = frappe.get_meta(df.options);
            const DATA = f => f.fieldname && !['Section Break', 'Column Break', 'Tab Break', 'HTML', 'Button', 'Heading', 'Table', 'Table MultiSelect'].includes(f.fieldtype);
            let cols = (childMeta ? childMeta.fields : []).filter(f => DATA(f) && f.in_list_view);
            if (!cols.length && childMeta) cols = childMeta.fields.filter(DATA).slice(0, 4);
            cols = cols.slice(0, 5);
            const esc = frappe.utils.escape_html;
            const cell = (f, r) => { const t = this.settingsText(f, r); return t ? esc(t.length > 40 ? t.slice(0, 40) + '…' : t) : '<span class="text-muted">–</span>'; };
            const line = (r, mark, bg) => `<tr style="background:${bg}"><td style="width:20px;font-weight:700">${mark}</td>${cols.map(f => `<td>${cell(f, r)}</td>`).join('')}</tr>`;
            const html = `<table class="table table-sm fp-set-child" style="margin:4px 0 0;font-size:11px"><thead><tr><th></th>${cols.map(f => `<th>${esc(__(f.label || f.fieldname))}</th>`).join('')}</tr></thead><tbody>`
                + added.map(r => line(r, '+', 'var(--green-highlight-color, #e4f5e9)')).join('')
                + removed.map(r => line(r, '−', 'var(--red-highlight-color, #fde8e8)')).join('')
                + `</tbody></table>` + (same.length ? `<div class="text-muted small">${same.length} row(s) the same on both sites.</div>` : '');
            const text = [...added, ...removed].map(r => cols.map(f => this.settingsText(f, r)).join(' ')).join(' ');
            return { added: added.length, removed: removed.length, html, text };
        },

        pasteSettings: async function(docs, deps) {
            const frm = cur_frm, dt = frm.doctype;
            if (docs.length !== 1 || docs[0].doctype !== dt) { frappe.msgprint(`⚠️ Mismatch! Clipboard: ${frappe.utils.escape_html(docs[0].doctype)}`); return; }
            if (frm.is_dirty()) { frappe.msgprint('Save or discard your changes here first.'); return; }
            await this.loadPartyNaming();
            const localCompany = frappe.defaults.get_user_default("Company") || frappe.defaults.get_default("company");
            const copied = this.withLocalCompany(docs[0], localCompany);
            const local = await frappe.db.get_doc(dt, dt);
            const SKIP = new Set(['Section Break', 'Column Break', 'Tab Break', 'HTML', 'Button', 'Heading', 'Password', 'Attach', 'Attach Image', 'Image', 'Fold']);
            const changes = frm.meta.fields.filter(df => df.fieldname && !SKIP.has(df.fieldtype) && !df.read_only && !df.is_virtual
                && df.fieldname in copied && this.settingsValue(df, copied) !== this.settingsValue(df, local));
            if (!changes.length) { frappe.msgprint(`✅ ${frappe.utils.escape_html(dt)} here already matches the copy.`); return; }

            const picked = await this.askSettingsChanges(dt, changes, copied, local);
            if (!picked) return;
            const partial = { doctype: dt, name: dt };
            picked.forEach(df => { partial[df.fieldname] = copied[df.fieldname]; });
            const ready = await this.resolveMissingLinks(dt, [{ copy: partial, isNew: false, keep: true }], deps, localCompany);
            if (!ready) { frappe.show_alert('Paste cancelled, nothing was written.'); return; }
            let created = 0;
            const renames = new Map();
            for (const item of ready.filter(i => i.dep)) {
                this.followRenames(item.copy, renames);
                const newDoc = this.cleanDoc(item.copy, localCompany);
                newDoc.name = item.copy.name;
                const name = await this.insertWithRetry(newDoc);
                if (name) { created++; this.noteRename(renames, item, name === true ? null : name); }
            }
            const main = ready.find(i => !i.dep);
            if (main) this.followRenames(main.copy, renames);
            const saved = main && await this.saveSettings(main.copy, picked.map(df => df.fieldname));
            const parts = [];
            if (saved === true) parts.push(`Applied ${picked.length} setting(s)`);
            if (created) parts.push(`Created ${created} linked record(s)`);
            if (saved === 'form') { frappe.show_alert(`📦 Copied values are filled in. Fix what's needed and save.` + (created ? ` Created ${created} linked record(s).` : '')); return; }
            frappe.msgprint(parts.length ? `✅ ${parts.join(', ')}.` : 'Nothing was applied.');
            if (saved === true) frm.reload_doc();
        },

        askSettingsChanges: function(dt, changes, copied, local) {
            const esc = frappe.utils.escape_html;
            const groupOf = new Map();
            let tab = '', section = '';
            cur_frm.meta.fields.forEach(df => {
                if (df.fieldtype === 'Tab Break') { tab = __(df.label || ''); section = ''; }
                else if (df.fieldtype === 'Section Break') section = __(df.label || '');
                else groupOf.set(df.fieldname, [tab, section].filter(Boolean).join(' › ') || __('General'));
            });
            let body = '', lastGroup = null, g = -1;
            changes.forEach((df, i) => {
                const group = groupOf.get(df.fieldname) || __('General');
                if (group !== lastGroup) {
                    g++; lastGroup = group;
                    body += `<tr class="fp-set-group" data-g="${g}"><td><input type="checkbox" class="fp-set-gpick" data-g="${g}" checked></td><td colspan="3">${esc(group)}</td></tr>`;
                }
                const label = __(df.label || df.fieldname);
                let here = this.settingsDisplay(df, local), there = this.settingsDisplay(df, copied), extra = '', search = `${label} ${df.fieldname} ${this.settingsText(df, local)} ${this.settingsText(df, copied)}`;
                if (this.isTableField(df)) {
                    const t = this.tableDiff(df, local, copied);
                    here = `${(local[df.fieldname] || []).length} row(s)`;
                    there = `${(copied[df.fieldname] || []).length} row(s) <span class="fp-set-badge" style="color:var(--green-600,#2f9d58)">+${t.added}</span> <span class="fp-set-badge" style="color:var(--red-600,#e24c4c)">−${t.removed}</span> <a class="fp-set-toggle" data-i="${i}" style="margin-left:6px;cursor:pointer">Show rows ▾</a>`;
                    extra = `<tr class="fp-set-detail" data-g="${g}" data-for="${i}" style="display:none"><td></td><td colspan="3">${t.html}<div class="text-muted small">The whole table is replaced with the copied rows.</div></td></tr>`;
                    search += ' ' + t.text;
                }
                body += `<tr class="fp-set-row" data-g="${g}" data-i="${i}" data-search="${esc(search.toLowerCase())}"><td><input type="checkbox" class="fp-set-pick" data-i="${i}" data-g="${g}" checked></td>`
                    + `<td><div>${esc(label)}</div><div class="text-muted" style="font-size:10px">${esc(df.fieldname)}</div></td><td>${here}</td><td>${there}</td></tr>` + extra;
            });
            const css = `<style>
                .fp-set-wrap{max-height:60vh;overflow:auto;border:1px solid var(--border-color);border-radius:6px}
                .fp-set-table{width:100%;margin:0;font-size:12px;table-layout:fixed}
                .fp-set-table>thead th{position:sticky;top:0;z-index:1;background:var(--fg-color,#fff);border-bottom:1px solid var(--border-color);padding:8px}
                .fp-set-table>tbody>tr>td{padding:6px 8px;border-top:1px solid var(--border-color);vertical-align:top;word-break:break-word}
                .fp-set-group td{background:var(--subtle-fg,#f4f5f6);font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.03em;color:var(--text-muted)}
                .fp-set-row.fp-off td:not(:first-child){opacity:.45}
                .fp-set-child td,.fp-set-child th{padding:3px 6px !important;border-top:1px solid var(--border-color)}
            </style>`;
            return new Promise(resolve => {
                const d = new frappe.ui.Dialog({
                    title: `📦 Paste ${dt}`,
                    size: 'extra-large',
                    fields: [{ fieldtype: 'HTML', options: `${css}
                        <div style="display:flex;gap:12px;align-items:center;margin-bottom:10px">
                            <input type="search" class="form-control input-sm fp-set-search" placeholder="Filter settings or values…" style="max-width:320px">
                            <span class="text-muted small fp-set-count"></span>
                        </div>
                        <div class="fp-set-wrap"><table class="fp-set-table"><colgroup><col style="width:36px"><col style="width:34%"><col><col></colgroup>
                        <thead><tr><th><input type="checkbox" class="fp-set-all" checked></th><th>Setting</th><th>This site</th><th>Copied</th></tr></thead><tbody>${body}</tbody></table></div>
                        <p class="text-muted small" style="margin-top:8px">Unticked settings stay as they are on this site.</p>` }],
                    primary_action_label: 'Apply',
                    primary_action: () => {
                        const picked = [...d.$wrapper.find('.fp-set-pick:checked')].map(c => changes[c.dataset.i]);
                        if (!picked.length) { frappe.msgprint('Tick at least one setting to apply.'); return; }
                        resolve(picked);
                        d.hide();
                    }
                });
                d.onhide = () => resolve(null);
                const $w = d.$wrapper;
                const sync = () => {
                    const all = $w.find('.fp-set-pick'), on = all.filter(':checked');
                    all.each((_, c) => $(c).closest('tr').toggleClass('fp-off', !c.checked));
                    $w.find('.fp-set-gpick').each((_, gc) => {
                        const mine = all.filter(`[data-g="${gc.dataset.g}"]`), n = mine.filter(':checked').length;
                        gc.checked = n === mine.length; gc.indeterminate = n > 0 && n < mine.length;
                    });
                    const allBox = $w.find('.fp-set-all')[0];
                    allBox.checked = on.length === all.length; allBox.indeterminate = on.length > 0 && on.length < all.length;
                    $w.find('.fp-set-count').text(`${on.length} of ${all.length} selected`);
                    d.get_primary_btn().text(on.length ? `Apply ${on.length}` : 'Apply');
                };
                const visible = () => $w.find('.fp-set-row:visible .fp-set-pick');
                $w.on('change', '.fp-set-pick', sync);
                $w.on('change', '.fp-set-gpick', e => { $w.find(`.fp-set-row[data-g="${e.target.dataset.g}"]:visible .fp-set-pick`).prop('checked', e.target.checked); sync(); });
                $w.find('.fp-set-all').on('change', e => { visible().prop('checked', e.target.checked); sync(); });
                $w.on('click', '.fp-set-toggle', e => {
                    const detail = $w.find(`.fp-set-detail[data-for="${e.target.dataset.i}"]`).toggle();
                    e.target.textContent = detail.is(':visible') ? 'Hide rows ▴' : 'Show rows ▾';
                });
                $w.find('.fp-set-search').on('input', e => {
                    const q = e.target.value.trim().toLowerCase();
                    $w.find('.fp-set-row').each((_, r) => {
                        const show = !q || r.dataset.search.includes(q);
                        $(r).toggle(show);
                        if (!show) $w.find(`.fp-set-detail[data-for="${r.dataset.i}"]`).hide();
                    });
                    $w.find('.fp-set-group').each((_, gr) => $(gr).toggle($w.find(`.fp-set-row[data-g="${gr.dataset.g}"]:visible`).length > 0));
                });
                d.show();
                sync();
            });
        },

        saveSettings: async function(partial, fieldnames) {
            const dt = partial.doctype;
            try {
                const doc = await frappe.db.get_doc(dt, dt);
                fieldnames.forEach(f => {
                    doc[f] = partial[f];
                    // New child rows so Frappe replaces the table instead of matching old row names.
                    if (Array.isArray(doc[f])) doc[f] = doc[f].map(r => {
                        const row = { ...r, __islocal: 1 };
                        ['name', 'parent', 'creation', 'modified', 'modified_by', 'owner'].forEach(k => delete row[k]);
                        return row;
                    });
                });
                await this.serverCall('frappe.client.save', { doc }, true);
                return true;
            } catch (e) {
                return await this.showFailure(e, 'Save Failed', () => this.saveSettings(partial, fieldnames), () => this.fillSettingsForm(partial, fieldnames));
            }
        },

        // Puts the copied values into the open settings form, unsaved, so the user can fix what the site rejects.
        fillSettingsForm: async function(partial, fieldnames) {
            const frm = cur_frm;
            const META = new Set(['name', 'parent', 'parentfield', 'parenttype', 'creation', 'modified', 'modified_by', 'owner', 'idx', 'docstatus', 'doctype']);
            for (const f of fieldnames) {
                if (!Array.isArray(partial[f])) { await frm.set_value(f, partial[f]); continue; }
                frm.clear_table(f);
                partial[f].forEach(r => { const child = frm.add_child(f); Object.keys(r).forEach(k => { if (!META.has(k) && !k.startsWith('_')) child[k] = r[k]; }); });
            }
            frm.refresh_fields();
            frm.dirty();
            return 'form';
        },

        teleportCopy: async function() {
            if (!window.cur_list) return;
            const checked = window.cur_list.get_checked_items();
            if (checked.length === 0) { frappe.msgprint("Please select rows to copy."); return; }
            const dt = window.cur_list.doctype;
            const prog = this.progress({ title: '📦 Teleport Copy', total: checked.length, word: 'copied' });
            const fullDocs = [];
            for (const item of checked) {
                prog.working(`Copying ${item.name}`);
                try { fullDocs.push(await frappe.db.get_doc(dt, item.name)); prog.ok(); }
                catch (e) { prog.fail(`${__(dt)}: ${item.name}`, this.errorText(e)); }
            }
            if (!fullDocs.length) { prog.finish('Nothing copied'); return; }
            prog.working('Collecting the linked records they need…');
            const deps = await this.collectDependencies(fullDocs, n => prog.working(`Collecting the linked records they need… ${n} found`));
            window.postMessage({ type: "FRAPPE_PILOT_SAVE_DOCS", payload: { docs: fullDocs, deps } }, "*");
            prog.finish(`Copied ${fullDocs.length} record(s)` + (deps.length ? `, plus ${deps.length} linked record(s) they need` : '') + '. Open the other site and paste');
        },

        // Fetches the masters the copied records link to, up to three levels deep, so Paste can create the ones the target site lacks.
        collectDependencies: async function(docs, onFound) {
            await this.loadPartyNaming();
            const seen = new Set(docs.map(d => `${d.doctype}::${String(d.name).toLowerCase()}`));
            const deps = [];
            let frontier = docs;
            for (let depth = 0; depth < 3 && frontier.length && deps.length < 200; depth++) {
                const next = [];
                for (const doc of frontier) {
                    if (!(await this.loadMeta(doc.doctype))) continue;
                    const links = [];
                    this.eachLink(doc, doc.doctype, (df, value, target) => links.push({ value, target }));
                    for (const { value, target } of links) {
                        const key = `${target}::${String(value).toLowerCase()}`;
                        if (seen.has(key) || deps.length >= 200) continue;
                        seen.add(key);
                        if (!(await this.isBundleable(target))) continue;
                        try {
                            const dep = await frappe.db.get_doc(target, value);
                            // A user comes across as a bare login: no roles, no password, no welcome email.
                            if (target === 'User') { deps.push(this.bareUser(dep)); continue; }
                            deps.push(dep); next.push(dep);
                        } catch (e) {}
                        if (onFound) onFound(deps.length);
                    }
                }
                frontier = next;
            }
            return deps;
        },

        // Masters the paste can offer to create. Ones named by series or code get a new name here and the links follow it.
        isBundleable: async function(doctype) {
            this._bundleable = this._bundleable || {};
            if (doctype in this._bundleable) return this._bundleable[doctype];
            const NEVER = new Set(['Role', 'Role Profile', 'Company', 'Account', 'Cost Center', 'Warehouse', 'Fiscal Year', 'DocType', 'Module Def', 'Workspace']);
            let ok = false;
            if (!NEVER.has(doctype) && await this.loadMeta(doctype)) {
                const meta = frappe.get_meta(doctype);
                ok = !meta.istable && !meta.issingle && !meta.is_submittable;
            }
            return (this._bundleable[doctype] = ok);
        },

        bareUser: function(user) {
            const out = { doctype: 'User', name: user.name, send_welcome_email: 0 };
            ['email', 'first_name', 'middle_name', 'last_name', 'enabled', 'user_type', 'mobile_no', 'language', 'time_zone'].forEach(f => { if (user[f] !== undefined && user[f] !== null) out[f] = user[f]; });
            return out;
        },

        loadMeta: async function(doctype) {
            if (locals.DocType && locals.DocType[doctype]) return true;
            try {
                const r = await new Promise((resolve, reject) => frappe.call({ method: 'frappe.desk.form.load.getdoctype', type: 'GET', args: { doctype, with_parent: 1 }, silent: 1, callback: resolve, error: reject }));
                // v16 takes the meta object, v15 the doctype name (and throws on an object before touching anything).
                try { frappe.model.init_doctype(r.docs[0]); } catch (e) { frappe.model.init_doctype(doctype); }
                return true;
            } catch (e) { return false; }
        },

        // Copy of a record with every Company link, child rows included, pointed at this site's default company.
        withLocalCompany: function(doc, localCompany) {
            const copy = JSON.parse(JSON.stringify(doc));
            if (localCompany && frappe.get_meta(copy.doctype)) this.eachLink(copy, copy.doctype, (df, value, target, row) => { if (target === 'Company') row[df.fieldname] = localCompany; });
            return copy;
        },

        // Any field definition (a record with fieldtype + options, like Custom Field or DocField):
        // for a Link or Table its Options names a DocType, even though Options is plain text.
        optionsDocType: function(rowType, df, row) {
            if (df.fieldname !== 'options' || !row.options || !['Link', 'Table', 'Table MultiSelect'].includes(row.fieldtype)) return null;
            const meta = frappe.get_meta(rowType);
            return meta && meta.fields.some(f => f.fieldname === 'fieldtype') ? String(row.options).trim() : null;
        },

        // Calls fn for every filled Link / Dynamic Link in a record and its child rows.
        eachLink: function(doc, doctype, fn) {
            const STRIPPED = new Set(['workflow_state', 'amended_from', 'old_parent']);
            const walk = (row, rowType, table, tableLabel) => frappe.get_meta(rowType).fields.forEach(df => {
                if (df.fieldtype === 'Table' || df.fieldtype === 'Table MultiSelect') { (row[df.fieldname] || []).forEach(child => walk(child, df.options, row[df.fieldname], df.label || df.fieldname)); return; }
                const docRef = this.optionsDocType(rowType, df, row);
                if (docRef) { fn({ ...df, reqd: 1 }, docRef, 'DocType', row, table, tableLabel); return; }
                if (df.fieldtype !== 'Link' && df.fieldtype !== 'Dynamic Link') return;
                const value = row[df.fieldname];
                const target = df.fieldtype === 'Link' ? df.options : row[df.options];
                if (!value || !target || df.is_virtual || (row === doc && STRIPPED.has(df.fieldname))) return;
                // The server fetches these again from their source link on save.
                if (df.fetch_from && !df.fetch_if_empty && row[df.fetch_from.split('.')[0]]) return;
                fn(df, value, target, row, table, tableLabel);
            });
            walk(doc, doctype);
        },

        teleportPaste: function() {
            if (!window.cur_list && !this.onSettingsForm()) return;
            window.postMessage({ type: "FRAPPE_PILOT_GET_DOCS" }, "*");
        },

        handlePasteData: async function(payload) {
            if (Date.now() - (window.__fpLastPaste || 0) < 2000) return;
            window.__fpLastPaste = Date.now();
            const docs = Array.isArray(payload) ? payload : ((payload && payload.docs) || []);
            const deps = (payload && payload.deps) || [];
            if (!docs || !docs.length) { frappe.msgprint("Clipboard empty."); return; }
            if (this.onSettingsForm()) return this.pasteSettings(docs, deps);
            const doctype = window.cur_list.doctype;
            if (doctype !== docs[0].doctype) { frappe.msgprint(`⚠️ Mismatch! Clipboard: ${docs[0].doctype}`); return; }

            await this.loadPartyNaming();
            await this.loadMeta(doctype);
            const defaultCompany = frappe.defaults.get_user_default("Company") || frappe.defaults.get_default("company");
            const localized = docs.map(doc => this.withLocalCompany(doc, defaultCompany));
            const picked = await this.askPasteChanges(doctype, localized, deps);
            if (!picked) return;
            const work = picked.docs;
            // A company the user picked wins over this site's default.
            const localCompany = picked.company ? null : defaultCompany;

            const { names: localNames, labels } = await this.matchExisting(doctype, work, localCompany || work[0].company);
            const existing = work.filter(d => localNames.has(d)).map(d => labels.get(d));
            const onExisting = existing.length ? await this.askExisting(existing) : 'Skip';
            if (!onExisting) return;

            const result = { skipped: 0 };
            const queue = [];
            for (const copy of work) {
                if (localNames.has(copy) && onExisting === 'Skip') { result.skipped++; continue; }
                queue.push({ copy, isNew: !localNames.has(copy), updates: localNames.has(copy) && onExisting === 'Update existing' ? localNames.get(copy) : null });
            }
            const ready = await this.resolveMissingLinks(doctype, queue, deps, defaultCompany, picked.useDeps, false);
            if (!ready) { frappe.show_alert('Paste cancelled, nothing was written.'); return; }
            const labelOf = item => {
                const m = frappe.get_meta(item.copy.doctype);
                const title = m && m.title_field && item.copy[m.title_field];
                return `${__(item.copy.doctype)}: ${title || item.copy.name}`;
            };
            const counts = { inserted: 0, updated: 0, created: 0 };
            const failed = new Set();
            const renames = new Map();
            const notes = [];
            if (result.skipped) notes.push(`Skipped ${result.skipped} existing`);
            const readyMain = ready.filter(i => !i.dep).length;
            if (queue.length > readyMain) notes.push(`Skipped ${queue.length - readyMain} with missing links`);
            const summary = () => {
                const parts = [];
                if (counts.inserted) parts.push(`Inserted ${counts.inserted}`);
                if (counts.updated) parts.push(`Updated ${counts.updated}`);
                if (counts.created) parts.push(`Created ${counts.created} linked record(s)`);
                if (failed.size) parts.push(`${failed.size} failed`);
                return [...parts, ...notes].join(', ') || 'Nothing pasted';
            };
            const prog = this.progress({ title: '📦 Teleport Paste', total: ready.length, onClose: () => window.cur_list && window.cur_list.refresh() });
            const run = async items => {
                for (const item of items) {
                    const label = labelOf(item);
                    const blocked = [...item.deps].find(dep => failed.has(dep));
                    if (blocked) { failed.add(item); prog.fail(label, `Needs ${labelOf(blocked)}, which failed.`); continue; }
                    this.followRenames(item.copy, renames);
                    prog.working(`Pasting ${label}`);
                    try {
                        const company = item.dep ? defaultCompany : localCompany;
                        if (item.updates) { await this.updateDoc({ ...item.copy, name: item.updates }, company); counts.updated++; }
                        else {
                            const newDoc = this.cleanDoc(item.copy, company);
                            // Frappe only honours a given name for Prompt naming, so keeping it is harmless otherwise.
                            if (item.isNew) newDoc.name = item.copy.name;
                            const saved = await this.serverCall('frappe.client.insert', { doc: newDoc }, true);
                            this.noteRename(renames, item, saved && saved.name);
                            counts[item.dep ? 'created' : 'inserted']++;
                        }
                        failed.delete(item);
                        prog.ok();
                    } catch (e) {
                        failed.add(item);
                        const openForm = item.updates ? null : async () => {
                            const name = await this.openInForm(this.cleanDoc(item.copy, item.dep ? defaultCompany : localCompany));
                            if (!name) return false;
                            this.noteRename(renames, item, name);
                            failed.delete(item);
                            counts[item.dep ? 'created' : 'inserted']++;
                            return true;
                        };
                        prog.fail(label, this.errorText(e), openForm);
                    }
                }
                prog.finish(summary(), failed.size ? () => { const again = ready.filter(i => failed.has(i)); prog.restart(again.length); return run(again); } : null);
            };
            await run(ready);
        },

        // A linked record named by series or code gets its own name here; later records must link to that name.
        // Up to 3 records on this site that look like the missing one: same tax ID / email, or a close name.
        possibleMatches: async function(target, value, src, fetched = {}) {
            if (!(await this.loadMeta(target))) return [];
            const meta = frappe.get_meta(target);
            const own = new Map(meta.fields.map(f => [f.fieldname, f]));
            const titleField = meta.title_field && own.has(meta.title_field) ? meta.title_field : null;
            // Series names (HR-EMP-00064) say nothing about the record, so only names that are the title count.
            const nameIsTitle = !titleField || this.hasStableName(meta);
            const fetchedTitle = Object.keys(fetched).filter(k => own.has(k) && ['Data', 'Small Text'].includes(own.get(k).fieldtype)).map(k => fetched[k]).find(v => typeof v === 'string' && /[a-z]/i.test(v));
            const title = (titleField && src[titleField]) || fetchedTitle || (nameIsTitle ? value : null);
            const ID_FIELDS = ['tax_id', 'gstin', 'pan', 'email_id', 'email', 'company_email', 'personal_email', 'prefered_email', 'mobile_no', 'cell_number'];
            const ids = ID_FIELDS.filter(f => own.has(f) && src[f] && String(src[f]).trim().length >= 4);
            const fields = ['name', ...(titleField ? [titleField] : []), ...ids];
            const seen = new Map();
            const add = (rows, reason) => (rows || []).forEach(r => { if (String(r.name) !== value && !(seen.has(r.name) && seen.get(r.name).reason)) seen.set(r.name, { r, reason }); });
            try {
                for (const f of ids) add(await frappe.db.get_list(target, { filters: { [f]: src[f] }, fields, limit: 5 }), `same ${__(own.get(f).label || f)}`);
                const tokens = title ? this.normName(title).split(' ').filter(t => t.length >= 3).sort((a, b) => b.length - a.length).slice(0, 2) : [];
                for (const tok of tokens) {
                    const or = [...(nameIsTitle ? [['name', 'like', `%${tok}%`]] : []), ...(titleField ? [[titleField, 'like', `%${tok}%`]] : [])];
                    add(await frappe.db.get_list(target, { or_filters: or, fields, limit: 30 }), null);
                }
            } catch (e) { return []; }
            const out = [];
            seen.forEach(({ r, reason }) => {
                const label = (titleField && r[titleField]) || r.name;
                if (reason) { out.push({ name: r.name, label, reason, score: 2 }); return; }
                const score = Math.max(title ? this.nameScore(title, label) : 0, nameIsTitle ? this.nameScore(value, r.name) : 0);
                if (score >= 0.8) out.push({ name: r.name, label, reason: score < 1 ? `${Math.round(score * 100)}% name match` : String(label).trim().toLowerCase() === String(title || value).trim().toLowerCase() ? 'same name' : 'same name, written differently', score });
            });
            return out.sort((a, b) => b.score - a.score).slice(0, 3);
        },

        // Lowercase, no punctuation, no company suffix, no " - ABBR" company tail: "ABC Trading Ltd." → "abc trading".
        normName: function(s) {
            const STOP = new Set(['ltd', 'limited', 'pvt', 'private', 'llp', 'llc', 'inc', 'co', 'company', 'corp', 'corporation', 'plc', 'the', 'mr', 'mrs', 'ms', 'dr']);
            return String(s || '').replace(/\s+-\s+[A-Z0-9]{1,8}$/, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9\u0080-\uffff]+/g, ' ')
                .split(' ').filter(w => w && !STOP.has(w)).join(' ');
        },

        nameScore: function(a, b) {
            const x = this.normName(a), y = this.normName(b);
            if (!x || !y) return 0;
            if (x === y) return 1;
            const ratio = (p, q) => {
                const d = Array.from({ length: q.length + 1 }, (_, j) => j);
                for (let i = 1; i <= p.length; i++) {
                    let prev = d[0]; d[0] = i;
                    for (let j = 1; j <= q.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (p[i - 1] === q[j - 1] ? 0 : 1)); prev = t; }
                }
                return 1 - d[q.length] / Math.max(p.length, q.length);
            };
            const sorted = v => v.split(' ').sort().join(' ');
            return Math.max(ratio(x, y), ratio(sorted(x), sorted(y)));
        },

        // A child row is built around a link when it is mandatory or other columns fetch from it (Employee → Employee Name).
        isRowKey: function(childType, df) {
            if (df.reqd) return true;
            const meta = childType && frappe.get_meta(childType);
            return !!(meta && meta.fields.some(f => f.fetch_from && f.fetch_from.split('.')[0] === df.fieldname));
        },

        noteRename: function(renames, item, name) {
            if (name && String(name) !== String(item.copy.name)) renames.set(`${item.copy.doctype}::${String(item.copy.name).toLowerCase()}`, name);
        },

        followRenames: function(doc, renames) {
            if (!renames.size) return;
            this.eachLink(doc, doc.doctype, (df, value, target, row) => {
                const name = renames.get(`${target}::${String(value).toLowerCase()}`);
                if (name) row[df.fieldname] = name;
            });
        },

        errorText: function(e) {
            let msg = (e && e.message) || '';
            try { if (e._server_messages) msg = JSON.parse(JSON.parse(e._server_messages)[0]).message; } catch (err) {}
            // Some apps raise without a msgprint, so the reason is only in the exception line.
            if (!msg && e && e.exception) msg = frappe.utils.escape_html(String(e.exception).replace(/^[\w.]+:\s*/, ''));
            return msg || (e && e.exc_type) || 'Frappe rejected this record.';
        },

        // A progress window: bar, done and failed counts, and each failure with its reason.
        progress: function({ title, total, onClose, word = 'pasted' }) {
            const esc = frappe.utils.escape_html;
            let ok = 0, bad = 0, all = total, finished = false;
            const d = new frappe.ui.Dialog({
                title,
                fields: [{ fieldtype: 'HTML', fieldname: 'body', options: `<style>
                    .fp-prog-bar{display:flex;height:10px;border-radius:5px;overflow:hidden;background:var(--gray-200,#eee);margin:8px 0 6px}
                    .fp-prog-bar div{height:100%;transition:width .2s}
                    .fp-prog-ok{background:var(--green-500,#30a66d)}
                    .fp-prog-bad{background:var(--red-500,#e24c4c)}
                    .fp-prog-fails{max-height:40vh;overflow:auto;margin-top:10px}
                    .fp-prog-fail{display:flex;gap:10px;align-items:flex-start;justify-content:space-between;padding:8px 0;border-top:1px solid var(--border-color)}
                    .fp-prog-fail .small{color:var(--red-600,#c0392b);white-space:normal;word-break:break-word}
                </style>
                <div class="fp-prog-label text-muted small">Starting…</div>
                <div class="fp-prog-bar"><div class="fp-prog-ok" style="width:0"></div><div class="fp-prog-bad" style="width:0"></div></div>
                <div class="fp-prog-count small"></div>
                <div class="fp-prog-fails"></div>` }],
                primary_action_label: 'Close',
                primary_action: () => d.hide()
            });
            const $w = d.fields_dict.body.$wrapper;
            const paint = () => {
                $w.find('.fp-prog-ok').css('width', `${all ? ok / all * 100 : 100}%`);
                $w.find('.fp-prog-bad').css('width', `${all ? bad / all * 100 : 0}%`);
                $w.find('.fp-prog-count').html(`<b>${ok + bad}</b> of ${all} done · <span style="color:var(--green-600,#2f9d58)">${ok} ${word}</span>` + (bad ? ` · <span style="color:var(--red-600,#c0392b)">${bad} failed</span>` : ''));
            };
            const busy = on => {
                d.get_primary_btn().prop('disabled', on);
                d.$wrapper.find('.fp-prog-retry').prop('disabled', on);
            };
            let closed = false, reopening = false;
            d.onhide = () => { if (reopening) return; closed = true; if (finished && onClose) onClose(); };
            d.show();
            busy(true);
            paint();
            return {
                working: text => { $w.find('.fp-prog-label').text(text); },
                ok: () => { ok++; paint(); },
                fail: (label, reason, openForm) => {
                    bad++; paint();
                    const $row = $(`<div class="fp-prog-fail"><div><b>${esc(label)}</b><div class="small">${reason}</div></div></div>`).appendTo($w.find('.fp-prog-fails'));
                    if (!openForm) return;
                    $(`<button class="btn btn-xs btn-default" style="flex:none">Open in form</button>`).appendTo($row).on('click', async () => {
                        reopening = true; d.hide();
                        const saved = await openForm();
                        if (saved) {
                            $row.remove(); bad--; ok++; paint();
                            if (finished && !bad) { $w.find('.fp-prog-label').text('All done.'); d.$wrapper.find('.fp-prog-retry').remove(); }
                        }
                        d.show();
                        reopening = false;
                    });
                },
                // Runs the failed ones again; their old failure rows go away.
                restart: count => { finished = false; bad -= count; all = ok + bad + count; $w.find('.fp-prog-fails').empty(); d.$wrapper.find('.fp-prog-retry').remove(); busy(true); paint(); },
                finish: (text, retry) => {
                    finished = true;
                    $w.find('.fp-prog-label').text(bad ? `Finished with ${bad} failure(s).` + (retry ? ' Fix the reason and retry, or open a record in the form.' : '') : 'All done.');
                    $w.find('.fp-prog-count').append(`<div class="text-muted" style="margin-top:4px">${esc(text)}.</div>`);
                    busy(false);
                    if (retry) $(`<button class="btn btn-sm btn-default fp-prog-retry" style="margin-right:8px">Retry failed</button>`).insertBefore(d.get_primary_btn()).on('click', retry);
                    if (closed) frappe.show_alert(`📦 ${text}`);
                }
            };
        },

        askExisting: function(existing) {
            const esc = frappe.utils.escape_html;
            const preview = existing.slice(0, 5).map(n => esc(n)).join(', ') + (existing.length > 5 ? ', …' : '');
            return new Promise(resolve => {
                const d = new frappe.ui.Dialog({
                    title: '📦 Teleport Paste',
                    fields: [
                        { fieldtype: 'HTML', options: `<p style="color:var(--orange-600)">⚠️ ${existing.length} already exist here: ${preview}</p>` },
                        { label: 'For records that already exist', fieldname: 'on_existing', fieldtype: 'Select', options: ['Skip', 'Update existing', 'Insert as new copy'], default: 'Skip',
                          description: 'Update overwrites the existing record with the copied values (child tables are replaced).' }
                    ],
                    primary_action_label: 'Paste',
                    primary_action: values => { resolve(values.on_existing || 'Skip'); d.hide(); }
                });
                d.onhide = () => resolve(null);
                d.show();
            });
        },

        // Fields a paste can overwrite: the record's own, then each child table's columns.
        changeableFields: function(doctype) {
            const SKIP = new Set(['Table', 'Table MultiSelect', 'HTML', 'Button', 'Section Break', 'Column Break', 'Tab Break', 'Fold', 'Heading', 'Image', 'Attach', 'Attach Image', 'Signature', 'Geolocation', 'Password', 'Barcode']);
            const usable = df => df.fieldname && !SKIP.has(df.fieldtype) && !df.read_only && !df.is_virtual && !['naming_series', 'amended_from', 'workflow_state'].includes(df.fieldname);
            const label = df => __(df.label || df.fieldname);
            const list = [];
            const meta = frappe.get_meta(doctype);
            meta.fields.filter(usable).forEach(df => list.push({ key: df.fieldname, df, label: label(df) }));
            meta.fields.filter(df => df.fieldtype === 'Table').forEach(t => {
                const child = frappe.get_meta(t.options);
                if (child) child.fields.filter(usable).forEach(df => list.push({ key: `${t.fieldname}.${df.fieldname}`, table: t.fieldname, childType: t.options, df, label: `${label(t)} › ${label(df)}` }));
            });
            return list;
        },

        changeTargets: function(doc, f) {
            return f.table ? (doc[f.table] || []) : [doc];
        },

        sameValue: function(a, b) {
            const blank = v => v === null || v === undefined || v === '';
            return blank(a) ? blank(b) : String(a) === String(b);
        },

        applyChanges: function(doctype, docs, changes) {
            const autoname = String(frappe.get_meta(doctype).autoname || '');
            return docs.map(doc => {
                const copy = JSON.parse(JSON.stringify(doc));
                changes.forEach(c => this.changeTargets(copy, c).forEach(row => {
                    if (c.onlyWhen && !this.sameValue(row[c.fieldname], c.when)) return;
                    row[c.fieldname] = c.value;
                    // The record is named after this field, so match and insert under the new name.
                    if (!c.table && autoname === `field:${c.fieldname}`) copy.name = c.value;
                }));
                return copy;
            });
        },

        // Editor settings for a field: the field's own type, minus everything that would hide or lock it.
        editorDf: function(df) {
            const out = { ...df, fieldname: 'value', label: '', reqd: 0, read_only: 0, hidden: 0, depends_on: '', mandatory_depends_on: '', read_only_depends_on: '', fetch_from: '', default: '', description: '' };
            if (out.fieldtype === 'Dynamic Link') { out.fieldtype = 'Data'; out.options = ''; }
            if (out.fieldtype === 'Link') out.only_select = 1;
            if (['Small Text', 'Text', 'Long Text', 'Text Editor', 'Code', 'HTML Editor', 'Markdown Editor', 'JSON'].includes(out.fieldtype)) out.fieldtype = 'Data';
            return out;
        },

        // Link controls validate on set_value and could wipe a value this site doesn't have yet.
        setEditor: function(ctl, df, value) {
            if (df.fieldtype === 'Link' || df.fieldtype === 'Dynamic Link') ctl.set_input(value || ''); else ctl.set_value(value ?? '');
        },
        readEditor: function(ctl, df) {
            if (df.fieldtype === 'Link' || df.fieldtype === 'Dynamic Link') return ctl.$input.val() || '';
            const v = ctl.get_value();
            return v ?? '';
        },

        askPasteChanges: function(doctype, docs, deps = []) {
            const esc = frappe.utils.escape_html;
            const meta = frappe.get_meta(doctype);
            const autoname = String(meta.autoname || '');
            const fields = this.changeableFields(doctype);
            const byKey = new Map(fields.map(f => [f.key, f]));
            const blank = v => v === null || v === undefined || v === '';
            const shown = v => blank(v) ? '(empty)' : String(v);
            const filled = (f, d) => !blank(d[f.df.fieldname]) && !((f.df.fieldtype === 'Check' || frappe.model.numeric_fieldtypes.includes(f.df.fieldtype)) && !+d[f.df.fieldname]);
            const include = docs.map(() => true);
            const edits = docs.map(() => ({}));
            const linkSeen = new Map();
            const open = new Set();
            const dropped = new Set();
            const matches = new Map();
            const matchAsked = new Set();
            const bundled = new Set(deps.map(dep => `${dep.doctype}\u0000${dep.name}`));
            const rows = [];
            let changes = [], work = docs, cols = [], filter = '';
            const css = `<style>
                .fp-chg-head,.fp-chg-row{display:grid;grid-template-columns:1.3fr 1fr 1.3fr 28px;gap:8px;align-items:start}
                .fp-chg-head{font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.03em;margin-bottom:4px}
                .fp-chg-row{padding:6px 0;border-top:1px solid var(--border-color)}
                .fp-chg-row .frappe-control,.fp-g-table .frappe-control{margin-bottom:0}
                .fp-chg-row .control-label,.fp-g-table .control-label,.fp-g-table .help-box{display:none}
                .fp-chg-count{font-size:11px;color:var(--text-muted);margin-top:2px}
                .fp-chg-del{border:0;background:none;color:var(--text-muted);font-size:16px;line-height:30px;cursor:pointer}
                .fp-sec{font-weight:600;margin:14px 0 2px}
                .fp-g-wrap{max-height:48vh;overflow:auto;border:1px solid var(--border-color);border-radius:6px}
                .fp-g-table{border-collapse:separate;border-spacing:0;font-size:12px;min-width:100%}
                .fp-g-table th,.fp-g-table td{padding:5px 8px;border-bottom:1px solid var(--border-color);border-right:1px solid var(--border-color);white-space:nowrap;max-width:240px;overflow:hidden;text-overflow:ellipsis;background:var(--fg-color,#fff)}
                .fp-g-table thead th{position:sticky;top:0;z-index:2;font-weight:600;vertical-align:bottom}
                .fp-g-table thead th small{display:block;font-weight:400;font-size:10px;color:var(--text-muted)}
                .fp-g-table .fp-g-pin{position:sticky;left:0;z-index:1}
                .fp-g-table .fp-g-pin2{position:sticky;left:34px;z-index:1;font-weight:500}
                .fp-g-table thead .fp-g-pin,.fp-g-table thead .fp-g-pin2{z-index:3}
                .fp-g-cell{cursor:text}
                .fp-g-cell:hover{box-shadow:inset 0 0 0 1px var(--primary,#2490ef)}
                .fp-g-cell.fp-g-edit{max-width:none;min-width:220px;padding:2px;overflow:visible}
                .fp-g-table td.fp-g-chg{background:rgba(255,193,7,.18)}
                .fp-g-miss{color:var(--red-600,#e24c4c);text-decoration:underline dotted}
                .fp-g-empty{color:var(--text-light,#aaa)}
                .fp-g-new{color:var(--green-600,#2f9d58);text-decoration:underline dotted}
                .fp-g-off td:not(.fp-g-pin){opacity:.4}
                .fp-g-tbl{cursor:pointer;color:var(--text-color)}
                .fp-g-tbl:hover{background:var(--subtle-fg,#f7f7f7)}
                .fp-g-tbl .fp-g-dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-left:6px;vertical-align:middle}
                .fp-g-table td.fp-g-subcell{max-width:none;padding:6px 8px 10px 42px;background:var(--subtle-fg,#f7f7f7)}
                .fp-g-mini-wrap{position:sticky;left:42px;overflow:auto}
                .fp-g-mini{font-size:12px;border-collapse:separate;border-spacing:0;border:1px solid var(--border-color);border-radius:4px}
                .fp-g-mini thead th{position:static}
                .fp-g-deps{margin-top:6px;display:none}
                .fp-g-drop td{text-decoration:line-through;opacity:.45}
                .fp-g-maybe{margin-left:6px;padding:0 6px;border-radius:8px;background:rgba(236,172,75,.22);color:var(--yellow-800,#8a5a00);font-size:11px}
                .fp-g-menu{position:absolute;z-index:1060;width:320px;background:var(--fg-color,#fff);border:1px solid var(--border-color);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.15);padding:4px;font-size:12px}
                .fp-g-menu-head{padding:6px 8px;color:var(--text-muted);border-bottom:1px solid var(--border-color);margin-bottom:2px;word-break:break-word}
                .fp-g-menu-item{padding:6px 8px;border-radius:5px;cursor:pointer}
                .fp-g-menu-item:hover{background:var(--subtle-fg,#f3f3f3)}
                .fp-g-menu-item small{display:block;color:var(--text-muted);font-size:11px}
            </style>`;

            return new Promise(resolve => {
                let done = false;
                const d = new frappe.ui.Dialog({
                    title: '📦 Teleport Paste',
                    size: 'extra-large',
                    fields: [{ fieldtype: 'HTML', fieldname: 'body', options: css
                        + `<p>Review <b>${docs.length}</b> ${esc(doctype)} record(s) before they go into this site.</p>`
                        + `<div class="fp-sec">Change a field in every record <span class="text-muted" style="font-weight:400">(optional)</span></div>`
                        + `<div class="text-muted small" style="margin-bottom:8px">For example a different user, warehouse or date, in one go. Child table columns are listed too. Leave the value empty to clear the field.</div>`
                        + `<div class="fp-chg-head" style="display:none"><div>Field</div><div>Only where it is</div><div>Set to</div><div></div></div><div class="fp-chg-rows"></div>`
                        + `<button type="button" class="btn btn-xs btn-default fp-chg-add" style="margin-top:6px">+ Change a field</button>`
                        + `<div class="fp-sec" style="display:flex;align-items:center;gap:10px">Records <input type="search" class="form-control input-xs fp-g-search" placeholder="Filter records…" style="max-width:240px;font-weight:400"></div>`
                        + `<div class="text-muted small" style="margin-bottom:8px">Click a cell to edit it. Link cells search this site. <span class="fp-g-new">Green</span> values came with the copy and will be created. <span class="fp-g-miss">Red</span> values don't exist on this site. Click a red or green value to pick a record on this site, leave it empty or skip the records using it, everywhere it appears. Child tables show their row count, click it to see and edit the rows. Untick a record to leave it out.</div>`
                        + `<div class="fp-g-wrap"></div><div class="text-muted small fp-g-sum" style="margin-top:6px"></div>`
                        + `<label class="fp-g-deps small"><input type="checkbox" class="fp-g-deps-on" checked> Create the <span class="fp-g-deps-n"></span> linked record(s) that came with the copy (green). Untick to map them to existing records instead.</label>` }],
                    primary_action_label: 'Continue',
                    primary_action: () => {
                        for (const c of changes) {
                            const f = byKey.get(c.key);
                            if (f.df.reqd && !f.table && blank(c.value) && f.df.fieldtype !== 'Check') { frappe.msgprint(`${esc(f.label)} is mandatory, so give it a value.`); return; }
                        }
                        // Rows whose mandatory link was set to "leave empty" can't go in, so they are left out.
                        const out = work.map((doc, i) => {
                            if (!include[i]) return null;
                            const copy = { ...doc };
                            tables.forEach(t => { if (doc[t.fieldname]) copy[t.fieldname] = doc[t.fieldname].filter((_, j) => !dropped.has(`${i}|${t.fieldname}|${j}`)); });
                            return copy;
                        }).filter(Boolean);
                        if (!out.length) { frappe.msgprint('Tick at least one record to paste.'); return; }
                        const company = changes.some(c => !c.table && c.fieldname === 'company') || edits.some(e => 'company' in e);
                        done = true; d.hide(); resolve({ docs: out, company, useDeps: $w.find('.fp-g-deps-on').prop('checked') });
                    }
                });
                d.onhide = () => { if (!done) resolve(null); };
                const $w = d.fields_dict.body.$wrapper;

                const readChanges = () => {
                    changes = [];
                    rows.forEach(r => {
                        const f = byKey.get(r.field.get_value());
                        // Picking a field alone changes nothing; it applies once a value is set.
                        if (!f || !r.value || !r.touched) return;
                        const when = r.when.get_value() || '';
                        changes.push({ key: f.key, table: f.table, fieldname: f.df.fieldname, onlyWhen: when !== '', when: when === '__empty__' ? '' : when, value: this.readEditor(r.value, f.df) });
                    });
                };
                const build = () => {
                    work = this.applyChanges(doctype, docs, changes);
                    work.forEach((doc, i) => Object.values(edits[i]).forEach(({ f, j, v }) => {
                        const row = rowOf(doc, f, j);
                        if (row) row[f.df.fieldname] = v;
                        if (!f.table && autoname === `field:${f.df.fieldname}`) doc.name = v;
                    }));
                };
                const linkKey = (target, v) => `${target}\u0000${v}`;
                const targetOf = (f, row) => f.df.fieldtype === 'Link' ? f.df.options : f.df.fieldtype === 'Dynamic Link' ? row[f.df.options] : (this.optionsDocType(f.table ? f.childType : doctype, f.df, row) ? 'DocType' : null);
                // A cell is a record's own field, or field f of row j in one of its child tables.
                const rowOf = (doc, f, j) => f.table ? (doc[f.table] || [])[j] : doc;
                const valOf = (list, i, f, j) => (rowOf(list[i], f, j) || {})[f.df.fieldname];
                const editKey = (f, j) => f.table ? `${f.key}#${j}` : f.key;
                // 'miss' not on this site, 'new' not here but came with the copy (still 'new' if the user unticks creating them).
                const linkState = (f, row) => {
                    const v = row[f.df.fieldname], t = targetOf(f, row);
                    if (!t || blank(v) || linkSeen.get(linkKey(t, v)) !== false) return '';
                    return bundled.has(linkKey(t, v)) && createDeps() ? 'new' : 'miss';
                };
                const createDeps = () => $w.find('.fp-g-deps-on').prop('checked');
                const cellHtml = (f, i, j) => {
                    const row = rowOf(work[i], f, j) || {};
                    const v = row[f.df.fieldname];
                    if (f.df.fieldtype === 'Check') return +v ? '✓' : '';
                    if (blank(v)) return '<span class="fp-g-empty">–</span>';
                    const st = linkState(f, row);
                    const maybe = st && matches.get(linkKey(targetOf(f, row), v));
                    return `<span class="${st ? `fp-g-${st}` : ''}" title="${esc(String(v))}${st === 'new' ? ' (came with the copy, will be created)' : st === 'miss' ? ' (not on this site)' : ''}">${esc(String(v))}</span>`
                        + (maybe ? `<span class="fp-g-maybe" title="Possible match on this site: ${esc(String(maybe[0].label))} (${esc(maybe[0].reason)}). Click the value to use it.">≈ ${esc(String(maybe[0].label))}</span>` : '');
                };
                const tableFields = t => fields.filter(f => f.table === t.fieldname);
                const tables = meta.fields.filter(df => df.fieldtype === 'Table');
                // Every filled cell, parent and child rows alike, as [f, row].
                const isDropped = (i, t, j) => dropped.has(`${i}|${t}|${j}`);
                const eachCell = (doc, fn, i) => {
                    cols.forEach(f => fn(f, doc));
                    tables.forEach(t => (doc[t.fieldname] || []).forEach((row, j) => { if (i === undefined || !isDropped(i, t.fieldname, j)) tableFields(t).forEach(f => fn(f, row)); }));
                };
                const checkLinks = async () => {
                    const want = new Map();
                    work.forEach(doc => eachCell(doc, (f, row) => {
                        const v = row[f.df.fieldname], t = targetOf(f, row);
                        if (t && !blank(v) && !linkSeen.has(linkKey(t, v))) (want.get(t) || want.set(t, new Set()).get(t)).add(String(v));
                    }));
                    if (want.size) {
                        await Promise.all([...want].map(async ([target, vals]) => {
                            const list = [...vals];
                            let found = [];
                            try { found = await frappe.db.get_list(target, { filters: { name: ['in', list] }, pluck: 'name', limit: list.length }); }
                            catch (e) { list.forEach(v => linkSeen.set(linkKey(target, v), true)); return; }
                            const have = new Set(found.map(String));
                            list.forEach(v => linkSeen.set(linkKey(target, v), have.has(v)));
                        }));
                        paintCells();
                    }
                    findPossible();
                };
                // A value not found by name may still be here under another name ("ABC Trading Ltd" vs "ABC Trading Limited").
                const findPossible = async () => {
                    const want = new Map();
                    work.forEach(doc => eachCell(doc, (f, row) => {
                        const v = row[f.df.fieldname], t = targetOf(f, row);
                        if (!t || t === 'DocType' || blank(v)) return;
                        const k = linkKey(t, v);
                        if (linkSeen.get(k) !== false || matchAsked.has(k)) return;
                        const w = want.get(k) || want.set(k, { target: t, value: String(v), fetched: {} }).get(k);
                        // Columns the row fetched from this link (customer_name from customer) say what the record is called.
                        frappe.get_meta(f.table ? f.childType : doctype).fields.forEach(x => {
                            const [src, col] = (x.fetch_from || '').split('.');
                            if (src === f.df.fieldname && col && !blank(row[x.fieldname])) w.fetched[col] = row[x.fieldname];
                        });
                    }));
                    if (!want.size) return;
                    want.forEach((_, k) => matchAsked.add(k));
                    await Promise.all([...want].map(async ([k, w]) => {
                        const dep = deps.find(x => x.doctype === w.target && String(x.name) === w.value);
                        const found = await this.possibleMatches(w.target, w.value, { ...w.fetched, ...(dep || {}) }, w.fetched);
                        if (found.length) matches.set(k, found);
                    }));
                    paintCells();
                };
                const summary = () => {
                    const n = include.filter(Boolean).length;
                    let edited = 0, missing = 0;
                    const coming = new Set();
                    // Child table changes have no grid column, so count the rows they touch.
                    new Set(changes.filter(c => c.table).map(c => c.key)).forEach(key => {
                        const c = changes.find(x => x.key === key);
                        work.forEach((doc, i) => (doc[c.table] || []).forEach((row, j) => { if (!this.sameValue(row[c.fieldname], ((docs[i][c.table] || [])[j] || {})[c.fieldname])) edited++; }));
                    });
                    work.forEach((doc, i) => cols.forEach(f => { if (!this.sameValue(doc[f.df.fieldname], docs[i][f.df.fieldname])) edited++; }));
                    work.forEach((doc, i) => tables.forEach(t => (doc[t.fieldname] || []).forEach((row, j) => tableFields(t).forEach(f => {
                        if (!changes.some(c => c.key === f.key) && !this.sameValue(row[f.df.fieldname], valOf(docs, i, f, j))) edited++;
                    }))));
                    const offered = new Set();
                    work.forEach((doc, i) => include[i] && eachCell(doc, (f, row) => {
                        const t = targetOf(f, row), k = t && linkKey(t, row[f.df.fieldname]);
                        if (!t || blank(row[f.df.fieldname]) || linkSeen.get(k) !== false) return;
                        if (bundled.has(k)) offered.add(k);
                        if (bundled.has(k) && createDeps()) coming.add(k); else missing++;
                    }, i));
                    const left = [...dropped].filter(k => include[+k.split('|')[0]]).length;
                    $w.find('.fp-g-deps').css('display', offered.size ? 'block' : 'none').find('.fp-g-deps-n').text(offered.size);
                    const maybes = new Set();
                    work.forEach((doc, i) => include[i] && eachCell(doc, (f, row) => {
                        const t = targetOf(f, row), k = t && linkKey(t, row[f.df.fieldname]);
                        if (k && linkState(f, row) && matches.has(k)) maybes.add(k);
                    }, i));
                    $w.find('.fp-g-sum').text(`Pasting ${n} of ${docs.length} record(s). ${edited} value(s) changed.` + (maybes.size ? ` ≈ ${maybes.size} value(s) may already be on this site under another name, click to check.` : '') + (left ? ` ${left} child row(s) left out.` : '') + (coming.size ? ` ${coming.size} linked record(s) will be created.` : '') + (missing ? ` ${missing} value(s) not on this site, click a red cell to pick one that is.` : ''));
                    d.set_primary_action(`Continue with ${n}`, d.primary_action);
                };
                const paintCells = () => {
                    $w.find('td.fp-g-cell:not(.fp-g-edit)').each((_, td) => {
                        const f = byKey.get(td.dataset.f), i = +td.dataset.i, j = +td.dataset.j;
                        td.innerHTML = cellHtml(f, i, j);
                        td.classList.toggle('fp-g-chg', !this.sameValue(valOf(work, i, f, j), valOf(docs, i, f, j)));
                    });
                    $w.find('td.fp-g-tbl').each((_, td) => {
                        const i = +td.dataset.i, t = tables.find(x => x.fieldname === td.dataset.t);
                        const list = work[i][t.fieldname] || [];
                        let miss = 0, comes = 0, chg = 0, maybe = 0;
                        const gone = list.filter((_, j) => isDropped(i, t.fieldname, j)).length;
                        list.forEach((row, j) => !isDropped(i, t.fieldname, j) && tableFields(t).forEach(f => {
                            const st = linkState(f, row);
                            if (st === 'miss') miss++; else if (st === 'new') comes++;
                            if (st && matches.has(linkKey(targetOf(f, row), row[f.df.fieldname]))) maybe++;
                            if (!this.sameValue(row[f.df.fieldname], valOf(docs, i, f, j))) chg++;
                        }));
                        const dot = miss ? 'var(--red-500,#e24c4c)' : maybe ? 'var(--yellow-500,#ecac4b)' : comes ? 'var(--green-500,#30a66d)' : '';
                        const tip = [miss && `${miss} value(s) not on this site`, maybe && `${maybe} may already be here under another name`, comes && `${comes} linked value(s) will be created`].filter(Boolean).join(', ');
                        td.innerHTML = list.length ? `${open.has(`${i}|${t.fieldname}`) ? '▾' : '▸'} ${list.length - gone} row(s)${gone ? `, ${gone} left out` : ''}${dot ? `<span class="fp-g-dot" style="background:${dot}"></span>` : ''}` : '<span class="fp-g-empty">–</span>';
                        td.title = tip;
                        td.classList.toggle('fp-g-chg', chg > 0 || gone > 0);
                    });
                    summary();
                };
                const render = () => {
                    build();
                    const keep = new Set(cols.map(f => f.key));
                    cols = fields.filter(f => !f.table && (keep.has(f.key) || work.some(doc => filled(f, doc)) || edits.some(e => f.key in e)));
                    const tcols = tables.filter(t => work.some(doc => (doc[t.fieldname] || []).length));
                    const titleOf = (doc, i) => (meta.title_field && docs[i][meta.title_field]) || docs[i].name || `#${i + 1}`;
                    const head = `<tr><th class="fp-g-pin"><input type="checkbox" class="fp-g-all" ${include.every(Boolean) ? 'checked' : ''}></th><th class="fp-g-pin2">Record</th>`
                        + cols.map(f => `<th title="${esc(f.label)}">${esc(f.label)}<small>${esc(f.df.fieldname)}</small></th>`).join('')
                        + tcols.map(t => `<th title="Child table: click a cell to see its rows">${esc(__(t.label || t.fieldname))}<small>${esc(t.fieldname)} (table)</small></th>`).join('') + '</tr>';
                    const span = 2 + cols.length + tcols.length;
                    const mini = (i, t) => {
                        const list = work[i][t.fieldname] || [];
                        const fs = tableFields(t).filter(f => list.some(row => filled(f, row)) || list.some((_, j) => editKey(f, j) in edits[i]));
                        return `<div class="fp-g-mini-wrap"><table class="fp-g-table fp-g-mini"><thead><tr><th>#</th>${fs.map(f => `<th title="${esc(f.label)}">${esc(__(f.df.label || f.df.fieldname))}<small>${esc(f.df.fieldname)}</small></th>`).join('')}</tr></thead><tbody>`
                            + list.map((_, j) => `<tr class="${dropped.has(`${i}|${t.fieldname}|${j}`) ? 'fp-g-drop' : ''}" title="${dropped.has(`${i}|${t.fieldname}|${j}`) ? 'This row will be left out' : ''}"><td>${j + 1}</td>${fs.map(f => `<td class="fp-g-cell" data-i="${i}" data-j="${j}" data-f="${esc(f.key)}"></td>`).join('')}</tr>`).join('')
                            + `</tbody></table></div>`;
                    };
                    const body = work.map((doc, i) => {
                        const title = String(titleOf(doc, i));
                        const hide = filter && !`${title} ${cols.map(f => doc[f.df.fieldname] ?? '').join(' ')}`.toLowerCase().includes(filter);
                        return `<tr class="${include[i] ? '' : 'fp-g-off'}" data-i="${i}" style="${hide ? 'display:none' : ''}"><td class="fp-g-pin"><input type="checkbox" class="fp-g-pick" data-i="${i}" ${include[i] ? 'checked' : ''}></td><td class="fp-g-pin2" title="${esc(title)}">${esc(title)}</td>`
                            + cols.map(f => `<td class="fp-g-cell" data-i="${i}" data-f="${esc(f.key)}"></td>`).join('')
                            + tcols.map(t => `<td class="fp-g-tbl" data-i="${i}" data-t="${esc(t.fieldname)}"></td>`).join('') + '</tr>'
                            + tcols.filter(t => open.has(`${i}|${t.fieldname}`)).map(t => `<tr class="fp-g-sub ${include[i] ? '' : 'fp-g-off'}" style="${hide ? 'display:none' : ''}"><td class="fp-g-subcell" colspan="${span}"><div class="small text-muted" style="margin-bottom:4px">${esc(__(t.label || t.fieldname))} of ${esc(title)}</div>${mini(i, t)}</td></tr>`).join('');
                    }).join('');
                    $w.find('.fp-g-wrap').html(`<table class="fp-g-table"><thead>${head}</thead><tbody>${body}</tbody></table>`);
                    $w.find('.fp-g-mini-wrap').css('max-width', Math.max(300, $w.find('.fp-g-wrap')[0].clientWidth - 60));
                    paintCells();
                    checkLinks();
                };
                const editCell = td => {
                    if (td.classList.contains('fp-g-edit')) return;
                    const f = byKey.get(td.dataset.f), i = +td.dataset.i, j = +td.dataset.j;
                    td.classList.add('fp-g-edit'); td.innerHTML = '';
                    // Dynamic Links and a field definition's Options search the doctype they point to.
                    const t = targetOf(f, rowOf(work[i], f, j) || {});
                    const df = t && f.df.fieldtype !== 'Link' ? { ...this.editorDf(f.df), fieldtype: 'Link', options: t, only_select: 1 } : this.editorDf(f.df);
                    const ctl = frappe.ui.form.make_control({ parent: $(td), df, render_input: true });
                    const current = valOf(work, i, f, j);
                    // Text cells open empty with the old value as a hint, so typing replaces it like a spreadsheet.
                    const typed = ['Link', 'Data'].includes(df.fieldtype);
                    let touched = false;
                    if (typed) ctl.$input.attr('placeholder', blank(current) ? '' : String(current)).on('input', () => { touched = true; });
                    else this.setEditor(ctl, f.df, current);
                    let closed = false;
                    const close = () => {
                        if (closed) return;
                        closed = true;
                        const v = typed ? (ctl.$input.val() || '') : this.readEditor(ctl, f.df);
                        const keep = typed && !touched && !v;
                        if (!keep && (!this.sameValue(v, current) || (f.df.fieldtype === 'Check' && +v !== +current))) edits[i][editKey(f, j)] = { f, j, v };
                        td.classList.remove('fp-g-edit');
                        build(); paintCells(); checkLinks();
                    };
                    const $in = ctl.$input;
                    $in.on('blur', () => setTimeout(() => { if (!$in.is(':focus')) close(); }, 250));
                    $in.on('keydown', e => {
                        if (e.key === 'Escape') { e.stopPropagation(); touched = false; $in.val(''); $in.blur(); }
                        else if (e.key === 'Enter' && !$(td).find('.awesomplete ul:not([hidden]) li').length) { e.preventDefault(); $in.blur(); }
                    });
                    setTimeout(() => $in.focus(), 30);
                };

                // Red and green link cells get a menu that fixes that value everywhere it appears.
                const cellsWith = (target, value) => {
                    const hits = [];
                    work.forEach((doc, i) => {
                        cols.forEach(f => { if (targetOf(f, doc) === target && String(doc[f.df.fieldname]) === value) hits.push({ i, f }); });
                        tables.forEach(t => (doc[t.fieldname] || []).forEach((row, j) => tableFields(t).forEach(f => {
                            if (targetOf(f, row) === target && String(row[f.df.fieldname]) === value) hits.push({ i, f, j });
                        })));
                    });
                    return hits;
                };
                const setAll = (hits, v) => { hits.forEach(({ i, f, j }) => { edits[i][editKey(f, j)] = { f, j, v }; }); build(); render(); };
                const closeMenu = () => $(d.$wrapper).find('.fp-g-menu').remove();
                const showMenu = (td, st) => {
                    closeMenu();
                    const f = byKey.get(td.dataset.f), i = +td.dataset.i, j = +td.dataset.j;
                    const row = rowOf(work[i], f, j), value = String(row[f.df.fieldname]), target = targetOf(f, row);
                    const hits = cellsWith(target, value);
                    const recs = [...new Set(hits.map(h => h.i))];
                    const mandatoryTop = hits.some(h => !h.f.table && h.f.df.reqd);
                    const where = `${hits.length} cell(s) in ${recs.length} record(s)`;
                    const found = matches.get(linkKey(target, value)) || [];
                    const items = [
                        ...found.map((m, x) => [`m${x}`, `✅ Use ${esc(String(m.label))}${String(m.label) !== String(m.name) ? ` <span class="text-muted">(${esc(String(m.name))})</span>` : ''}`, `Possible match: ${esc(m.reason)}. Uses it in all ${where}`]),
                        ['pick', `🔎 Pick a ${esc(__(target))} on this site`, `Uses it in all ${where}`],
                        ...(mandatoryTop ? [] : [['empty', '⌫ Leave empty', `Clears all ${where}. Child rows built around it are left out`]]),
                        ['skip', '⏭ Skip records using it', `Unticks ${recs.length} record(s)`],
                        ['one', '✎ Edit just this cell', '']
                    ];
                    const $m = $(`<div class="fp-g-menu"><div class="fp-g-menu-head">${st === 'new' ? 'Came with the copy, will be created' : 'Not on this site'}: <b>${esc(value)}</b></div>`
                        + items.map(([k, label, hint]) => `<div class="fp-g-menu-item" data-k="${k}">${label}${hint ? `<small>${hint}</small>` : ''}</div>`).join('') + '</div>');
                    const box = d.$wrapper.find('.modal-content')[0].getBoundingClientRect(), r = td.getBoundingClientRect();
                    $m.css({ top: r.bottom - box.top + 2, left: Math.min(r.left - box.left, box.width - 330) }).appendTo(d.$wrapper.find('.modal-content'));
                    $m.on('click', '.fp-g-menu-item', ev => {
                        const k = ev.currentTarget.dataset.k;
                        closeMenu();
                        if (k === 'one') return editCell(td);
                        if (k[0] === 'm') return setAll(hits, found[+k.slice(1)].name);
                        if (k === 'skip') { recs.forEach(x => { include[x] = false; }); return render(); }
                        if (k === 'empty') {
                            const drops = h => h.f.table && this.isRowKey(h.f.childType, h.f.df);
                            hits.forEach(h => { if (drops(h)) dropped.add(`${h.i}|${h.f.table}|${h.j}`); });
                            return setAll(hits.filter(h => !drops(h)), '');
                        }
                        const pd = new frappe.ui.Dialog({
                            title: `Use a ${__(target)} from this site`,
                            fields: [{ fieldtype: 'HTML', options: `<p class="text-muted small">Replaces <b>${esc(value)}</b> in ${where}.</p>` },
                                { fieldtype: 'Link', fieldname: 'v', label: __(target), options: target, only_select: 1, reqd: 1 }],
                            primary_action_label: 'Use it',
                            primary_action: vals => { pd.hide(); setAll(hits, vals.v); }
                        });
                        pd.show();
                    });
                };
                $(document).on('mousedown.fpmenu', e => { if (!$(e.target).closest('.fp-g-menu').length) closeMenu(); });
                d.$wrapper.on('hidden.bs.modal', () => $(document).off('mousedown.fpmenu'));
                $w.on('click', 'td.fp-g-cell', e => {
                    const td = e.currentTarget;
                    if (td.classList.contains('fp-g-edit')) return;
                    const f = byKey.get(td.dataset.f), row = rowOf(work[+td.dataset.i], f, +td.dataset.j);
                    const st = row && linkState(f, row);
                    if (st) showMenu(td, st); else editCell(td);
                });
                $w.on('click', 'td.fp-g-tbl', e => {
                    const td = e.currentTarget, k = `${td.dataset.i}|${td.dataset.t}`;
                    if (!(work[+td.dataset.i][td.dataset.t] || []).length) return;
                    if (open.has(k)) open.delete(k); else open.add(k);
                    render();
                });
                $w.on('change', '.fp-g-deps-on', () => paintCells());
                $w.on('change', '.fp-g-pick', e => { const i = +e.target.dataset.i; include[i] = e.target.checked; $(e.target).closest('tr').toggleClass('fp-g-off', !include[i]); $w.find('.fp-g-all').prop('checked', include.every(Boolean)); summary(); });
                $w.on('change', '.fp-g-all', e => { include.fill(e.target.checked); $w.find('.fp-g-pick').prop('checked', e.target.checked); $w.find('tbody tr').toggleClass('fp-g-off', !e.target.checked); summary(); });
                $w.find('.fp-g-search').on('input', e => { filter = e.target.value.trim().toLowerCase(); render(); });

                const counts = f => {
                    const m = new Map();
                    docs.forEach(doc => this.changeTargets(doc, f).forEach(row => { const v = shown(row[f.df.fieldname]); m.set(v, (m.get(v) || 0) + 1); }));
                    return m;
                };
                const changed = () => { readChanges(); render(); };
                const addRow = () => {
                    $w.find('.fp-chg-head').show();
                    const $row = $(`<div class="fp-chg-row"><div class="c-field"></div><div class="c-when"></div><div class="c-value"></div><button type="button" class="fp-chg-del" title="Remove">×</button></div>`).appendTo($w.find('.fp-chg-rows'));
                    const r = { $row };
                    const refresh = () => {
                        const f = byKey.get(r.field.get_value());
                        $row.find('.c-when, .c-value').empty(); r.when = r.value = null; r.touched = false;
                        if (!f) return changed();
                        const m = counts(f);
                        const unit = f.table ? 'row(s)' : 'record(s)';
                        const whenOpts = [{ label: `Any value (${[...m.values()].reduce((a, b) => a + b, 0)} ${unit})`, value: '' }, ...[...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 50).map(([v, n]) => ({ label: `${v} (${n})`, value: v === '(empty)' ? '__empty__' : v }))];
                        r.when = frappe.ui.form.make_control({ parent: $row.find('.c-when'), df: { fieldtype: 'Select', fieldname: 'when', options: whenOpts, onchange: changed }, render_input: true });
                        r.value = frappe.ui.form.make_control({ parent: $row.find('.c-value'), df: { ...this.editorDf(f.df), onchange: () => { r.touched = true; changed(); } }, render_input: true });
                        r.value.$input.on('input', () => { r.touched = true; });
                        if (f.table) $row.find('.c-when').append(`<div class="fp-chg-count">Applies to rows in ${esc(f.label.split(' › ')[0])}</div>`);
                        changed();
                    };
                    r.field = frappe.ui.form.make_control({
                        parent: $row.find('.c-field'),
                        df: { fieldtype: 'Autocomplete', fieldname: 'field', placeholder: 'Pick a field', options: fields.map(f => ({ label: `${f.label} (${f.df.fieldname})`, value: f.key })), onchange: refresh },
                        render_input: true
                    });
                    $row.find('.fp-chg-del').on('click', () => { rows.splice(rows.indexOf(r), 1); $row.remove(); if (!rows.length) $w.find('.fp-chg-head').hide(); changed(); });
                    rows.push(r);
                    setTimeout(() => r.field.$input && r.field.$input.focus(), 50);
                };
                $w.find('.fp-chg-add').on('click', e => { e.preventDefault(); addRow(); });
                d.show();
                render();
            });
        },

        // Returns the records to write, in dependency order, or null if the user cancels.
        // askDeps false: the review grid already asked about creating linked records, so only stop for missing ones.
        resolveMissingLinks: async function(doctype, queue, deps, localCompany, useDeps = true, askDeps = true) {
            await this.loadMeta(doctype);
            const available = await this.missingDependencies(deps, localCompany);
            const depItems = useDeps ? available : [];
            const missing = await this.findMissingLinks([...queue, ...depItems]);
            const used = depItems.filter(dep => [...queue, ...depItems].some(item => item.deps.has(dep)));
            const skipped = new Set();
            if (missing.length || (askDeps && used.length)) {
                const values = await this.askMissingLinks(missing, used, useDeps ? 0 : available.length);
                if (!values) return null;
                if (values === 'recheck') return this.resolveMissingLinks(doctype, queue, deps, localCompany, useDeps, askDeps);
                if (values === 'nodeps') return this.resolveMissingLinks(doctype, queue, deps, localCompany, false, askDeps);
                if (values === 'deps') return this.resolveMissingLinks(doctype, queue, deps, localCompany, true, askDeps);
                missing.forEach((m, i) => m.refs.forEach(ref => {
                    const action = values[`action_${i}`];
                    if (action === 'Skip records using it') skipped.add(ref.item);
                    // A table row built around this link would be junk without it, so leaving it empty drops that row.
                    else if (action === 'Leave empty' && ref.table && this.isRowKey(ref.row.doctype, ref.df)) ref.table.splice(ref.table.indexOf(ref.row), 1);
                    else ref.row[ref.df.fieldname] = action === 'Leave empty' ? '' : values[`map_${i}`];
                }));
            }
            const ordered = [];
            const seen = new Set();
            const visit = item => {
                if (seen.has(item)) return;
                seen.add(item);
                item.deps.forEach(visit);
                if ([...item.deps].some(dep => skipped.has(dep))) skipped.add(item);
                if (!skipped.has(item)) ordered.push(item);
            };
            queue.forEach(visit);
            return ordered;
        },

        // Copied linked records the target site doesn't have yet, ready to be created.
        missingDependencies: async function(deps, localCompany) {
            const items = [];
            const byType = new Map();
            deps.forEach(dep => { if (!byType.has(dep.doctype)) byType.set(dep.doctype, []); byType.get(dep.doctype).push(dep); });
            for (const [dt, list] of byType) {
                if (!(await this.loadMeta(dt))) continue;
                let found;
                try { found = new Set(((await this.serverCall('frappe.client.get_list', { doctype: dt, filters: { name: ['in', list.map(d => d.name)] }, fields: ['name'], limit_page_length: list.length })) || []).map(r => String(r.name).toLowerCase())); }
                catch (e) { continue; }
                list.filter(dep => !found.has(String(dep.name).toLowerCase())).forEach(dep => {
                    items.push({ copy: this.withLocalCompany(dep, localCompany), isNew: true, dep: true });
                });
            }
            return items;
        },

        findMissingLinks: async function(items) {
            // Records in this paste that will exist under their copied name once inserted.
            const incoming = new Map();
            // Linked records keep their copied name until inserted; the paste then points links at the name they get here.
            items.forEach(item => { if (item.isNew && (item.dep || this.hasStableName(frappe.get_meta(item.copy.doctype)))) incoming.set(`${item.copy.doctype}::${String(item.copy.name).toLowerCase()}`, item); });
            const wanted = new Map();

            items.forEach(item => {
                item.deps = new Set();
                this.eachLink(item.copy, item.copy.doctype, (df, value, target, row, table, tableLabel) => {
                    const key = String(value).toLowerCase();
                    const local = incoming.get(`${target}::${key}`);
                    if (local) {
                        if (local !== item) item.deps.add(local);
                        return;
                    }
                    if (!wanted.has(target)) wanted.set(target, new Map());
                    const values = wanted.get(target);
                    if (!values.has(key)) values.set(key, { target, value: String(value), refs: [] });
                    values.get(key).refs.push({ item, row, df, table, tableLabel });
                });
            });

            const missing = [];
            for (const [target, values] of wanted) {
                const all = [...values.values()].map(v => v.value);
                try {
                    for (let i = 0; i < all.length; i += 100) {
                        const names = all.slice(i, i + 100);
                        const rows = await this.serverCall('frappe.client.get_list', { doctype: target, filters: { name: ['in', names] }, fields: ['name'], limit_page_length: names.length });
                        (rows || []).forEach(r => values.delete(String(r.name).toLowerCase()));
                    }
                } catch (e) { continue; }
                missing.push(...values.values());
            }
            return missing;
        },

        askMissingLinks: function(missing, created, offered = 0) {
            const esc = frappe.utils.escape_html;
            const fields = [];
            if (offered) fields.push({ fieldtype: 'Check', fieldname: 'create_deps', label: `Create the ${offered} linked record(s) that came with the copy`, default: 0 });
            if (created.length) {
                const list = created.slice(0, 8).map(i => `${esc(i.copy.doctype)}: <b>${esc(i.copy.name)}</b>`).join(', ') + (created.length > 8 ? ', …' : '');
                fields.push(
                    { fieldtype: 'HTML', options: `<p>✨ <b>${created.length}</b> linked record(s) came with the copy and will be created first: ${list}</p>` },
                    { fieldtype: 'Check', fieldname: 'create_deps', label: 'Create these linked records', default: 1 }
                );
            }
            if (missing.length) fields.push({ fieldtype: 'HTML', options: `<p><b>${missing.length}</b> linked record(s) don't exist on this site. Choose what to do with each.</p>` });
            missing.forEach((m, i) => {
                const usedIn = [...new Set(m.refs.map(r => (r.tableLabel ? `${r.tableLabel} › ` : '') + (r.df.label || r.df.fieldname)))].join(', ');
                const count = new Set(m.refs.map(r => r.item)).size;
                const mandatory = m.refs.some(r => r.df.reqd && !r.table);
                // Settings are one record, so skipping it would just mean not pasting.
                const canSkip = !m.refs.some(r => r.item.keep);
                fields.push(
                    { fieldtype: 'Section Break' },
                    { fieldtype: 'HTML', options: `<div class="fp-missing-link"><b>${esc(m.target)}: ${esc(m.value)}</b><br><span class="text-muted small">${esc(usedIn)} in ${count} record(s)</span></div>` },
                    { fieldtype: 'Column Break' },
                    { fieldtype: 'Select', fieldname: `action_${i}`, label: 'Action', default: 'Map to existing', options: ['Map to existing', ...(mandatory ? [] : ['Leave empty']), ...(canSkip ? ['Skip records using it'] : [])] },
                    { fieldtype: 'Link', fieldname: `map_${i}`, label: `Use this ${m.target}`, options: m.target, only_select: 1, depends_on: `eval:doc.action_${i}=='Map to existing'` }
                );
            });
            return new Promise(resolve => {
                const d = new frappe.ui.Dialog({
                    title: missing.length ? '🔗 Missing linked records' : '🔗 Linked records',
                    size: 'large',
                    fields,
                    primary_action_label: 'Continue',
                    primary_action: values => {
                        const unmapped = missing.filter((m, i) => values[`action_${i}`] === 'Map to existing' && !values[`map_${i}`]);
                        if (unmapped.length) { frappe.msgprint(`Pick a record to map to, or change the action, for: ${unmapped.map(m => esc(`${m.target} ${m.value}`)).join(', ')}`); return; }
                        resolve(values);
                        d.hide();
                    },
                    secondary_action_label: 'Check again',
                    secondary_action: () => { resolve('recheck'); d.hide(); }
                });
                d.onhide = () => resolve(null);
                if (created.length) d.fields_dict.create_deps.df.onchange = () => { if (!d.get_value('create_deps')) { resolve('nodeps'); d.hide(); } };
                if (offered) d.fields_dict.create_deps.df.onchange = () => { if (d.get_value('create_deps')) { resolve('deps'); d.hide(); } };
                d.show();
            });
        },

        // Names only match across sites when the doctype names by field/prompt/plain format.
        hasStableName: function(meta) {
            if (this._namedByName && this._namedByName[meta.name]) return true;
            const autoname = (meta.autoname || '').toLowerCase();
            return autoname.startsWith('field:') || autoname === 'prompt' || (autoname.startsWith('format:') && !autoname.includes('#'));
        },

        // Supplier and Customer say naming_series in their meta, but most sites name them by the party name in Buying/Selling Settings.
        loadPartyNaming: async function() {
            if (this._namedByName) return;
            const setting = async (dt, field, value) => {
                try { return (await this.serverCall('frappe.client.get_single_value', { doctype: dt, field }, true)) === value; } catch (e) { return false; }
            };
            this._namedByName = {
                Supplier: await setting('Buying Settings', 'supp_master_name', 'Supplier Name'),
                Customer: await setting('Selling Settings', 'cust_master_name', 'Customer Name'),
            };
        },

        // Finds the local record each copied doc corresponds to: by name when names are stable, otherwise on the record's own values.
        matchExisting: async function(doctype, docs, localCompany) {
            const matches = new Map();
            const labels = new Map();
            const byName = async () => {
                const names = docs.map(d => d.name).filter(Boolean);
                const found = names.length
                    ? (await frappe.db.get_list(doctype, { filters: { name: ['in', names] }, fields: ['name'], limit: names.length })).map(r => r.name)
                    : [];
                docs.forEach(doc => { if (found.includes(doc.name)) { matches.set(doc, doc.name); labels.set(doc, doc.name); } });
                return { names: matches, labels };
            };

            const meta = frappe.get_meta(doctype);
            if (this.hasStableName(meta)) return byName();

            // Explicit identity for doctypes where a looser content match would miss real duplicates.
            const KEY_FIELDS = { 'Custom DocPerm': ['parent', 'role', 'permlevel', 'if_owner'] };
            const SKIP_TYPES = new Set(['Table', 'Table MultiSelect', 'HTML', 'Button', 'Section Break', 'Column Break', 'Tab Break', 'Fold', 'Heading', 'Image', 'Attach', 'Attach Image', 'Signature', 'Geolocation', 'JSON', 'Code', 'HTML Editor', 'Markdown Editor', 'Text Editor', 'Password', 'Small Text', 'Text', 'Long Text']);
            const SKIP_NAMES = new Set(['naming_series', 'amended_from', 'workflow_state']);
            const keys = KEY_FIELDS[doctype];
            const fields = meta.fields.filter(f => f.fieldname && !f.is_virtual && !SKIP_TYPES.has(f.fieldtype) && !SKIP_NAMES.has(f.fieldname) && (!keys || keys.includes(f.fieldname)));
            const isSet = v => v !== null && v !== undefined && v !== '' && v !== 0 && v !== '0';

            try {
                for (const doc of docs) {
                    const val = f => (f.fieldname === 'company' && doc.company && localCompany) ? localCompany : doc[f.fieldname];
                    const filters = {};
                    fields.forEach(f => { const v = val(f); if (isSet(v)) filters[f.fieldname] = v; });
                    if (!Object.keys(filters).length) continue;
                    const rows = await frappe.db.get_list(doctype, { filters, fields: ['name', ...fields.map(f => f.fieldname)], limit: 20 });
                    const hit = rows.find(r => fields.every(f => isSet(val(f)) || !isSet(r[f.fieldname])));
                    if (hit) {
                        matches.set(doc, hit.name);
                        const shown = fields.map(f => val(f)).filter(v => isSet(v) && typeof v === 'string').slice(0, 3);
                        labels.set(doc, shown.length ? shown.join(' / ') : hit.name);
                    }
                }
                return { names: matches, labels };
            } catch (e) {
                matches.clear(); labels.clear();
                return byName();
            }
        },

        updateDoc: async function(doc, localCompany) {
            const current = (await frappe.db.get_value(doc.doctype, doc.name, ['modified', 'docstatus', 'creation', 'owner'])).message;
            const upd = this.cleanDoc(doc, localCompany);
            // Keep this site's own bookkeeping values; v16 rejects saves that change creation.
            Object.assign(upd, { name: doc.name, modified: current.modified, docstatus: current.docstatus, creation: current.creation, owner: current.owner });
            // Child rows must go in as new (no name, __islocal) so Frappe replaces the old rows instead of silently skipping them.
            Object.keys(upd).forEach(k => {
                if (Array.isArray(upd[k])) upd[k].forEach(row => {
                    if (!row || typeof row !== 'object') return;
                    ['name', 'parent', 'creation', 'modified', 'modified_by', 'owner'].forEach(f => delete row[f]);
                    row.__islocal = 1;
                });
            });
            await this.serverCall('frappe.client.save', { doc: upd }, true);
            return true;
        },

        insertWithRetry: async function(doc) {
            try { const saved = await this.serverCall('frappe.client.insert', { doc }, true); return (saved && saved.name) || true; }
            catch (e) { return await this.showFailure(e, 'Insert Failed', () => this.insertWithRetry(doc), () => this.openInForm(doc)); }
        },

        // Like frappe.xcall, but rejects with the full response so the server's error message isn't lost.
        // silent stops Frappe's own popup, since showFailure already shows the reason.
        serverCall: function(method, args, silent) {
            return new Promise((resolve, reject) => frappe.call({ method, args, silent: silent ? 1 : 0, callback: r => resolve(r.message), error: r => reject(r) }));
        },

        // Opens the record as an unsaved form so the user can fix what the site needs; resolves true once they save it.
        openInForm: function(doc) {
            const dt = doc.doctype;
            const form = frappe.model.get_new_doc(dt);
            const meta = frappe.get_meta(dt);
            const SKIP = new Set(['name', 'doctype', 'owner', 'creation', 'modified', 'modified_by', 'docstatus', 'idx', '__islocal', '__unsaved']);
            Object.keys(doc).forEach(k => { if (!SKIP.has(k) && !Array.isArray(doc[k])) form[k] = doc[k]; });
            meta.fields.filter(df => df.fieldtype === 'Table' || df.fieldtype === 'Table MultiSelect').forEach(df => {
                form[df.fieldname] = [];
                (doc[df.fieldname] || []).forEach(row => {
                    const child = frappe.model.add_child(form, df.options, df.fieldname);
                    Object.keys(row).forEach(k => { if (!SKIP.has(k) && !['parent', 'parentfield', 'parenttype'].includes(k)) child[k] = row[k]; });
                });
            });
            const listRoute = frappe.get_route();
            frappe.set_route('Form', dt, form.name);
            return new Promise(resolve => {
                const bar = document.createElement('div');
                bar.id = 'fp-teleport-bar';
                bar.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:1050;background:var(--fg-color,#fff);border:1px solid var(--border-color,#ddd);box-shadow:0 4px 16px rgba(0,0,0,.15);border-radius:8px;padding:10px 14px;display:flex;gap:12px;align-items:center;font-size:13px';
                bar.innerHTML = '<span>📦 Teleport paused. Fix this record and save it to continue.</span><button class="btn btn-xs btn-default">Skip it</button>';
                document.body.appendChild(bar);
                let frm = null;
                const done = saved => {
                    clearInterval(timer);
                    bar.remove();
                    frappe.set_route(listRoute);
                    resolve(saved);
                };
                bar.querySelector('button').onclick = () => done(false);
                const timer = setInterval(() => {
                    if (!frm && window.cur_frm && cur_frm.doc.name === form.name) frm = cur_frm;
                    if (!frm) return;
                    if (!frm.is_new()) done(frm.doc.name);
                    else if (window.cur_frm !== frm || frappe.get_route()[0] !== 'Form') done(false);
                }, 400);
            });
        },

        showFailure: function(e, title, retry, openForm) {
            const msg = this.errorText(e);
            return new Promise((resolve) => {
                let d = new frappe.ui.Dialog({
                    title,
                    fields: [{ fieldtype: 'HTML', options: `<div style="padding:10px; color:red; font-size:12px">${msg}</div><p>Fix manually & Retry.</p>` }],
                    primary_action_label: 'Retry',
                    primary_action: async () => { d.hide(); resolve(await retry()); },
                    secondary_action_label: 'Skip',
                    secondary_action: () => { d.hide(); resolve(false); }
                });
                if (openForm) d.add_custom_action('Open in form', async () => { d.hide(); resolve(await openForm()); });
                d.show();
            });
        },

        cleanDoc: function(doc, localCompany) {
            let d = JSON.parse(JSON.stringify(doc));
            const strip = ['name', 'owner', 'creation', 'modified', 'modified_by', 'docstatus', 'idx', 'parent', 'parentfield', 'parenttype', 'workflow_state', 'amended_from', '_user_tags', '_comments', '_assign', '_liked_by', 'lft', 'rgt', 'old_parent', 'is_group'];
            // Only keep these when the doctype declares them as real fields (Custom DocPerm's parent, tree is_group); child rows still lose them.
            const KEEP_IF_OWN = new Set(['parent', 'parentfield', 'parenttype', 'is_group']);
            const ownFields = new Set(frappe.get_meta(doc.doctype).fields.map(f => f.fieldname));
            strip.forEach(k => { if (!(KEEP_IF_OWN.has(k) && ownFields.has(k))) delete d[k]; });
            if (d.company && localCompany) d.company = localCompany;
            return d;
        },

        exportCSV: function() {
            if (!window.cur_list) return;

            // Build the field list from the currently visible list columns.
            // Frappe v14+ requires `fields` or it throws a 500.
            let fields = [];
            try {
                const cols = cur_list.columns || (cur_list.get_columns ? cur_list.get_columns() : []);
                fields = cols
                    .filter(c => c.df && c.df.fieldname)
                    .map(c => `\`tab${cur_list.doctype}\`.\`${c.df.fieldname}\``);
            } catch(e) {}
            if (!fields.length) fields = [`\`tab${cur_list.doctype}\`.\`name\``];

            let filters = [];
            try { filters = cur_list.get_filters_for_args ? cur_list.get_filters_for_args() : (cur_list.get_filters ? cur_list.get_filters() : []); } catch(e) {}

            // POST with CSRF token — Frappe's own export uses this approach
            // so the response is treated as a file download, not a page redirect.
            const form = document.createElement('form');
            form.method = 'POST';
            form.action = '/api/method/frappe.desk.reportview.export_query';
            form.style.display = 'none';

            const add = (name, value) => {
                const i = document.createElement('input');
                i.type = 'hidden'; i.name = name; i.value = value;
                form.appendChild(i);
            };

            add('file_format_type', 'CSV');
            add('doctype', cur_list.doctype);
            add('fields', JSON.stringify(fields));
            add('filters', JSON.stringify(filters));
            add('cmd', 'frappe.desk.reportview.export_query');
            if (frappe.csrf_token) add('csrf_token', frappe.csrf_token);

            document.body.appendChild(form);
            form.submit();
            setTimeout(() => document.body.removeChild(form), 1000);
        },

        exportJSON: async function() {
            let data = null;
            let filename = 'export.json';

            if (window.cur_list) {
                const checked = window.cur_list.get_checked_items();
                if (checked.length === 0) { frappe.msgprint("Please select rows to export JSON."); return; }
                
                frappe.show_alert('Fetching full documents...');
                let docs = [];
                for (let item of checked) {
                    try { docs.push(await frappe.db.get_doc(window.cur_list.doctype, item.name)); } catch(e){}
                }
                data = docs;
                filename = `${window.cur_list.doctype}_list.json`;
            } 
            else if (window.cur_frm && window.cur_frm.doc) {
                data = window.cur_frm.doc;
                filename = `${window.cur_frm.doctype}_${window.cur_frm.doc.name}.json`;
            }
            else {
                const result = this.getAvailableFields();
                if (!result || result.fields.length === 0) { frappe.msgprint("No fields found to export."); return; }
                
                let cleanObj = {};
                result.fields.forEach(f => {
                    if (f.value !== undefined && f.value !== null && f.value !== '') cleanObj[f.fieldname] = f.value;
                });
                data = cleanObj;
                filename = `${result.doctype}_data.json`;
            }

            const blob = new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'});
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        },

        // ============================================================
        //  FEATURE 6: LINKED DOC PEEK
        // ============================================================
        refreshLinkedPeek: function() {
            // When OFF: just hide any open tooltip and stop.
            // Do NOT remove fp-peek-bound — listeners check config at runtime,
            // so removing the class would cause duplicate listeners on re-enable.
            if (!this.config.link_peek) {
                const tt = document.getElementById('fp-peek-tooltip');
                if (tt) tt.style.display = 'none';
                return;
            }

            // Create the tooltip element once and leave it in the DOM permanently.
            if (!document.getElementById('fp-peek-tooltip')) {
                const tt = document.createElement('div');
                tt.id = 'fp-peek-tooltip';
                tt.style.cssText = 'position:fixed;z-index:99999;background:#fff;border:1px solid #e0e5ea;border-radius:10px;padding:12px 14px;box-shadow:0 8px 24px rgba(0,0,0,0.10);max-width:300px;font-size:12px;display:none;line-height:1.5;font-family:-apple-system,BlinkMacSystemFont,"Inter",sans-serif;pointer-events:none;';
                document.body.appendChild(tt);
            }

            // Only bind controls that haven't been bound yet.
            // fp-peek-bound is NEVER removed — the handler guards with a runtime config check.
            document.querySelectorAll('[data-fieldname]').forEach(control => {
                if (control.classList.contains('fp-peek-bound')) return;

                const fieldname = control.getAttribute('data-fieldname');
                const fieldDef  = this.findFieldDef(fieldname, control);
                if (!fieldDef || fieldDef.fieldtype !== 'Link' || !fieldDef.options) return;

                control.classList.add('fp-peek-bound');
                let timer = null;

                control.addEventListener('mouseenter', (e) => {
                    if (!window.frappePilot.config.link_peek) return; // runtime OFF check
                    let val = null;
                    try {
                        const ctx = window.cur_dialog?.wrapper?.is(':visible') ? window.cur_dialog : window.cur_frm;
                        if (ctx?.doc && fieldname in ctx.doc) val = ctx.doc[fieldname];
                        if (!val && ctx?.get_value) val = ctx.get_value(fieldname);
                    } catch(_) {}
                    if (!val) return;
                    timer = setTimeout(() => {
                        if (window.frappePilot.config.link_peek) // guard before async fetch
                            this.showPeekTooltip(fieldDef.options, val, e);
                    }, 600);
                });

                control.addEventListener('mouseleave', () => {
                    clearTimeout(timer);
                    const tt = document.getElementById('fp-peek-tooltip');
                    if (tt) tt.style.display = 'none';
                });

                control.addEventListener('mousemove', (e) => {
                    if (!window.frappePilot.config.link_peek) return; // runtime OFF check
                    const tt = document.getElementById('fp-peek-tooltip');
                    if (tt && tt.style.display === 'block') {
                        tt.style.left = Math.min(e.clientX + 14, window.innerWidth - 320) + 'px';
                        tt.style.top  = Math.min(e.clientY + 14, window.innerHeight - 220) + 'px';
                    }
                });
            });
        },

        showPeekTooltip: async function(doctype, name, event) {
            const tt = document.getElementById('fp-peek-tooltip');
            if (!tt) return;
            tt.style.left = Math.min(event.clientX + 14, window.innerWidth - 320) + 'px';
            tt.style.top  = Math.min(event.clientY + 14, window.innerHeight - 220) + 'px';
            tt.innerHTML  = `<span style="color:#999;font-size:11px">Loading ${doctype}…</span>`;
            tt.style.display = 'block';

            const key = `${doctype}::${name}`;
            if (this.peekCache[key]) { this.renderPeekTooltip(tt, doctype, name, this.peekCache[key]); return; }

            try {
                const doc = await frappe.db.get_doc(doctype, name);
                this.peekCache[key] = doc;
                this.renderPeekTooltip(tt, doctype, name, doc);
            } catch(_) { tt.style.display = 'none'; }
        },

        renderPeekTooltip: function(tt, doctype, name, doc) {
            const SKIP = new Set(['name','owner','creation','modified','modified_by','docstatus','idx','__islocal','__onload','__unsaved','__run_link_triggers']);
            let html = `<div style="display:flex;align-items:center;gap:6px;margin-bottom:8px"><span style="font-weight:700;font-size:13px">${name}</span><span style="font-size:9px;background:#eaf5ff;color:#2490ef;padding:1px 6px;border-radius:4px;font-weight:600">${doctype}</span></div>`;
            let count = 0;
            for (const [k, v] of Object.entries(doc)) {
                if (SKIP.has(k) || v === null || v === undefined || v === '' || typeof v === 'object' || k.startsWith('_')) continue;
                if (count >= 7) { html += `<div style="color:#aaa;font-size:10px;padding-top:4px">…more fields</div>`; break; }
                html += `<div style="display:flex;gap:8px;padding:3px 0;border-bottom:1px solid #f5f5f5;font-size:11px"><span style="color:#68768a;min-width:90px;flex-shrink:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${k}">${k}</span><span style="font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1" title="${v}">${v}</span></div>`;
                count++;
            }
            if (count === 0) html += `<div style="color:#999;font-size:11px">No preview fields</div>`;
            tt.innerHTML = html;
        },

        // ============================================================
        //  FEATURE 9: GLANCE (Alt/Option+click a desk link to preview it in an overlay)
        // ============================================================
        openGlance: function(url) {
            this.closeGlance();
            const title = decodeURIComponent(url.pathname).replace(/^\/(app|desk)\/?/, '').split('/').filter(Boolean).join(' / ') || 'Home';

            const wrap = document.createElement('div');
            wrap.id = 'fp-glance';
            wrap.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:100000;background:rgba(15,23,42,0.55);display:flex;align-items:center;justify-content:center;';
            wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) this.closeGlance(); });

            const panel = document.createElement('div');
            panel.style.cssText = 'width:min(1280px,92vw);height:88vh;background:#fff;border-radius:12px;box-shadow:0 24px 60px rgba(0,0,0,0.35);display:flex;flex-direction:column;overflow:hidden;';

            const bar = document.createElement('div');
            bar.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid #e0e5ea;background:#f8fafc;font:600 12px system-ui,sans-serif;color:#334155;';
            const label = document.createElement('span');
            label.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
            label.textContent = '\u{1F440} ' + title;
            const mkBtn = (text, onclick) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.textContent = text;
                b.style.cssText = 'border:1px solid #d1d8dd;background:#fff;border-radius:6px;padding:3px 10px;font:600 12px system-ui,sans-serif;color:#334155;cursor:pointer;';
                b.addEventListener('click', onclick);
                return b;
            };
            bar.append(label, mkBtn('Open in tab \u2197', () => { window.open(url.href, '_blank'); this.closeGlance(true); }), mkBtn('Esc \u2715', () => this.closeGlance()));
            this._glanceSaved = [];
            this._glanceLabel = label;
            this._glanceTitle = label.textContent;

            const body = document.createElement('div');
            body.style.cssText = 'position:relative;flex:1;background:#fff;';
            const loading = document.createElement('div');
            loading.textContent = 'Loading\u2026';
            loading.style.cssText = 'position:absolute;top:0;right:0;bottom:0;left:0;display:flex;align-items:center;justify-content:center;font:12px system-ui,sans-serif;color:#94a3b8;';
            const frame = document.createElement('iframe');
            frame.style.cssText = 'position:relative;width:100%;height:100%;border:0;background:transparent;';
            frame.addEventListener('load', () => {
                loading.remove();
                try {
                    const doc = frame.contentDocument;
                    const css = doc.createElement('style');
                    css.textContent = ':root{--navbar-height:0px !important;--sidebar-width:0px !important}header.navbar,.navbar.sticky-top,.body-sidebar-container,.body-sidebar-placeholder{display:none !important}.page-head{top:0 !important}';
                    doc.head.appendChild(css);
                    doc.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.closeGlance(); }, true);
                    frame.contentWindow.focus();
                    this.watchGlanceSaves(frame);
                } catch (_) {}
            });
            frame.src = url.href;
            body.append(loading, frame);

            panel.append(bar, body);
            wrap.appendChild(panel);
            document.body.appendChild(wrap);

            this._glanceKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); this.closeGlance(); } };
            document.addEventListener('keydown', this._glanceKey, true);
        },

        watchGlanceSaves: function(frame) {
            if (this._glanceTimer) clearInterval(this._glanceTimer);
            const w = frame.contentWindow;
            const seen = {};
            let wasNew = null;
            this._glanceTimer = setInterval(() => {
                try {
                    const f = w.cur_frm;
                    if (!f || !f.doc) return;
                    if (f.doc.__islocal) { wasNew = f.doctype; return; }
                    const key = f.doctype + '::' + f.docname;
                    if (wasNew === f.doctype) { wasNew = null; seen[key] = f.doc.modified; this.recordGlanceSave(f.doctype, f.docname); return; }
                    if (!(key in seen)) { seen[key] = f.doc.modified; return; }
                    if (seen[key] !== f.doc.modified && !f.is_dirty()) { seen[key] = f.doc.modified; this.recordGlanceSave(f.doctype, f.docname); }
                } catch (_) {}
            }, 600);
        },

        recordGlanceSave: function(doctype, name) {
            if (!this._glanceSaved) this._glanceSaved = [];
            if (!this._glanceSaved.some(x => x.doctype === doctype && x.name === name)) this._glanceSaved.push({ doctype, name });
            if (this._glanceLabel) this._glanceLabel.textContent = this._glanceTitle + '  ✓ saved';
        },

        closeGlance: function(silent) {
            const wrap = document.getElementById('fp-glance');
            if (wrap) wrap.remove();
            if (this._glanceKey) { document.removeEventListener('keydown', this._glanceKey, true); this._glanceKey = null; }
            if (this._glanceTimer) { clearInterval(this._glanceTimer); this._glanceTimer = null; }
            const saved = this._glanceSaved || [];
            this._glanceSaved = [];
            this._glanceLabel = null;
            if (wrap && !silent && saved.length) this.showGlanceToast(saved);
        },

        showGlanceToast: function(items) {
            const old = document.getElementById('fp-glance-toast');
            if (old) old.remove();
            const route = (window.frappe && frappe.get_route) ? frappe.get_route() : [];
            const onForm = route[0] === 'Form' && window.cur_frm && window.cur_frm.doc;
            const onList = route[0] === 'List' && window.cur_list;
            if (!onForm && !onList) return;

            const toast = document.createElement('div');
            toast.id = 'fp-glance-toast';
            toast.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:100001;max-width:340px;background:#1e293b;color:#f8fafc;border-radius:10px;padding:12px 14px;box-shadow:0 12px 32px rgba(0,0,0,0.3);font:13px system-ui,sans-serif;display:flex;flex-direction:column;gap:8px;';
            const msg = document.createElement('div');
            msg.style.cssText = 'font-weight:600;word-break:break-word;';
            msg.textContent = items.length === 1 ? items[0].doctype + ' ' + items[0].name + ' updated' : items.length + ' records updated';
            const sub = document.createElement('div');
            sub.style.cssText = 'font-size:12px;color:#94a3b8;';
            sub.textContent = onForm ? 'Refresh to show the changes here. Your unsaved edits stay.' : 'Refresh to reload the list.';
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;gap:8px;';
            const mk = (text, bg, color) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.textContent = text;
                b.style.cssText = 'border:0;border-radius:6px;padding:4px 12px;font:600 12px system-ui,sans-serif;cursor:pointer;background:' + bg + ';color:' + color + ';';
                return b;
            };
            const refresh = mk('Refresh', '#14b8a6', '#04302b');
            const dismiss = mk('Dismiss', 'transparent', '#cbd5e1');
            let timer = setTimeout(() => toast.remove(), 25000);
            dismiss.onclick = () => { clearTimeout(timer); toast.remove(); };
            refresh.onclick = async () => {
                clearTimeout(timer);
                refresh.disabled = true;
                refresh.textContent = 'Refreshing…';
                let kept = false;
                try { kept = await this.refreshAfterGlance(items); } catch (_) {}
                msg.textContent = kept ? 'Unsaved edits kept, this form was not reloaded' : 'Refreshed';
                sub.remove();
                row.remove();
                timer = setTimeout(() => toast.remove(), 2500);
            };
            row.append(refresh, dismiss);
            toast.append(msg, sub, row);
            document.body.appendChild(toast);
        },

        refreshAfterGlance: async function(items) {
            const route = frappe.get_route();
            if (route[0] === 'List' && window.cur_list) { await window.cur_list.refresh(); return false; }
            const frm = window.cur_frm;
            if (!frm || !frm.doc) return false;
            let kept = false;
            for (const it of items) {
                if (frm.doctype === it.doctype && frm.docname === it.name) {
                    if (frm.is_dirty()) kept = true; else await frm.reload_doc();
                    continue;
                }
                if (frappe._link_titles) delete frappe._link_titles[it.doctype + '::' + it.name];
                try { if (frappe.utils.fetch_link_title) await frappe.utils.fetch_link_title(it.doctype, it.name); } catch (_) {}
                const fresh = await frappe.call({ method: 'frappe.client.get', args: { doctype: it.doctype, name: it.name } }).then(r => r.message).catch(() => null);
                if (!fresh) continue;
                const sync = (doc, fields) => {
                    let changed = false;
                    fields.forEach(df => {
                        if (df.fieldtype === 'Link' && df.options === it.doctype && doc[df.fieldname] === it.name) changed = true;
                        if (!df.fetch_from) return;
                        const parts = df.fetch_from.split('.');
                        const src = fields.find(x => x.fieldname === parts[0]);
                        if (!src || src.options !== it.doctype || doc[src.fieldname] !== it.name) return;
                        const v = fresh[parts.slice(1).join('.')];
                        if (v !== undefined && doc[df.fieldname] !== v) { doc[df.fieldname] = v; changed = true; }
                    });
                    return changed;
                };
                if (sync(frm.doc, frm.meta.fields)) frm.refresh_fields();
                frm.meta.fields.filter(df => df.fieldtype === 'Table').forEach(df => {
                    const fields = frappe.get_meta(df.options).fields;
                    let any = false;
                    (frm.doc[df.fieldname] || []).forEach(row => { if (sync(row, fields)) any = true; });
                    if (any) frm.refresh_field(df.fieldname);
                });
            }
            return kept;
        },

        // ============================================================
        //  FEATURE 7: DOCTYPE SCHEMA EXPORT
        // ============================================================
        injectSchemaExportBtn: function() {
            if (!this.config.schema_export) { document.querySelectorAll('.fp-schema-btn').forEach(e => e.remove()); return; }
            const wrap = this.pageEl(window.cur_frm && window.cur_frm.page);
            if (!wrap || wrap.querySelector('.fp-schema-btn')) return;

            const btn = document.createElement('button');
            btn.className = 'btn btn-default btn-sm fp-schema-btn';
            btn.style.cssText = 'margin-right:8px;font-size:11px;color:#2490ef;font-weight:600;';
            btn.textContent = '\u{1F4D0} Schema';
            btn.onclick = () => this.exportSchema();
            const actions = $(wrap).find('.page-actions');
            if (actions.length) actions.prepend(btn);
        },

        exportSchema: function() {
            if (!window.cur_frm) return;
            const meta = cur_frm.meta;
            const schema = {
                doctype: cur_frm.doctype,
                exported_at: new Date().toISOString(),
                exported_by: frappe.session.user,
                is_submittable: meta.is_submittable || 0,
                is_child_table: meta.istable || 0,
                autoname: meta.autoname || '',
                title_field: meta.title_field || '',
                fields: meta.fields.map(f => ({
                    label: f.label || '',
                    fieldname: f.fieldname || '',
                    fieldtype: f.fieldtype || '',
                    options: f.options || '',
                    reqd: cint(f.reqd),
                    hidden: cint(f.hidden),
                    read_only: cint(f.read_only),
                    depends_on: f.depends_on || '',
                    mandatory_depends_on: f.mandatory_depends_on || '',
                    read_only_depends_on: f.read_only_depends_on || '',
                    default: f.default || '',
                    description: f.description || '',
                    in_list_view: f.in_list_view || 0,
                    in_standard_filter: f.in_standard_filter || 0,
                    search_index: f.search_index || 0,
                    unique: f.unique || 0,
                    no_copy: f.no_copy || 0,
                    fetch_from: f.fetch_from || '',
                }))
            };
            const blob = new Blob([JSON.stringify(schema, null, 2)], { type: 'application/json' });
            const url  = URL.createObjectURL(blob);
            const a    = document.createElement('a');
            a.href = url;
            a.download = `${cur_frm.doctype.replace(/\s+/g, '_')}_schema.json`;
            document.body.appendChild(a); a.click(); document.body.removeChild(a);
            URL.revokeObjectURL(url);
            frappe.show_alert(`✅ Schema exported — ${schema.fields.length} fields`);
        },

        // ============================================================
        //  FEATURE 8: PERMISSION INSPECTOR
        // ============================================================
        refreshPermInspector: function() {
            const panelId = 'fp-perm-panel';
            if (!this.config.perm_inspector) {
                const el = document.getElementById(panelId);
                if (el) el.remove();
                this._lastPermDoctype = null;
                return;
            }
            if (!window.cur_frm) return;
            const doctype = cur_frm.doctype;
            // Only rebuild when doctype changes
            if (document.getElementById(panelId) && this._lastPermDoctype === doctype) return;
            this._lastPermDoctype = doctype;
            const existing = document.getElementById(panelId);
            if (existing) existing.remove();

            const CHECKS = [
                ['Read',   () => frappe.model.can_read(doctype)],
                ['Write',  () => frappe.model.can_write(doctype)],
                ['Create', () => frappe.model.can_create(doctype)],
                ['Delete', () => frappe.model.can_delete(doctype)],
                ['Submit', () => frappe.model.can_submit(doctype)],
                ['Cancel', () => frappe.model.can_cancel(doctype)],
                ['Amend',  () => frappe.model.can_amend(doctype)],
                ['Print',  () => frappe.model.can_print(doctype)],
                ['Email',  () => frappe.model.can_email(doctype)],
                ['Export', () => frappe.model.can_export(doctype)],
                ['Import', () => frappe.model.can_import(doctype)],
            ];

            let rows = '';
            for (const [label, fn] of CHECKS) {
                let has = false;
                try { has = !!fn(); } catch(_) {}
                rows += `<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #f5f5f5;font-size:11px"><span style="color:#68768a">${label}</span><span style="font-weight:700;color:${has ? '#21a366' : '#e74c3c'}">${has ? '✓' : '✗'}</span></div>`;
            }

            const panel = document.createElement('div');
            panel.id = panelId;
            panel.style.cssText = 'position:fixed;bottom:24px;left:24px;z-index:9998;background:#fff;border:1px solid #eaeff5;border-radius:12px;padding:14px 16px;box-shadow:0 4px 24px rgba(0,0,0,0.08);width:190px;font-family:-apple-system,BlinkMacSystemFont,"Inter",sans-serif;';
            panel.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px"><span style="font-weight:700;font-size:12px">🔐 ${doctype}</span><span id="fp-perm-close" style="cursor:pointer;color:#aaa;font-size:15px;line-height:1">✕</span></div>${rows}<div style="margin-top:8px;font-size:9px;color:#aaa;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${frappe.session.user}</div>`;
            document.body.appendChild(panel);
            document.getElementById('fp-perm-close').onclick = () => panel.remove();
        },

        getAvailableFields: function() {
             let fields = [], context = null, doctypeName = "Data";
             
             if (window.cur_dialog && $(window.cur_dialog.wrapper).is(':visible')) { 
                 context = window.cur_dialog; 
                 fields = window.cur_dialog.fields.map(f => f.df || f);
                 doctypeName = "Dialog"; 
             } else if (window.cur_frm) { 
                 context = window.cur_frm; 
                 fields = window.cur_frm.meta.fields; 
                 doctypeName = window.cur_frm.doctype; 
             }
             
             if (!fields) return { fields: [], doctype: doctypeName };

             const GARBAGE_REGEX = /^(sec_break|col_break|tab_break|column_break|section_break|spacer_|header_|__)/i;
             const IGNORED_TYPES = [
                 'Section Break', 'Column Break', 'Tab Break', 'HTML', 
                 'Spacer', 'Fold', 'Heading', 'Image'
             ];

             const mapped = fields.map(f => {
                if (IGNORED_TYPES.includes(f.fieldtype)) return null;
                if (!f.fieldname) return null; 
                if (GARBAGE_REGEX.test(f.fieldname)) return null;

                let val = '';
                try {
                    // Read from doc first — get_value() returns "" for read-mode
                    // forms where fields are rendered as text, not inputs.
                    if (context.doc && f.fieldname in context.doc) {
                        val = context.doc[f.fieldname];
                    } else if (context.get_value) {
                        val = context.get_value(f.fieldname);
                    }
                    if (val === null || val === undefined) val = '';
                    if (typeof val === 'object') val = ''; // skip Table arrays
                } catch(e) {
                    val = '';
                }

                let optStr = '';
                if (Array.isArray(f.options)) optStr = f.options.map(o => (typeof o === 'object' && o ? (o.label||o.value) : o)).join(',');
                else optStr = f.options || '';

                return { 
                    label: f.label || f.fieldname, 
                    fieldname: f.fieldname, 
                    fieldtype: f.fieldtype, 
                    options: optStr, 
                    value: val 
                };
             }).filter(f => f !== null);

             const docname = (context && context.doc && context.doc.name) ? context.doc.name : '';
             return { fields: mapped, doctype: doctypeName, docname: docname };
        }
    };

    const onMessage = (event) => {
        if (event.source !== window) return;
        if (event.data.type === "FRAPPE_PILOT_CONFIG") window.frappePilot.updateConfig(event.data.config);
        
        // FIX: Handle Clipboard Sync
        if (event.data.type === "FRAPPE_PILOT_CLIPBOARD_SYNC") {
            window.frappePilot.fieldClipboard = event.data.payload;
        }

        if (event.data.type === "FRAPPE_PILOT_GET_FIELDS") {
            try {
                const result = window.frappePilot.getAvailableFields();
                window.postMessage({ type: "FRAPPE_PILOT_FIELDS_DATA", payload: result }, "*");
            } catch(e) {
                // Always reply so the popup is never left stuck on "Scanning..."
                window.postMessage({ type: "FRAPPE_PILOT_FIELDS_DATA", payload: { fields: [], doctype: "Error" } }, "*");
            }
        }
        if (event.data.type === "FRAPPE_PILOT_RECEIVE_DOCS") {
            window.frappePilot.handlePasteData(event.data.payload);
        }
    };
    window.addEventListener("message", onMessage);

    const onGlanceClick = (event) => {
        const fp = window.frappePilot;
        if (!fp || !fp.config.glance || event.button !== 0 || !event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
        const a = event.target.closest && event.target.closest('a[href]');
        if (!a) return;
        let url;
        try { url = new URL(a.getAttribute('href'), location.href); } catch (_) { return; }
        if (url.origin !== location.origin || !/^\/(app|desk)(\/|$)/.test(url.pathname)) return;
        event.preventDefault();
        event.stopPropagation();
        fp.openGlance(url);
    };
    document.addEventListener("click", onGlanceClick, true);

    window.__fpDispose = () => {
        intervals.forEach(clearInterval);
        window.removeEventListener("message", onMessage);
        document.removeEventListener("click", onGlanceClick, true);
        if (window.frappePilot && window.frappePilot.closeGlance) window.frappePilot.closeGlance(true);
        if (observer) observer.disconnect();
        document.querySelectorAll('.fp-teleport-btn, .fp-schema-btn, #fp-glance-toast').forEach(e => e.remove());
        if (window.frappePilot && window.frappePilot.teardownRefreshHooks) window.frappePilot.teardownRefreshHooks();
    };
})();