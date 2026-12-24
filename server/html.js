// Escaping for the HTML the server writes.
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/** A translated text as HTML: escaped, its *emphasis* as <em>. */
export const rich = (text) => esc(text).replace(/\*([^*]+)\*/g, '<em>$1</em>')
