/**
 * Daily Timeline Module
 * Manages a chronological AM/PM daily checklist with checkboxes,
 * inline editing, global uncheck-all reset, localStorage persistence,
 * and optional disk sync via /api/timeline.
 */

window.TableModule = window.TableModule || {};

window.TableModule.Timeline = (function () {
    const STORAGE_KEY_TIMELINE = 'healthDailyTimelineState';
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const MAX_TITLE_LENGTH = 200;
    const COLOR_OPTIONS = [
        { key: 'default', label: 'Default' },
        { key: 'yellow', label: 'Yellow' },
        { key: 'green', label: 'Green' },
        { key: 'blue', label: 'Blue' },
        { key: 'purple', label: 'Purple' },
        { key: 'red', label: 'Red' },
        { key: 'teal', label: 'Teal' }
    ];
    const VALID_COLOR_KEYS = new Set(COLOR_OPTIONS.map(c => c.key));

    const state = {
        items: [],
        editingId: null,
        colorPickerOpenId: null,
        selectedAddColor: 'default',
        initialized: false
    };

    function sanitizeColor(color) {
        const key = String(color || 'default').toLowerCase().trim();
        return VALID_COLOR_KEYS.has(key) ? key : 'default';
    }

    // Convert 12-hour AM/PM time to minutes from midnight (0..1439)
    function toMinutesFromMidnight(hour12, minute, period) {
        const h = parseInt(hour12, 10);
        const m = parseInt(minute, 10);
        const p = String(period || 'AM').toUpperCase() === 'PM' ? 'PM' : 'AM';

        if (isNaN(h) || h < 1 || h > 12) return null;
        if (isNaN(m) || m < 0 || m > 59) return null;

        let hour24 = h % 12;
        if (p === 'PM') hour24 += 12;
        return hour24 * 60 + m;
    }

    // Convert minutes from midnight (0..1439) to { hour12, minute, period }
    function fromMinutesFromMidnight(totalMinutes) {
        const clamped = Math.max(0, Math.min(1439, parseInt(totalMinutes, 10) || 0));
        const hour24 = Math.floor(clamped / 60);
        const minute = clamped % 60;
        const period = hour24 >= 12 ? 'PM' : 'AM';
        const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
        return { hour12, minute, period };
    }

    // Format minutes from midnight as 12-hour AM/PM string (e.g. "7:05 AM")
    function formatTimeAMPM(totalMinutes) {
        const { hour12, minute, period } = fromMinutesFromMidnight(totalMinutes);
        const minStr = String(minute).padStart(2, '0');
        return `${hour12}:${minStr} ${period}`;
    }

    function generateId() {
        return `tl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    }

    function sanitizeItem(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const title = String(raw.title || '').trim().slice(0, MAX_TITLE_LENGTH);
        if (!title) return null;

        let minutes = null;
        if (typeof raw.minutes === 'number' && !isNaN(raw.minutes) && raw.minutes >= 0 && raw.minutes <= 1439) {
            minutes = Math.floor(raw.minutes);
        } else if (raw.hour12 !== undefined && raw.minute !== undefined && raw.period !== undefined) {
            minutes = toMinutesFromMidnight(raw.hour12, raw.minute, raw.period);
        }
        if (minutes === null) return null;

        return {
            id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateId(),
            minutes,
            title,
            color: sanitizeColor(raw.color),
            checked: Boolean(raw.checked),
            createdAt: typeof raw.createdAt === 'number' && !isNaN(raw.createdAt) ? raw.createdAt : Date.now()
        };
    }

    function sortItems(items) {
        return [...items].sort((a, b) => {
            if (a.minutes !== b.minutes) return a.minutes - b.minutes;
            if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
            return String(a.id).localeCompare(String(b.id));
        });
    }

    // Group sorted items that share the exact same time into one checkpoint group
    function groupItemsByTime(sortedItems) {
        const groups = [];
        sortedItems.forEach(item => {
            const lastGroup = groups[groups.length - 1];
            if (lastGroup && lastGroup.minutes === item.minutes) {
                lastGroup.items.push(item);
            } else {
                groups.push({
                    minutes: item.minutes,
                    items: [item]
                });
            }
        });
        return groups;
    }

    function syncToDisk() {
        try {
            if (typeof fetch !== 'function') return;
            fetch('/api/timeline', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ items: state.items })
            }).catch(() => {});
        } catch (e) {
            // Static file / offline mode — ignore disk sync error
        }
    }

    function saveState() {
        state.items = sortItems(state.items);
        try {
            localStorage.setItem(STORAGE_KEY_TIMELINE, JSON.stringify({ items: state.items }));
        } catch (e) {
            console.error('Failed to save timeline state:', e);
        }
        syncToDisk();
    }

    function loadState() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY_TIMELINE);
            if (raw) {
                const parsed = JSON.parse(raw);
                const rawList = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.items) ? parsed.items : []);
                state.items = sortItems(rawList.map(sanitizeItem).filter(Boolean));
                if (state.items.length > 0) {
                    syncToDisk();
                    return;
                }
            }
        } catch (e) {
            console.error('Failed to load timeline state from storage:', e);
            state.items = [];
        }

        // Fallback: load from server or static JSON file
        const paths = ['/api/timeline', 'data/daily_timeline.json', '../data/daily_timeline.json'];
        (async () => {
            if (typeof fetch !== 'function') return;
            for (const p of paths) {
                try {
                    const res = await fetch(`${p}?t=${Date.now()}`);
                    if (res.ok) {
                        const data = await res.json();
                        const list = Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : []);
                        if (list.length > 0) {
                            state.items = sortItems(list.map(sanitizeItem).filter(Boolean));
                            try {
                                localStorage.setItem(STORAGE_KEY_TIMELINE, JSON.stringify({ items: state.items }));
                            } catch (err) {}
                            render();
                        }
                        break;
                    }
                } catch (err) {
                    // Try next fallback path
                }
            }
        })();
    }

    function addItem(hour12, minute, period, title, color) {
        const cleanTitle = String(title || '').trim().slice(0, MAX_TITLE_LENGTH);
        const minutes = toMinutesFromMidnight(hour12, minute, period);

        if (!cleanTitle) {
            return { ok: false, error: 'Please enter a work item description.' };
        }
        if (minutes === null) {
            return { ok: false, error: 'Please enter a valid time (hour 1–12, minute 00–59).' };
        }

        const item = {
            id: generateId(),
            minutes,
            title: cleanTitle,
            color: sanitizeColor(color !== undefined ? color : state.selectedAddColor),
            checked: false,
            createdAt: Date.now()
        };

        state.items.push(item);
        saveState();
        render();
        return { ok: true, item };
    }

    function toggleItem(id) {
        const item = state.items.find(it => it.id === id);
        if (!item) return false;
        item.checked = !item.checked;
        saveState();
        render();
        return true;
    }

    function uncheckAll() {
        let changed = false;
        state.items.forEach(item => {
            if (item.checked) {
                item.checked = false;
                changed = true;
            }
        });
        if (changed) {
            saveState();
            render();
        }
        return changed;
    }

    function updateItem(id, hour12, minute, period, title, color) {
        const item = state.items.find(it => it.id === id);
        if (!item) return { ok: false, error: 'Item not found.' };

        const cleanTitle = String(title || '').trim().slice(0, MAX_TITLE_LENGTH);
        const minutes = toMinutesFromMidnight(hour12, minute, period);

        if (!cleanTitle) {
            return { ok: false, error: 'Please enter a work item description.' };
        }
        if (minutes === null) {
            return { ok: false, error: 'Please enter a valid time (hour 1–12, minute 00–59).' };
        }

        item.minutes = minutes;
        item.title = cleanTitle;
        if (color !== undefined) {
            item.color = sanitizeColor(color);
        }
        state.editingId = null;
        saveState();
        render();
        return { ok: true, item };
    }

    function setItemColor(id, color) {
        const item = state.items.find(it => it.id === id);
        if (!item) return false;
        item.color = sanitizeColor(color);
        state.colorPickerOpenId = null;
        saveState();
        render();
        return true;
    }

    function deleteItem(id) {
        const prevLen = state.items.length;
        state.items = state.items.filter(it => it.id !== id);
        if (state.editingId === id) state.editingId = null;
        if (state.colorPickerOpenId === id) state.colorPickerOpenId = null;
        if (state.items.length !== prevLen) {
            saveState();
            render();
            return true;
        }
        return false;
    }

    // Safe SVG helper using createElementNS (no innerHTML)
    function createSvgIcon(width, height, strokeWidth, elements) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('width', String(width));
        svg.setAttribute('height', String(height));
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', String(strokeWidth));
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');

        elements.forEach(spec => {
            const node = document.createElementNS(SVG_NS, spec.tag);
            Object.keys(spec.attrs).forEach(attr => {
                node.setAttribute(attr, String(spec.attrs[attr]));
            });
            svg.appendChild(node);
        });
        return svg;
    }

    function showError(msg) {
        const errEl = document.getElementById('timeline-form-error');
        if (!errEl) return;
        if (msg) {
            errEl.textContent = msg;
            errEl.classList.remove('hidden');
        } else {
            errEl.textContent = '';
            errEl.classList.add('hidden');
        }
    }

    function buildTimePickerControls(initialMinutes, idPrefix) {
        const { hour12, minute, period } = fromMinutesFromMidnight(initialMinutes);
        const wrapper = document.createElement('div');
        wrapper.className = 'timeline-time-picker';

        const hourSelect = document.createElement('select');
        hourSelect.className = 'timeline-time-select';
        hourSelect.id = `${idPrefix}-hour`;
        hourSelect.setAttribute('aria-label', 'Hour');
        for (let h = 1; h <= 12; h++) {
            const opt = document.createElement('option');
            opt.value = String(h);
            opt.textContent = String(h);
            if (h === hour12) opt.selected = true;
            hourSelect.appendChild(opt);
        }

        const colon = document.createElement('span');
        colon.className = 'timeline-time-colon';
        colon.textContent = ':';

        const minInput = document.createElement('input');
        minInput.type = 'number';
        minInput.className = 'timeline-minute-input';
        minInput.id = `${idPrefix}-minute`;
        minInput.min = '0';
        minInput.max = '59';
        minInput.step = '5';
        minInput.value = String(minute).padStart(2, '0');
        minInput.setAttribute('aria-label', 'Minute');
        minInput.addEventListener('blur', () => {
            const val = Math.max(0, Math.min(59, parseInt(minInput.value, 10) || 0));
            minInput.value = String(val).padStart(2, '0');
        });

        const periodSelect = document.createElement('select');
        periodSelect.className = 'timeline-time-select timeline-period-select';
        periodSelect.id = `${idPrefix}-period`;
        periodSelect.setAttribute('aria-label', 'AM or PM');
        ['AM', 'PM'].forEach(p => {
            const opt = document.createElement('option');
            opt.value = p;
            opt.textContent = p;
            if (p === period) opt.selected = true;
            periodSelect.appendChild(opt);
        });

        wrapper.appendChild(hourSelect);
        wrapper.appendChild(colon);
        wrapper.appendChild(minInput);
        wrapper.appendChild(periodSelect);

        return { wrapper, hourSelect, minInput, periodSelect };
    }

    function buildColorSwatchGroup(activeColor, onSelect, extraClass) {
        let current = sanitizeColor(activeColor);
        const wrap = document.createElement('div');
        wrap.className = extraClass || 'timeline-color-picker';
        wrap.setAttribute('role', 'radiogroup');
        wrap.setAttribute('aria-label', 'Checkpoint color');

        const buttons = [];

        COLOR_OPTIONS.forEach(opt => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `timeline-color-swatch swatch-${opt.key}`;
            if (opt.key === current) btn.classList.add('active');
            btn.title = `${opt.label} color`;
            btn.setAttribute('aria-label', `${opt.label} color`);
            btn.setAttribute('aria-checked', opt.key === current ? 'true' : 'false');
            btn.setAttribute('role', 'radio');
            btn.dataset.color = opt.key;

            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                current = opt.key;
                buttons.forEach(b => {
                    const isSelected = b.dataset.color === current;
                    b.classList.toggle('active', isSelected);
                    b.setAttribute('aria-checked', isSelected ? 'true' : 'false');
                });
                if (typeof onSelect === 'function') onSelect(current);
            });

            buttons.push(btn);
            wrap.appendChild(btn);
        });

        return {
            element: wrap,
            getValue: () => current
        };
    }

    function render() {
        const container = document.getElementById('timeline-list-container');
        const badge = document.getElementById('timeline-progress-badge');
        const progressFill = document.getElementById('timeline-progress-fill');
        const btnUncheckAll = document.getElementById('btn-timeline-uncheck-all');
        if (!container) return;

        const items = sortItems(state.items);
        const totalCount = items.length;
        const doneCount = items.filter(it => it.checked).length;

        if (badge) {
            badge.textContent = `${doneCount} / ${totalCount} done`;
        }
        if (progressFill) {
            const pct = totalCount > 0 ? (doneCount / totalCount) * 100 : 0;
            progressFill.style.width = `${pct}%`;
        }
        if (btnUncheckAll) {
            btnUncheckAll.disabled = doneCount === 0;
        }

        if (totalCount === 0) {
            const empty = document.createElement('div');
            empty.className = 'timeline-empty-state';

            const iconWrap = document.createElement('div');
            iconWrap.className = 'timeline-empty-icon';
            iconWrap.appendChild(createSvgIcon(36, 36, 1.5, [
                { tag: 'circle', attrs: { cx: 12, cy: 12, r: 10 } },
                { tag: 'polyline', attrs: { points: '12 6 12 12 16 14' } }
            ]));

            const titleEl = document.createElement('div');
            titleEl.className = 'timeline-empty-title';
            titleEl.textContent = 'No daily checkpoints yet';

            const subEl = document.createElement('div');
            subEl.className = 'timeline-empty-subtitle';
            subEl.textContent = 'Pick a time (AM/PM) and add your daily tasks above. Items automatically sort in chronological order.';

            empty.appendChild(iconWrap);
            empty.appendChild(titleEl);
            empty.appendChild(subEl);
            container.replaceChildren(empty);
            return;
        }

        const groups = groupItemsByTime(items);
        const firstUncheckedGroupIndex = groups.findIndex(g => g.items.some(it => !it.checked));
        const list = document.createElement('ol');
        list.className = 'timeline-list';

        groups.forEach((group, groupIndex) => {
            const li = document.createElement('li');
            li.className = 'timeline-item';
            if (group.items.length > 1) {
                li.classList.add('timeline-group');
            }

            const firstColoredItem = group.items.find(it => sanitizeColor(it.color) !== 'default');
            const groupColor = firstColoredItem ? sanitizeColor(firstColoredItem.color) : 'default';
            if (groupColor !== 'default') {
                li.classList.add(`color-${groupColor}`);
            }

            const allGroupChecked = group.items.every(it => it.checked);
            if (allGroupChecked) {
                li.classList.add('completed');
            } else if (groupIndex === firstUncheckedGroupIndex) {
                li.classList.add('next-up');
            }
            li.dataset.minutes = String(group.minutes);

            // Left: Shared Time in AM/PM
            const timeEl = document.createElement('span');
            timeEl.className = 'timeline-time-label';
            timeEl.textContent = formatTimeAMPM(group.minutes);

            // Middle: Shared Checkpoint Dot
            const nodeCol = document.createElement('div');
            nodeCol.className = 'timeline-node-col';
            const dot = document.createElement('span');
            dot.className = 'timeline-checkpoint-dot';
            nodeCol.appendChild(dot);

            // Right: Single Shared Checkpoint Box holding 1 or more same-time items
            const card = document.createElement('div');
            card.className = 'timeline-card';

            group.items.forEach((item) => {
                const itemColor = sanitizeColor(item.color);
                const row = document.createElement('div');
                row.className = 'timeline-group-row';
                if (itemColor !== 'default') {
                    row.classList.add(`color-${itemColor}`);
                }
                if (item.checked) {
                    row.classList.add('item-completed');
                }
                row.dataset.itemId = item.id;

                if (state.editingId === item.id) {
                    const editRow = document.createElement('div');
                    editRow.className = 'timeline-edit-row';

                    const picker = buildTimePickerControls(item.minutes, 'timeline-edit');
                    const colorPicker = buildColorSwatchGroup(itemColor, null, 'timeline-color-picker');

                    const titleInput = document.createElement('input');
                    titleInput.type = 'text';
                    titleInput.className = 'timeline-task-input';
                    titleInput.id = 'timeline-edit-title';
                    titleInput.maxLength = MAX_TITLE_LENGTH;
                    titleInput.value = item.title;
                    titleInput.setAttribute('aria-label', 'Edit task');

                    const saveEdit = () => {
                        const res = updateItem(
                            item.id,
                            picker.hourSelect.value,
                            picker.minInput.value,
                            picker.periodSelect.value,
                            titleInput.value,
                            colorPicker.getValue()
                        );
                        showError(res.ok ? '' : res.error);
                    };

                    titleInput.addEventListener('keydown', (e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            saveEdit();
                        } else if (e.key === 'Escape') {
                            e.preventDefault();
                            state.editingId = null;
                            showError('');
                            render();
                        }
                    });

                    const actionsWrap = document.createElement('div');
                    actionsWrap.className = 'timeline-edit-actions';

                    const btnSave = document.createElement('button');
                    btnSave.type = 'button';
                    btnSave.className = 'btn-save-weight';
                    btnSave.title = 'Save changes';
                    btnSave.setAttribute('aria-label', 'Save changes');
                    btnSave.appendChild(createSvgIcon(14, 14, 3, [
                        { tag: 'polyline', attrs: { points: '20 6 9 17 4 12' } }
                    ]));
                    btnSave.addEventListener('click', saveEdit);

                    const btnCancel = document.createElement('button');
                    btnCancel.type = 'button';
                    btnCancel.className = 'btn-cancel-weight';
                    btnCancel.title = 'Cancel';
                    btnCancel.setAttribute('aria-label', 'Cancel edit');
                    btnCancel.appendChild(createSvgIcon(14, 14, 2, [
                        { tag: 'line', attrs: { x1: 18, y1: 6, x2: 6, y2: 18 } },
                        { tag: 'line', attrs: { x1: 6, y1: 6, x2: 18, y2: 18 } }
                    ]));
                    btnCancel.addEventListener('click', () => {
                        state.editingId = null;
                        showError('');
                        render();
                    });

                    actionsWrap.appendChild(btnSave);
                    actionsWrap.appendChild(btnCancel);

                    editRow.appendChild(picker.wrapper);
                    editRow.appendChild(colorPicker.element);
                    editRow.appendChild(titleInput);
                    editRow.appendChild(actionsWrap);
                    row.appendChild(editRow);
                } else {
                    const checkLabel = document.createElement('label');
                    checkLabel.className = 'timeline-check-label';

                    const checkbox = document.createElement('input');
                    checkbox.type = 'checkbox';
                    checkbox.className = 'timeline-checkbox';
                    checkbox.checked = item.checked;
                    checkbox.setAttribute('aria-label', `${formatTimeAMPM(item.minutes)} — ${item.title}`);
                    checkbox.addEventListener('change', () => {
                        toggleItem(item.id);
                    });

                    const textSpan = document.createElement('span');
                    textSpan.className = 'timeline-task-text';
                    textSpan.textContent = item.title;

                    checkLabel.appendChild(checkbox);
                    checkLabel.appendChild(textSpan);

                    const actions = document.createElement('div');
                    actions.className = 'timeline-card-actions';

                    if (state.colorPickerOpenId === item.id) {
                        const quickBar = buildColorSwatchGroup(
                            itemColor,
                            (chosenColor) => setItemColor(item.id, chosenColor),
                            'timeline-quick-color-bar'
                        );
                        actions.appendChild(quickBar.element);
                    }

                    const btnColor = document.createElement('button');
                    btnColor.type = 'button';
                    btnColor.className = 'btn-timeline-color';
                    if (state.colorPickerOpenId === item.id) btnColor.classList.add('active');
                    btnColor.title = 'Change checkpoint color';
                    btnColor.setAttribute('aria-label', 'Change checkpoint color');
                    const colorDot = document.createElement('span');
                    colorDot.className = `btn-timeline-color-dot swatch-${itemColor}`;
                    btnColor.appendChild(colorDot);
                    btnColor.addEventListener('click', (e) => {
                        e.stopPropagation();
                        state.colorPickerOpenId = state.colorPickerOpenId === item.id ? null : item.id;
                        render();
                    });

                    const btnEdit = document.createElement('button');
                    btnEdit.type = 'button';
                    btnEdit.className = 'btn-edit-weight';
                    btnEdit.title = 'Edit time or item';
                    btnEdit.setAttribute('aria-label', 'Edit item');
                    btnEdit.appendChild(createSvgIcon(14, 14, 2, [
                        { tag: 'path', attrs: { d: 'M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7' } },
                        { tag: 'path', attrs: { d: 'M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z' } }
                    ]));
                    btnEdit.addEventListener('click', () => {
                        state.editingId = item.id;
                        state.colorPickerOpenId = null;
                        showError('');
                        render();
                        const editInput = document.getElementById('timeline-edit-title');
                        if (editInput) {
                            editInput.focus();
                            editInput.select();
                        }
                    });

                    const btnDelete = document.createElement('button');
                    btnDelete.type = 'button';
                    btnDelete.className = 'btn-table-remove';
                    btnDelete.title = 'Remove item';
                    btnDelete.setAttribute('aria-label', 'Remove item');
                    btnDelete.appendChild(createSvgIcon(14, 14, 2, [
                        { tag: 'line', attrs: { x1: 18, y1: 6, x2: 6, y2: 18 } },
                        { tag: 'line', attrs: { x1: 6, y1: 6, x2: 18, y2: 18 } }
                    ]));
                    btnDelete.addEventListener('click', () => {
                        deleteItem(item.id);
                    });

                    actions.appendChild(btnColor);
                    actions.appendChild(btnEdit);
                    actions.appendChild(btnDelete);

                    row.appendChild(checkLabel);
                    row.appendChild(actions);
                }

                card.appendChild(row);
            });

            li.appendChild(timeEl);
            li.appendChild(nodeCol);
            li.appendChild(card);
            list.appendChild(li);
        });

        container.replaceChildren(list);
    }

    function initEvents() {
        const form = document.getElementById('timeline-add-form');
        const hourEl = document.getElementById('timeline-hour-select');
        const minuteEl = document.getElementById('timeline-minute-input');
        const periodEl = document.getElementById('timeline-period-select');
        const taskInput = document.getElementById('timeline-task-input');
        const btnUncheckAll = document.getElementById('btn-timeline-uncheck-all');
        const addColorMount = document.getElementById('timeline-add-color-picker');

        if (addColorMount) {
            const addColorPicker = buildColorSwatchGroup(
                state.selectedAddColor,
                (chosenColor) => {
                    state.selectedAddColor = chosenColor;
                },
                'timeline-color-picker'
            );
            addColorMount.replaceChildren(addColorPicker.element);
        }

        document.addEventListener('click', () => {
            if (state.colorPickerOpenId !== null) {
                state.colorPickerOpenId = null;
                render();
            }
        });

        if (minuteEl) {
            minuteEl.addEventListener('blur', () => {
                const val = Math.max(0, Math.min(59, parseInt(minuteEl.value, 10) || 0));
                minuteEl.value = String(val).padStart(2, '0');
            });
        }

        if (form) {
            form.addEventListener('submit', (e) => {
                e.preventDefault();
                if (!hourEl || !minuteEl || !periodEl || !taskInput) return;

                const result = addItem(hourEl.value, minuteEl.value, periodEl.value, taskInput.value, state.selectedAddColor);
                if (result.ok) {
                    showError('');
                    taskInput.value = '';
                    taskInput.focus();
                } else {
                    showError(result.error);
                    taskInput.focus();
                }
            });
        }

        if (taskInput) {
            taskInput.addEventListener('input', () => {
                if (taskInput.value.trim()) showError('');
            });
        }

        if (btnUncheckAll) {
            btnUncheckAll.addEventListener('click', () => {
                uncheckAll();
            });
        }

        window.addEventListener('storage', (e) => {
            if (!e.key || e.key === STORAGE_KEY_TIMELINE) {
                loadState();
                render();
            }
        });
    }

    function init() {
        if (state.initialized) {
            render();
            return;
        }
        state.initialized = true;
        loadState();
        initEvents();
        render();
    }

    return {
        init,
        refresh: render,
        addItem,
        toggleItem,
        uncheckAll,
        updateItem,
        setItemColor,
        deleteItem,
        getItems: () => sortItems(state.items),
        getColorOptions: () => COLOR_OPTIONS.map(c => ({ ...c })),
        toMinutesFromMidnight,
        fromMinutesFromMidnight,
        formatTimeAMPM
    };
})();
