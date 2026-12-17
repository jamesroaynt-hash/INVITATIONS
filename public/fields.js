// Shared by the guest page and the admin page: draws and reads form fields.
const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const INPUT_TYPES = { number: 'number', date: 'date', time: 'time', email: 'email', tel: 'tel', url: 'url' };

function renderFields(fields) {
  return fields.map(f => {
    const name = `f_${f.key}`;
    const star = f.required ? ' <span class="req">*</span>' : '';
    const req = f.required ? 'required' : '';
    if (f.type === 'checkbox') return `<label class="check"><input type="checkbox" name="${name}"> ${escapeHtml(f.label)}</label>`;
    if (f.type === 'long') return `<label class="wide">${escapeHtml(f.label)}${star}<textarea name="${name}" maxlength="2000" ${req}></textarea></label>`;
    if (f.type === 'select') return `<fieldset class="wide choice"><legend>${escapeHtml(f.label)}${star}</legend>${f.options.map(o =>
      `<label><input type="radio" name="${name}" value="${escapeHtml(o)}" ${req}><span>${escapeHtml(o)}</span></label>`).join('')}</fieldset>`;
    return `<label>${escapeHtml(f.label)}${star}<input type="${INPUT_TYPES[f.type] || 'text'}" name="${name}" maxlength="200" ${f.type === 'number' ? 'min="0" step="1" inputmode="numeric"' : ''} ${req}></label>`;
  }).join('');
}

function readField(form, f) {
  const el = form.elements[`f_${f.key}`];
  if (!el) return '';
  if (f.type === 'checkbox') return el.checked;
  return (el.value || '').trim(); // RadioNodeList.value gives the checked radio
}

function writeField(form, f, v) {
  const el = form.elements[`f_${f.key}`];
  if (!el) return;
  if (f.type === 'checkbox') el.checked = v === true || /^(true|yes|1)$/i.test(v);
  else if (f.type === 'select') [...form.querySelectorAll(`[name="f_${f.key}"]`)].forEach(r => r.checked = r.value === v);
  else el.value = v ?? '';
}
